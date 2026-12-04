// Calibre la correspondance repères ↔ sommets du maillage hm08 à partir des rendus synthétiques
// (tests/fixtures/synth_*.png, personnages MakeHuman dont la morphologie est connue : synth_*.json).
//
// Principe : on reconstruit dans l'application le même personnage (macros + cibles), on projette tous les
// sommets du corps avec la caméra exacte du rendu Blender (85 mm, capteur 36 mm, 1024 px, caméra à 1,15 m
// du centre des yeux), on détecte les repères sur le rendu (clmtrackr pour la face, silhouette pour le
// profil) et, pour chaque repère, on retient le sommet visible le plus proche sur l'ensemble des sujets.
// Aucune personne réelle : seulement des rendus MakeHuman (CC0).
//
//   npm run build && node tools/calibrate-landmarks.mjs   → tools/landmarks-calibrated.json, puis npm run convert
import { _electron as electron } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const SUBJECTS = ['synth_a', 'synth_b', 'synth_c'];
// cible MakeHuman → curseur (identifiant, signe)
const TARGET_TO_SLIDER = {
  'nose/nose-scale-horiz-incr': ['nose.nose-scale-horiz-decr-incr', 1], 'nose/nose-scale-vert-decr': ['nose.nose-scale-vert-decr-incr', -1],
  'chin/chin-prominent-incr': ['chin.chin-prominent-decr-incr', 1], 'chin/chin-width-decr': ['chin.chin-width-decr-incr', -1],
  'eyes/l-eye-trans-in': ['eyes.eye-trans-in-out', -1], 'eyes/r-eye-trans-in': ['eyes.eye-trans-in-out', -1],
  'eyes/l-eye-scale-incr': ['eyes.eye-scale-decr-incr', 1], 'eyes/r-eye-scale-incr': ['eyes.eye-scale-decr-incr', 1],
  'mouth/mouth-scale-horiz-decr': ['mouth.mouth-scale-horiz-decr-incr', -1], 'mouth/mouth-scale-horiz-incr': ['mouth.mouth-scale-horiz-decr-incr', 1],
  'head/head-square': ['head.head-square', 1], 'head/head-oval': ['head.head-oval', 1], 'head/head-round': ['head.head-round', 1],
  'nose/nose-scale-vert-incr': ['nose.nose-scale-vert-decr-incr', 1], 'mouth/mouth-upperlip-volume-incr': ['mouth.mouth-upperlip-volume-decr-incr', 1],
  'mouth/mouth-lowerlip-volume-incr': ['mouth.mouth-lowerlip-volume-decr-incr', 1], 'cheek/l-cheek-volume-incr': ['cheek.cheek-volume-decr-incr', 1],
  'cheek/r-cheek-volume-incr': ['cheek.cheek-volume-decr-incr', 1], 'chin/chin-height-incr': ['chin.chin-height-decr-incr', 1]
};

const app = await electron.launch({ args: [resolve(ROOT, 'out/main/index.js')] });
const page = await app.firstWindow();
page.on('pageerror', (e) => console.error('PAGEERROR', e.message));
await page.waitForFunction(() => document.querySelector('#status').textContent.includes('Prêt'), null, { timeout: 120000 });

const load = async (kind, file) => {
  const b64 = readFileSync(resolve(ROOT, 'tests/fixtures', file)).toString('base64');
  await page.evaluate(async ({ kind, b64, file }) => { const bin = atob(b64); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); await window.p3d[kind].loadBuffer(bytes.buffer, file); }, { kind, b64, file });
};

