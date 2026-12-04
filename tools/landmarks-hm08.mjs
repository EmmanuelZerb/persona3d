// Dérive géométriquement, sur le maillage de base hm08, les sommets correspondant aux 71 repères
// du modèle de visage de clmtrackr (photo de face) et à une liste de repères de profil.
// Chaque repère est un petit ensemble pondéré de sommets : position = Σ w_i · P[v_i].
//
// Repère MakeHuman : +X = gauche du sujet, +Y = haut, +Z = devant (unités : décimètres).
// Dans la photo de face, la gauche du sujet est à droite de l'image ; les indices clmtrackr
// « côté droit de l'image » (15-18, 28-32, 67-70) sont donc du côté +X.
//
// Numérotation clmtrackr (forme moyenne, y image vers le bas) :
//   0-14 contour (0 : tempe côté gauche de l'image, 7 : menton, 14 : tempe côté droit)
//   15-18 sourcil droit de l'image (15 extérieur → 18 intérieur), 19-22 sourcil gauche (19 ext → 22 int)
//   23-26 œil gauche de l'image (23 coin ext, 24 haut, 25 coin int, 26 bas), 27 pupille ; 63-66 intermédiaires
//   28-31 œil droit de l'image (28 ext, 29 haut, 30 int, 31 bas), 32 pupille ; 67-70 intermédiaires
//   33 racine du nez, 41 dos du nez, 62 pointe, 34-40 base (34/40 ailes hautes, 35/39 ailes, 36/38 bas, 37 sous-nez), 42/43 narines
//   44/50 commissures, 45-49 lèvre sup. (47 arc de Cupidon), 51-55 lèvre inf. (53 bas), 56-61 contour intérieur

const MEAN_SHAPE = [[25, 34.8], [24.4, 45.6], [25.8, 56.2], [28.7, 66.7], [33.6, 75.5], [40.3, 82.6], [48.4, 88], [57.8, 89.8], [67.1, 87.6], [74.9, 81.9], [81.4, 74.6], [85.9, 65.6], [88.3, 54.9], [89.4, 44.3], [88.3, 33.6],
  [81.6, 27.4], [76.6, 25.2], [69.2, 25.7], [63.3, 27.3], [31.5, 28.4], [36.4, 26], [43.9, 26.2], [49.7, 27.6],
  [36, 35.4], [41.7, 32.5], [48.1, 35.4], [41.8, 37], [42, 34.6], [77.4, 34.6], [71.5, 31.9], [65.3, 35], [71.6, 36.4], [71.4, 34],
  [56.6, 33], [50.2, 46.9], [47.5, 51.8], [50.1, 55], [57.1, 56.1], [64.1, 54.8], [66.6, 51.4], [63.6, 46.7], [56.8, 42.2], [52.1, 53.3], [61.9, 53.1],
  [45.1, 66.5], [49.3, 63.5], [54, 62.4], [57.2, 63], [60.4, 62.2], [65.2, 63.2], [69.5, 66], [66.7, 69.9], [62.8, 72.4], [57.4, 73.3], [52.1, 72.6], [48.1, 70.2],
  [51.3, 68.3], [57.4, 69], [63.4, 68.1], [63.3, 65.1], [57.3, 65.4], [51.3, 65.3], [57, 50.9],
  [38.3, 33.4], [45.4, 33.2], [45.1, 36.4], [38.6, 36.6], [74.9, 32.7], [67.9, 32.8], [68.3, 35.9], [74.8, 35.8]];

export { MEAN_SHAPE };

/** Extrema locaux (avec hystérésis) de z le long d'un profil trié par y décroissant. */
function profileExtrema(prof, z, eps = 0.004) {
  const out = []; // [{v, kind:'max'|'min'}] dans l'ordre du profil
  let dir = 0; let ref = prof[0];
  for (let i = 1; i < prof.length; i++) {
    const dz = z(prof[i]) - z(ref);
    if (dir >= 0 && dz < -eps) { if (dir > 0 || out.length === 0) out.push({ v: ref, kind: 'max' }); dir = -1; ref = prof[i]; }
    else if (dir <= 0 && dz > eps) { if (dir < 0 || out.length === 0) out.push({ v: ref, kind: 'min' }); dir = 1; ref = prof[i]; }
    else if ((dir > 0 && dz > 0) || (dir < 0 && dz < 0) || dir === 0) ref = prof[i];
  }
  return out;
}

