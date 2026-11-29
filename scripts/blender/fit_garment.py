"""Fit a garment onto the rigged body and render the result.

The garment has no rig, so it is parented to the body armature and weighted by
proximity. Enough to judge fit; not the final production skinning.

Run:
  blender --background --python scripts/blender/fit_garment.py -- \
      --body public/models/character.glb \
      --garment scripts/raw-assets/images/ao-1.glb \
      --out docs/garment-on-body.png \
      --fit-scale auto
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import numpy as np
import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree


# --------------------------------------------------------------------------
# Scene helpers
# --------------------------------------------------------------------------


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))
    return [o for o in bpy.data.objects if o not in before]


def drop_stray_meshes(objects, require_armature=True):
    """Remove non-skinned helpers (Meshy ships an icosphere) that skew measurements.

    Only applied to the body import: a garment has no armature by design.
    """
    kept = []
    for obj in objects:
        if obj.type != "MESH" or not require_armature:
            kept.append(obj)
            continue
        skinned = any(m.type == "ARMATURE" for m in obj.modifiers) or obj.parent is not None
        if skinned:
            kept.append(obj)
        else:
            print(f"[fit] dropped stray mesh {obj.name}")
            bpy.data.objects.remove(obj, do_unlink=True)
    return [o for o in kept if o.name in bpy.data.objects]


def world_bounds(objects):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for obj in objects:
        if obj.type != "MESH":
            continue
        evaluated = obj.evaluated_get(depsgraph)
        data = evaluated.to_mesh()
        try:
            for vertex in data.vertices:
                world = evaluated.matrix_world @ vertex.co
                for i in range(3):
                    lo[i] = min(lo[i], world[i])
                    hi[i] = max(hi[i], world[i])
        finally:
            evaluated.to_mesh_clear()
    return lo, hi


# --------------------------------------------------------------------------
# Body measurement
# --------------------------------------------------------------------------

SHOULDER_BONES = ("mixamorig:LeftArm", "mixamorig:RightArm")
HIP_BONES = ("mixamorig:LeftUpLeg", "mixamorig:RightUpLeg")


def reset_to_bind_pose(arm):
    """Drop the imported action so the body renders in its bind pose."""
    if arm.animation_data:
        arm.animation_data.action = None
        arm.animation_data_clear()
    for bone in arm.pose.bones:
        bone.matrix_basis.identity()
    bpy.context.view_layer.update()


def rig_landmarks(arm):
    """Shoulder width, chest height and hip height of the rigged body."""
    def head_of(name):
        bone = arm.pose.bones.get(name)
        return arm.matrix_world @ bone.head if bone else None

    left = head_of("mixamorig:LeftArm")
    right = head_of("mixamorig:RightArm")
    hip_l = head_of("mixamorig:LeftUpLeg")
    hip_r = head_of("mixamorig:RightUpLeg")
    foot = head_of("mixamorig:LeftFoot")
    head = head_of("mixamorig:HeadTop_End") or head_of("mixamorig:Head")

    data = {
        "shoulder_width": (left - right).length if left and right else 0.45,
        "hip_width": (hip_l - hip_r).length if hip_l and hip_r else 0.22,
        "shoulder_height": left.z if left else 1.42,
        "hip_height": hip_l.z if hip_l else 0.92,
        "foot_height": foot.z if foot else 0.08,
        "top_height": head.z if head else 1.80,
    }

    neck = arm.pose.bones.get("mixamorig:Neck")
    data["neck_height"] = (arm.matrix_world @ neck.head).z if neck else 1.47

    # Sleeve span of a jacket in the same A-pose is roughly the hand-to-hand
    # distance, which is the reliable target for scaling a garment.
    hand_l = head_of("mixamorig:LeftHand")
    hand_r = head_of("mixamorig:RightHand")
    if hand_l and hand_r:
        data["hand_span"] = (hand_l - hand_r).length
    else:
        data["hand_span"] = data["shoulder_width"] * 2.6
    return data


# --------------------------------------------------------------------------
# Garment fitting
# --------------------------------------------------------------------------


def torso_width_at(arr, z_low, z_high, percentile=78.0):
    """Width of the garment/person trunk in a z band, ignoring sleeve outliers."""
    band = arr[(arr[:, 2] >= z_low) & (arr[:, 2] <= z_high)]
    if len(band) < 24:
        return 0.0
    half = np.percentile(np.abs(band[:, 0]), percentile)
    return float(half * 2.0)


def chest_band(arm, body_objects):
    """Chest width and depth of the body measured straight from its vertices."""
    chest_bone = arm.pose.bones.get("mixamorig:Spine2")
    if chest_bone is None:
        return 0.42, 0.24, 0.0, 0.0
    chest_z = (arm.matrix_world @ chest_bone.head).z
    depsgraph = bpy.context.evaluated_depsgraph_get()
    points = []
    for obj in body_objects:
        if obj.type != "MESH":
            continue
        evaluated = obj.evaluated_get(depsgraph)
        data = evaluated.to_mesh()
        try:
            matrix = evaluated.matrix_world
            for vertex in data.vertices:
                world = matrix @ vertex.co
                if chest_z - 0.06 <= world.z <= chest_z + 0.10:
                    points.append((world.x, world.y, world.z))
        finally:
            evaluated.to_mesh_clear()
    if not points:
        return 0.42, 0.24, 0.0, 0.0
    arr = np.array(points, dtype=np.float64)
    # Torso only: drop the arms by clipping to the central band on X.
    half_x = np.percentile(np.abs(arr[:, 0]), 62.0)
    width = float(half_x * 2.0)
    depth = float(arr[:, 1].max() - arr[:, 1].min())
    return width, depth, chest_z - 0.06, chest_z + 0.10


def band_extent(arr, z_low, z_high, axis, percentile=62.0):
    band = arr[(arr[:, 2] >= z_low) & (arr[:, 2] <= z_high)]
    if len(band) < 24:
        return 0.0
    if axis == "x":
        return float(np.percentile(np.abs(band[:, 0]), percentile) * 2.0)
    return float(band[:, 1].max() - band[:, 1].min())


def measure_garment(objects):
    """Estimate the garment's shoulder line and body-centre from its geometry."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    points = []
    for obj in objects:
        if obj.type != "MESH":
            continue
        evaluated = obj.evaluated_get(depsgraph)
        data = evaluated.to_mesh()
        try:
            matrix = evaluated.matrix_world
            for vertex in data.vertices:
                points.append(matrix @ vertex.co)
        finally:
            evaluated.to_mesh_clear()
    if not points:
        raise RuntimeError("garment has no vertices")

    arr = np.array([[p.x, p.y, p.z] for p in points], dtype=np.float64)
    lo = arr.min(axis=0)
    hi = arr.max(axis=0)
    return arr, lo, hi


