#!/usr/bin/env node
// Convertit les données MakeHuman (CC0) installées avec l'extension MPFB de Blender en ressources
// compactes pour Persona 3D (dossier resources/). À relancer quand MPFB ou ses packs changent.
//
//   node tools/convert-mpfb.mjs [--mpfb <dossier data MPFB>] [--packs <dossier data packs>] [--out resources]
//
// Rien n'est téléchargé : tout vient du disque. Les textures sont recompressées avec `sips` (macOS).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { readText, parseObj, parseTarget, parseMhclo, parseMhmat, parseMirror, listFiles, writePack, readPackIndex } from './mpfb-formats.mjs';
import { deriveLandmarks } from './landmarks-hm08.mjs';
import { buildSliderCatalog } from './slider-catalog.mjs';

const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : def; };
const HOME = os.homedir();
const MPFB = opt('--mpfb', path.join(HOME, 'Library/Application Support/Blender/5.0/extensions/user_default/mpfb/data'));
const PACKS = opt('--packs', path.join(HOME, 'Library/Application Support/Blender/5.0/extensions/.user/user_default/mpfb/data'));
const OUT = path.resolve(opt('--out', path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'resources')));

const SKINS = ['young_caucasian_male', 'young_caucasian_female', 'young_asian_male', 'young_asian_female', 'young_african_male', 'young_african_female',
  'middleage_caucasian_male', 'middleage_caucasian_female', 'middleage_asian_male', 'middleage_asian_female', 'middleage_african_male', 'middleage_african_female',
  'old_caucasian_male', 'old_caucasian_female', 'old_asian_male', 'old_asian_female', 'old_african_male', 'old_african_female'];
const EYE_COLORS = ['brown', 'brownlight', 'blue', 'deepblue', 'bluegreen', 'green', 'grey', 'ice'];
const TEX_SIZE = 2048;

const log = (...a) => console.log('[convert]', ...a);
fs.mkdirSync(OUT, { recursive: true });
for (const d of ['rigs', 'proxies', 'skins', 'textures', 'thumbs']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

// ------------------------------------------------------------------ 1. maillage de base
log('maillage de base');
const obj = parseObj(readText(path.join(MPFB, '3dobjs/base.obj')));
const nVerts = obj.positions.length / 3;
if (obj.faces.some((f) => f.v.length !== 4)) throw new Error('base.obj : faces non quadrangulaires inattendues');
const quads = new Uint32Array(obj.faces.length * 4);
const quadUv = new Float32Array(obj.faces.length * 8);
obj.faces.forEach((f, i) => {
  for (let k = 0; k < 4; k++) {
    quads[i * 4 + k] = f.v[k];
    quadUv[i * 8 + k * 2] = obj.uvs[f.vt[k] * 2];
    quadUv[i * 8 + k * 2 + 1] = obj.uvs[f.vt[k] * 2 + 1];
  }
});
const groups = {};
const jointCubes = {};
for (const g of obj.groups) {
  groups[g.name] = [g.start, g.end];
  if (g.name.startsWith('joint-')) {
    const vs = new Set();
    for (let i = g.start; i < g.end; i++) for (const v of obj.faces[i].v) vs.add(v);
    jointCubes[g.name] = [...vs].sort((a, b) => a - b);
  }
}
const mirror = parseMirror(readText(path.join(MPFB, 'mesh_metadata/hm08.mirror')));
const config = JSON.parse(readText(path.join(MPFB, 'mesh_metadata/hm08_config.json')));

const uvLayers = {};
for (const name of ['face_solid', 'lips_solid', 'eyelids_solid', 'scalp_solid', 'neck_front_split']) {
  const d = JSON.parse(readText(path.join(MPFB, 'uv_layers', name + '.json.gz')));
  const faces = Object.keys(d).map(Number).sort((a, b) => a - b);
  const verts = new Set(); // les clés internes sont des indices de coins de face (loops), pas des sommets
  for (const f of faces) for (const v of obj.faces[f].v) verts.add(v);
  uvLayers[name] = { faces, verts: [...verts].sort((a, b) => a - b) };
}

// ------------------------------------------------------------------ 2. cibles de morphologie
log('cibles');
const targetsDir = path.join(MPFB, 'targets');
const targetFiles = [];
(function walk(d) {
  for (const f of fs.readdirSync(d).sort()) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) { if (f !== '_images') walk(p); }
    else if (f.endsWith('.target.gz') || f.endsWith('.target')) targetFiles.push(p);
  }
})(targetsDir);

