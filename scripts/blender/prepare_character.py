"""Prepare an image-to-3D character GLB for the game.

Imports the raw Meshy GLB, reports the rig, renders orientation previews,
bakes the missing Idle and Jump clips, shrinks oversized textures, and exports
a game-ready GLB.

Run:
  blender --background --python scripts/blender/prepare_character.py -- \
      --in scripts/raw-assets/model-3d/man.glb \
      --out public/models/character.glb \
      --preview docs/character-orientation.png \
      --max-texture 1024
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bpy
from mathutils import Euler, Quaternion, Vector


# --------------------------------------------------------------------------
# Import
# --------------------------------------------------------------------------


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_glb(path):
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))


def find_armature():
    for obj in bpy.data.objects:
        if obj.type == "ARMATURE":
            return obj
    raise RuntimeError("no armature in the imported GLB")


def find_meshes():
    """Keep only the skinned character mesh; Meshy ships stray helper spheres."""
    skinned = []
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        has_armature = any(m.type == "ARMATURE" for m in obj.modifiers)
        if has_armature:
            skinned.append(obj)
        else:
            print(f"[prep] removed non-skinned mesh {obj.name}")
            bpy.data.objects.remove(obj, do_unlink=True)
    return skinned


def report(arm, meshes):
    bones = [b.name for b in arm.data.bones]
    print(f"[prep] armature: {arm.name}  bones: {len(bones)}")
    print(f"[prep] meshes: {[m.name for m in meshes]}")
    total_tris = 0
    for mesh in meshes:
        total_tris += sum(len(p.vertices) - 2 for p in mesh.data.polygons)
    print(f"[prep] triangles: {total_tris}")
    print(f"[prep] actions: {[a.name for a in bpy.data.actions]}")
    roots = [n for n in arm.data.bones if n.parent is None]
    print(f"[prep] root bones: {[b.name for b in roots]}")


def bounds(meshes):
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for mesh in meshes:
        for corner in mesh.bound_box:
            world = mesh.matrix_world @ Vector(corner)
            for i in range(3):
                lo[i] = min(lo[i], world[i])
                hi[i] = max(hi[i], world[i])
    return lo, hi


# --------------------------------------------------------------------------
# Orientation preview
# --------------------------------------------------------------------------


def setup_studio(lo, hi):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 40
    scene.cycles.use_denoising = True
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "AgX"

    scene.world = bpy.data.worlds.new("PrepWorld")
    scene.world.use_nodes = True
    bg = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.06, 0.07, 0.09, 1.0)
    bg.inputs[1].default_value = 0.42

    floor_mat = bpy.data.materials.new("FloorMat")
    floor_mat.use_nodes = True
    bsdf = next(n for n in floor_mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.14, 0.16, 0.19, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.95
    mesh = bpy.data.meshes.new("Floor")
    mesh.from_pydata([(-4, -4, 0), (4, -4, 0), (4, 4, 0), (-4, 4, 0)], [], [(0, 1, 2, 3)])
    mesh.materials.append(floor_mat)
    floor = bpy.data.objects.new("Floor", mesh)
    bpy.context.collection.objects.link(floor)

    for name, energy, size, loc, rot in (
        ("Key", 300, 2.0, (2.2, 2.8, 3.0), (48, 0, 145)),
        ("Fill", 110, 2.6, (-2.2, 2.0, 1.7), (70, 0, -135)),
        ("Rim", 170, 1.6, (0.3, -2.4, 2.4), (64, 0, 8)),
    ):
        light = bpy.data.lights.new(name, "AREA")
        light.energy = energy
        light.size = size
        obj = bpy.data.objects.new(name, light)
        obj.location = loc
        obj.rotation_euler = Euler([math.radians(a) for a in rot], "XYZ")
        bpy.context.collection.objects.link(obj)


def render_views(path, lo, hi):
    """Render four cardinal views so we can read which way the model faces."""
    scene = bpy.context.scene
    center = (lo + hi) / 2
    height = hi.z - lo.z
    distance = height * 1.85

    cam_data = bpy.data.cameras.new("PrepCam")
    cam_data.lens = 55
    cam = bpy.data.objects.new("PrepCam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    views = [
        ("front_+Y", Vector((0, distance, center.z))),
        ("right_+X", Vector((distance, 0, center.z))),
        ("back_-Y", Vector((0, -distance, center.z))),
        ("left_-X", Vector((-distance, 0, center.z))),
    ]

    tiles = []
    for label, position in views:
        cam.location = position
        cam.rotation_euler = (center - position).to_track_quat("-Z", "Y").to_euler()
        tile = f"{os.path.splitext(path)[0]}_{label}.png"
        scene.render.resolution_x = 420
        scene.render.resolution_y = 700
        scene.render.filepath = os.path.abspath(tile)
        bpy.ops.render.render(write_still=True)
        tiles.append(tile)
        print(f"[prep] view {label} -> {tile}")
    return tiles


def stitch(tiles, out):
    """Compose the four views side by side using Blender's compositor-free path."""
    try:
        images = [bpy.data.images.load(t) for t in tiles]
    except Exception as error:  # pragma: no cover - diagnostics only
        print(f"[prep] stitch skipped: {error}")
        return
    width = sum(i.size[0] for i in images)
    height = max(i.size[1] for i in images)
    result = bpy.data.images.new("OrientationSheet", width=width, height=height)
    buffer = [0.0] * (width * height * 4)
    x_offset = 0
    for image in images:
        px = list(image.pixels)
        w, h = image.size
        for y in range(h):
            src = y * w * 4
            dst = (y * width + x_offset) * 4
            buffer[dst:dst + w * 4] = px[src:src + w * 4]
        x_offset += w
    result.pixels = buffer
    result.filepath_raw = os.path.abspath(out)
    result.file_format = "PNG"
    result.save()
    print(f"[prep] orientation sheet -> {out}")