def fit_garment(body_objects, garment_objects, arm, scale_mode, manual_scale):
    """Scale and place the garment so it sits over the torso."""
    marks = rig_landmarks(arm)
    arr, lo, hi = measure_garment(garment_objects)

    g_width = hi[0] - lo[0]
    g_height = hi[2] - lo[2]
    g_center_x = (lo[0] + hi[0]) / 2
    g_center_y = (lo[1] + hi[1]) / 2

    # Match the garment to the body's chest, then add clearance so it sits ON the
    # body instead of intersecting it. A jacket is always wider than the chest.
    g_height_total = hi[2] - lo[2]
    g_chest_low = lo[2] + g_height_total * 0.60
    g_chest_high = lo[2] + g_height_total * 0.80
    garment_chest_w = band_extent(arr, g_chest_low, g_chest_high, "x")
    garment_chest_d = band_extent(arr, g_chest_low, g_chest_high, "y")

    body_chest_w, body_chest_d, body_chest_low, body_chest_high = chest_band(arm, body_objects)

    if scale_mode == "manual":
        scale = manual_scale
    elif scale_mode == "span":
        # Both body and garment are in an A-pose, so matching the full silhouette
        # width aligns the cuffs with the hands and keeps the torso proportional.
        body_lo, body_hi = world_bounds(body_objects)
        body_span = body_hi.x - body_lo.x
        scale = (body_span * 1.02) / g_width if g_width > 1e-5 else 1.0
    elif scale_mode == "height":
        # Most robust for outerwear: the collar-to-hem length should cover the
        # torso and end just below the hip, so drive the scale from height.
        torso = marks["neck_height"] - marks["hip_height"]
        target_height = torso * 1.14
        scale = target_height / g_height if g_height > 1e-5 else 1.0
    else:
        # 1.18 clearance: a worn jacket adds roughly 9% per side over bare skin.
        width_scale = (body_chest_w * 1.18) / garment_chest_w if garment_chest_w > 1e-5 else 1.0
        depth_scale = (body_chest_d * 1.35) / garment_chest_d if garment_chest_d > 1e-5 else 1.0
        scale = max(width_scale, depth_scale)

    print(f"[fit] chest garment w={garment_chest_w:.3f} d={garment_chest_d:.3f} | "
          f"body w={body_chest_w:.3f} d={body_chest_d:.3f}")
    print(f"[fit] garment raw size {g_width:.3f} x {hi[1] - lo[1]:.3f} x {g_height:.3f} m")
    print(f"[fit] scale {scale:.4f} -> size {g_width * scale:.3f} x "
          f"{(hi[1] - lo[1]) * scale:.3f} x {g_height * scale:.3f} m")

    # Place the garment's collar at the base of the neck, not at the shoulder
    # joint: the top edge of a jacket is the collar, which sits above the joint.
    neck_bone = arm.pose.bones.get("mixamorig:Neck")
    collar_z = (arm.matrix_world @ neck_bone.head).z if neck_bone else marks["shoulder_height"] + 0.14
    target_top_z = collar_z + 0.02
    print(f"[fit] collar target z {target_top_z:.3f} "
          f"(neck {collar_z:.3f}, shoulder {marks['shoulder_height']:.3f})")

    # Scale about the garment's top-centre, then move that point to the neck.
    # The importer's Y-up rotation stays inside matrix_world, so only compose
    # a world-space scale/translate on top of it.
    pivot = Vector((g_center_x, g_center_y, hi[2]))
    correction = (
        Matrix.Translation((0.0, 0.0, target_top_z))
        @ Matrix.Scale(scale, 4)
        @ Matrix.Translation(-pivot)
    )

    for obj in garment_objects:
        if obj.type != "MESH":
            continue
        obj.matrix_world = correction @ obj.matrix_world
        bpy.context.view_layer.update()

    after_lo, after_hi = world_bounds(garment_objects)
    print(f"[fit] garment after fit: z {after_lo.z:.3f}..{after_hi.z:.3f} "
          f"x {after_lo.x:.3f}..{after_hi.x:.3f}")
    print(f"[fit] body chest band z {body_chest_low:.3f}..{body_chest_high:.3f}")

    return scale