const DENSE_THRESHOLD = 8000;
const targetMeta = [];
const idxChunks = [];
const deltaChunks = [];
let idxCount = 0;
let deltaCount = 0;
const targetVertexSets = {};
for (const file of targetFiles) {
  const name = path.relative(targetsDir, file).replace(/\.target(\.gz)?$/, '').split(path.sep).join('/');
  const t = parseTarget(readText(file));
  const n = t.indices.length;
  let max = 0;
  for (const d of t.deltas) { const a = Math.abs(d); if (a > max) max = a; }
  const scale = max > 0 ? max / 32767 : 1;
  const dense = n >= DENSE_THRESHOLD;
  const q = (x) => Math.max(-32767, Math.min(32767, Math.round(x / scale)));
  let deltas;
  if (dense) {
    deltas = new Int16Array(nVerts * 3);
    for (let i = 0; i < n; i++) {
      const v = t.indices[i];
      deltas[v * 3] = q(t.deltas[i * 3]); deltas[v * 3 + 1] = q(t.deltas[i * 3 + 1]); deltas[v * 3 + 2] = q(t.deltas[i * 3 + 2]);
    }
  } else {
    const idx = new Uint16Array(n);
    deltas = new Int16Array(n * 3);
    for (let i = 0; i < n; i++) {
      idx[i] = t.indices[i];
      deltas[i * 3] = q(t.deltas[i * 3]); deltas[i * 3 + 1] = q(t.deltas[i * 3 + 1]); deltas[i * 3 + 2] = q(t.deltas[i * 3 + 2]);
    }
    idxChunks.push(idx);
  }
  targetMeta.push({ name, dense, scale, count: dense ? nVerts : n, idxOffset: dense ? -1 : idxCount, deltaOffset: deltaCount });
  if (!dense) idxCount += n;
  deltaCount += deltas.length;
  deltaChunks.push(deltas);
  if (name.startsWith('ears/') || name.startsWith('eyebrows/') || name.startsWith('nose/') || name.startsWith('mouth/') || name.startsWith('chin/') || name.startsWith('cheek/')) {
    targetVertexSets[name] = t.indices;
  }
}
const idxAll = new Uint16Array(idxCount);
const deltaAll = new Int16Array(deltaCount);
{ let o = 0; for (const c of idxChunks) { idxAll.set(c, o); o += c.length; } }
{ let o = 0; for (const c of deltaChunks) { deltaAll.set(c, o); o += c.length; } }
log(targetMeta.length, 'cibles,', deltaCount, 'valeurs');
const macro = JSON.parse(readText(path.join(MPFB, 'targets/macrodetails/macro.json')));
const targetJson = JSON.parse(readText(path.join(MPFB, 'targets/target.json')));

