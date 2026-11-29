"""Render review sheets for a prepared character GLB.

Produces two images:
  --turnaround  four angles with textures
  --poses       one frame per animation clip

Run:
  blender --background --python scripts/blender/preview_character.py -- \
      --in public/models/character.glb \
      --turnaround docs/character-turnaround.png \
      --poses docs/character-poses.png
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bpy
from mathutils import Euler, Vector


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_glb(path):
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))


def character_objects():
    arm = next((o for o in bpy.data.objects if o.type == "ARMATURE"), None)
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if arm is None:
        raise RuntimeError("no armature in GLB")
    return arm, meshes


def bounds(meshes):
    """World bounds of the evaluated (posed) meshes, so framing follows the pose."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for mesh in meshes:
        evaluated = mesh.evaluated_get(depsgraph)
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


def setup_studio(lo, hi, bg=0.055):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = "AgX"

    scene.world = bpy.data.worlds.new("PreviewWorld")
    scene.world.use_nodes = True
    background = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs[0].default_value = (bg, bg + 0.012, bg + 0.028, 1.0)
    background.inputs[1].default_value = 0.55

    height = hi.z - lo.z
    for name, energy, size, loc, rot in (
        ("Key", 420 * height, 1.6, (1.9, -2.6, 2.7), (54, 0, -35)),
        ("Fill", 150 * height, 2.4, (-2.2, -1.4, 1.6), (74, 0, 55)),
        ("Rim", 320 * height, 1.2, (0.2, 2.6, 2.4), (62, 0, 176)),
    ):
        light = bpy.data.lights.new(name, "AREA")
        light.energy = energy
        light.size = size
        obj = bpy.data.objects.new(name, light)
        obj.location = loc
        obj.rotation_euler = Euler([math.radians(a) for a in rot], "XYZ")
        bpy.context.collection.objects.link(obj)


def make_camera(lens=70):
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = lens
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    return cam


def make_ortho_camera(ortho_scale):
    """Orthographic framing keeps review shots consistent across poses."""
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = ortho_scale
    cam_data.sensor_fit = "VERTICAL"
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    return cam


def aim(cam, position, target):
    cam.location = position
    cam.rotation_euler = (Vector(target) - Vector(position)).to_track_quat("-Z", "Y").to_euler()


def render_to(path, width, height, samples=48):
    scene = bpy.context.scene
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.cycles.samples = samples
    scene.render.use_border = False
    scene.render.use_crop_to_border = False
    scene.render.filepath = os.path.abspath(path)
    bpy.ops.render.render(write_still=True)
    print(f"[preview] wrote {path}")


