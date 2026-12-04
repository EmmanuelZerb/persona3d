"""Rend des « photos » de test synthétiques (visages MakeHuman CC0) pour les tests du visage photo.

Aucune vraie personne : les visages sont générés par MPFB (base MakeHuman, actifs CC0), ce qui donne
une vérité terrain connue (valeurs de cibles) pour vérifier l'ajustement algorithmique.

    /Applications/Blender.app/Contents/MacOS/Blender -b --python tools/render-test-faces.py -- tests/fixtures [synth_a …]

Produit, pour chaque sujet : <nom>_face.png, <nom>_profil.png (1024×1024), <nom>.json (vérité terrain) et
<nom>_<vue>_proj.json (position 2D exacte de chaque sommet du corps dans l'image, calculée par Blender :
sert à calibrer la correspondance repères ↔ sommets, tools/calibrate-landmarks.mjs).
"""
import json
import math
import os
import sys

import bpy
from mathutils import Vector

from bl_ext.user_default.mpfb.services.humanservice import HumanService          # noqa: E402
from bl_ext.user_default.mpfb.services.targetservice import TargetService        # noqa: E402
from bl_ext.user_default.mpfb.services.locationservice import LocationService    # noqa: E402
from bl_ext.user_default.mpfb.services.materialservice import MaterialService    # noqa: E402
from bl_ext.user_default.mpfb.entities.material.makeskinmaterial import MakeSkinMaterial  # noqa: E402

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = os.path.abspath(args[0] if args else "tests/fixtures")
os.makedirs(OUT, exist_ok=True)
DATA = LocationService.get_user_data()
MPFB_DATA = LocationService.get_mpfb_data()

SUBJECTS = {
    # homme : nez large, menton proéminent, yeux rapprochés
    "synth_a": dict(macro=dict(gender=1.0, age=0.55, muscle=0.5, weight=0.55, proportions=0.5, height=0.5,
                               cupsize=0.5, firmness=0.5, race=dict(caucasian=1.0, asian=0.0, african=0.0)),
                    targets={"nose/nose-scale-horiz-incr": 0.7, "chin/chin-prominent-incr": 0.6,
                             "eyes/l-eye-trans-in": 0.4, "eyes/r-eye-trans-in": 0.4,
                             "mouth/mouth-scale-horiz-decr": 0.4, "head/head-square": 0.5},
                    skin="middleage_caucasian_male", eyes="brown", brows="eyebrow001", lashes="eyelashes01", hair="short02"),
    # femme : visage ovale, grands yeux, bouche large
    "synth_b": dict(macro=dict(gender=0.0, age=0.4, muscle=0.5, weight=0.45, proportions=0.5, height=0.5,
                               cupsize=0.5, firmness=0.5, race=dict(caucasian=0.0, asian=1.0, african=0.0)),
                    targets={"eyes/l-eye-scale-incr": 0.6, "eyes/r-eye-scale-incr": 0.6,
                             "mouth/mouth-scale-horiz-incr": 0.5, "head/head-oval": 0.6,
                             "nose/nose-scale-vert-decr": 0.3, "chin/chin-width-decr": 0.4},
                    skin="middleage_asian_female", eyes="deepblue", brows="eyebrow005", lashes="eyelashes02", hair="short03"),
    # homme âgé, corpulent, nez long, lèvres épaisses
    "synth_c": dict(macro=dict(gender=0.9, age=0.8, muscle=0.4, weight=0.7, proportions=0.5, height=0.5,
                               cupsize=0.5, firmness=0.5, race=dict(caucasian=0.0, asian=0.0, african=1.0)),
                    targets={"nose/nose-scale-vert-incr": 0.6, "mouth/mouth-upperlip-volume-incr": 0.5, "mouth/mouth-lowerlip-volume-incr": 0.5,
                             "head/head-round": 0.5, "cheek/l-cheek-volume-incr": 0.4, "cheek/r-cheek-volume-incr": 0.4, "chin/chin-height-incr": 0.4},
                    skin="old_african_male", eyes="brown", brows="eyebrow008", lashes="eyelashes01", hair="short01"),
}


def log(*a):
    print("[test-faces]", *a); sys.stdout.flush()


def asset(kind, name):
    for ext in (".mhclo", ".proxy"):
        p = os.path.join(DATA, kind, name, name + ext)
        if os.path.exists(p):
            return p
    raise FileNotFoundError(kind + "/" + name)


def set_mhmat(obj, mhmat):
    MaterialService.delete_all_materials(obj)
    m = MakeSkinMaterial(); m.populate_from_mhmat(mhmat)
    mat = MaterialService.create_empty_material(obj.name + "_mat", obj); m.apply_node_tree(mat)