// ------------------------------------------------------------------ 3. repères du visage (dérivés géométriquement)
log('repères du visage');
const lashMhclo = parseMhclo(readText(path.join(PACKS, 'eyelashes/eyelashes01/eyelashes01.mhclo')));
const lashRefs = new Set();
for (const r of lashMhclo.refs) r.v.forEach((v, i) => { if (r.w[i] > 0.25) lashRefs.add(v); });
const browMhclo = parseMhclo(readText(path.join(PACKS, 'eyebrows/eyebrow001/eyebrow001.mhclo')));
const browObj = parseObj(readText(path.join(PACKS, 'eyebrows/eyebrow001', browMhclo.obj_file)));
const browProxy = { positions: browObj.positions, refs: browMhclo.refs.flatMap((r) => r.v), refWeights: browMhclo.refs.flatMap((r) => r.w) };
const landmarks = deriveLandmarks({ positions: obj.positions, groups, uvLayers, targetVertexSets, mirror: mirror.mirror, lashRefs, browProxy, jointCubes });
const calibFile = path.join(path.dirname(new URL(import.meta.url).pathname), 'landmarks-calibrated.json');
if (fs.existsSync(calibFile)) {
  // correspondance calibrée sur des rendus MakeHuman (tools/calibrate-landmarks.mjs) : prime sur la dérivation géométrique
  const cal = JSON.parse(fs.readFileSync(calibFile, 'utf8'));
  let nf = 0; let np = 0;
  const MAX_ERR = 25; // px : au-delà, la détection n'est pas cohérente d'un sujet à l'autre → on garde la dérivation géométrique
  cal.frontal.forEach((c, i) => { if (c && c.err <= MAX_ERR && i !== 27 && i !== 32) { landmarks.frontal[i] = { v: c.v, w: c.w }; nf++; } });
  // profil : mêmes sommets que les repères de face de même sens (cohérence entre les deux vues pour l'ajustement)
  const shared = { sellion: 33, dorsum: 41, tip: 62, subnasale: 37, upperLip: 47, stomion: 57, lowerLip: 53 };
  landmarks.profile.forEach((p) => { const fi = shared[p.id]; if (fi !== undefined) { p.v = landmarks.frontal[fi].v; p.w = landmarks.frontal[fi].w; np++; } });
  log('repères calibrés appliqués :', nf, 'de face,', np, 'de profil');
}
// symétrie gauche/droite des repères de face : un seul sommet choisi par paire (le mieux calibré), l'autre par la table miroir
{
  const PAIRS = [[15, 19], [16, 20], [17, 21], [18, 22], [23, 28], [24, 29], [25, 30], [26, 31], [34, 40], [35, 39], [36, 38], [42, 43], [44, 50], [45, 49], [46, 48], [51, 55], [52, 54], [56, 58], [59, 61], [63, 67], [64, 68], [65, 69], [66, 70], [0, 14], [1, 13], [2, 12], [3, 11], [4, 10], [5, 9], [6, 8]];
  const calErr = (i) => (fs.existsSync(calibFile) ? (JSON.parse(fs.readFileSync(calibFile, 'utf8')).frontal[i]?.err ?? 99) : 99);
  const mirrorLm = (lm) => ({ v: lm.v.map((v) => mirror.mirror[v] ?? v), w: lm.w });
  const sideOf = (lm) => Math.sign(lm.v.reduce((a, v, k) => a + lm.w[k] * obj.positions[v * 3], 0));
  let fixed = 0;
  for (const [l, r] of PAIRS) { // l : côté gauche de l'image = −X du sujet ; r : +X
    const useL = calErr(l) <= calErr(r);
    const src = useL ? landmarks.frontal[l] : landmarks.frontal[r];
    const wantSign = useL ? -1 : 1;
    const base = sideOf(src) === wantSign || sideOf(src) === 0 ? src : mirrorLm(src);
    landmarks.frontal[useL ? l : r] = base;
    landmarks.frontal[useL ? r : l] = mirrorLm(base);
    fixed++;
  }
  log('paires de repères symétrisées :', fixed);
}

// ------------------------------------------------------------------ 4. écriture du maillage + cibles
const sliders = buildSliderCatalog(targetJson, macro, targetMeta.map((t) => t.name));
writePack(path.join(OUT, 'basemesh.p3d'), {
  description: 'MakeHuman hm08 basemesh (CC0)', units: 'decimetres', up: 'y', forward: 'z',
  vertexCount: nVerts, quadCount: obj.faces.length, groups, jointCubes, uvLayers: Object.fromEntries(Object.entries(uvLayers).map(([k, v]) => [k, v.faces])),
  groupsByRange: config.groups_by_range, landmarks
}, {
  positions: Float32Array.from(obj.positions), quads, quadUv, mirror: Int32Array.from({ length: nVerts }, (_, i) => mirror.mirror[i] ?? i)
});
const targetsBytes = writePack(path.join(OUT, 'targets.p3d.gz'), { description: 'cibles MakeHuman (CC0), déplacements quantifiés Int16 × scale', vertexCount: nVerts, targets: targetMeta }, { indices: idxAll, deltas: deltaAll });
log('targets.p3d.gz :', (targetsBytes / 1e6).toFixed(1), 'Mo bruts,', (fs.statSync(path.join(OUT, 'targets.p3d.gz')).size / 1e6).toFixed(1), 'Mo compressés');
fs.writeFileSync(path.join(OUT, 'macro.json'), JSON.stringify(macro, null, 1));
fs.writeFileSync(path.join(OUT, 'sliders.json'), JSON.stringify(sliders, null, 1));

// ------------------------------------------------------------------ 5. squelettes
log('squelettes');
for (const rigName of ['game_engine', 'default_no_toes']) {
  const rig = JSON.parse(readText(path.join(MPFB, `rigs/standard/rig.${rigName}.json`)));
  const weightsFile = path.join(MPFB, `rigs/standard/weights.${rigName === 'default_no_toes' ? 'default' : rigName}.json`);
  const w = JSON.parse(readText(weightsFile));
  const bones = {};
  for (const [name, b] of Object.entries(rig)) {
    const end = (e) => (e.strategy === 'CUBE' ? { cube: e.cube_name } : e.strategy === 'VERTEX' ? { vertex: e.vertex_index } : { mean: e.vertex_indices });
    bones[name] = { parent: b.parent || null, head: end(b.head), tail: end(b.tail), roll: b.roll || 0 };
  }
  const weights = {};
  for (const [bone, list] of Object.entries(w.weights)) if (bones[bone]) weights[bone] = list.map(([v, x]) => [v, +x.toFixed(5)]);
  fs.writeFileSync(path.join(OUT, 'rigs', rigName + '.json'), JSON.stringify({ name: rigName, license: 'CC0', source: 'MakeHuman / MPFB', bones, weights }));
}