def stitch(tiles, out, columns=None):
    """Tile renders into one sheet, resizing tiles to a common height first."""
    import numpy as np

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
        h, w = array.shape[0], array.shape[1]
        if h != target_h:
            # Nearest-neighbour resize keeps this dependency-free.
            rows = (np.arange(target_h) * h // target_h).clip(0, h - 1)
            array = array[rows]
        resized.append(array)

    cols = columns or len(resized)
    rows = math.ceil(len(resized) / cols)
    tile_w = max(a.shape[1] for a in resized)
    width = tile_w * cols
    height = target_h * rows
    canvas = np.zeros((height, width, 4), dtype=np.float32)
    canvas[:, :, 3] = 1.0

    for index, array in enumerate(resized):
        h, w = array.shape[0], array.shape[1]
        col = index % cols
        row = rows - 1 - (index // cols)
        x = col * tile_w
        y = row * target_h
        canvas[y:y + h, x:x + w] = array

    rgb = canvas[:, :, :3]
    background = np.median(rgb.reshape(-1, 3), axis=0)
    difference = np.abs(rgb - background).max(axis=2)
    mask = difference > 0.035
    if mask.any():
        rows_with = np.where(mask.any(axis=1))[0]
        cols_with = np.where(mask.any(axis=0))[0]
        pad = 18
        canvas = canvas[
            max(0, rows_with[0] - pad):min(height, rows_with[-1] + pad),
            max(0, cols_with[0] - pad):min(width, cols_with[-1] + pad),
        ]

    result = bpy.data.images.new("Sheet", width=canvas.shape[1], height=canvas.shape[0], alpha=True)
    result.pixels.foreach_set(np.ascontiguousarray(canvas).ravel())
    result.filepath_raw = os.path.abspath(out)
    result.file_format = "PNG"
    result.save()
    print(f"[preview] sheet -> {out} ({canvas.shape[1]}x{canvas.shape[0]})")


def turnaround(arm, meshes, out):
    """Four orthographic angles of the bind pose, framed to a fixed height."""
    # Clear any imported animation so the bind pose is shown.
    if arm.animation_data:
        arm.animation_data.action = None
    for bone in arm.pose.bones:
        bone.matrix_basis.identity()
    bpy.context.view_layer.update()

    lo, hi = bounds(meshes)
    height = hi.z - lo.z
    center_z = (lo.z + hi.z) / 2
    ortho = height * 1.22
    distance = height * 3.0

    setup_studio(lo, hi)
    cam = make_ortho_camera(ortho)

    angles = [
        ("front", Vector((0, -distance, center_z))),
        ("front34", Vector((distance * 0.66, -distance * 0.75, center_z - height * 0.04))),
        ("side", Vector((distance, 0, center_z))),
        ("back", Vector((0, distance, center_z))),
    ]
    tiles = []
    for label, position in angles:
        aim(cam, position, Vector((0, 0, center_z)))
        tile = f"{os.path.splitext(out)[0]}_{label}.png"
        render_to(tile, 440, 820, 64)
        tiles.append(tile)
    stitch(tiles, out, columns=4)
    return tiles


def pose_sheet(arm, meshes, out):
    """One representative frame per clip, each framed on its own evaluated bounds."""
    scene = bpy.context.scene
    if arm.animation_data is None:
        arm.animation_data_create()

    cam = scene.camera
    picks = [
        ("Idle", 12),
        ("Walk", 8),
        ("Run", 5),
        ("Jump", 10),
        ("Dead", 40),
    ]
    tiles = []
    for name, frame in picks:
        action = bpy.data.actions.get(name)
        if action is None:
            print(f"[preview] missing action {name}")
            continue
        arm.animation_data.action = action
        if hasattr(action, "slots") and len(action.slots) > 0:
            try:
                arm.animation_data.action_slot = action.slots[0]
            except Exception:
                pass
        scene.frame_set(frame)
        bpy.context.view_layer.update()

        lo, hi = bounds(meshes)
        height = hi.z - lo.z
        center = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, (lo.z + hi.z) / 2))
        cam.data.ortho_scale = height * 1.35
        distance = 5.0
        aim(cam, Vector((distance * 0.5, -distance * 0.86, center.z)), center)

        tile = f"{os.path.splitext(out)[0]}_{name}.png"
        render_to(tile, 400, 780, 48)
        tiles.append(tile)
        print(f"[preview] pose {name} @ frame {frame} height={height:.2f}")

    stitch(tiles, out, columns=len(tiles))
    return tiles


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--in", dest="source", required=True)
    parser.add_argument("--turnaround", default="")
    parser.add_argument("--poses", default="")
    args = parser.parse_args(argv)

    clear_scene()
    bpy.context.scene.render.fps = 24
    import_glb(args.source)
    arm, meshes = character_objects()

    lo, hi = bounds(meshes)
    print(f"[preview] height {hi.z - lo.z:.3f} m, width {hi.x - lo.x:.3f} m, "
          f"depth {hi.y - lo.y:.3f} m")
    print(f"[preview] actions {[a.name for a in bpy.data.actions]}")

    if args.turnaround:
        turnaround(arm, meshes, args.turnaround)
    if args.poses:
        if not args.turnaround:
            lo, hi = bounds(meshes)
            setup_studio(lo, hi)
            make_ortho_camera((hi.z - lo.z) * 1.35)
        pose_sheet(arm, meshes, args.poses)


if __name__ == "__main__":
    main()
