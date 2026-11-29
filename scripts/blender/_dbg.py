import bpy, os
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=r"D:\projects\gta-vn\public\models\character.glb")
for o in bpy.data.objects:
    print(f"OBJ {o.name:28s} type={o.type:9s} parent={o.parent.name if o.parent else None} mods={[m.type for m in o.modifiers]}")
    if o.type == "MESH":
        print(f"     verts={len(o.data.vertices)} dims={tuple(round(v,3) for v in o.dimensions)}")