// ------------------------------------------------------------------ 6. proxys : yeux, sourcils, cils, vêtements, cheveux, accessoires
log('proxys');
const packIndex = readPackIndex(path.join(PACKS, 'packs'));
const CC0_HEADER = /explicitly released as CC0|license:?\s*CC-?0/i;
/** Licence et auteur d'un actif : d'abord l'index des packs communautaires MPFB, sinon l'en-tête du fichier. */
function licenseOf(id, file) {
  const meta = packIndex[id];
  if (meta?.license) return { license: meta.license, author: meta.author === 'makehuman_system' ? 'MakeHuman' : meta.author, source: meta.source || '' };
  if (CC0_HEADER.test(readText(file).slice(0, 3000))) return { license: 'CC0', author: 'MakeHuman', source: '' };
  return { license: 'inconnue', author: '', source: '' };
}
function imageInfo(src) {
  const out = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'hasAlpha', src], { encoding: 'utf8' });
  return { width: +(/pixelWidth: (\d+)/.exec(out)?.[1] ?? 0), hasAlpha: /hasAlpha: yes/.test(out) };
}
/** Recompression d'une image avec sips : PNG (alpha) ou JPEG, bord max `size`. Renvoie le chemin relatif à resources/. */
function convertTexture(src, rel, size, quality = 85) {
  const dst = path.join(OUT, rel);
  if (fs.existsSync(dst)) return rel;
  const args = ['-s', 'format', rel.endsWith('.jpg') ? 'jpeg' : 'png'];
  if (rel.endsWith('.jpg')) args.push('-s', 'formatOptions', String(quality));
  if (size) args.push('-Z', String(size));
  execFileSync('sips', [...args, src, '--out', dst], { stdio: 'ignore' });
  return rel;
}
const credits = []; // { kind, id, label, author, license, source }

/**
 * Convertit un proxy .mhclo (+ .obj, .mhmat) en resources/proxies/<id>.p3d[.gz] et ses textures.
 * Renvoie la fiche pour assets.json. Les textures gardent leur nom « <kind>_<base>.png » pour les yeux/sourcils/cils (v1),
 * et prennent « <kind>_<id>.<png|jpg> » pour les vêtements et cheveux.
 */