# --------------------------------------------------------------------------
# Missing clips: Idle and Jump
# --------------------------------------------------------------------------

MIXAMO_BONE_MAP = {
    "hips": "mixamorig:Hips",
    "spine": "mixamorig:Spine",
    "spine1": "mixamorig:Spine1",
    "spine2": "mixamorig:Spine2",
    "neck": "mixamorig:Neck",
    "head": "mixamorig:Head",
    "l_shoulder": "mixamorig:LeftShoulder",
    "l_arm": "mixamorig:LeftArm",
    "l_forearm": "mixamorig:LeftForeArm",
    "l_hand": "mixamorig:LeftHand",
    "r_shoulder": "mixamorig:RightShoulder",
    "r_arm": "mixamorig:RightArm",
    "r_forearm": "mixamorig:RightForeArm",
    "r_hand": "mixamorig:RightHand",
    "l_upleg": "mixamorig:LeftUpLeg",
    "l_leg": "mixamorig:LeftLeg",
    "l_foot": "mixamorig:LeftFoot",
    "r_upleg": "mixamorig:RightUpLeg",
    "r_leg": "mixamorig:RightLeg",
    "r_foot": "mixamorig:RightFoot",
}


def bone_lookup(arm):
    names = {b.name for b in arm.data.bones}
    return {key: name for key, name in MIXAMO_BONE_MAP.items() if name in names}


def reset_pose(arm):
    for bone in arm.pose.bones:
        bone.rotation_mode = "QUATERNION"
        bone.rotation_quaternion = Quaternion((1, 0, 0, 0))
        bone.location = Vector((0, 0, 0))


def action_fcurves(action):
    legacy = getattr(action, "fcurves", None)
    if legacy is not None:
        return list(legacy)
    curves = []
    for layer in getattr(action, "layers", []):
        for strip in getattr(layer, "strips", []):
            for bag in getattr(strip, "channelbags", []) or []:
                curves.extend(getattr(bag, "fcurves", []))
    return curves


def make_action(arm, name, keys, loc_keys=None, fps=24):
    """keys: {frame: {bone_key: (rx, ry, rz) degrees}} in the Mixamo bone map."""
    lookup = bone_lookup(arm)
    reset_pose(arm)
    existing = bpy.data.actions.get(name)
    if existing:
        bpy.data.actions.remove(existing)
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    if arm.animation_data is None:
        arm.animation_data_create()
    arm.animation_data.action = action

    for frame, pose in keys.items():
        for key, angles in pose.items():
            bone = lookup.get(key)
            if not bone:
                continue
            pb = arm.pose.bones[bone]
            pb.rotation_mode = "QUATERNION"
            euler = Euler([math.radians(a) for a in angles], "XYZ")
            pb.rotation_quaternion = euler.to_quaternion()
            pb.keyframe_insert("rotation_quaternion", frame=frame)
    for frame, pose in (loc_keys or {}).items():
        for key, offset in pose.items():
            bone = lookup.get(key)
            if not bone:
                continue
            pb = arm.pose.bones[bone]
            pb.location = Vector(offset)
            pb.keyframe_insert("location", frame=frame)

    for fcurve in action_fcurves(action):
        for kp in fcurve.keyframe_points:
            kp.interpolation = "BEZIER"

    reset_pose(arm)
    arm.animation_data.action = None
    print(f"[prep] baked action {name}: {len(action_fcurves(action))} curves")
    return action