export function deriveLandmarks({ positions: P, uvLayers, targetVertexSets, mirror, lashRefs, browProxy, jointCubes }) {
  const x = (v) => P[v * 3];
  const y = (v) => P[v * 3 + 1];
  const z = (v) => P[v * 3 + 2];
  const single = (v) => ({ v: [v], w: [1] });
  const FACE = uvLayers.face_solid.verts;
  const LIPS = uvLayers.lips_solid.verts;
  const SCALP = new Set(uvLayers.scalp_solid.verts);
  const EARS = new Set([...(targetVertexSets['ears/l-ear-scale-incr'] || []), ...(targetVertexSets['ears/r-ear-scale-incr'] || [])]);
  const NOSE = (targetVertexSets['nose/nose-scale-horiz-incr'] || []).filter((v) => v < 13380);
  const faceNoEars = FACE.filter((v) => !EARS.has(v) && !SCALP.has(v));
  const isCenter = (v) => mirror[v] === v && Math.abs(x(v)) < 1e-4;
  const argmax = (set, f) => { let best = -1; let bv = -Infinity; for (const v of set) { const s = f(v); if (s > bv) { bv = s; best = v; } } return best; };
  const need = (v, what) => { if (v < 0 || v === undefined || Number.isNaN(v)) throw new Error('repère introuvable : ' + what); return v; };
  const nearestFront = (set, px, py, r = 0.2) => {
    const c = set.filter((v) => Math.hypot(x(v) - px, y(v) - py) < r);
    return c.length ? argmax(c, z) : argmax(set, (v) => -Math.hypot(x(v) - px, y(v) - py));
  };
  const cubeMean = (name) => { const vs = jointCubes[name]; return { v: vs, w: vs.map(() => 1 / vs.length) }; };
  const mean3 = (vs) => vs.reduce((a, v) => [a[0] + x(v) / vs.length, a[1] + y(v) / vs.length, a[2] + z(v) / vs.length], [0, 0, 0]);

  // --- profil médian : sommets du corps sur x = 0, devant (z > 0.9), triés du haut vers le bas
  const eyeY = mean3(jointCubes['joint-l-eye'])[1];
  const bins = new Map(); // profil extérieur : sommet le plus en avant par tranche de hauteur (écarte narines et intérieur de la bouche)
  for (let v = 0; v < 13380; v++) {
    if (!isCenter(v) || y(v) < eyeY - 1.6 || y(v) > eyeY + 1.4 || z(v) < 0.9) continue;
    const b = Math.round(y(v) / 0.02);
    if (!bins.has(b) || z(v) > z(bins.get(b))) bins.set(b, v);
  }
  const prof = [...bins.values()].sort((a, b) => y(b) - y(a));
  const tip = need(argmax(prof.filter((v) => y(v) < eyeY), z), 'pointe du nez');
  const below = prof.filter((v) => y(v) <= y(tip));
  const ext = profileExtrema(below, z);
  const mins = ext.filter((e) => e.kind === 'min').map((e) => e.v);
  const maxs = ext.filter((e) => e.kind === 'max').map((e) => e.v);
  // sous le nez : premier minimum ; lèvre sup. : premier maximum qui suit ; jonction : minimum suivant ; lèvre inf. ; sillon ; menton avant
  const subnasale = need(mins[0], 'sous-nez');
  const lipTop = need(maxs.find((v) => y(v) < y(subnasale)), 'lèvre supérieure');
  const stomion = need(mins.find((v) => y(v) < y(lipTop)), 'jonction des lèvres');
  const lipBottom = need(maxs.find((v) => y(v) < y(stomion)), 'lèvre inférieure');
  const fold = need(mins.find((v) => y(v) < y(lipBottom)), 'sillon du menton');
  const pogonion = need(argmax(below.filter((v) => y(v) < y(fold)), z), 'menton avant');
  const menton = need(argmax(below.filter((v) => y(v) < y(pogonion) && z(v) > z(pogonion) - 0.3), (v) => -y(v)), 'menton');
  const above = prof.filter((v) => y(v) >= y(tip)).reverse(); // du nez vers le haut
  const sellion = need(argmax(above.filter((v) => y(v) > eyeY - 0.15 && y(v) < eyeY + 0.3), (v) => -z(v)), 'racine du nez'); // creux au niveau des yeux
  const dorsum = need(nearestFront(prof, 0, (y(tip) + y(sellion)) / 2, 0.12), 'dos du nez');
  const glabella = need(argmax(above.filter((v) => y(v) > y(sellion) + 0.1 && y(v) < y(sellion) + 0.7), z), 'glabelle');
  const hairline = need(argmax([...SCALP].filter((v) => isCenter(v) && z(v) > 0.5), (v) => -y(v)), 'racine des cheveux');
  if (globalThis.DBG) ['tip', 'subnasale', 'lipTop', 'stomion', 'lipBottom', 'fold', 'pogonion', 'menton', 'sellion', 'dorsum', 'glabella', 'hairline'].forEach((k, i) => DBG(k, [tip, subnasale, lipTop, stomion, lipBottom, fold, pogonion, menton, sellion, dorsum, glabella, hairline][i]));

  // --- nez : ailes = sommets du nez les plus écartés, dans une bande de hauteur
  const noseH = y(tip) - y(subnasale);
  const wing = (sign, yc, tol, set = NOSE) => need(argmax(set.filter((v) => Math.sign(x(v)) === sign && Math.abs(y(v) - yc) < tol), (v) => sign * x(v)), 'aile du nez');
  const wingL = wing(1, y(subnasale) + 0.4 * noseH, 0.45 * noseH);
  const wingR = wing(-1, y(subnasale) + 0.4 * noseH, 0.45 * noseH);
  const upperWingL = wing(1, y(tip) + 0.35 * noseH, 0.3 * noseH);
  const upperWingR = wing(-1, y(tip) + 0.35 * noseH, 0.3 * noseH);
  const wx = Math.abs(x(wingL));
  const baseL = nearestFront(faceNoEars, 0.6 * wx, y(subnasale) + 0.1 * noseH, 0.12);
  const baseR = nearestFront(faceNoEars, -0.6 * wx, y(subnasale) + 0.1 * noseH, 0.12);
  const nostrilL = nearestFront(faceNoEars, 0.35 * wx, y(subnasale) + 0.3 * noseH, 0.12);
  const nostrilR = nearestFront(faceNoEars, -0.35 * wx, y(subnasale) + 0.3 * noseH, 0.12);

  // --- bouche : commissures = extrémités de la zone des lèvres près de la jonction ; bords = bombé maximal (z) par colonne
  const cornerL = need(argmax(LIPS.filter((v) => Math.abs(y(v) - y(stomion)) < 0.12), x), 'commissure');
  const cornerR = need(argmax(LIPS.filter((v) => Math.abs(y(v) - y(stomion)) < 0.12), (v) => -x(v)), 'commissure');
  const halfW = x(cornerL);
  const lipEdge = (fx, upper) => {
    const px = fx * halfW;
    const c = LIPS.filter((v) => Math.abs(x(v) - px) < 0.05 && (upper ? y(v) > y(stomion) && y(v) < y(subnasale) : y(v) < y(stomion) && y(v) > y(fold)));
    return c.length ? argmax(c, z) : nearestFront(LIPS, px, upper ? y(lipTop) : y(lipBottom));
  };
  const seamAt = (fx) => { const px = fx * halfW; return need(argmax(LIPS.filter((v) => Math.abs(x(v) - px) < 0.08), (v) => -Math.abs(y(v) - y(stomion)) * 3 - z(v)), 'jonction'); };

  // --- yeux : marge des paupières = sommets de base auxquels s'attachent les cils
  const eyeCenter = { 1: mean3(jointCubes['joint-l-eye']), '-1': mean3(jointCubes['joint-r-eye']) };
  const lids = { 1: [...lashRefs].filter((v) => x(v) > 0), '-1': [...lashRefs].filter((v) => x(v) < 0) };
  const eyePoint = (sign, idx, pupilIdx) => {
    const set = lids[sign];
    const c = eyeCenter[sign];
    const [mx, my] = MEAN_SHAPE[idx];
    const [px, py] = MEAN_SHAPE[pupilIdx];
    const ang = Math.atan2(-(my - py), mx - px);
    return need(argmax(set, (v) => { let d = Math.atan2(y(v) - c[1], x(v) - c[0]) - ang; d = Math.atan2(Math.sin(d), Math.cos(d)); return -Math.abs(d); }), 'paupière');
  };
  const eyeCorner = (sign, outer) => need(argmax(lids[sign], (v) => (outer ? sign * x(v) : -sign * x(v))), 'coin de l’œil');

  // --- sourcils : bord supérieur du proxy sourcil, rattaché aux sommets de base
  const browPoint = (sign, frac) => {
    const { positions: BP, refs, refWeights } = browProxy;
    const n = BP.length / 3;
    const ids = [...Array(n).keys()].filter((i) => Math.sign(BP[i * 3]) === sign);
    let xo = sign > 0 ? -Infinity : Infinity; let xi = sign > 0 ? Infinity : -Infinity;
    for (const i of ids) { const bx = BP[i * 3]; if (sign > 0) { xo = Math.max(xo, bx); xi = Math.min(xi, bx); } else { xo = Math.min(xo, bx); xi = Math.max(xi, bx); } }
    const px = xo + frac * (xi - xo);
    const tol = Math.abs(xi - xo) * 0.09;
    let best = -1; let by = -Infinity;
    for (const i of ids) if (Math.abs(BP[i * 3] - px) < tol && BP[i * 3 + 1] > by) { by = BP[i * 3 + 1]; best = i; }
    if (best < 0) throw new Error('repère introuvable : sourcil');
    const v = [refs[best * 3], refs[best * 3 + 1], refs[best * 3 + 2]];
    const w = [refWeights[best * 3], refWeights[best * 3 + 1], refWeights[best * 3 + 2]];
    const s = w[0] + w[1] + w[2] || 1;
    return { v, w: w.map((a) => a / s) };
  };

  // --- contour : sommet le plus éloigné du centre (pointe du nez) dans chaque secteur angulaire, en projection de face
  const earAll = [...EARS];
  const tragusZ = Math.min(...earAll.filter((v) => x(v) > 0).map(z)) + 0.1;
  const contourSet = [];
  const zMinContour = Math.max(tragusZ, z(menton) - 0.6); // écarte le cou et le dessous de la mâchoire (silhouette vue de face)
  for (let v = 0; v < 13380; v++) if (!EARS.has(v) && !SCALP.has(v) && y(v) > y(menton) - 0.05 && y(v) < eyeY + 0.9 && z(v) > zMinContour) contourSet.push(v);
  const cx = 0; const cy = y(tip);
  const [mcx, mcy] = MEAN_SHAPE[62];
  const contour = (idx) => {
    const [mx, my] = MEAN_SHAPE[idx];
    const ang = Math.atan2(-(my - mcy), mx - mcx);
    const dev = (v) => { let d = Math.atan2(y(v) - cy, x(v) - cx) - ang; d = Math.atan2(Math.sin(d), Math.cos(d)); return Math.abs(d); };
    let sector = contourSet.filter((v) => dev(v) < 0.1);
    if (sector.length < 3) sector = [...contourSet].sort((a, b) => dev(a) - dev(b)).slice(0, 6);
    return need(argmax(sector, (v) => Math.hypot(x(v) - cx, y(v) - cy)), 'contour ' + idx);
  };

  const L = new Array(71).fill(null);
  for (let i = 0; i <= 14; i++) L[i] = single(i === 7 ? menton : contour(i));
  const browFr = [0, 0.27, 0.68, 1.0];
  browFr.forEach((f, k) => { L[15 + k] = browPoint(1, f); L[19 + k] = browPoint(-1, f); });
  L[23] = single(eyeCorner(-1, true)); L[25] = single(eyeCorner(-1, false));
  L[28] = single(eyeCorner(1, true)); L[30] = single(eyeCorner(1, false));
  for (const i of [24, 26, 63, 64, 65, 66]) L[i] = single(eyePoint(-1, i, 27));
  for (const i of [29, 31, 67, 68, 69, 70]) L[i] = single(eyePoint(1, i, 32));
  L[27] = cubeMean('joint-r-eye'); L[32] = cubeMean('joint-l-eye');
  L[33] = single(sellion); L[41] = single(dorsum); L[62] = single(tip); L[37] = single(subnasale);
  L[34] = single(upperWingR); L[40] = single(upperWingL); L[35] = single(wingR); L[39] = single(wingL);
  L[36] = single(baseR); L[38] = single(baseL); L[42] = single(nostrilR); L[43] = single(nostrilL);
  L[44] = single(cornerR); L[50] = single(cornerL); L[47] = single(lipTop); L[53] = single(lipBottom);
  L[45] = single(lipEdge(-0.65, true)); L[46] = single(lipEdge(-0.26, true)); L[48] = single(lipEdge(0.26, true)); L[49] = single(lipEdge(0.65, true));
  L[51] = single(lipEdge(0.78, false)); L[52] = single(lipEdge(0.46, false)); L[54] = single(lipEdge(-0.42, false)); L[55] = single(lipEdge(-0.75, false));
  L[56] = single(seamAt(-0.48)); L[57] = single(stomion); L[58] = single(seamAt(0.5)); L[59] = single(seamAt(0.5)); L[60] = single(stomion); L[61] = single(seamAt(-0.48));
  for (let i = 0; i < 71; i++) if (!L[i] || L[i].v.some((v) => !(v >= 0))) throw new Error('repère non trouvé : ' + i);

  const earL = [...EARS].filter((v) => x(v) > 0);
  const earC = mean3(earL);
  const tragus = need(argmax(earL.filter((v) => Math.abs(y(v) - earC[1]) < 0.2), (v) => -x(v)), 'tragus');
  const profile = [
    ['hairline', 'Racine des cheveux', hairline], ['glabella', 'Front (glabelle)', glabella], ['sellion', 'Racine du nez', sellion],
    ['dorsum', 'Dos du nez', dorsum], ['tip', 'Pointe du nez', tip], ['subnasale', 'Sous le nez', subnasale],
    ['upperLip', 'Lèvre supérieure', lipTop], ['stomion', 'Jonction des lèvres', stomion], ['lowerLip', 'Lèvre inférieure', lipBottom],
    ['fold', 'Sillon du menton', fold], ['pogonion', 'Menton (avant)', pogonion], ['menton', 'Menton (dessous)', menton],
    ['eyeOuter', 'Coin externe de l’œil', eyeCorner(1, true)], ['browOuter', 'Sourcil (extérieur)', null], ['tragus', 'Oreille (tragus)', tragus]
  ].map(([id, label, v]) => ({ id, label, ...(id === 'browOuter' ? L[15] : single(v)) }));

  const pos = (lm) => lm.v.reduce((a, v, i) => [a[0] + lm.w[i] * x(v), a[1] + lm.w[i] * y(v), a[2] + lm.w[i] * z(v)], [0, 0, 0]);
  if (process.env.P3D_DEBUG) L.forEach((lm, i) => console.log('  repère', i, pos(lm).map((a) => a.toFixed(3)).join(' ')));
  return { frontal: L, profile, meanShape: MEAN_SHAPE, center: { frontal: [cx, cy] } };
}