function convertProxy(kind, dir, id, { material, textureKey = 'diffuseTexture', alpha, gz = false, texSize = 1024, label, category, altMaterials = false, legacyTextureName = false } = {}) {
  const mhcloFile = listFiles(dir, '.mhclo')[0] || listFiles(dir, '.proxy')[0];
  const mhclo = parseMhclo(readText(mhcloFile));
  const mesh = parseObj(readText(path.join(dir, mhclo.obj_file)));
  const matFile = material || (mhclo.material ? path.resolve(dir, mhclo.material) : listFiles(dir, '.mhmat')[0] || null); // sans ligne « material » : l'unique .mhmat du dossier
  const mat = matFile && fs.existsSync(matFile) ? parseMhmat(readText(matFile)) : {};
  const lic = licenseOf(id, mhcloFile);
  let texture = null;
  let useAlpha = alpha;
  if (mat[textureKey]) {
    const texSrc = path.resolve(path.dirname(matFile), mat[textureKey]);
    if (fs.existsSync(texSrc)) {
      const info = imageInfo(texSrc);
      if (useAlpha === undefined) useAlpha = mat.transparent === 'True' || (mat.transparent === undefined && info.hasAlpha);
      const name = legacyTextureName ? `${kind}_${path.basename(texSrc, path.extname(texSrc))}.png` : `${kind}_${id}.${useAlpha ? 'png' : 'jpg'}`;
      texture = convertTexture(texSrc, 'textures/' + name, texSize);
    }
  }
  useAlpha = !!useAlpha;
  // matières alternatives (sous-dossiers avec un .mhmat) : même maillage, autre texture ; pour les textures à alpha
  // (cheveux), la couleur est stockée en JPEG et l'alpha repris de la texture de base (même découpe UV)
  const materials = [];
  if (altMaterials) {
    for (const sub of fs.readdirSync(dir).sort()) {
      const sdir = path.join(dir, sub);
      if (!fs.statSync(sdir).isDirectory()) continue;
      const smat = listFiles(sdir, '.mhmat')[0];
      if (!smat) continue;
      const m = parseMhmat(readText(smat));
      if (!m.diffuseTexture) continue;
      const src = path.resolve(sdir, m.diffuseTexture);
      if (!fs.existsSync(src)) continue;
      const slic = licenseOf(sub, smat);
      if (slic.license !== 'CC0') { log('  matière ignorée (licence', slic.license + ') :', sub); continue; }
      const tex = convertTexture(src, `textures/${kind}_${id}__${sub}.jpg`, texSize);
      const thumbSrc = listFiles(sdir, '.thumb')[0];
      const thumb = thumbSrc ? convertTexture(thumbSrc, `thumbs/${sub}.png`, 128) : null;
      materials.push({ id: sub, label: materialLabel(sub, id), texture: tex, alphaFrom: useAlpha ? texture : null, thumb, author: slic.author, license: slic.license });
      credits.push({ kind: 'matière', id: sub, label: `${label ?? id} · ${materialLabel(sub, id)}`, ...slic });
    }
  }
  // triangulation (les proxys mélangent quads, triangles et polygones)
  const tris = [];
  const triUv = [];
  for (const f of mesh.faces) {
    for (let k = 1; k + 1 < f.v.length; k++) {
      tris.push(f.v[0], f.v[k], f.v[k + 1]);
      for (const c of [0, k, k + 1]) triUv.push(mesh.uvs[f.vt[c] * 2] ?? 0, mesh.uvs[f.vt[c] * 2 + 1] ?? 0);
    }
  }
  const refs = new Uint32Array(mhclo.refs.length * 3);
  const refW = new Float32Array(mhclo.refs.length * 3);
  const refD = new Float32Array(mhclo.refs.length * 3);
  mhclo.refs.forEach((r, i) => { refs.set(r.v, i * 3); refW.set(r.w, i * 3); refD.set(r.d, i * 3); });
  if (mhclo.refs.length !== mesh.positions.length / 3) log('  attention :', id, 'refs', mhclo.refs.length, '≠ sommets', mesh.positions.length / 3);
  const thumbSrc = listFiles(dir, '.thumb')[0];
  const thumb = thumbSrc ? convertTexture(thumbSrc, `thumbs/${id}.png`, 128) : null;
  const file = `proxies/${id}.p3d${gz ? '.gz' : ''}`;
  const meta = {
    kind, id, name: mhclo.name || id, label: label ?? mhclo.name ?? id, category: category ?? kind, uuid: mhclo.uuid, license: lic.license, author: lic.author, source: lic.source,
    tags: mhclo.tags, scale: mhclo.scale, zDepth: mhclo.zDepth, deleteVerts: gz ? [] : mhclo.deleteVerts, deleteCount: mhclo.deleteVerts.length,
    texture: texture ? texture.replace(/^textures\//, '') : null, alpha: useAlpha, thumb,
    material: { diffuseColor: mat.diffuseColor, backfaceCull: mat.backfaceCull !== 'False' }, materials,
    vertexCount: mesh.positions.length / 3, triangleCount: tris.length / 3
  };
  const sections = { positions: Float32Array.from(mesh.positions), triangles: Uint32Array.from(tris), triUv: Float32Array.from(triUv), refs, refWeights: refW, refOffsets: refD };
  if (gz) sections.deleteVerts = Uint32Array.from(mhclo.deleteVerts); // en section binaire pour les vêtements (jusqu'à plusieurs milliers d'indices)
  writePack(path.join(OUT, file), meta, sections);
  credits.push({ kind, id, label: meta.label, ...lic });
  return { id, label: meta.label, category: meta.category, file, texture, alpha: useAlpha, thumb, zDepth: mhclo.zDepth, tags: mhclo.tags, deleteCount: mhclo.deleteVerts.length, vertexCount: meta.vertexCount, license: lic.license, author: lic.author, materials };
}

// --- yeux, sourcils, cils (v1)
const proxies = { eyes: [], eyebrows: [], eyelashes: [] };
proxies.eyes.push(convertProxy('eyes', path.join(PACKS, 'eyes/low-poly'), 'eyes_low-poly', { material: path.join(PACKS, 'eyes/materials/brown.mhmat'), alpha: false, legacyTextureName: true }).id);
const eyeMaterials = {};
for (const c of EYE_COLORS) {
  const src = path.join(PACKS, 'eyes/materials', c + '_eye.png');
  if (fs.existsSync(src)) eyeMaterials[c] = convertTexture(src, `textures/eye_${c}.png`, 512).replace(/^textures\//, '');
}
for (const d of fs.readdirSync(path.join(PACKS, 'eyebrows')).sort()) {
  const dir = path.join(PACKS, 'eyebrows', d);
  if (fs.statSync(dir).isDirectory() && listFiles(dir, '.mhclo').length) proxies.eyebrows.push(convertProxy('eyebrows', dir, d, { alpha: true, legacyTextureName: true }).id);
}
for (const d of fs.readdirSync(path.join(PACKS, 'eyelashes')).sort()) {
  const dir = path.join(PACKS, 'eyelashes', d);
  if (fs.statSync(dir).isDirectory() && listFiles(dir, '.mhclo').length) proxies.eyelashes.push(convertProxy('eyelashes', dir, d, { alpha: true, legacyTextureName: true }).id);
}

// --- vêtements, chaussures, chapeaux, lunettes (v2)
log('vêtements et accessoires');
const CLOTHES_LABELS = {
  male_casualsuit01: 'Tenue décontractée homme 1', male_casualsuit02: 'Tenue décontractée homme 2', male_casualsuit03: 'Tenue décontractée homme 3',
  male_casualsuit04: 'Tenue décontractée homme 4', male_casualsuit05: 'Tenue décontractée homme 5', male_casualsuit06: 'Tenue décontractée homme 6',
  male_elegantsuit01: 'Costume homme', male_worksuit01: 'Bleu de travail',
  female_casualsuit01: 'Tenue décontractée femme 1', female_casualsuit02: 'Tenue décontractée femme 2', female_elegantsuit01: 'Tailleur femme', female_sportsuit01: 'Tenue de sport femme',
  shoes01: 'Chaussures 1', shoes02: 'Chaussures 2', shoes03: 'Chaussures 3', shoes04: 'Chaussures 4', shoes05: 'Chaussures 5', shoes06: 'Chaussures 6',
  fedora01: 'Fedora', fedora_cocked: 'Fedora incliné', aethelraed_unraed_cloche_hat: 'Chapeau cloche', grinsegold_uncle_joshis_hat: 'Chapeau de brousse',
  joepal_xmas_cap: 'Bonnet de Noël', jujube_newsboy_cap: 'Casquette gavroche',
  culturalibre_doc_ock_glasses: 'Lunettes rondes (Doc Ock)', ews_3d_glasses: 'Lunettes 3D', frankyaye_glasses_library_male: 'Lunettes de lecture',
  kwnet_at_optical_glasses: 'Lunettes de vue', spamrakuen_sagerfrogs_glasses_01: 'Lunettes Sagerfrog 1', spamrakuen_sagerfrogs_glasses_02: 'Lunettes Sagerfrog 2',
  spamrakuen_sagerfrogs_glasses_03: 'Lunettes Sagerfrog 3', spamrakuen_sagerfrogs_glasses_04: 'Lunettes Sagerfrog 4', spamrakuen_tbm_glasses_frames_01: 'Montures fines',
  toigo_round_glasses_leopard: 'Lunettes rondes léopard'
};
const HAIR_LABELS = { afro01: 'Afro', bob01: 'Carré 1', bob02: 'Carré 2', braid01: 'Tresse', long01: 'Longs', ponytail01: 'Queue de cheval', short01: 'Courts 1', short02: 'Courts 2', short03: 'Courts 3', short04: 'Courts 4' };
const CLOTHES_SKIP = new Set(['toigo_maga_hat', 'jujube_bag_on_head']); // slogan politique / masque : hors sujet pour l'outil
const MATERIAL_LABELS = {
  toigo_male_casual_suit_01_khaki: 'kaki', toigo_male_casual_suit_01_purple_shirt: 'chemise violette', toigo_male_casual_suit_01_purple_shirt_with_black_jeans: 'chemise violette, jean noir',
  toigo_male_casual_suit_01_red_shirt_with_black_jeans: 'chemise rouge, jean noir', toigo_male_casual_suit_01_teal_shirt_with_black_jeans: 'chemise bleu canard, jean noir',
  toigo_male_casual_suit_01_white_shirt: 'chemise blanche', toigo_male_casual_suit_01_yellow_shirt: 'chemise jaune',
  toigo_male_elegant_suit_blue_pinstripe_with_paisley_tie: 'bleu rayé, cravate cachemire', toigo_male_elegant_suit_blue_with_red_striped_tie: 'bleu, cravate rayée rouge',
  toigo_male_elegant_suit_brown: 'marron', toigo_male_elegant_suit_burgundy: 'bordeaux', toigo_male_elegant_suit_eggplant: 'aubergine', toigo_male_elegant_suit_gray: 'gris',
  toigo_male_elegant_suit_gray_pinstripe_with_paisley_tie: 'gris rayé, cravate cachemire', toigo_male_elegant_suit_olive: 'olive', toigo_male_elegant_suit_teal: 'bleu canard'
};
const COLOR_WORDS = { brown: 'châtain', gray: 'gris', red: 'rouge', green: 'vert', black: 'noir', blond: 'blond', blonde: 'blond', gold: 'doré', golden: 'doré', platinum: 'platine', pink: 'rose', violet: 'violet', ginger: 'roux', ash: 'cendré', fuchsia: 'fuchsia', teal: 'bleu canard', strawberry: 'blond vénitien', auburn: 'auburn', blue: 'bleu', deep: 'profond' };
function materialLabel(matId, assetId) {
  if (MATERIAL_LABELS[matId]) return MATERIAL_LABELS[matId];
  const stem = assetId.replace(/(\D+)(\d+)/, '$1_$2'); // short02 → short_02
  const words = matId.replace(/^[a-z0-9]+_/, '').replace(stem + '_', '').replace(assetId + '_', '').replace('deep_red', 'rouge profond').split('_').filter(Boolean);
  const fr = words.map((w) => COLOR_WORDS[w] ?? w);
  return fr.length ? fr.join(' ') : matId;
}
function categoryOf(id, tags) {
  const t = tags.map((x) => x.toLowerCase());
  if (id.includes('shoes') || t.includes('shoes')) return 'shoes';
  if (id.includes('glasses') || t.includes('glasses')) return 'glasses';
  if (t.includes('hats') || /hat|_cap\b|cap$/.test(id)) return 'hat';
  return 'clothes';
}
const clothes = [];
for (const d of fs.readdirSync(path.join(PACKS, 'clothes')).sort()) {
  const dir = path.join(PACKS, 'clothes', d);
  if (!fs.statSync(dir).isDirectory() || !listFiles(dir, '.mhclo').length || CLOTHES_SKIP.has(d)) continue;
  const lic = licenseOf(d, listFiles(dir, '.mhclo')[0]);
  if (lic.license !== 'CC0') { log('  ignoré (licence', lic.license + ') :', d); continue; }
  const tags = parseMhclo(readText(listFiles(dir, '.mhclo')[0])).tags;
  const entry = convertProxy('clothes', dir, d, { gz: true, label: CLOTHES_LABELS[d] ?? d, category: categoryOf(d, tags), altMaterials: true });
  clothes.push(entry);
  log('  ', entry.category, d, entry.vertexCount, 'sommets,', entry.deleteCount, 'sommets du corps masqués,', entry.materials.length, 'matières alt.');
}
log('cheveux');
const hair = [];
for (const d of fs.readdirSync(path.join(PACKS, 'hair')).sort()) {
  const dir = path.join(PACKS, 'hair', d);
  if (!fs.statSync(dir).isDirectory() || !listFiles(dir, '.mhclo').length) continue;
  const lic = licenseOf(d, listFiles(dir, '.mhclo')[0]);
  if (lic.license !== 'CC0') { log('  ignoré (licence', lic.license + ') :', d); continue; }
  const entry = convertProxy('hair', dir, d, { gz: true, alpha: true, label: HAIR_LABELS[d] ?? d, category: 'hair', altMaterials: true });
  hair.push(entry);
  log('  ', d, entry.vertexCount, 'sommets,', entry.materials.length, 'matières alt.');
}

// ------------------------------------------------------------------ 7. peaux (de base + supplémentaires CC0)
log('peaux');
const SKINS_EXTRA = {
  young_caucasian_female2: 'Jeune · européenne 2', young_caucasian_male2: 'Jeune · européen 2',
  young_caucasian_female_special_suit: 'Combinaison peinte · femme', young_caucasian_male_special_suit: 'Combinaison peinte · homme',
  onlytheghosts_young_eurasian_female: 'Jeune · eurasienne', onlytheghosts_middle_aged_eurasian_female: 'Âge moyen · eurasienne',
  onlytheghosts_old_eurasian_female: 'Âgée · eurasienne', onlytheghosts_old_eurasian_male: 'Âgé · eurasien',
  toigo_light_skin_female_freckles: 'Jeune · claire, taches de rousseur · femme', toigo_light_skin_female_ginger: 'Jeune · rousse · femme',
  toigo_light_skin_female_bronze: 'Jeune · bronzée · femme', toigo_light_skin_with_natural_makeup: 'Jeune · maquillage naturel · femme',
  toigo_light_skin_male_freckles: 'Jeune · claire, taches de rousseur · homme', toigo_light_skin_male_ginger: 'Jeune · roux · homme', toigo_light_skin_male_bronze: 'Jeune · bronzé · homme',
  darthfurby_caucasian_female: 'Jeune · européenne 3', callharvey3d_midtoned_female: 'Jeune · médium · femme', skalldyrssuppe_creamy_female: 'Jeune · claire crème · femme',
  'flower-angel_red_head_skin': 'Jeune · rousse 2 · femme', mindfront_aksel_skin: 'Âge moyen · européen 2'
};
const skins = [];
for (const name of [...SKINS, ...Object.keys(SKINS_EXTRA)]) {
  const dir = path.join(PACKS, 'skins', name);
  const mhmatFile = listFiles(dir, '.mhmat')[0];
  if (!mhmatFile) { log('  peau absente :', name); continue; }
  const lic = licenseOf(name, mhmatFile);
  if (lic.license !== 'CC0') { log('  peau ignorée (licence', lic.license + ') :', name); continue; }
  const mat = parseMhmat(readText(mhmatFile));
  const tex = path.join(dir, mat.diffuseTexture);
  if (!fs.existsSync(tex)) { log('  texture absente :', name); continue; }
  const dst = path.join(OUT, 'skins', name + '.jpg');
  if (!fs.existsSync(dst)) execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', '-Z', String(TEX_SIZE), tex, '--out', dst], { stdio: 'ignore' });
  const [age, origin, sex] = SKINS_EXTRA[name] ? [null, null, /female|femme/.test(name + SKINS_EXTRA[name]) ? 'female' : 'male'] : name.split('_');
  skins.push({ id: name, file: 'skins/' + name + '.jpg', age, origin, sex, label: SKINS_EXTRA[name], license: lic.license, author: lic.author, source: 'MakeHuman' });
  credits.push({ kind: 'peau', id: name, label: SKINS_EXTRA[name] ?? name, ...lic });
}

fs.writeFileSync(path.join(OUT, 'assets.json'), JSON.stringify({ skins, eyes: proxies.eyes, eyeMaterials, eyebrows: proxies.eyebrows, eyelashes: proxies.eyelashes, clothes, hair }, null, 1));
const byAuthor = {};
for (const c of credits) (byAuthor[c.author || 'inconnu'] ||= []).push(c);
fs.writeFileSync(path.join(OUT, 'CREDITS.md'), `# Crédits des données

Toutes les données de ce dossier proviennent de **MakeHuman** et de sa communauté, sous licence **CC0 1.0** (domaine public).
Le maillage de base hm08, les cibles, les squelettes, les peaux de base, les yeux, sourcils, cils, vêtements et cheveux
« système » ont été publiés en CC0 en septembre 2020 par Data Collection AB, Joel Palmius et Jonas Hauquier, et sont
distribués avec l'extension **MPFB** pour Blender (https://static.makehumancommunity.org/mpfb.html). Les actifs
communautaires (chapeaux, lunettes, matières alternatives, peaux supplémentaires) viennent des packs MPFB, dont l'index
(\`packs/*.json\`) indique pour chacun la licence CC0 choisie par son auteur sur makehumancommunity.org.

Elles ont été converties par \`tools/convert-mpfb.mjs\` (quantification des cibles, recompression des textures en JPEG/PNG,
triangulation des proxys) ; le format est documenté dans \`src/core/pack.ts\`. Les cartes de normales et d'occlusion ne sont
pas reprises. Aucune donnée sous droit d'auteur n'est incluse ; les actifs dont la licence n'est pas CC0 sont ignorés.

## Actifs par auteur

${Object.entries(byAuthor).sort(([a], [b]) => (a === 'MakeHuman' ? -1 : b === 'MakeHuman' ? 1 : a.localeCompare(b))).map(([author, list]) => `### ${author}\n\n` + list.map((c) => `- ${c.kind} \`${c.id}\` — ${c.label} (${c.license}${c.source ? `, ${c.source}` : ''})`).join('\n')).join('\n\n')}
`);
log('terminé →', OUT, '·', clothes.length, 'vêtements/accessoires,', hair.length, 'cheveux,', skins.length, 'peaux');