def bake_missing_clips(arm):
    """Bake Idle and Jump.

    Mixamo bone axes were measured on this rig:
      thigh  +X swings the leg forward, -X backward
      shin   -X bends the knee, +X hyper-extends it
      arm    +X swings the arm forward, -X backward
      forearm -X bends the elbow
    """
    idle = {}
    for frame, breath in ((1, 0.0), (48, 1.0), (96, 0.0)):
        idle[frame] = {
            "spine": (1.2 * breath, 0, 0),
            "spine2": (0.8 * breath, 0, 0),
            "neck": (-0.8 * breath, 0, 0),
            "head": (-1.0 * breath, 0, 0),
            "l_arm": (2 + 1.4 * breath, 0, 0),
            "r_arm": (2 + 1.4 * breath, 0, 0),
            "l_forearm": (-8 - 2.0 * breath, 0, 0),
            "r_forearm": (-8 - 2.0 * breath, 0, 0),
            "l_upleg": (1, 0, 0),
            "r_upleg": (1, 0, 0),
        }
    idle_loc = {1: {"hips": (0, 0, 0)}, 48: {"hips": (0, -0.008, 0)}, 96: {"hips": (0, 0, 0)}}
    make_action(arm, "Idle", idle, idle_loc)

    # Jump: crouch -> launch -> tuck -> land. Hips local Y is world up on Mixamo.
    # Arm +X swings forward; keep it modest so the arms do not cross the body.
    jump = {
        1: {"l_upleg": (26, 0, 0), "r_upleg": (26, 0, 0),
            "l_leg": (-48, 0, 0), "r_leg": (-48, 0, 0),
            "l_arm": (-30, 0, 0), "r_arm": (-30, 0, 0),
            "l_forearm": (-28, 0, 0), "r_forearm": (-28, 0, 0),
            "spine": (12, 0, 0), "neck": (-8, 0, 0)},
        9: {"l_upleg": (2, 0, 0), "r_upleg": (2, 0, 0),
            "l_leg": (-6, 0, 0), "r_leg": (-6, 0, 0),
            "l_arm": (34, 0, 0), "r_arm": (34, 0, 0),
            "l_forearm": (-16, 0, 0), "r_forearm": (-16, 0, 0),
            "spine": (-2, 0, 0), "neck": (2, 0, 0)},
        20: {"l_upleg": (32, 0, 0), "r_upleg": (16, 0, 0),
             "l_leg": (-60, 0, 0), "r_leg": (-36, 0, 0),
             "l_arm": (18, 0, 0), "r_arm": (18, 0, 0),
             "l_forearm": (-38, 0, 0), "r_forearm": (-38, 0, 0),
             "spine": (8, 0, 0), "neck": (-4, 0, 0)},
        30: {"l_upleg": (22, 0, 0), "r_upleg": (20, 0, 0),
             "l_leg": (-42, 0, 0), "r_leg": (-38, 0, 0),
             "l_arm": (8, 0, 0), "r_arm": (8, 0, 0),
             "l_forearm": (-26, 0, 0), "r_forearm": (-26, 0, 0),
             "spine": (10, 0, 0), "neck": (-6, 0, 0)},
    }
    jump_loc = {1: {"hips": (0, -0.14, 0)}, 9: {"hips": (0, 0.12, 0)},
                20: {"hips": (0, 0.06, 0)}, 30: {"hips": (0, -0.10, 0)}}
    make_action(arm, "Jump", jump, jump_loc)


def rename_clips():
    """Game code looks for Idle/Walk/Run; map the imported names onto them."""
    mapping = {"Walking": "Walk", "Running": "Run"}
    for old, new in mapping.items():
        action = bpy.data.actions.get(old)
        if action and not bpy.data.actions.get(new):
            action.name = new
            print(f"[prep] renamed action {old} -> {new}")


def keep_clips(keep):
    for action in list(bpy.data.actions):
        base = action.name.split(".")[0]
        if base not in keep:
            print(f"[prep] dropped action {action.name}")
            action.use_fake_user = False
            bpy.data.actions.remove(action)


# --------------------------------------------------------------------------
# Textures
# --------------------------------------------------------------------------