def shrinkwrap_to_body(garment_objects, body_objects, offset=0.012):
    """Pull the garment onto the body surface so sleeves follow the arms.

    A generated garment is in a different arm angle than the rig, so scaling can
    never align both torso and sleeves. Shrinkwrap solves that: the fabric snaps
    to the skin and keeps a small offset.
    """
    body_mesh = next((o for o in body_objects if o.type == "MESH"), None)
    if body_mesh is None:
        print("[fit] no body mesh for shrinkwrap")
        return

    for obj in garment_objects:
        if obj.type != "MESH":
            continue
        modifier = obj.modifiers.new("Shrinkwrap", "SHRINKWRAP")
        modifier.target = body_mesh
        modifier.wrap_method = "NEAREST_SURFACEPOINT"
        modifier.wrap_mode = "OUTSIDE_SURFACE"
        modifier.offset = offset
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=modifier.name)
        print(f"[fit] shrinkwrapped {obj.name} with {offset * 1000:.0f} mm offset")


SMOOTH_T0 = 0.04
SMOOTH_T1 = 0.16


def smoothstep(values, edge0, edge1):
    t = np.clip((values - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def inflate_depth(garment_objects, body_objects, clearance=1.16):
    """Widen the garment along the body's front-back axis.

    A uniform scale sized by silhouette span can leave the garment shallower than
    the chest, so the torso pushes through the fabric and the back panel hides
    inside the body. This stretches only Y, around the body centre.
    """
    body_lo, body_hi = world_bounds(body_objects)
    body_depth = body_hi.y - body_lo.y
    g_lo, g_hi = world_bounds(garment_objects)
    garment_depth = g_hi.y - g_lo.y
    if garment_depth < 1e-4:
        return

    needed = body_depth * clearance
    if garment_depth >= needed:
        print(f"[fit] depth ok: garment {garment_depth:.3f} >= {needed:.3f} m")
        return

    factor = needed / garment_depth
    center_y = (g_lo.y + g_hi.y) / 2
    stretch = (
        Matrix.Translation((0.0, center_y, 0.0))
        @ Matrix.Diagonal((1.0, factor, 1.0, 1.0))
        @ Matrix.Translation((0.0, -center_y, 0.0))
    )
    for obj in garment_objects:
        if obj.type != "MESH":
            continue
        obj.matrix_world = stretch @ obj.matrix_world
    bpy.context.view_layer.update()
    print(f"[fit] depth inflated x{factor:.3f}: {garment_depth:.3f} -> "
          f"{garment_depth * factor:.3f} m (body {body_depth:.3f} m)")


def retarget_sleeves(garment_objects, arm):
    """Re-aim and re-length each sleeve onto the body's arm bone.

    The source photo had its cuffs cropped by the frame, so the generated mesh
    stops mid-forearm and points too far outward. A uniform scale cannot fix
    that: the sleeve has to be rotated onto the arm axis and stretched to reach
    the wrist. The blend is weighted along the arm so the shoulder stays put.
    """
    for side, sign in (("Left", 1.0), ("Right", -1.0)):
        arm_bone = arm.pose.bones.get(f"mixamorig:{side}Arm")
        hand_bone = arm.pose.bones.get(f"mixamorig:{side}Hand")
        if arm_bone is None or hand_bone is None:
            print(f"[fit] missing {side} arm bones, skipping sleeve retarget")
            continue

        shoulder = arm.matrix_world @ arm_bone.head
        wrist = arm.matrix_world @ hand_bone.head
        sh = np.array([shoulder.x, shoulder.y, shoulder.z], dtype=np.float64)

        reach = np.array([wrist.x, wrist.y, wrist.z]) - sh
        target_len = float(np.linalg.norm(reach))
        if target_len < 1e-4:
            continue
        body_dir = reach / target_len

        for obj in garment_objects:
            if obj.type != "MESH":
                continue

            matrix = np.array(obj.matrix_world, dtype=np.float64)
            linear = matrix[:3, :3]
            origin = matrix[:3, 3]
            count = len(obj.data.vertices)
            coords = np.empty(count * 3, dtype=np.float64)
            obj.data.vertices.foreach_get("co", coords)
            local = coords.reshape(count, 3)
            world = local @ linear.T + origin

            # Sleeve vertices: close to the arm bone axis and outboard of the
            # shoulder. This must be a *smooth* falloff, never a binary mask:
            # a hard edge rotates the inner ring fully and leaves its neighbours
            # untouched, which tears the sleeve away from the body panel.
            seg_a = sh
            seg_b = sh + body_dir * target_len * 1.35
            seg = seg_b - seg_a
            seg_len2 = float(seg @ seg) or 1e-9
            t = np.clip(((world - seg_a) @ seg) / seg_len2, 0.0, 1.0)
            closest = seg_a + t[:, None] * seg
            distance = np.linalg.norm(world - closest, axis=1)

            radius = target_len * 0.30
            radial = 1.0 - smoothstep(distance, radius * 0.55, radius)
            outboard = smoothstep(t, 0.015, 0.13)
            correction = radial * outboard
            if not (correction > 1e-4).any():
                continue

            side_points = world[t > 0.5]
            if not len(side_points):
                continue
            cuff_point = side_points[np.argmax(side_points[:, 0] * sign)]
            cuff_vec = cuff_point - sh
            sleeve_len = float(np.linalg.norm(cuff_vec))
            if sleeve_len < 1e-4:
                continue
            sleeve_dir = cuff_vec / sleeve_len

            axis = np.cross(sleeve_dir, body_dir)
            axis_len = float(np.linalg.norm(axis))
            if axis_len < 1e-6:
                axis = np.array([0.0, 0.0, 1.0])
            else:
                axis = axis / axis_len
            angle = float(np.arccos(np.clip(np.dot(sleeve_dir, body_dir), -1.0, 1.0)))

            rel = world - sh
            along = rel @ sleeve_dir
            weight = smoothstep(along, SMOOTH_T0, SMOOTH_T1) * correction

            theta = angle * weight
            cos_t = np.cos(theta)[:, None]
            sin_t = np.sin(theta)[:, None]
            cross_term = np.cross(np.broadcast_to(axis, rel.shape), rel)
            dot_term = (rel @ axis)[:, None]

            rotated = (
                rel * cos_t
                + cross_term * sin_t
                + axis[None, :] * (dot_term * (1.0 - cos_t))
            )
            moved = sh + rotated

            stretch = (target_len / sleeve_len) - 1.0
            along_new = (moved - sh) @ body_dir
            moved = moved + body_dir[None, :] * (along_new * stretch * weight)[:, None]

            world = np.where((weight > 0.0)[:, None], moved, world)

            obj.data.vertices.foreach_set(
                "co", ((world - origin) @ np.linalg.inv(linear).T).ravel()
            )
            obj.data.update()
            print(f"[fit] retargeted {side} sleeve: pivot {sleeve_len:.3f} -> "
                  f"{target_len:.3f} m, angle {np.degrees(angle):.1f} deg")


def close_front(garment_objects, body_objects, strength=0.55):
    """Pull the two front panels toward the centre so the jacket closes.

    The generated mesh keeps the open front from the reference photo, which
    exposes the chest. Compressing X only in the front region closes the gap
    while leaving the pockets and the back untouched.
    """
    g_lo, g_hi = world_bounds(garment_objects)
    center_y = (g_lo.y + g_hi.y) / 2
    half_depth = max((g_hi.y - g_lo.y) / 2, 1e-4)

    for obj in garment_objects:
        if obj.type != "MESH":
            continue
        matrix = np.array(obj.matrix_world, dtype=np.float64)
        linear = matrix[:3, :3]
        origin = matrix[:3, 3]
        count = len(obj.data.vertices)
        coords = np.empty(count * 3, dtype=np.float64)
        obj.data.vertices.foreach_get("co", coords)
        world = coords.reshape(count, 3) @ linear.T + origin

        # frontness: 1 at the chest surface, 0 at the centre line and behind
        frontness = smoothstep(-(world[:, 1] - center_y) / half_depth, 0.15, 0.95)
        if not (frontness > 1e-4).any():
            continue

        factor = 1.0 - strength * frontness
        world[:, 0] *= factor

        obj.data.vertices.foreach_set(
            "co", ((world - origin) @ np.linalg.inv(linear).T).ravel()
        )
        obj.data.update()

    bpy.context.view_layer.update()
    new_lo, new_hi = world_bounds(garment_objects)
    print(f"[fit] front closed: width {g_hi.x - g_lo.x:.3f} -> "
          f"{new_hi.x - new_lo.x:.3f} m")


def raise_shoulders(garment_objects, arm, radius=0.20):
    """Lift the sleeve caps so the fabric covers the deltoid.

    The reference garment has a low, rounded shoulder line. After scaling, its
    sleeve cap sits below the body's deltoid, leaving a bare shoulder. Vertices
    near the shoulder joint are blended upward until the cap clears the joint.
    """
    for side, sign in (("Left", 1.0), ("Right", -1.0)):
        arm_bone = arm.pose.bones.get(f"mixamorig:{side}Arm")
        if arm_bone is None:
            continue
        shoulder = arm.matrix_world @ arm_bone.head
        sh = np.array([shoulder.x, shoulder.y, shoulder.z], dtype=np.float64)

        # Deltoid top sits a little above the joint; clear it with a margin.
        target_top = shoulder.z + 0.075

        best_top = -1e9
        for obj in garment_objects:
            if obj.type != "MESH":
                continue
            matrix = np.array(obj.matrix_world, dtype=np.float64)
            linear = matrix[:3, :3]
            origin = matrix[:3, 3]
            coords = np.empty(len(obj.data.vertices) * 3, dtype=np.float64)
            obj.data.vertices.foreach_get("co", coords)
            world = coords.reshape(-1, 3) @ linear.T + origin
            near = (np.abs(world[:, 0] - sh[0]) < 0.075) & (np.abs(world[:, 1] - sh[1]) < 0.12)
            if near.any():
                best_top = max(best_top, float(world[near, 2].max()))

        delta = target_top - best_top
        print(f"[fit] {side} shoulder cap top {best_top:.3f}, deltoid target "
              f"{target_top:.3f}, lift {delta:+.3f} m")
        if delta <= 0.002:
            continue

        for obj in garment_objects:
            if obj.type != "MESH":
                continue
            matrix = np.array(obj.matrix_world, dtype=np.float64)
            linear = matrix[:3, :3]
            origin = matrix[:3, 3]
            coords = np.empty(len(obj.data.vertices) * 3, dtype=np.float64)
            obj.data.vertices.foreach_get("co", coords)
            world = coords.reshape(-1, 3) @ linear.T + origin

            # Horizontal distance from the shoulder joint: this is what decides
            # whether a vertex belongs to the sleeve cap.
            horizontal = np.linalg.norm(world[:, [0, 1]] - sh[[0, 1]], axis=1)
            weight = 1.0 - smoothstep(horizontal, radius * 0.30, radius)
            # Restrict to the sleeve: vertices outboard of the shoulder line and
            # close to it. Without this the chest and back panels get lifted too
            # and the jacket turns into wings.
            outboard = np.abs(world[:, 0]) >= abs(sh[0]) * 0.42
            near_joint = np.abs(world[:, 1] - sh[1]) < 0.09
            weight = weight * outboard * near_joint
            if not (weight > 1e-4).any():
                continue

            # Clamp rather than offset: raise the cap to at least the deltoid top,
            # so the fabric actually covers the joint instead of creeping up.
            shortfall = np.clip(target_top - world[:, 2], 0.0, None)
            world[:, 2] += shortfall * weight
            obj.data.vertices.foreach_set(
                "co", ((world - origin) @ np.linalg.inv(linear).T).ravel()
            )
            obj.data.update()
            obj.data.vertices.foreach_set(
                "co", ((world - origin) @ np.linalg.inv(linear).T).ravel()
            )
            obj.data.update()

    bpy.context.view_layer.update()

    for side, sign in (("Left", 1.0), ("Right", -1.0)):
        arm_bone = arm.pose.bones.get(f"mixamorig:{side}Arm")
        if arm_bone is None:
            continue
        shoulder = arm.matrix_world @ arm_bone.head
        sh = np.array([shoulder.x, shoulder.y, shoulder.z])
        top = -1e9
        for obj in garment_objects:
            if obj.type != "MESH":
                continue
            matrix = np.array(obj.matrix_world, dtype=np.float64)
            coords = np.empty(len(obj.data.vertices) * 3, dtype=np.float64)
            obj.data.vertices.foreach_get("co", coords)
            world = coords.reshape(-1, 3) @ matrix[:3, :3].T + matrix[:3, 3]
            near = (np.abs(world[:, 0] - sh[0]) < 0.06) & (np.abs(world[:, 1] - sh[1]) < 0.10)
            if near.any():
                top = max(top, float(world[near, 2].max()))
        print(f"[fit] {side} cap after lift: {top:.3f} (deltoid ~{shoulder.z + 0.075:.3f})")


def cover_shoulders(garment_objects, body_objects, arm, radius=0.22, offset=0.014):
    """Project only the shoulder caps onto the body surface.

    Lifting the cap vertically is not enough: the fabric must wrap the deltoid.
    A global shrinkwrap tears an open-front jacket, so this projects a bounded
    sphere around each shoulder joint and blends the result by distance.
    """
    body_mesh = next((o for o in body_objects if o.type == "MESH"), None)
    if body_mesh is None:
        print("[fit] no body mesh to project shoulders onto")
        return

    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = body_mesh.evaluated_get(depsgraph)
    body_data = evaluated.to_mesh()
    try:
        body_matrix = evaluated.matrix_world
        body_verts = [body_matrix @ v.co for v in body_data.vertices]
        body_polys = [list(p.vertices) for p in body_data.polygons]
    finally:
        evaluated.to_mesh_clear()

    tree = BVHTree.FromPolygons(body_verts, body_polys, all_triangles=False)

    for side, sign in (("Left", 1.0), ("Right", -1.0)):
        arm_bone = arm.pose.bones.get(f"mixamorig:{side}Arm")
        if arm_bone is None:
            continue
        shoulder = arm.matrix_world @ arm_bone.head
        sh = Vector((shoulder.x, shoulder.y, shoulder.z))

        for obj in garment_objects:
            if obj.type != "MESH":
                continue
            matrix = np.array(obj.matrix_world, dtype=np.float64)
            linear = matrix[:3, :3]
            origin = matrix[:3, 3]
            inverse = np.linalg.inv(linear).T

            coords = np.empty(len(obj.data.vertices) * 3, dtype=np.float64)
            obj.data.vertices.foreach_get("co", coords)
            world = coords.reshape(-1, 3) @ linear.T + origin

            moved = 0
            for index in range(len(world)):
                point = Vector(world[index])
                distance = (point - sh).length
                if distance > radius:
                    continue
                weight = 1.0 - smoothstep(np.array([distance]), radius * 0.30, radius)
                if weight[0] <= 1e-4:
                    continue

                location, normal, _, _ = tree.find_nearest(point)
                if location is None:
                    continue
                target = location + normal * offset
                world[index] += (np.array(target) - world[index]) * weight[0]
                moved += 1

            if moved:
                obj.data.vertices.foreach_set(
                    "co", ((world - origin) @ inverse).ravel()
                )
                obj.data.update()
                print(f"[fit] projected {moved} {side} shoulder vertices onto the body")

    bpy.context.view_layer.update()


def anchor_collar(garment_objects, arm):
    """Slide the garment up/down so its collar sits at the base of the neck."""
    neck_bone = arm.pose.bones.get("mixamorig:Neck")
    if neck_bone is None:
        return
    collar_z = (arm.matrix_world @ neck_bone.head).z
    target_top = collar_z + 0.02

    lo, hi = world_bounds(garment_objects)
    shift = target_top - hi.z
    if abs(shift) < 1e-5:
        return
    for obj in garment_objects:
        if obj.type != "MESH":
            continue
        obj.matrix_world = Matrix.Translation((0.0, 0.0, shift)) @ obj.matrix_world
        bpy.context.view_layer.update()
    print(f"[fit] collar anchored: moved {shift:+.3f} m to z {target_top:.3f}")


def weight_to_armature(garment_objects, arm, body_objects):
    """Bind the garment to the body rig with data-transfer weights."""
    body_mesh = next((o for o in body_objects if o.type == "MESH"), None)
    if body_mesh is None:
        raise RuntimeError("no body mesh to transfer weights from")

    for obj in garment_objects:
        if obj.type != "MESH":
            continue
        for modifier in list(obj.modifiers):
            obj.modifiers.remove(modifier)

        groups = {}
        for bone in arm.data.bones:
            if bone.name == "root":
                continue
            groups[bone.name] = obj.vertex_groups.new(name=bone.name)

        transfer = obj.modifiers.new("WeightTransfer", "DATA_TRANSFER")
        transfer.object = body_mesh
        transfer.use_vert_data = True
        transfer.data_types_verts = {"VGROUP_WEIGHTS"}
        transfer.vert_mapping = "POLYINTERP_NEAREST"
        transfer.layers_vgroup_select_src = "ALL"
        transfer.layers_vgroup_select_dst = "NAME"

        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=transfer.name)

        armature_mod = obj.modifiers.new("Armature", "ARMATURE")
        armature_mod.object = arm
        obj.parent = arm
        obj.matrix_parent_inverse = arm.matrix_world.inverted()


# --------------------------------------------------------------------------
# Render
# --------------------------------------------------------------------------


def setup_studio(height):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = "AgX"

    scene.world = bpy.data.worlds.new("FitWorld")
    scene.world.use_nodes = True
    background = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs[0].default_value = (0.062, 0.070, 0.082, 1.0)
    background.inputs[1].default_value = 0.6

    for name, energy, size, loc, rot in (
        ("Key", 330 * height, 1.6, (1.8, -2.4, 2.5), (54, 0, -36)),
        ("Fill", 130 * height, 2.4, (-2.1, -1.4, 1.6), (74, 0, 54)),
        ("Rim", 280 * height, 1.2, (0.2, 2.5, 2.3), (62, 0, 175)),
    ):
        light = bpy.data.lights.new(name, "AREA")
        light.energy = energy
        light.size = size
        obj = bpy.data.objects.new(name, light)
        obj.location = loc
        obj.rotation_euler = Euler([math.radians(a) for a in rot], "XYZ")
        bpy.context.collection.objects.link(obj)


def make_ortho_camera(ortho_scale):
    cam_data = bpy.data.cameras.new("FitCam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = ortho_scale
    cam_data.sensor_fit = "VERTICAL"
    cam = bpy.data.objects.new("FitCam", cam_data)
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    return cam


def aim(cam, position, target):
    cam.location = position
    cam.rotation_euler = (Vector(target) - Vector(position)).to_track_quat("-Z", "Y").to_euler()


def render_to(path, width, height, samples):
    scene = bpy.context.scene
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.cycles.samples = samples
    scene.render.use_border = False
    scene.render.use_crop_to_border = False
    scene.render.filepath = os.path.abspath(path)
    bpy.ops.render.render(write_still=True)
    print(f"[fit] wrote {path}")


def stitch(tiles, out):
    raw = []
    for tile in tiles:
        image = bpy.data.images.load(tile)
        w, h = image.size
        pixels = np.empty(w * h * 4, dtype=np.float32)
        image.pixels.foreach_get(pixels)
        raw.append(pixels.reshape(h, w, 4))

    target_h = max(r.shape[0] for r in raw)
    resized = []
    for array in raw:
        h = array.shape[0]
        if h != target_h:
            rows = (np.arange(target_h) * h // target_h).clip(0, h - 1)
            array = array[rows]
        resized.append(array)

    tile_w = max(a.shape[1] for a in resized)
    canvas = np.zeros((target_h, tile_w * len(resized), 4), dtype=np.float32)
    canvas[:, :, 3] = 1.0
    x = 0
    for array in resized:
        h, w = array.shape[0], array.shape[1]
        canvas[0:h, x:x + w] = array
        x += tile_w

    rgb = canvas[:, :, :3]
    background = np.median(rgb.reshape(-1, 3), axis=0)
    mask = np.abs(rgb - background).max(axis=2) > 0.03
    if mask.any():
        rows_with = np.where(mask.any(axis=1))[0]
        cols_with = np.where(mask.any(axis=0))[0]
        pad = 20
        canvas = canvas[
            max(0, rows_with[0] - pad):min(target_h, rows_with[-1] + pad),
            max(0, cols_with[0] - pad):min(canvas.shape[1], cols_with[-1] + pad),
        ]

    result = bpy.data.images.new("FitSheet", width=canvas.shape[1],
                                 height=canvas.shape[0], alpha=True)
    result.pixels.foreach_set(np.ascontiguousarray(canvas).ravel())
    result.filepath_raw = os.path.abspath(out)
    result.file_format = "PNG"
    result.save()
    print(f"[fit] sheet -> {out} ({canvas.shape[1]}x{canvas.shape[0]})")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--body", required=True)
    parser.add_argument("--garment", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--fit-scale", default="span")
    parser.add_argument("--samples", type=int, default=32)
    parser.add_argument("--no-weights", action="store_true")
    parser.add_argument(
        "--cover-shoulders",
        action="store_true",
        help="UNSAFE: projecting caps onto the body punches holes in the fabric. "
             "The mesh is missing the shoulder coverage to begin with.",
    )
    parser.add_argument(
        "--close-front",
        type=float,
        default=0.0,
        help="UNSAFE: compressing X tears the side seams. Use a closed-garment "
             "reference instead of closing an open jacket in geometry.",
    )
    parser.add_argument(
        "--no-retarget",
        action="store_true",
        help="Skip sleeve re-aim and collar anchoring.",
    )
    parser.add_argument(
        "--shrinkwrap",
        action="store_true",
        help="Snap the garment to the body. Only safe for closed garments; it tears "
             "open-front jackets because the panels collapse onto the chest.",
    )
    args = parser.parse_args(argv)

    clear_scene()
    body_objects = drop_stray_meshes(import_glb(args.body))
    arm = next((o for o in body_objects if o.type == "ARMATURE"), None)
    if arm is None:
        raise RuntimeError("body GLB has no armature")

    garment_objects = drop_stray_meshes(import_glb(args.garment), require_armature=False)
    print(f"[fit] garment meshes: {[o.name for o in garment_objects if o.type == 'MESH']}")

    reset_to_bind_pose(arm)

    manual = 1.0
    if args.fit_scale in ("auto", "span", "height"):
        scale_mode = args.fit_scale
    else:
        scale_mode = "manual"
        manual = float(args.fit_scale)
    fit_garment(body_objects, garment_objects, arm, scale_mode, manual)

    if not args.no_retarget:
        inflate_depth(garment_objects, body_objects)
        if args.close_front:
            close_front(garment_objects, body_objects, args.close_front)
        retarget_sleeves(garment_objects, arm)
        raise_shoulders(garment_objects, arm)
        if args.cover_shoulders:
            cover_shoulders(garment_objects, body_objects, arm)
        anchor_collar(garment_objects, arm)

    if not args.no_weights:
        if args.shrinkwrap:
            shrinkwrap_to_body(garment_objects, body_objects)
        try:
            weight_to_armature(garment_objects, arm, body_objects)
            print("[fit] weights transferred")
        except Exception as error:
            print(f"[fit] weight transfer failed: {error}")

    bpy.context.view_layer.update()
    lo, hi = world_bounds(body_objects + garment_objects)
    height = hi.z - lo.z
    center = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, (lo.z + hi.z) / 2))
    print(f"[fit] combined height {height:.3f} m")

    body_lo, body_hi = world_bounds(body_objects)
    g_lo, g_hi = world_bounds(garment_objects)
    print(f"[fit] body bounds      z {body_lo.z:.3f}..{body_hi.z:.3f} "
          f"x {body_lo.x:.3f}..{body_hi.x:.3f}")
    print(f"[fit] garment bounds   z {g_lo.z:.3f}..{g_hi.z:.3f} "
          f"x {g_lo.x:.3f}..{g_hi.x:.3f}")
    marks2 = rig_landmarks(arm)
    print(f"[fit] landmarks shoulder_z {marks2['shoulder_height']:.3f} "
          f"hip_z {marks2['hip_height']:.3f} top_z {marks2['top_height']:.3f}")

    setup_studio(height)
    cam = make_ortho_camera(height * 1.15)
    distance = height * 3.2

    views = [
        ("front", Vector((center.x, center.y - distance, center.z))),
        ("threequarter", Vector((center.x + distance * 0.62, center.y - distance * 0.78,
                                 center.z + height * 0.05))),
        ("side", Vector((center.x + distance, center.y, center.z))),
        ("back", Vector((center.x, center.y + distance, center.z))),
        ("closeup", Vector((center.x + distance * 0.35, center.y - distance * 0.94,
                            center.z + height * 0.30))),
    ]

    tiles = []
    for label, position in views:
        aim(cam, position, center)
        if label == "closeup":
            cam.data.ortho_scale = height * 0.62
            aim(cam, Vector((center.x + distance * 0.30, center.y - distance * 0.95,
                             center.z + height * 0.55)),
                Vector((center.x, center.y, center.z + height * 0.28)))
        else:
            cam.data.ortho_scale = height * 1.15
        tile = f"{os.path.splitext(args.out)[0]}_{label}.png"
        render_to(tile, 470, 800, args.samples)
        tiles.append(tile)

    stitch(tiles, args.out)


if __name__ == "__main__":
    main()
