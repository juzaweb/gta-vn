"""Generate the GTA-VN modular character as a rigged GLB.

Run headless:
  blender --background --python scripts/blender/build_character.py -- \
      --out public/models/character.glb --preview docs/character-preview.png

Output: one armature, one skinned body, modular garment meshes named
`OUT_<Slot>_<Variant>`, and four baked animation clips (Idle, Walk, Run, Jump).

The character faces +Y in Blender, so the glTF Y-up conversion turns that into
-Z in three.js, which is the forward axis used by shared/math.ts.
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bpy
from mathutils import Euler, Vector


# --------------------------------------------------------------------------
# Rig (Blender space: Z up, character faces +Y, feet at z=0, height 1.82 m)
# --------------------------------------------------------------------------

BONES = [
    ("root", (0.0, 0.0, 0.0), (0.0, 0.0, 0.12), None, False),
    ("hips", (0.0, 0.0, 0.91), (0.0, 0.0, 1.00), "root", False),
    ("spine_01", (0.0, 0.0, 1.00), (0.0, 0.0, 1.13), "hips", True),
    ("spine_02", (0.0, 0.0, 1.13), (0.0, 0.0, 1.29), "spine_01", True),
    ("chest", (0.0, 0.0, 1.29), (0.0, 0.0, 1.45), "spine_02", True),
    ("neck", (0.0, 0.0, 1.45), (0.0, 0.0, 1.572), "chest", True),
    ("head", (0.0, 0.0, 1.572), (0.0, 0.0, 1.80), "neck", True),
    ("L_clavicle", (0.035, 0.0, 1.425), (0.165, 0.0, 1.422), "chest", False),
    ("L_arm_upper", (0.196, 0.0, 1.415), (0.222, 0.0, 1.115), "L_clavicle", False),
    ("L_arm_lower", (0.222, 0.0, 1.115), (0.232, 0.014, 0.855), "L_arm_upper", True),
    ("L_hand", (0.232, 0.014, 0.855), (0.236, 0.016, 0.735), "L_arm_lower", True),
    ("R_clavicle", (-0.035, 0.0, 1.425), (-0.165, 0.0, 1.422), "chest", False),
    ("R_arm_upper", (-0.196, 0.0, 1.415), (-0.222, 0.0, 1.115), "R_clavicle", False),
    ("R_arm_lower", (-0.222, 0.0, 1.115), (-0.232, 0.014, 0.855), "R_arm_upper", True),
    ("R_hand", (-0.232, 0.014, 0.855), (-0.236, 0.016, 0.735), "R_arm_lower", True),
    ("L_leg_upper", (0.092, 0.0, 0.91), (0.098, 0.006, 0.495), "hips", False),
    ("L_leg_lower", (0.098, 0.006, 0.495), (0.102, 0.006, 0.085), "L_leg_upper", True),
    ("L_foot", (0.102, 0.006, 0.085), (0.102, 0.155, 0.020), "L_leg_lower", True),
    ("R_leg_upper", (-0.092, 0.0, 0.91), (-0.098, 0.006, 0.495), "hips", False),
    ("R_leg_lower", (-0.098, 0.006, 0.495), (-0.102, 0.006, 0.085), "R_leg_upper", True),
    ("R_foot", (-0.102, 0.006, 0.085), (-0.102, 0.155, 0.020), "R_leg_lower", True),
    ("weapon_R", (-0.236, 0.022, 0.790), (-0.236, 0.140, 0.790), "R_hand", False),
]

DEFORM_BONES = [b[0] for b in BONES if b[0] != "root"]

HEAD_CENTER = Vector((0.0, 0.004, 1.695))
HEAD_RADII = Vector((0.080, 0.097, 0.118))

SHOULDER = Vector((0.196, 0.0, 1.415))
ELBOW = Vector((0.222, 0.0, 1.115))
WRIST = Vector((0.232, 0.014, 0.855))
HIP = Vector((0.092, 0.0, 0.91))
KNEE = Vector((0.098, 0.006, 0.495))
ANKLE = Vector((0.102, 0.006, 0.085))

TORSO_RINGS = [
    (0.84, 0.142, 0.100),
    (0.90, 0.154, 0.108),
    (0.96, 0.150, 0.105),
    (1.03, 0.142, 0.098),
    (1.10, 0.140, 0.097),
    (1.18, 0.152, 0.104),
    (1.26, 0.168, 0.114),
    (1.32, 0.182, 0.120),
    (1.38, 0.196, 0.124),
    (1.43, 0.204, 0.120),
    (1.47, 0.192, 0.108),
    (1.50, 0.150, 0.092),
]

SHIRT_COLORS = ["#c8462d", "#2f6f8f", "#e0b23a", "#3f8f63", "#8a4fd9", "#6f7b87"]
PANTS_COLORS = ["#2b303a", "#3a3f4a", "#40382f", "#24303a", "#463f52"]
SHOES_COLORS = ["#191c22", "#3b2a20", "#d8d4c8", "#4a2f2f"]
HAIR_COLORS = ["#241b16", "#3c2a1c", "#101010", "#6b4a2a", "#8d6b3f", "#d9cbb0"]
HAT_COLORS = ["#1b325f", "#8a1f1f", "#202020", "#3f5a2a"]
VEST_COLORS = ["#2a3138", "#4a3a22"]

SLOTS = ["Shirt", "Pants", "Shoes", "Hair", "Hat", "Vest"]


# --------------------------------------------------------------------------
# Geometry helpers
# --------------------------------------------------------------------------


def ellipse(center, rx, ry, n, u=Vector((1, 0, 0)), v=Vector((0, 1, 0))):
    c = Vector(center)
    tau = 2 * math.pi
    return [c + u * (math.cos(tau * i / n) * rx) + v * (math.sin(tau * i / n) * ry)
            for i in range(n)]


def torso_ring(z, rx, ry, n=20):
    return ellipse((0.0, 0.0, z), rx, ry, n)


def path_rings(stations, n=12):
    """stations: [(point, rx, ry)]. Rings sit perpendicular to the path."""
    rings = []
    pts = [Vector(s[0]) for s in stations]
    for i, (point, rx, ry) in enumerate(stations):
        if len(pts) == 1:
            direction = Vector((0, 0, -1))
        elif i == 0:
            direction = pts[1] - pts[0]
        elif i == len(pts) - 1:
            direction = pts[-1] - pts[-2]
        else:
            direction = pts[i + 1] - pts[i - 1]
        direction.normalize()
        u = direction.cross(Vector((0, 1, 0)))
        if u.length < 1e-5:
            u = direction.cross(Vector((1, 0, 0)))
        u.normalize()
        v = u.cross(direction).normalized()
        rings.append(ellipse(point, rx, ry, n, u, v))
    return rings


class MeshBuilder:
    def __init__(self):
        self.verts = []
        self.faces = []
        self.mat_index = []
        self.candidates = []

    def add(self, verts, faces, mat, candidates):
        base = len(self.verts)
        self.verts.extend(Vector(v) for v in verts)
        for face in faces:
            self.faces.append(tuple(base + i for i in face))
            self.mat_index.append(mat)
        self.candidates.extend([list(candidates) for _ in verts])

    def add_loft(self, rings, mat, candidates, cap_start=True, cap_end=True):
        n = len(rings[0])
        verts = [p for ring in rings for p in ring]
        faces = []
        for i in range(len(rings) - 1):
            a = i * n
            b = (i + 1) * n
            for j in range(n):
                k = (j + 1) % n
                faces.append((a + j, a + k, b + k, b + j))
        if cap_start:
            faces.append(tuple(range(n - 1, -1, -1)))
        if cap_end:
            base = (len(rings) - 1) * n
            faces.append(tuple(range(base, base + n)))
        self.add(verts, faces, mat, candidates)

    def add_ellipsoid(self, center, radii, mat, candidates, seg=16, ring=10):
        c = Vector(center)
        rx, ry, rz = radii
        rings = []
        for r in range(1, ring):
            phi = -math.pi / 2 + math.pi * r / ring
            scale = math.cos(phi)
            rings.append(ellipse((c.x, c.y, c.z + rz * math.sin(phi)),
                                 rx * scale, ry * scale, seg))
        verts = [p for rr in rings for p in rr]
        top = len(verts)
        verts.append(Vector((c.x, c.y, c.z + rz)))
        bottom = len(verts)
        verts.append(Vector((c.x, c.y, c.z - rz)))
        faces = []
        for i in range(len(rings) - 1):
            a = i * seg
            b = (i + 1) * seg
            for j in range(seg):
                k = (j + 1) % seg
                faces.append((a + j, a + k, b + k, b + j))
        for j in range(seg):
            k = (j + 1) % seg
            faces.append((bottom, k, j))
            base = (len(rings) - 1) * seg
            faces.append((top, base + j, base + k))
        self.add(verts, faces, mat, candidates)

    def add_box(self, center, size, mat, candidates):
        cx, cy, cz = center
        sx, sy, sz = (s / 2 for s in size)
        verts = [
            (cx - sx, cy - sy, cz - sz), (cx + sx, cy - sy, cz - sz),
            (cx + sx, cy + sy, cz - sz), (cx - sx, cy + sy, cz - sz),
            (cx - sx, cy - sy, cz + sz), (cx + sx, cy - sy, cz + sz),
            (cx + sx, cy + sy, cz + sz), (cx - sx, cy + sy, cz + sz),
        ]
        faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
                 (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        self.add(verts, faces, mat, candidates)


def head_surface(phi, theta, scale=1.0):
    """Point on the head ellipsoid; phi=0 is the nose line, +pi/2 the crown."""
    cos_phi = math.cos(phi)
    return Vector((
        HEAD_CENTER.x + HEAD_RADII.x * scale * cos_phi * math.cos(theta),
        HEAD_CENTER.y + HEAD_RADII.y * scale * cos_phi * math.sin(theta),
        HEAD_CENTER.z + HEAD_RADII.z * scale * math.sin(phi),
    ))


def add_skull_shell(builder, mat, candidates, phi_at, outer=1.06, inner=1.005,
                    seg=20, rows=6, wrap_down=None):
    """Shell that hugs the skull from a hairline down-turned at the back.

    phi_at(theta) gives the lower boundary, outer/inner are radial scale factors.
    wrap_down optionally continues the shell down the back of the neck.
    """
    thetas = [2 * math.pi * i / seg for i in range(seg)]
    layers = []
    for scale in (outer, inner):
        rows_pts = []
        for r in range(rows + 1):
            row = []
            for theta in thetas:
                phi0 = phi_at(theta)
                phi = phi0 + (math.pi / 2 - phi0) * (r / rows)
                row.append(head_surface(phi, theta, scale))
            rows_pts.append(row)
        layers.append(rows_pts)

    outer_pts, inner_pts = layers
    n = seg
    verts = []
    for row in outer_pts:
        verts.extend(row)
    if wrap_down is not None:
        for depth_scale, dz in wrap_down:
            row = []
            for theta in thetas:
                phi0 = phi_at(theta)
                base = head_surface(phi0, theta, depth_scale)
                row.append(Vector((base.x, base.y - 0.012, base.z - dz)))
            verts.extend(row)
            outer_pts = outer_pts + [row]
    inner_base = len(verts)
    for row in inner_pts:
        verts.extend(row)

    rows_total = len(outer_pts)
    faces = []
    for i in range(rows_total - 1):
        a = i * n
        b = (i + 1) * n
        for j in range(n):
            k = (j + 1) % n
            faces.append((a + j, a + k, b + k, b + j))
    for i in range(rows_total - 1):
        a = inner_base + i * n
        b = inner_base + (i + 1) * n
        for j in range(n):
            k = (j + 1) % n
            faces.append((a + k, a + j, b + j, b + k))
    # rim along the hairline and along the crown edge
    last_outer = (rows_total - 1) * n
    for j in range(n):
        k = (j + 1) % n
        faces.append((j, inner_base + j, inner_base + k, k))
        faces.append((last_outer + k, inner_base + rows_total * n - n + k,
                      inner_base + rows_total * n - n + j, last_outer + j))
    builder.add(verts, faces, mat, candidates)


# --------------------------------------------------------------------------
# Materials
# --------------------------------------------------------------------------


def hex_to_rgb(value):
    value = value.lstrip("#")
    return tuple(int(value[i:i + 2], 16) / 255.0 for i in (0, 2, 4))


def material(name, color, roughness=0.72, metallic=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    rgb = hex_to_rgb(color)
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    mat.diffuse_color = (*rgb, 1.0)
    mat.roughness = roughness
    mat.metallic = metallic
    return mat


def tint_material(mat, color, name):
    clone = mat.copy()
    clone.name = name
    bsdf = next(n for n in clone.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    rgb = hex_to_rgb(color)
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    clone.diffuse_color = (*rgb, 1.0)
    return clone


# --------------------------------------------------------------------------
# Armature + skinning
# --------------------------------------------------------------------------


def build_armature():
    arm_data = bpy.data.armatures.new("ARM_Character")
    arm = bpy.data.objects.new("ARM_Character", arm_data)
    bpy.context.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    for name, head, tail, parent, connected in BONES:
        bone = arm_data.edit_bones.new(name)
        bone.head = Vector(head)
        bone.tail = Vector(tail)
        bone.roll = 0.0
        if parent:
            bone.parent = arm_data.edit_bones[parent]
            bone.use_connect = connected
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm


def point_segment_distance(p, a, b):
    ab = b - a
    denom = ab.length_squared
    if denom < 1e-9:
        return (p - a).length
    t = max(0.0, min(1.0, (p - a).dot(ab) / denom))
    return (p - (a + ab * t)).length


def skin_object(obj, builder, arm, segments):
    groups = {name: obj.vertex_groups.new(name=name) for name in DEFORM_BONES}
    for i, candidates in enumerate(builder.candidates):
        p = builder.verts[i]
        weights = []
        for bone in candidates:
            head, tail = segments[bone]
            d = point_segment_distance(p, head, tail)
            weights.append((bone, 1.0 / max(d, 0.012) ** 3.0))
        weights.sort(key=lambda item: -item[1])
        weights = weights[:4]
        total = sum(w for _, w in weights) or 1.0
        for bone, w in weights:
            groups[bone].add([i], w / total, "REPLACE")

    modifier = obj.modifiers.new("Armature", "ARMATURE")
    modifier.object = arm
    obj.parent = arm


def make_object(name, builder, mats, arm, segments, smooth=True):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(v) for v in builder.verts], [], builder.faces)
    for mat in mats:
        mesh.materials.append(mat)
    mesh.validate(verbose=False)
    for poly, index in zip(mesh.polygons, builder.mat_index):
        poly.material_index = index
        poly.use_smooth = smooth
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    skin_object(obj, builder, arm, segments)
    return obj


# --------------------------------------------------------------------------
# Body
# --------------------------------------------------------------------------


def body_builder():
    m = MeshBuilder()
    m.add_loft([torso_ring(z, rx, ry) for z, rx, ry in TORSO_RINGS], 0,
               ["hips", "spine_01", "spine_02", "chest"])

    m.add_loft(path_rings([
        ((0.0, 0.0, 1.44), 0.062, 0.060),
        ((0.0, 0.002, 1.52), 0.055, 0.054),
        ((0.0, 0.006, 1.60), 0.050, 0.050),
    ], n=14), 0, ["neck", "chest", "head"], cap_start=False, cap_end=False)

    m.add_ellipsoid(HEAD_CENTER, HEAD_RADII, 0, ["head"], seg=22, ring=14)

    # jaw + chin taper
    m.add_loft([
        ellipse((0.0, 0.012, 1.640), 0.058, 0.070, 14),
        ellipse((0.0, 0.020, 1.600), 0.044, 0.055, 14),
        ellipse((0.0, 0.026, 1.578), 0.026, 0.034, 14),
    ], 0, ["head"], cap_start=False)

    m.add_loft([
        ellipse((0.0, 0.088, 1.706), 0.016, 0.014, 10),
        ellipse((0.0, 0.104, 1.692), 0.013, 0.012, 10),
        ellipse((0.0, 0.100, 1.678), 0.017, 0.010, 10),
    ], 0, ["head"])

    for side in (-1, 1):
        m.add_ellipsoid((side * 0.081, 0.004, 1.703), (0.013, 0.022, 0.030), 0,
                        ["head"], seg=8, ring=6)
        m.add_ellipsoid((side * 0.031, 0.086, 1.726), (0.013, 0.009, 0.011), 1,
                        ["head"], seg=10, ring=6)
        m.add_box((side * 0.033, 0.090, 1.750), (0.030, 0.008, 0.007), 2, ["head"])

    m.add_box((0.0, 0.088, 1.652), (0.040, 0.008, 0.007), 3, ["head"])

    for side, suffix in ((1, "L"), (-1, "R")):
        shoulder = Vector((side * SHOULDER.x, SHOULDER.y, SHOULDER.z))
        elbow = Vector((side * ELBOW.x, ELBOW.y, ELBOW.z))
        wrist = Vector((side * WRIST.x, WRIST.y, WRIST.z))

        # deltoid blends the arm into the torso so the shoulder reads as one mass
        m.add_ellipsoid(shoulder + Vector((-side * 0.012, 0, -0.010)),
                        (0.072, 0.068, 0.078), 0,
                        [f"{suffix}_arm_upper", f"{suffix}_clavicle", "chest"],
                        seg=14, ring=10)
        m.add_loft(path_rings([
            (shoulder + Vector((0, 0, 0.020)), 0.058, 0.058),
            (shoulder.lerp(elbow, 0.35), 0.053, 0.053),
            (elbow, 0.044, 0.044),
            (elbow.lerp(wrist, 0.45), 0.042, 0.040),
            (wrist, 0.031, 0.029),
        ], n=14), 0, [f"{suffix}_arm_upper", f"{suffix}_arm_lower"],
            cap_start=False, cap_end=False)

        m.add_loft(path_rings([
            ((side * WRIST.x, WRIST.y, WRIST.z + 0.004), 0.031, 0.027),
            ((side * 0.234, 0.016, 0.815), 0.037, 0.025),
            ((side * 0.236, 0.018, 0.762), 0.034, 0.023),
            ((side * 0.236, 0.018, 0.736), 0.021, 0.015),
        ], n=12), 0, [f"{suffix}_hand"])

        hip = Vector((side * HIP.x, HIP.y, HIP.z))
        knee = Vector((side * KNEE.x, KNEE.y, KNEE.z))
        ankle = Vector((side * ANKLE.x, ANKLE.y, ANKLE.z))
        m.add_loft(path_rings([
            (hip + Vector((0, 0, 0.075)), 0.104, 0.102),
            (hip, 0.098, 0.098),
            (hip.lerp(knee, 0.45), 0.079, 0.081),
            (knee, 0.060, 0.062),
            (knee.lerp(ankle, 0.5), 0.051, 0.053),
            (ankle, 0.037, 0.039),
        ], n=14), 0, [f"{suffix}_leg_upper", f"{suffix}_leg_lower"],
            cap_start=False, cap_end=False)

        m.add_loft([
            ellipse((side * ANKLE.x, ANKLE.y, 0.095), 0.039, 0.043, 14),
            ellipse((side * ANKLE.x, 0.035, 0.038), 0.042, 0.071, 14),
            ellipse((side * ANKLE.x, 0.090, 0.028), 0.040, 0.067, 14),
            ellipse((side * ANKLE.x, 0.140, 0.024), 0.032, 0.039, 14),
        ], 0, [f"{suffix}_foot"])
    return m


# --------------------------------------------------------------------------
# Garments (one mesh per variant, named OUT_<Slot>_<Variant>)
# --------------------------------------------------------------------------


def torso_shell(z_from, z_to, offset, n=20):
    rings = [torso_ring(z, rx + offset, ry + offset, n)
             for z, rx, ry in TORSO_RINGS if z_from - 1e-6 <= z <= z_to + 1e-6]
    for z, rx, ry in ((z_from, None, None), (z_to, None, None)):
        if not any(abs(ring[0].z - z) < 1e-6 for ring in rings):
            base = min(TORSO_RINGS, key=lambda ring: abs(ring[0] - z))
            rings.append(torso_ring(z, base[1] + offset, base[2] + offset, n))
    rings.sort(key=lambda ring: ring[0].z)
    return rings


def sleeve(side, end, offset, n=16, base=0.064):
    """Set-in sleeve: starts small inside the deltoid so no seam shows."""
    shoulder = Vector((side * SHOULDER.x, SHOULDER.y, SHOULDER.z))
    elbow = Vector((side * ELBOW.x, ELBOW.y, ELBOW.z))
    wrist = Vector((side * WRIST.x, WRIST.y, WRIST.z))
    if end == "upper":
        tip = elbow
    elif end == "mid":
        tip = shoulder.lerp(elbow, 0.62)
    elif end == "wrist":
        tip = wrist
    elif end == "fore":
        tip = elbow.lerp(wrist, 0.85)
    else:
        tip = elbow
    points = [shoulder + Vector((-side * 0.034, 0, 0.016)), shoulder,
              shoulder.lerp(tip, 0.35), shoulder.lerp(tip, 0.75), tip]
    radii = [base * 0.90, base * 0.98, base * 0.87, base * 0.78, base * 0.69]
    return path_rings([(p, r + offset, r + offset) for p, r in zip(points, radii)], n)


def shoulder_cap(builder, side, mat, candidates, radius):
    """Deltoid mass that merges the sleeve into the torso, avoiding a square shoulder."""
    center = Vector((side * (SHOULDER.x - 0.030), SHOULDER.y, SHOULDER.z - 0.026))
    builder.add_ellipsoid(center, (radius * 0.98, radius * 0.94, radius * 0.98), mat,
                          candidates, seg=18, ring=14)


SHIRT_RINGS = [
    (1.505, 0.176, 0.104),
    (1.480, 0.198, 0.116),
    (1.440, 0.212, 0.126),
    (1.380, 0.208, 0.128),
    (1.300, 0.192, 0.120),
    (1.200, 0.176, 0.112),
    (1.100, 0.162, 0.104),
    (1.000, 0.156, 0.101),
    (0.930, 0.152, 0.100),
]


def shirt_shell(offset, z_from=0.93, z_to=1.505, n=20):
    """Torso shell with an anatomical shoulder line instead of a narrow neck pinch."""
    rings = [torso_ring(z, rx + offset, ry + offset, n)
             for z, rx, ry in SHIRT_RINGS if z_from - 1e-6 <= z <= z_to + 1e-6]
    rings.sort(key=lambda ring: ring[0].z)
    return rings


def pelvis_shell(offset, z_top=1.06, n=22):
    """Hip loft that tapers back inside the thighs, so no horizontal hem shows."""
    hips = [
        (z_top, 0.156 + offset, 0.106 + offset),
        (1.020, 0.178 + offset, 0.116 + offset),
        (0.975, 0.194 + offset, 0.123 + offset),
        (0.930, 0.198 + offset, 0.125 + offset),
        (0.890, 0.186 + offset, 0.118 + offset),
        (0.862, 0.158 + offset, 0.100 + offset),
    ]
    return [torso_ring(z, rx, ry, n) for z, rx, ry in hips]


def leg_shell(side, z_end, offset, n=14):
    hip = Vector((side * HIP.x, HIP.y, HIP.z))
    knee = Vector((side * KNEE.x, KNEE.y, KNEE.z))
    ankle = Vector((side * ANKLE.x, ANKLE.y, ANKLE.z))
    stations = [
        (Vector((side * HIP.x, 0.0, 0.985)), 0.112 + offset, 0.108 + offset),
        (Vector((side * HIP.x, 0.0, 0.930)), 0.110 + offset, 0.106 + offset),
        (hip, 0.104 + offset, 0.101 + offset),
        (hip.lerp(knee, 0.45), 0.080 + offset, 0.082 + offset),
        (knee, 0.061 + offset, 0.063 + offset),
        (knee.lerp(ankle, 0.55), 0.052 + offset, 0.054 + offset),
        (Vector((side * 0.102, 0.006, 0.125)), 0.041 + offset, 0.043 + offset),
    ]
    stations = [s for s in stations if s[0].z >= z_end - 1e-6]
    if not stations:
        stations = [(Vector((side * 0.102, 0.006, z_end)), 0.041 + offset, 0.043 + offset)]
    return path_rings(stations, n)


def shoe_shell(side, top, sole, bulk):
    x = side * ANKLE.x
    stations = [
        (Vector((x, -0.020, sole + top * 0.55)), 0.041 + bulk, 0.035 + bulk),
        (Vector((x, 0.010, sole + top)), 0.044 + bulk, 0.056 + bulk),
        (Vector((x, 0.070, sole + top * 0.62)), 0.043 + bulk, 0.071 + bulk),
        (Vector((x, 0.130, sole + top * 0.34)), 0.037 + bulk, 0.053 + bulk),
        (Vector((x, 0.162, sole + 0.006)), 0.029 + bulk, 0.029 + bulk),
    ]
    return path_rings(stations, 14)


def hairline(theta):
    front = (math.sin(theta) + 1.0) / 2.0
    return math.radians(38) * front - math.radians(16) * (1 - front)


def build_garments(arm, segments, mats):
    built = []

    def emit(name, builder, mat):
        built.append(make_object(name, builder, [mat], arm, segments, smooth=True))

    # ---- Shirt 0: t-shirt
    tee = MeshBuilder()
    tee.add_loft(shirt_shell(0.016, z_from=0.945), 0, ["spine_01", "spine_02", "chest"],
                 cap_start=False, cap_end=True)
    for side, suffix in ((1, "L"), (-1, "R")):
        shoulder_cap(tee, side, 0, [f"{suffix}_arm_upper", f"{suffix}_clavicle"], 0.078)
        tee.add_loft(sleeve(side, "mid", 0.016), 0,
                     [f"{suffix}_arm_upper", f"{suffix}_clavicle"],
                     cap_start=False, cap_end=False)
    emit("OUT_Shirt_0", tee, mats["shirt"])

    # ---- Shirt 1: hoodie with hood roll
    hoodie = MeshBuilder()
    hoodie.add_loft(shirt_shell(0.030, z_from=0.905), 0,
                    ["hips", "spine_01", "spine_02", "chest"],
                    cap_start=False, cap_end=True)
    for side, suffix in ((1, "L"), (-1, "R")):
        shoulder_cap(hoodie, side, 0, [f"{suffix}_arm_upper", f"{suffix}_clavicle"], 0.090)
        hoodie.add_loft(sleeve(side, "wrist", 0.024, base=0.058), 0,
                        [f"{suffix}_arm_upper", f"{suffix}_arm_lower", f"{suffix}_clavicle"],
                        cap_start=False, cap_end=True)
    hoodie.add_loft([
        ellipse((0.0, -0.050, 1.450), 0.098, 0.068, 14),
        ellipse((0.0, -0.072, 1.515), 0.106, 0.076, 14),
        ellipse((0.0, -0.058, 1.575), 0.090, 0.060, 14),
    ], 0, ["chest", "neck"], cap_end=False)
    emit("OUT_Shirt_1", hoodie, mats["shirt"])

    # ---- Shirt 2: tank top
    tank = MeshBuilder()
    tank.add_loft(shirt_shell(0.012, z_from=0.965, z_to=1.470), 0,
                  ["spine_01", "spine_02", "chest"], cap_start=False, cap_end=True)
    emit("OUT_Shirt_2", tank, mats["shirt"])

    # ---- Shirt 3: button shirt with collar
    button = MeshBuilder()
    button.add_loft(shirt_shell(0.020, z_from=0.925), 0,
                    ["hips", "spine_01", "spine_02", "chest"],
                    cap_start=False, cap_end=True)
    for side, suffix in ((1, "L"), (-1, "R")):
        shoulder_cap(button, side, 0, [f"{suffix}_arm_upper", f"{suffix}_clavicle"], 0.082)
        button.add_loft(sleeve(side, "fore", 0.018, base=0.060), 0,
                        [f"{suffix}_arm_upper", f"{suffix}_arm_lower", f"{suffix}_clavicle"],
                        cap_start=False, cap_end=True)
    button.add_loft([
        ellipse((0.0, 0.0, 1.468), 0.084, 0.068, 14),
        ellipse((0.0, 0.0, 1.498), 0.076, 0.058, 14),
    ], 0, ["neck", "chest"], cap_start=False, cap_end=False)
    emit("OUT_Shirt_3", button, mats["shirt"])

    # ---- Pants 0: jeans
    jeans = MeshBuilder()
    jeans.add_loft(pelvis_shell(0.016), 0, ["hips", "spine_01"],
                   cap_start=True, cap_end=True)
    for side, suffix in ((1, "L"), (-1, "R")):
        jeans.add_loft(leg_shell(side, 0.12, 0.016), 0,
                       [f"{suffix}_leg_upper", f"{suffix}_leg_lower", "hips"],
                       cap_start=True, cap_end=False)
    emit("OUT_Pants_0", jeans, mats["pants"])

    # ---- Pants 1: cargo
    cargo = MeshBuilder()
    cargo.add_loft(pelvis_shell(0.028, z_top=1.075), 0, ["hips", "spine_01"],
                   cap_start=True, cap_end=True)
    for side, suffix in ((1, "L"), (-1, "R")):
        cargo.add_loft(leg_shell(side, 0.15, 0.028), 0,
                       [f"{suffix}_leg_upper", f"{suffix}_leg_lower", "hips"],
                       cap_start=True, cap_end=False)
        cargo.add_box((side * 0.156, 0.030, 0.62), (0.030, 0.078, 0.115), 0,
                      [f"{suffix}_leg_upper"])
    emit("OUT_Pants_1", cargo, mats["pants"])

    # ---- Pants 2: shorts
    shorts = MeshBuilder()
    shorts.add_loft(pelvis_shell(0.022), 0, ["hips", "spine_01"],
                    cap_start=True, cap_end=True)
    for side, suffix in ((1, "L"), (-1, "R")):
        shorts.add_loft(leg_shell(side, 0.60, 0.026), 0,
                        [f"{suffix}_leg_upper"], cap_start=True, cap_end=True)
    emit("OUT_Pants_2", shorts, mats["pants"])

    # ---- Shoes
    for index, (top, sole, bulk) in enumerate(((0.075, 0.008, 0.008),
                                               (0.160, 0.014, 0.010),
                                               (0.030, 0.004, 0.003))):
        shoes = MeshBuilder()
        for side, suffix in ((1, "L"), (-1, "R")):
            shoes.add_loft(shoe_shell(side, top, sole, bulk), 0, [f"{suffix}_foot"])
        emit(f"OUT_Shoes_{index}", shoes, mats["shoes"])

    # ---- Hair
    short = MeshBuilder()
    add_skull_shell(short, 0, ["head"], hairline, outer=1.045, inner=1.004, rows=5)
    emit("OUT_Hair_0", short, mats["hair"])

    buzz = MeshBuilder()
    add_skull_shell(buzz, 0, ["head"],
                    lambda t: hairline(t) + math.radians(8),
                    outer=1.022, inner=1.002, rows=4)
    emit("OUT_Hair_1", buzz, mats["hair"])

    long_hair = MeshBuilder()
    add_skull_shell(long_hair, 0, ["head"], hairline, outer=1.050, inner=1.004, rows=5,
                    wrap_down=[(1.03, 0.10), (1.02, 0.20), (1.01, 0.30)])
    emit("OUT_Hair_2", long_hair, mats["hair"])

    # ---- Hat 1: cap, 2: beanie
    cap = MeshBuilder()
    add_skull_shell(cap, 0, ["head"], lambda t: math.radians(46),
                    outer=1.13, inner=1.055, rows=4, seg=22)
    cap.add_loft([
        ellipse((0.0, 0.082, 1.760), 0.086, 0.052, 14),
        ellipse((0.0, 0.135, 1.752), 0.080, 0.048, 14),
        ellipse((0.0, 0.176, 1.748), 0.066, 0.034, 14),
    ], 0, ["head"])
    emit("OUT_Hat_1", cap, mats["hat"])

    beanie = MeshBuilder()
    add_skull_shell(beanie, 0, ["head"], lambda t: math.radians(40),
                    outer=1.135, inner=1.05, rows=4, seg=22)
    emit("OUT_Hat_2", beanie, mats["hat"])

    # ---- Vest
    vest = MeshBuilder()
    vest.add_loft(torso_shell(1.09, 1.44, 0.042), 0,
                  ["spine_01", "spine_02", "chest"], cap_start=False, cap_end=False)
    emit("OUT_Vest_1", vest, mats["vest"])

    return built


# --------------------------------------------------------------------------
# Animation
# --------------------------------------------------------------------------


def action_fcurves(action):
    """Blender 5.x keeps fcurves inside action layers/strips."""
    legacy = getattr(action, "fcurves", None)
    if legacy is not None:
        return list(legacy)
    curves = []
    for layer in getattr(action, "layers", []):
        for strip in getattr(layer, "strips", []):
            for bag in getattr(strip, "channelbags", []) or []:
                curves.extend(getattr(bag, "fcurves", []))
    return curves


def reset_pose(arm):
    for bone in arm.pose.bones:
        bone.rotation_mode = "XYZ"
        bone.rotation_euler = Euler((0, 0, 0), "XYZ")
        bone.location = Vector((0, 0, 0))


def make_action(arm, name, keys, loc_keys=None):
    reset_pose(arm)
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    if arm.animation_data is None:
        arm.animation_data_create()
    arm.animation_data.action = action
    for frame, pose in keys.items():
        for bone, angles in pose.items():
            pb = arm.pose.bones[bone]
            pb.rotation_mode = "XYZ"
            pb.rotation_euler = Euler([math.radians(a) for a in angles], "XYZ")
            pb.keyframe_insert("rotation_euler", frame=frame)
    for frame, pose in (loc_keys or {}).items():
        for bone, loc in pose.items():
            pb = arm.pose.bones[bone]
            pb.location = Vector(loc)
            pb.keyframe_insert("location", frame=frame)
    for fcurve in action_fcurves(action):
        for kp in fcurve.keyframe_points:
            kp.interpolation = "BEZIER"
    reset_pose(arm)
    arm.animation_data.action = None
    return action


def build_animations(arm):
    walk = {
        1: {"L_leg_upper": (24, 0, 0), "R_leg_upper": (-24, 0, 0),
            "L_leg_lower": (-6, 0, 0), "R_leg_lower": (28, 0, 0),
            "L_arm_upper": (-18, 0, 0), "R_arm_upper": (18, 0, 0),
            "L_arm_lower": (-14, 0, 0), "R_arm_lower": (-30, 0, 0),
            "spine_01": (2, 0, -4), "chest": (2, 0, 4)},
        9: {"L_leg_upper": (0, 0, 0), "R_leg_upper": (0, 0, 0),
            "L_leg_lower": (14, 0, 0), "R_leg_lower": (8, 0, 0),
            "L_arm_upper": (0, 0, 0), "R_arm_upper": (0, 0, 0),
            "L_arm_lower": (-18, 0, 0), "R_arm_lower": (-18, 0, 0),
            "spine_01": (2, 0, 0), "chest": (2, 0, 0)},
        17: {"L_leg_upper": (-24, 0, 0), "R_leg_upper": (24, 0, 0),
             "L_leg_lower": (28, 0, 0), "R_leg_lower": (-6, 0, 0),
             "L_arm_upper": (18, 0, 0), "R_arm_upper": (-18, 0, 0),
             "L_arm_lower": (-30, 0, 0), "R_arm_lower": (-14, 0, 0),
             "spine_01": (2, 0, 4), "chest": (2, 0, -4)},
        25: {"L_leg_upper": (0, 0, 0), "R_leg_upper": (0, 0, 0),
             "L_leg_lower": (8, 0, 0), "R_leg_lower": (14, 0, 0),
             "L_arm_upper": (0, 0, 0), "R_arm_upper": (0, 0, 0),
             "L_arm_lower": (-18, 0, 0), "R_arm_lower": (-18, 0, 0),
             "spine_01": (2, 0, 0), "chest": (2, 0, 0)},
        33: {"L_leg_upper": (24, 0, 0), "R_leg_upper": (-24, 0, 0),
             "L_leg_lower": (-6, 0, 0), "R_leg_lower": (28, 0, 0),
             "L_arm_upper": (-18, 0, 0), "R_arm_upper": (18, 0, 0),
             "L_arm_lower": (-14, 0, 0), "R_arm_lower": (-30, 0, 0),
             "spine_01": (2, 0, -4), "chest": (2, 0, 4)},
    }
    walk_loc = {1: {"hips": (0, 0, 0.012)}, 9: {"hips": (0, 0, -0.006)},
                17: {"hips": (0, 0, 0.012)}, 25: {"hips": (0, 0, -0.006)},
                33: {"hips": (0, 0, 0.012)}}
    make_action(arm, "Walk", walk, walk_loc)

    run = {}
    for frame, sign in ((1, 1), (11, -1), (21, 1)):
        run[frame] = {
            "L_leg_upper": (46 * sign, 0, 0), "R_leg_upper": (-46 * sign, 0, 0),
            "L_leg_lower": (-30 if sign > 0 else 62, 0, 0),
            "R_leg_lower": (62 if sign > 0 else -30, 0, 0),
            "L_arm_upper": (-52 * sign, 0, 0), "R_arm_upper": (52 * sign, 0, 0),
            "L_arm_lower": (-70, 0, 0), "R_arm_lower": (-70, 0, 0),
            "spine_01": (8, 0, -6 * sign), "chest": (6, 0, 6 * sign),
            "neck": (-6, 0, 0),
        }
    for frame in (6, 16):
        run[frame] = {
            "L_leg_upper": (0, 0, 0), "R_leg_upper": (0, 0, 0),
            "L_leg_lower": (30, 0, 0), "R_leg_lower": (16, 0, 0),
            "L_arm_upper": (0, 0, 0), "R_arm_upper": (0, 0, 0),
            "L_arm_lower": (-75, 0, 0), "R_arm_lower": (-75, 0, 0),
            "spine_01": (8, 0, 0), "chest": (6, 0, 0), "neck": (-6, 0, 0),
        }
    run_loc = {1: {"hips": (0, 0, 0.02)}, 6: {"hips": (0, 0, -0.02)},
               11: {"hips": (0, 0, 0.02)}, 16: {"hips": (0, 0, -0.02)},
               21: {"hips": (0, 0, 0.02)}}
    make_action(arm, "Run", run, run_loc)

    idle = {}
    for frame, breath in ((1, 0.0), (60, 1.0), (120, 0.0)):
        idle[frame] = {
            "spine_01": (breath * 1.4, 0, 0), "chest": (breath * 1.0, 0, 0),
            "head": (-breath * 1.2, 0, 0),
            "L_arm_upper": (-4 - breath * 1.2, 0, 4), "R_arm_upper": (-4 - breath * 1.2, 0, -4),
            "L_arm_lower": (-14 - breath * 2, 0, 0), "R_arm_lower": (-14 - breath * 2, 0, 0),
            "L_leg_upper": (1, 0, 1.5), "R_leg_upper": (1, 0, -1.5),
        }
    idle_loc = {1: {"hips": (0, 0, 0.0)}, 60: {"hips": (0, 0, 0.005)},
                120: {"hips": (0, 0, 0.0)}}
    make_action(arm, "Idle", idle, idle_loc)

    jump = {
        1: {"L_leg_upper": (30, 0, 0), "R_leg_upper": (18, 0, 0),
            "L_leg_lower": (55, 0, 0), "R_leg_lower": (40, 0, 0),
            "L_arm_upper": (-70, 0, 0), "R_arm_upper": (-70, 0, 0),
            "L_arm_lower": (-30, 0, 0), "R_arm_lower": (-30, 0, 0),
            "spine_01": (10, 0, 0), "chest": (6, 0, 0)},
        18: {"L_leg_upper": (10, 0, 0), "R_leg_upper": (-6, 0, 0),
             "L_leg_lower": (24, 0, 0), "R_leg_lower": (14, 0, 0),
             "L_arm_upper": (-120, 0, 0), "R_arm_upper": (-120, 0, 0),
             "L_arm_lower": (-10, 0, 0), "R_arm_lower": (-10, 0, 0),
             "spine_01": (6, 0, 0), "chest": (4, 0, 0)},
        34: {"L_leg_upper": (26, 0, 0), "R_leg_upper": (14, 0, 0),
             "L_leg_lower": (48, 0, 0), "R_leg_lower": (36, 0, 0),
             "L_arm_upper": (-80, 0, 0), "R_arm_upper": (-80, 0, 0),
             "L_arm_lower": (-24, 0, 0), "R_arm_lower": (-24, 0, 0),
             "spine_01": (12, 0, 0), "chest": (8, 0, 0)},
    }
    make_action(arm, "Jump", jump)
    return ["Idle", "Walk", "Run", "Jump"]


# --------------------------------------------------------------------------
# Export
# --------------------------------------------------------------------------


def export_glb(path):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    for obj in bpy.data.objects:
        if obj.type in {"MESH", "ARMATURE"}:
            obj.hide_render = False
            obj.hide_set(False)
    wanted = {
        "filepath": path,
        "export_format": "GLB",
        "export_apply": False,
        "export_animations": True,
        "export_animation_mode": "ACTIONS",
        "export_force_sampling": True,
        "export_skins": True,
        "export_yup": True,
        "export_texcoords": False,
        "export_normals": True,
        "export_materials": "EXPORT",
        "export_cameras": False,
        "export_lights": False,
        "export_optimize_animation_size": False,
        "export_bake_animation": True,
        "export_nla_strips": False,
        "use_selection": False,
        "use_visible": False,
    }
    props = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    bpy.ops.export_scene.gltf(**{k: v for k, v in wanted.items() if k in props})


# --------------------------------------------------------------------------
# Review sheet: three copies wearing different outfits
# --------------------------------------------------------------------------

REVIEW_OUTFITS = [
    {
        "x": -0.98,
        "yaw": 0,
        "label": "TEE + JEANS",
        "skin": "#c69a7e",
        "worn": {"Shirt": 0, "Pants": 0, "Shoes": 0, "Hair": 0},
        "colors": {"Shirt": "#c8462d", "Pants": "#2b303a", "Shoes": "#191c22",
                   "Hair": "#3a2a1c"},
    },
    {
        "x": 0.0,
        "yaw": 34,
        "label": "HOODIE + CARGO",
        "skin": "#8f5b3a",
        "worn": {"Shirt": 1, "Pants": 1, "Shoes": 1, "Hair": 1, "Hat": 1},
        "colors": {"Shirt": "#2f6f8f", "Pants": "#40382f", "Shoes": "#3b2a20",
                   "Hair": "#101010", "Hat": "#1b325f"},
    },
    {
        "x": 0.98,
        "yaw": 78,
        "label": "TANK + SHORTS + VEST",
        "skin": "#e0b48a",
        "worn": {"Shirt": 2, "Pants": 2, "Shoes": 2, "Hair": 2, "Vest": 1},
        "colors": {"Shirt": "#d9d3c4", "Pants": "#463f52", "Shoes": "#2a2320",
                   "Hair": "#8d6b3f", "Vest": "#2a3138"},
    },
]


def parse_garment(name):
    base = name.split(".")[0]
    parts = base.split("_")
    if len(parts) != 3 or parts[0] != "OUT":
        return None
    try:
        return parts[1], int(parts[2])
    except ValueError:
        return None


def duplicate_character(originals):
    """Duplicate exactly the given objects; returns the new copies."""
    bpy.ops.object.select_all(action="DESELECT")
    for obj in originals:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = originals[0]
    bpy.ops.object.duplicate(linked=False)
    return list(bpy.context.selected_objects)


def apply_outfit(objects, config, slot_mats):
    worn = config["worn"]
    for obj in objects:
        parsed = parse_garment(obj.name)
        if parsed is None:
            continue
        slot, variant = parsed
        chosen = worn.get(slot, -1)
        obj.hide_render = variant != chosen
        if variant == chosen and slot in config["colors"]:
            obj.material_slots[0].material = tint_material(
                slot_mats[slot], config["colors"][slot],
                f"{slot}_{variant}_{config['label']}")


def setup_sheet(scene):
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1160
    scene.render.resolution_y = 780
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0

    scene.world = bpy.data.worlds.new("SheetWorld")
    scene.world.use_nodes = True
    bg = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.055, 0.065, 0.080, 1.0)
    bg.inputs[1].default_value = 0.35

    floor_mat = material("M_Floor", "#232a33", roughness=0.95)
    floor_mesh = bpy.data.meshes.new("Floor")
    floor_mesh.from_pydata([(-5, -5, 0), (5, -5, 0), (5, 5, 0), (-5, 5, 0)],
                           [], [(0, 1, 2, 3)])
    floor_mesh.materials.append(floor_mat)
    floor = bpy.data.objects.new("Floor", floor_mesh)
    bpy.context.collection.objects.link(floor)

    back_mat = material("M_Back", "#2b3440", roughness=1.0)
    back_mesh = bpy.data.meshes.new("Backdrop")
    back_mesh.from_pydata([(-5, -1.0, 0), (5, -1.0, 0), (5, -1.0, 4), (-5, -1.0, 4)],
                          [], [(0, 1, 2, 3)])
    back_mesh.materials.append(back_mat)
    back = bpy.data.objects.new("Backdrop", back_mesh)
    bpy.context.collection.objects.link(back)

    for name, energy, size, loc, rot in (
        ("Key", 120, 2.2, (2.4, 3.2, 3.2), (46, 0, 148)),
        ("Fill", 40, 3.0, (-2.6, 2.4, 1.8), (72, 0, -138)),
        ("Rim", 70, 1.8, (0.4, -2.2, 2.6), (66, 0, 12)),
    ):
        light = bpy.data.lights.new(name, "AREA")
        light.energy = energy
        light.size = size
        obj = bpy.data.objects.new(name, light)
        obj.location = loc
        obj.rotation_euler = Euler([math.radians(a) for a in rot], "XYZ")
        bpy.context.collection.objects.link(obj)

    cam_data = bpy.data.cameras.new("SheetCam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = 3.15
    cam = bpy.data.objects.new("SheetCam", cam_data)
    cam.location = (0.0, 6.0, 0.94)
    direction = Vector((0.0, 0.0, 0.94)) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(cam)
    scene.camera = cam
    return cam


def render_sheet(scene, arm, path):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    action = bpy.data.actions.get("Idle")
    if arm.animation_data is None:
        arm.animation_data_create()
    arm.animation_data.action = action
    scene.frame_set(60)
    scene.render.filepath = os.path.abspath(path)
    bpy.ops.render.render(write_still=True)


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="public/models/character.glb")
    parser.add_argument("--preview", default="")
    args = parser.parse_args(argv)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = 24

    mats = {
        "skin": material("M_Skin", "#c69a7e", roughness=0.62),
        "eye": material("M_Eye", "#12151a", roughness=0.3),
        "brow": material("M_Brow", "#2a1d15", roughness=0.7),
        "mouth": material("M_Mouth", "#7a4a44", roughness=0.6),
        "shirt": material("M_Shirt", SHIRT_COLORS[0], roughness=0.86),
        "pants": material("M_Pants", PANTS_COLORS[0], roughness=0.9),
        "shoes": material("M_Shoes", SHOES_COLORS[0], roughness=0.62),
        "hair": material("M_Hair", HAIR_COLORS[0], roughness=0.55),
        "hat": material("M_Hat", HAT_COLORS[0], roughness=0.82),
        "vest": material("M_Vest", VEST_COLORS[0], roughness=0.68, metallic=0.1),
    }
    slot_mats = {slot: mats[slot.lower()] for slot in SLOTS}

    arm = build_armature()
    segments = {name: (Vector(head), Vector(tail)) for name, head, tail, _p, _c in BONES}

    make_object("Body", body_builder(),
                [mats["skin"], mats["eye"], mats["brow"], mats["mouth"]], arm, segments)
    garments = build_garments(arm, segments, mats)
    clips = build_animations(arm)

    export_glb(args.out)
    size = os.path.getsize(args.out)
    print(f"[character] wrote {args.out} ({size / 1024:.0f} KB)")
    print(f"[character] meshes: {1 + len(garments)}  clips: {', '.join(clips)}")

    if args.preview:
        originals = [o for o in bpy.data.objects
                     if o.name in {"ARM_Character", "Body"} or o.name.startswith("OUT_")]
        for config in REVIEW_OUTFITS:
            copy = duplicate_character(originals)
            copy_arm = next(o for o in copy if o.type == "ARMATURE")
            copy_arm.location.x = config["x"]
            copy_arm.rotation_euler = Euler((0, 0, math.radians(config["yaw"])), "XYZ")
            copy_body = next(o for o in copy if o.type == "MESH" and o.name.startswith("Body"))
            copy_body.material_slots[0].material = tint_material(
                mats["skin"], config.get("skin", "#c69a7e"), f"skin_{config['label']}")
            apply_outfit([o for o in copy if o.type == "MESH"], config, slot_mats)
            print(f"[character] review copy: {config['label']}")

        for obj in originals:
            obj.hide_render = True

        cam = setup_sheet(scene)
        render_sheet(scene, arm, args.preview)
        print(f"[character] preview {args.preview}")


if __name__ == "__main__":
    main()