def shrink_textures(max_size):
    """Downscale packed images with numpy and repack, so no temp files are needed."""
    import numpy as np

    for image in bpy.data.images:
        if image.type != "IMAGE" or image.users == 0:
            continue
        width, height = image.size
        if width <= 0 or height <= 0 or max(width, height) <= max_size:
            continue
        try:
            pixels = np.empty(width * height * 4, dtype=np.float32)
            image.pixels.foreach_get(pixels)
            pixels = pixels.reshape(height, width, 4)

            scale = max_size / max(width, height)
            new_w = max(1, int(width * scale))
            new_h = max(1, int(height * scale))

            # Area average: reshape into blocks and average each block.
            block_y = height // new_h
            block_x = width // new_w
            if block_y < 1 or block_x < 1:
                continue
            trimmed = pixels[: new_h * block_y, : new_w * block_x]
            reduced = trimmed.reshape(new_h, block_y, new_w, block_x, 4).mean(axis=(1, 3))

            resized = bpy.data.images.new(
                f"{image.name}_scaled", width=new_w, height=new_h, alpha=True
            )
            resized.pixels.foreach_set(reduced.astype(np.float32).ravel())
            resized.pack()
            resized.name = image.name

            image.user_remap(resized)
            old_name = image.name
            bpy.data.images.remove(image)
            resized.name = old_name
            print(f"[prep] resized {old_name}: {width}x{height} -> {new_w}x{new_h}")
        except Exception as error:
            print(f"[prep] could not resize image: {error}")


# --------------------------------------------------------------------------
# Export
# --------------------------------------------------------------------------


def export_glb(path, temp_dir=None):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    if temp_dir:
        os.makedirs(temp_dir, exist_ok=True)
        os.environ["TMP"] = temp_dir
        os.environ["TEMP"] = temp_dir
        import tempfile

        tempfile.tempdir = temp_dir
    wanted = {
        "filepath": path,
        "export_format": "GLB",
        "export_apply": False,
        "export_animations": True,
        "export_animation_mode": "ACTIONS",
        "export_force_sampling": True,
        "export_bake_animation": True,
        "export_skins": True,
        "export_yup": True,
        "export_texcoords": True,
        "export_normals": True,
        "export_materials": "EXPORT",
        "export_cameras": False,
        "export_lights": False,
        "export_nla_strips": False,
        "export_optimize_animation_size": True,
        "export_anim_single_armature": True,
        "export_image_format": "AUTO",
        "use_selection": False,
        "use_visible": False,
    }
    props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    bpy.ops.export_scene.gltf(**{k: v for k, v in wanted.items() if k in props})


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--in", dest="source", required=True)
    parser.add_argument("--out", dest="target", default="public/models/character.glb")
    parser.add_argument("--preview", default="")
    parser.add_argument("--max-texture", type=int, default=1024)
    parser.add_argument("--skip-clips", action="store_true")
    args = parser.parse_args(argv)

    clear_scene()
    bpy.context.scene.render.fps = 24
    import_glb(args.source)

    arm = find_armature()
    meshes = find_meshes()
    report(arm, meshes)
    lo, hi = bounds(meshes)
    print(f"[prep] bounds min [{lo.x:.3f}, {lo.y:.3f}, {lo.z:.3f}] "
          f"max [{hi.x:.3f}, {hi.y:.3f}, {hi.z:.3f}]")
    print(f"[prep] height {hi.z - lo.z:.3f} m, width {hi.x - lo.x:.3f} m, "
          f"depth {hi.y - lo.y:.3f} m")

    if args.preview:
        setup_studio(lo, hi)
        tiles = render_views(args.preview, lo, hi)
        for obj in list(bpy.data.objects):
            if obj.type in {"LIGHT", "CAMERA"} or obj.name in {"Floor"}:
                bpy.data.objects.remove(obj, do_unlink=True)
        stitch(tiles, args.preview)

    if not args.skip_clips:
        bake_missing_clips(arm)
        rename_clips()
        keep_clips({"Idle", "Walk", "Run", "Jump", "Dead"})

    shrink_textures(args.max_texture)
    temp_dir = os.path.join(os.path.dirname(os.path.abspath(args.target)), "..", "..", ".tmp-blender")
    export_glb(args.target, temp_dir)
    print(f"[prep] wrote {args.target} ({os.path.getsize(args.target) / 1024 / 1024:.2f} MB)")


if __name__ == "__main__":
    main()
