"""Vérifie qu'un .glb exporté par Persona 3D s'ouvre dans Blender avec son squelette, sa texture et sa tenue skinnée, et en rend une image.

    /Applications/Blender.app/Contents/MacOS/Blender -b --python tools/check-glb-blender.py -- personnage.glb [rendu.png]

Affiche un résumé JSON (os, sommets, matériaux, images) et termine avec un code d'erreur si quelque chose manque.
"""
import json
import math
import os
import sys

import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if not args:
    print("usage : ... -- fichier.glb [rendu.png]"); sys.exit(2)
glb = os.path.abspath(args[0])
out_png = os.path.abspath(args[1]) if len(args) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
bpy.ops.import_scene.gltf(filepath=glb)

in_scene = {o.name for o in bpy.context.scene.objects}
arm = [o for o in bpy.data.objects if o.type == "ARMATURE"]
meshes = [o for o in bpy.data.objects if o.type == "MESH" and o.name in in_scene and not o.name.lower().startswith("icosph")]  # sans la forme d'os (icosphère) créée par l'importateur
summary = {
    "file": glb,
    "armatures": [{"name": a.name, "bones": len(a.data.bones), "roots": [b.name for b in a.data.bones if not b.parent]} for a in arm],
    "meshes": [{"name": m.name, "vertices": len(m.data.vertices), "faces": len(m.data.polygons), "vertex_groups": len(m.vertex_groups),
                "armature_modifier": any(mod.type == "ARMATURE" for mod in m.modifiers), "parent": m.parent.name if m.parent else None,
                "parent_bone": m.parent_bone or None} for m in meshes],
    "materials": [{"name": mat.name, "image": next((n.image.name for n in mat.node_tree.nodes if n.type == "TEX_IMAGE" and n.image), None)} for mat in bpy.data.materials if mat.users],
    "images": [{"name": im.name, "size": list(im.size)} for im in bpy.data.images if im.users],
}
body = next((m for m in meshes if m.name == "Personnage"), None) or (max(meshes, key=lambda m: len(m.data.vertices)) if meshes else None)
# v2 : chaque pièce de tenue (nœud avec `skin`) doit arriver avec ses groupes de sommets et son modificateur Armature
skinned = [m for m in summary["meshes"] if m["vertex_groups"] > 0]
summary["skinned_meshes"] = [m["name"] for m in skinned]
ok = bool(arm) and body is not None and summary["meshes"][[m.name for m in meshes].index(body.name)]["armature_modifier"] \
    and any(i["size"][0] > 0 for i in summary["images"]) and all(m["armature_modifier"] for m in skinned)
summary["ok"] = ok
if body is not None:
    # hauteur de l'ensemble (le corps seul est troué sous les vêtements)
    bb = [m.matrix_world @ Vector(c) for m in meshes for c in m.bound_box]
    summary["height_m"] = round(max(v.z for v in bb) - min(v.z for v in bb), 3)

if out_png and body is not None:
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x, scene.render.resolution_y = 900, 1200
    scene.world = scene.world or bpy.data.worlds.new("W"); scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    if bg: bg.inputs[0].default_value = (0.35, 0.36, 0.38, 1.0)
    cam_data = bpy.data.cameras.new("Cam"); cam_data.lens = 60
    cam = bpy.data.objects.new("Cam", cam_data); scene.collection.objects.link(cam); scene.camera = cam
    h = summary.get("height_m", 1.7)
    target = Vector((0, 0, h * 0.55))
    cam.location = target + Vector((1.6, -3.2, 0.3))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    for i, (pos, e) in enumerate([((-2, -3, 2.5), 900), ((3, -2, 1.5), 500), ((0, 3, 2.5), 400)]):
        ld = bpy.data.lights.new("L%d" % i, "AREA"); ld.energy = e; ld.size = 2
        lo = bpy.data.objects.new("L%d" % i, ld); scene.collection.objects.link(lo); lo.location = pos
        lo.rotation_euler = (target - lo.location).to_track_quat("-Z", "Y").to_euler()
    # squelette visible par-dessus
    for a in arm:
        a.show_in_front = True; a.data.display_type = "OCTAHEDRAL"
    scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)
    summary["render"] = out_png

print("GLB_CHECK " + json.dumps(summary, ensure_ascii=False))
sys.exit(0 if ok else 1)