def build(name, spec):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    basemesh = HumanService.create_human(macro_detail_dict=spec["macro"])
    for tname, w in spec["targets"].items():
        path = os.path.join(MPFB_DATA, "targets", tname + ".target.gz")
        TargetService.load_target(basemesh, path, weight=w)
    skin = [f for f in os.listdir(os.path.join(DATA, "skins", spec["skin"])) if f.endswith(".mhmat")][0]
    HumanService.set_character_skin(os.path.join(DATA, "skins", spec["skin"], skin), basemesh, skin_type="GAMEENGINE")
    eyes = HumanService.add_mhclo_asset(asset("eyes", "low-poly"), basemesh, asset_type="Eyes", subdiv_levels=0, material_type="NONE")
    set_mhmat(eyes, os.path.join(DATA, "eyes", "materials", spec["eyes"] + ".mhmat"))
    HumanService.add_mhclo_asset(asset("eyebrows", spec["brows"]), basemesh, asset_type="Eyebrows", subdiv_levels=0)
    HumanService.add_mhclo_asset(asset("eyelashes", spec["lashes"]), basemesh, asset_type="Eyelashes", subdiv_levels=0)
    HumanService.add_mhclo_asset(asset("hair", spec["hair"]), basemesh, asset_type="Hair", subdiv_levels=0)
    return basemesh


def evaluated_verts(basemesh):
    """Sommets après morphs (clés de forme relatives à la base), en coordonnées monde, sans les modificateurs
    (le masque des helpers changerait la numérotation)."""
    me = basemesh.data
    kb = me.shape_keys.key_blocks if me.shape_keys else None
    if not kb:
        return [basemesh.matrix_world @ v.co for v in me.vertices]
    basis = kb[0]
    coords = [d.co.copy() for d in basis.data]
    for key in kb[1:]:
        if abs(key.value) < 1e-6:
            continue
        bd = basis.data
        for i, d in enumerate(key.data):
            coords[i] += (d.co - bd[i].co) * key.value
    return [basemesh.matrix_world @ c for c in coords]


def head_center(basemesh):
    # repère MakeHuman dans Blender : -Y devant, +Z haut ; les yeux ≈ sommets 14598..14741 (helpers œil)
    pts = evaluated_verts(basemesh)
    sel = pts[14598:14742]
    return sum(sel, Vector()) / len(sel)


def write_projection(basemesh, cam, path):
    """Position (u, v) en pixels et profondeur de chaque sommet (corps et helpers) dans l'image rendue."""
    from bpy_extras.object_utils import world_to_camera_view
    scene = bpy.context.scene
    w, h = scene.render.resolution_x, scene.render.resolution_y
    pts = evaluated_verts(basemesh)
    out = []
    for co in pts:
        x, y, d = world_to_camera_view(scene, cam, co)
        out.append([round(x * w, 1), round((1 - y) * h, 1), round(d, 4)])
    json.dump(out, open(path, "w"), separators=(",", ":"))


def render(basemesh, name, side):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = scene.render.resolution_y = 1024
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.world = scene.world or bpy.data.worlds.new("W")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.42, 0.44, 0.47, 1.0); bg.inputs[1].default_value = 1.0
    eye = head_center(basemesh)
    cam_data = bpy.data.cameras.new("Cam"); cam_data.lens = 85; cam_data.sensor_width = 36
    cam = bpy.data.objects.new("Cam", cam_data); scene.collection.objects.link(cam); scene.camera = cam
    d = 1.15
    target = eye + Vector((0, 0, -0.02))
    if side == "face":
        cam.location = target + Vector((0, -d, 0))
    else:  # profil : caméra sur le côté gauche du sujet (+X), le nez pointe vers la gauche de l'image
        cam.location = target + Vector((d, 0, 0))
    direction = target - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    for i, (pos, energy, col) in enumerate([((-1.5, -2.0, 1.0), 900, (1, 0.96, 0.9)), ((2.0, -1.5, 0.6), 400, (0.9, 0.95, 1)), ((0, 1.5, 1.2), 300, (1, 1, 1))]):
        ld = bpy.data.lights.new("L%d" % i, "AREA"); ld.energy = energy; ld.color = col; ld.size = 1.2
        lo = bpy.data.objects.new("L%d" % i, ld); scene.collection.objects.link(lo)
        lo.location = Vector(pos) + Vector((0, 0, eye.z))
        lo.rotation_euler = (target - lo.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = os.path.join(OUT, "%s_%s.png" % (name, side))
    bpy.ops.render.render(write_still=True)
    write_projection(basemesh, cam, os.path.join(OUT, "%s_%s_proj.json" % (name, side)))
    for o in list(scene.objects):
        if o.name.startswith("L") or o.name == "Cam":
            bpy.data.objects.remove(o)
    log("rendu", scene.render.filepath)


only = args[1:]  # noms de sujets à (re)rendre, sinon tous
for name, spec in SUBJECTS.items():
    if only and name not in only:
        continue
    bm = build(name, spec)
    json.dump(dict(macro=spec["macro"], targets=spec["targets"], skin=spec["skin"], eyes=spec["eyes"], note="visage synthétique MakeHuman CC0, aucune vraie personne"),
              open(os.path.join(OUT, name + ".json"), "w"), indent=2)
    for side in ("face", "profil"):
        render(bm, name, side)
log("terminé")