const perSubject = [];
for (const name of SUBJECTS) {
  const truth = JSON.parse(readFileSync(resolve(ROOT, 'tests/fixtures', name + '.json'), 'utf8'));
  const sliders = {};
  for (const [t, w] of Object.entries(truth.targets)) { const m = TARGET_TO_SLIDER[t]; if (!m) throw new Error('cible sans curseur : ' + t); sliders[m[0]] = m[1] * w; }
  await page.evaluate(({ macro, sliders }) => { window.p3d.human.load({ macro, sliders }); window.p3d.refresh(); }, { macro: truth.macro, sliders });
  await load('front', name + '_face.png'); await load('profile', name + '_profil.png');
  await page.locator('[data-detect="frontal"]').click();
  await page.waitForFunction(() => /Repères (détectés|placés)|trace un cadre|impossible/.test(document.querySelector('#status').textContent), null, { timeout: 120000 });
  const st = await page.locator('#status').textContent();
  if (!/détectés/.test(st)) { console.warn(name + ' ignoré : ' + st); continue; }
  await page.locator('[data-detect="profile"]').click();
  await page.waitForTimeout(300);
  // projections exactes calculées par Blender (tools/render-test-faces.py)
  const projF = JSON.parse(readFileSync(resolve(ROOT, 'tests/fixtures', name + '_face_proj.json'), 'utf8'));
  const projS = JSON.parse(readFileSync(resolve(ROOT, 'tests/fixtures', name + '_profil_proj.json'), 'utf8'));
  const r = await page.evaluate(({ projF, projS }) => {
    const { res, human, front, profile } = window.p3d;
    const P = human.update(); const mesh = res.mesh; const n = mesh.vertexCount;
    const normals = window.p3d.core.computeVertexNormals(P, n, mesh.quads, [mesh.groupFaces('body')]);
    const bmin = 0;
    const projFront = projF.map((p, v) => ({ u: p[0], v: p[1], depth: p[2], nz: normals[v * 3 + 2] }));
    const projSide = projS.map((p, v) => ({ u: p[0], v: p[1], depth: p[2], nx: normals[v * 3] }));
    const nearest = (proj, px, py, keep) => {
      const cands = [];
      for (let v = 0; v < proj.length; v++) { const p = proj[v]; if (!keep(p)) continue; const d = Math.hypot(p.u - px, p.v - py); if (d < 14) cands.push({ v, d, depth: p.depth }); }
      if (!cands.length) return null;
      cands.sort((a, b) => a.depth - b.depth); // le plus proche de la caméra d'abord (visible)
      const frontMost = cands.slice(0, 6);
      frontMost.sort((a, b) => a.d - b.d);
      return frontMost[0];
    };
    const fp = front.state.points; const frontal = [];
    for (let i = 0; i < 71; i++) frontal.push(nearest(projFront, fp[i * 2], fp[i * 2 + 1], (p) => p.nz > -0.2));
    const pp = profile.state.points; const prof = [];
    for (let i = 0; i < pp.length / 2; i++) prof.push(nearest(projSide, pp[i * 2], pp[i * 2 + 1], (p) => p.nx > -0.3));
    const dbg = { tip297: projFront[297], chin732: projFront[732], det62: [fp[124], fp[125]], det7: [fp[14], fp[15]] };
    return { dbg, frontal, profile: prof, projFront: projFront.map((p) => [p.u, p.v]), projSide: projSide.map((p) => [p.u, p.v]), bmin, fp: Array.from(fp), pp: Array.from(pp) };
  }, { projF, projS });
  perSubject.push({ name, ...r });
  console.log(name, 'debug', JSON.stringify(r.dbg));
  console.log(name, 'repères de face trouvés :', r.frontal.filter(Boolean).length, '/ 71 ; profil :', r.profile.filter(Boolean).length, '/', r.profile.length);
}
await app.close();

// choix par repère : candidat (sommet) minimisant la somme des distances sur tous les sujets
const choose = (kind) => {
  const n = perSubject[0][kind].length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const cands = new Set(perSubject.map((s) => s[kind][i]?.v).filter((v) => v !== undefined));
    let best = null; let bd = Infinity;
    for (const v of cands) {
      let sum = 0;
      for (const s of perSubject) {
        const proj = (kind === 'frontal' ? s.projFront : s.projSide)[v - s.bmin];
        const pts = kind === 'frontal' ? s.fp : s.pp;
        sum += proj ? Math.hypot(proj[0] - pts[i * 2], proj[1] - pts[i * 2 + 1]) : 50;
      }
      if (sum < bd) { bd = sum; best = v; }
    }
    out.push(best === null ? null : { v: [best], w: [1], err: Math.round((bd / perSubject.length) * 10) / 10 });
  }
  return out;
};
if (perSubject.length < 2) throw new Error('moins de deux sujets détectés : calibration abandonnée');
const frontal = choose('frontal');
// le contour (0-14) et les pupilles (27, 32) restent dérivés géométriquement : la détection du contour sur les rendus
// est trop instable pour servir de référence ; on calibre les repères intérieurs (sourcils, yeux, nez, bouche)
for (let i = 0; i < 71; i++) if (i <= 14 || i === 27 || i === 32) frontal[i] = null;
const result = { note: 'Calibré sur des rendus MakeHuman synthétiques (tests/fixtures), aucune personne réelle. Repères intérieurs seulement.', subjects: perSubject.map((s) => s.name), frontal, profile: choose('profile') };
writeFileSync(resolve(ROOT, 'tools/landmarks-calibrated.json'), JSON.stringify(result, null, 1));
console.log('face : repères calibrés', result.frontal.filter(Boolean).length, '/ 71, erreur moyenne', (result.frontal.filter(Boolean).reduce((a, b) => a + b.err, 0) / result.frontal.filter(Boolean).length).toFixed(1), 'px');
console.log('profil : repères calibrés', result.profile.filter(Boolean).length, '/', result.profile.length);
console.log('→ tools/landmarks-calibrated.json ; relancer npm run convert');
