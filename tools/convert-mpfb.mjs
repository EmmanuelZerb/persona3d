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
import { readText, parseObj, parseTarget, parseMhclo, parseMhmat, parseMirror, listFiles, writePack } from './mpfb-formats.mjs';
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
for (const d of ['rigs', 'proxies', 'skins', 'textures']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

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

// ------------------------------------------------------------------ 6. proxys : yeux, sourcils, cils
log('yeux, sourcils, cils');
function convertTexture(src, dstName, size) {
  const dst = path.join(OUT, 'textures', dstName);
  if (fs.existsSync(dst)) return dstName;
  const args = ['-s', 'format', dstName.endsWith('.jpg') ? 'jpeg' : 'png'];
  if (dstName.endsWith('.jpg')) args.push('-s', 'formatOptions', '88');
  if (size) args.push('-Z', String(size));
  execFileSync('sips', [...args, src, '--out', dst], { stdio: 'ignore' });
  return dstName;
}
function convertProxy(kind, dir, outName, { material, textureKey = 'diffuseTexture', alpha = true } = {}) {
  const mhcloFile = listFiles(dir, '.mhclo')[0] || listFiles(dir, '.proxy')[0];
  const mhclo = parseMhclo(readText(mhcloFile));
  const mesh = parseObj(readText(path.join(dir, mhclo.obj_file)));
  const matFile = material || (mhclo.material ? path.resolve(dir, mhclo.material) : null);
  const mat = matFile && fs.existsSync(matFile) ? parseMhmat(readText(matFile)) : {};
  let texture = null;
  if (mat[textureKey]) {
    const texSrc = path.resolve(path.dirname(matFile), mat[textureKey]);
    if (fs.existsSync(texSrc)) texture = convertTexture(texSrc, `${kind}_${path.basename(texSrc, path.extname(texSrc))}.png`, 1024);
  }
  // triangulation (les proxys mélangent quads et triangles)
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
  if (mhclo.refs.length !== mesh.positions.length / 3) log('  attention :', outName, 'refs', mhclo.refs.length, '≠ sommets', mesh.positions.length / 3);
  writePack(path.join(OUT, 'proxies', outName + '.p3d'), {
    kind, name: mhclo.name || outName, uuid: mhclo.uuid, license: 'CC0', tags: mhclo.tags, scale: mhclo.scale, zDepth: mhclo.zDepth,
    deleteVerts: mhclo.deleteVerts, texture, alpha, material: { diffuseColor: mat.diffuseColor, backfaceCull: mat.backfaceCull !== 'False' },
    vertexCount: mesh.positions.length / 3, triangleCount: tris.length / 3
  }, { positions: Float32Array.from(mesh.positions), triangles: Uint32Array.from(tris), triUv: Float32Array.from(triUv), refs, refWeights: refW, refOffsets: refD });
  return outName;
}
const proxies = { eyes: [], eyebrows: [], eyelashes: [] };
proxies.eyes.push(convertProxy('eyes', path.join(PACKS, 'eyes/low-poly'), 'eyes_low-poly', { material: path.join(PACKS, 'eyes/materials/brown.mhmat') }));
const eyeMaterials = {};
for (const c of EYE_COLORS) {
  const src = path.join(PACKS, 'eyes/materials', c + '_eye.png');
  if (fs.existsSync(src)) eyeMaterials[c] = convertTexture(src, `eye_${c}.png`, 512);
}
for (const d of fs.readdirSync(path.join(PACKS, 'eyebrows')).sort()) {
  const dir = path.join(PACKS, 'eyebrows', d);
  if (fs.statSync(dir).isDirectory() && listFiles(dir, '.mhclo').length) proxies.eyebrows.push(convertProxy('eyebrows', dir, d));
}
for (const d of fs.readdirSync(path.join(PACKS, 'eyelashes')).sort()) {
  const dir = path.join(PACKS, 'eyelashes', d);
  if (fs.statSync(dir).isDirectory() && listFiles(dir, '.mhclo').length) proxies.eyelashes.push(convertProxy('eyelashes', dir, d));
}

// ------------------------------------------------------------------ 7. peaux
log('peaux');
const skins = [];
for (const name of SKINS) {
  const dir = path.join(PACKS, 'skins', name);
  const mhmatFile = listFiles(dir, '.mhmat')[0];
  if (!mhmatFile) { log('  peau absente :', name); continue; }
  const mat = parseMhmat(readText(mhmatFile));
  const tex = path.join(dir, mat.diffuseTexture);
  if (!fs.existsSync(tex)) { log('  texture absente :', name); continue; }
  const dst = path.join(OUT, 'skins', name + '.jpg');
  if (!fs.existsSync(dst)) execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '85', '-Z', String(TEX_SIZE), tex, '--out', dst], { stdio: 'ignore' });
  const [age, origin, sex] = name.split('_');
  skins.push({ id: name, file: 'skins/' + name + '.jpg', age, origin, sex, license: 'CC0', source: 'MakeHuman' });
}

fs.writeFileSync(path.join(OUT, 'assets.json'), JSON.stringify({ skins, eyes: proxies.eyes, eyeMaterials, eyebrows: proxies.eyebrows, eyelashes: proxies.eyelashes }, null, 1));
fs.writeFileSync(path.join(OUT, 'CREDITS.md'), `# Crédits des données

Toutes les données de ce dossier proviennent de **MakeHuman** (base hm08, cibles, squelettes, peaux, yeux, sourcils, cils),
publiées sous licence **CC0 1.0** (domaine public) en septembre 2020 par Data Collection AB, Joel Palmius et Jonas Hauquier,
et distribuées avec l'extension **MPFB** pour Blender (https://static.makehumancommunity.org/mpfb.html).

Elles ont été converties par \`tools/convert-mpfb.mjs\` (quantification des cibles, recompression des textures) ;
le format est documenté dans \`src/core/pack.ts\`. Aucune donnée sous droit d'auteur n'est incluse.
`);
log('terminé →', OUT);
