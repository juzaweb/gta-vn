"""Render review sheets for a garment GLB (no armature, no animation).

Run:
  blender --background --python scripts/blender/preview_garment.py -- \
      --in scripts/raw-assets/images/ao-1.glb \
      --out docs/garment-jacket.png
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import numpy as np
import bpy
from mathutils import Euler, Vector


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_glb(path):
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))


def meshes():
    return [o for o in bpy.data.objects if o.type == "MESH"]


def stats(objects):
    tris = 0
    verts = 0
    for obj in objects:
        tris += sum(len(p.vertices) - 2 for p in obj.data.polygons)
        verts += len(obj.data.vertices)
    return verts, tris


def bounds(objects):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for obj in objects:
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


def setup_studio(height):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = "AgX"

    scene.world = bpy.data.worlds.new("GarmentWorld")
    scene.world.use_nodes = True
    background = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs[0].default_value = (0.062, 0.070, 0.082, 1.0)
    background.inputs[1].default_value = 0.6

    for name, energy, size, loc, rot in (
        ("Key", 300 * height, 1.5, (1.7, -2.3, 2.4), (54, 0, -36)),
        ("Fill", 120 * height, 2.2, (-2.0, -1.3, 1.5), (74, 0, 54)),
        ("Rim", 260 * height, 1.1, (0.2, 2.4, 2.2), (62, 0, 175)),
    ):
        light = bpy.data.lights.new(name, "AREA")
        light.energy = energy
        light.size = size
        obj = bpy.data.objects.new(name, light)
        obj.location = loc
        obj.rotation_euler = Euler([math.radians(a) for a in rot], "XYZ")
        bpy.context.collection.objects.link(obj)


def make_ortho_camera(ortho_scale):
    cam_data = bpy.data.cameras.new("GarmentCam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = ortho_scale
    cam_data.sensor_fit = "VERTICAL"
    cam = bpy.data.objects.new("GarmentCam", cam_data)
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
    print(f"[garment] wrote {path}")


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
    width = tile_w * len(resized)
    canvas = np.zeros((target_h, width, 4), dtype=np.float32)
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
            max(0, cols_with[0] - pad):min(width, cols_with[-1] + pad),
        ]

    result = bpy.data.images.new("GarmentSheet", width=canvas.shape[1],
                                 height=canvas.shape[0], alpha=True)
    result.pixels.foreach_set(np.ascontiguousarray(canvas).ravel())
    result.filepath_raw = os.path.abspath(out)
    result.file_format = "PNG"
    result.save()
    print(f"[garment] sheet -> {out} ({canvas.shape[1]}x{canvas.shape[0]})")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--in", dest="source", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--samples", type=int, default=32)
    args = parser.parse_args(argv)

    clear_scene()
    import_glb(args.source)
    objects = meshes()
    verts, tris = stats(objects)
    lo, hi = bounds(objects)
    print(f"[garment] meshes={len(objects)} verts={verts} tris={tris}")
    print(f"[garment] bounds min [{lo.x:.3f}, {lo.y:.3f}, {lo.z:.3f}] "
          f"max [{hi.x:.3f}, {hi.y:.3f}, {hi.z:.3f}]")
    print(f"[garment] size {hi.x - lo.x:.3f} x {hi.y - lo.y:.3f} x {hi.z - lo.z:.3f} m")

    height = max(hi.z - lo.z, hi.x - lo.x, hi.y - lo.y)
    center = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, (lo.z + hi.z) / 2))
    setup_studio(height)
    cam = make_ortho_camera(height * 1.35)

    distance = height * 3.2
    views = [
        ("front", Vector((center.x, center.y - distance, center.z))),
        ("threequarter", Vector((center.x + distance * 0.66, center.y - distance * 0.75,
                                 center.z + height * 0.06))),
        ("side", Vector((center.x + distance, center.y, center.z))),
        ("back", Vector((center.x, center.y + distance, center.z))),
    ]

    tiles = []
    for label, position in views:
        aim(cam, position, center)
        tile = f"{os.path.splitext(args.out)[0]}_{label}.png"
        render_to(tile, 460, 760, args.samples)
        tiles.append(tile)

    stitch(tiles, args.out)


if __name__ == "__main__":
    main()
