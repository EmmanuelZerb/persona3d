// Ajustement algorithmique du visage : trouve les valeurs de curseurs (cibles MakeHuman) dont la
// projection des repères 3D s'approche au mieux des repères 2D de la photo de face et de la photo de profil.
//
// Méthode : moindres carrés de Gauss-Newton régularisés.
//   – inconnues : valeur s_k ∈ [min, max] de chaque curseur du visage (symétrique) ;
//   – pour chaque photo, une similitude 2D (échelle, rotation, translation) ré-estimée à chaque itération
//     par Procrustes, puis les curseurs sont résolus linéairement (les cibles sont linéaires) ;
//     le plan image est (x, −y) pour la face et (z, −y) pour le profil, l'axe y de l'image descendant ;
//   – un curseur bipolaire a deux cibles (decr/incr) : la dérivée dépend du signe courant ;
//   – régularisation de Tikhonov (λ) pour rester proche du neutre, amortissement de Levenberg-Marquardt,
//     repondération robuste (Huber) des repères aberrants, bornes par projection.
// Tout est déterministe, sans apprentissage : voir README « Comment marche l'ajustement ».
import { BaseMesh, type Landmark } from './basemesh';
import { applySimilarity, fitSimilarity2DRobust, solveLeastSquares, zeros, type Similarity2D } from './linalg';
import type { SliderCatalog, Slider } from './sliders';
import type { TargetPack } from './targets';

export interface FitObservation { index: number; x: number; y: number; weight: number } // index de repère, position image (px)
export interface FitInput {
  base: Float32Array;                    // positions morphées hors visage (macros + curseurs non ajustés), repère MH
  frontal?: FitObservation[];            // repères clmtrackr (0-70) dans la photo de face
  profile?: FitObservation[];            // repères de profil (indices dans landmarks.profile), nez vers +u
  lambda?: number;                       // régularisation : fraction de l'énergie moyenne de la jacobienne (défaut 0.5)
  iterations?: number;                   // défaut 8
  sliders?: string[];                    // identifiants de curseurs à ajuster (défaut : groupes du visage)
}
export interface FitResult {
  values: Map<string, number>;
  frontalTransform: Similarity2D | null;  // repère MH (x, y) → pixels photo de face
  profileTransform: Similarity2D | null;  // repère MH (z, y) → pixels photo de profil (nez vers +u)
  residual: number;                       // erreur RMS finale (px, pondérée)
  initialResidual: number;
  medianResidual: number;                 // erreur médiane finale (px) : insensible aux repères aberrants
  initialMedian: number;
  iterations: number;
}

/** Poids par défaut des repères clmtrackr (les pupilles et le contour comptent moins). */
export function defaultFrontalWeights(): Float64Array {
  const w = new Float64Array(71).fill(1);
  for (let i = 0; i <= 14; i++) w[i] = 0.2; // le contour dépend de la coiffure et de la pose : poids réduit
  w[27] = 0; w[32] = 0;
  for (const i of [23, 25, 28, 30, 44, 50, 62, 37, 33]) w[i] = 1.5;
  return w;
}

/** Curseurs du visage ajustables : on écarte les oreilles et le cou (non observés) et les déplacements/inclinaisons
 *  globaux de la tête (absorbés par la similitude, ils ne feraient que saturer). */
export function faceSliderIds(catalog: SliderCatalog, exclude = ['ears', 'neck']): string[] {
  const out: string[] = [];
  for (const g of catalog.groups) {
    if (!g.face || exclude.includes(g.id)) continue;
    for (const s of g.sliders) if ((s.kind === 'simple' || s.kind === 'sided') && !/head-trans|head-angle/.test(s.id)) out.push(s.id);
  }
  return out;
}

/** Bornes de l'ajustement automatique : 80 % de la course, pour rester dans des formes plausibles. */
const FIT_RANGE = 0.8;

interface Column { slider: Slider; pos: string[]; neg: string[] }

function sliderColumns(catalog: SliderCatalog, ids: string[]): Column[] {
  const byId = new Map<string, Slider>();
  for (const g of catalog.groups) for (const s of g.sliders) byId.set(s.id, s);
  const cols: Column[] = [];
  for (const id of ids) {
    const s = byId.get(id);
    if (!s || s.kind === 'macro' || s.kind === 'race') continue;
    const names = (x: string | null | { left: string | null; right: string | null }): string[] =>
      (x === null ? [] : typeof x === 'string' ? [x] : [x.left, x.right].filter((n): n is string => !!n));
    cols.push({ slider: s, pos: names(s.pos), neg: names(s.neg) });
  }
  return cols;
}

/** Déplacement (3D) d'un repère sous une liste de cibles de poids 1. */
function landmarkDelta(targets: TargetPack, names: string[], lm: Landmark, tmp: Float32Array): [number, number, number] {
  let x = 0; let y = 0; let z = 0;
  for (const name of names) {
    for (let i = 0; i < lm.v.length; i++) {
      targets.deltaAt(name, lm.v[i], tmp);
      x += lm.w[i] * tmp[0]; y += lm.w[i] * tmp[1]; z += lm.w[i] * tmp[2];
    }
  }
  return [x, y, z];
}

export class FaceFitter {
  private readonly columns: Column[];
  private readonly deltaCache = new Map<string, [number, number, number]>();
  private readonly tmp = new Float32Array(3);

  constructor(readonly mesh: BaseMesh, readonly targets: TargetPack, readonly catalog: SliderCatalog, sliderIds?: string[]) {
    this.columns = sliderColumns(catalog, sliderIds ?? faceSliderIds(catalog));
  }

  get sliderIds(): string[] { return this.columns.map((c) => c.slider.id); }

  private delta(col: number, sign: 1 | -1, kind: 'frontal' | 'profile', index: number): [number, number, number] {
    const key = `${col}|${sign}|${kind}|${index}`;
    let d = this.deltaCache.get(key);
    if (!d) {
      const lm = kind === 'frontal' ? this.mesh.meta.landmarks.frontal[index] : this.mesh.meta.landmarks.profile[index];
      const c = this.columns[col];
      d = landmarkDelta(this.targets, sign > 0 ? c.pos : c.neg, lm, this.tmp);
      this.deltaCache.set(key, d);
    }
    return d;
  }

  /** Positions des repères pour des valeurs de curseurs données (sans recalculer tout le maillage). */
  landmarkPositions(base: Float32Array, values: Map<string, number>, kind: 'frontal' | 'profile', indices: number[]): Float64Array {
    const out = new Float64Array(indices.length * 3);
    const lms = kind === 'frontal' ? this.mesh.meta.landmarks.frontal : this.mesh.meta.landmarks.profile;
    indices.forEach((idx, k) => {
      const p = BaseMesh.landmarkPosition(lms[idx], base, this.tmp);
      let x = p[0]; let y = p[1]; let z = p[2];
      this.columns.forEach((c, ci) => {
        const v = values.get(c.slider.id) ?? 0;
        if (v === 0) return;
        const d = this.delta(ci, v > 0 ? 1 : -1, kind, idx);
        const a = Math.abs(v);
        x += a * d[0]; y += a * d[1]; z += a * d[2];
      });
      out[k * 3] = x; out[k * 3 + 1] = y; out[k * 3 + 2] = z;
    });
    return out;
  }

  fit(input: FitInput): FitResult {
    const lambda = input.lambda ?? 0.5;
    const iterations = input.iterations ?? 12;
    const values = new Map<string, number>(this.columns.map((c) => [c.slider.id, 0]));
    const frontal = (input.frontal ?? []).filter((o) => o.weight > 0);
    const profile = (input.profile ?? []).filter((o) => o.weight > 0);
    if (frontal.length < 4 && profile.length < 4) throw new Error('Pas assez de repères pour ajuster le visage');
    const nCols = this.columns.length;
    let frontalT: Similarity2D | null = null;
    let profileT: Similarity2D | null = null;
    let residual = 0; let initial = -1; let iter = 0; let initialMedian = -1;

    let nu = 1; // amortissement de Levenberg-Marquardt (multiplie la régularisation) : grandit quand un pas échoue
    for (iter = 0; iter < iterations; iter++) {
      // 1. positions courantes des repères et similitudes (Procrustes)
      const pf = this.landmarkPositions(input.base, values, 'frontal', frontal.map((o) => o.index));
      const pp = this.landmarkPositions(input.base, values, 'profile', profile.map((o) => o.index));
      const rows: { kind: 'frontal' | 'profile'; obs: FitObservation; px: number; py: number; T: Similarity2D }[] = [];
      if (frontal.length >= 3) {
        const src = new Float64Array(frontal.length * 2); const dst = new Float64Array(frontal.length * 2); const w = new Float64Array(frontal.length);
        frontal.forEach((o, k) => { src[k * 2] = pf[k * 3]; src[k * 2 + 1] = -pf[k * 3 + 1]; dst[k * 2] = o.x; dst[k * 2 + 1] = o.y; w[k] = o.weight; });
        frontalT = fitSimilarity2DRobust(src, dst, w);
        frontal.forEach((o, k) => rows.push({ kind: 'frontal', obs: o, px: pf[k * 3], py: -pf[k * 3 + 1], T: frontalT! }));
      }
      if (profile.length >= 3) {
        const src = new Float64Array(profile.length * 2); const dst = new Float64Array(profile.length * 2); const w = new Float64Array(profile.length);
        profile.forEach((o, k) => { src[k * 2] = pp[k * 3 + 2]; src[k * 2 + 1] = -pp[k * 3 + 1]; dst[k * 2] = o.x; dst[k * 2 + 1] = o.y; w[k] = o.weight; });
        profileT = fitSimilarity2DRobust(src, dst, w);
        profile.forEach((o, k) => rows.push({ kind: 'profile', obs: o, px: pp[k * 3 + 2], py: -pp[k * 3 + 1], T: profileT! }));
      }
      // 2. système linéaire : résidus (px) et jacobienne par rapport aux curseurs ; poids robustes (Huber) contre les repères aberrants
      const m = rows.length * 2;
      const A = zeros(m, nCols);
      const b = new Float64Array(m);
      const w = new Float64Array(m);
      const errs = rows.map((r) => { const [u, v] = applySimilarity(r.T, r.px, r.py); return Math.hypot(r.obs.x - u, r.obs.y - v); });
      const sortedErr = [...errs].sort((p, q) => p - q);
      const medErr = sortedErr[sortedErr.length >> 1] || 1;
      const huber = 2.5 * medErr; // au-delà de 2,5 × l'erreur médiane, le poids décroît en 1/e
      let sse = 0; let sw = 0;
      rows.forEach((r, i) => {
        const [u, v] = applySimilarity(r.T, r.px, r.py);
        b[i * 2] = r.obs.x - u; b[i * 2 + 1] = r.obs.y - v;
        const robust = errs[i] > huber ? huber / errs[i] : 1;
        w[i * 2] = r.obs.weight * robust; w[i * 2 + 1] = r.obs.weight * robust;
        sse += r.obs.weight * (b[i * 2] ** 2 + b[i * 2 + 1] ** 2); sw += r.obs.weight;
        for (let c = 0; c < nCols; c++) {
          const cur = values.get(this.columns[c].slider.id) ?? 0;
          const sign: 1 | -1 = cur >= 0 ? 1 : -1;
          const d = this.delta(c, sign, r.kind, r.obs.index);
          const dx = r.kind === 'frontal' ? d[0] : d[2]; const dy = -d[1];
          const du = r.T.a * dx - r.T.b * dy; const dv = r.T.b * dx + r.T.a * dy;
          A.data[(i * 2) * nCols + c] = sign * du; A.data[(i * 2 + 1) * nCols + c] = sign * dv;
        }
      });
      residual = Math.sqrt(sse / Math.max(sw, 1e-9));
      if (initial < 0) { initial = residual; initialMedian = medErr; }
      // 3. résolution régularisée et amortie : λ = fraction de l'énergie moyenne des colonnes de la jacobienne
      //    (indépendant de la résolution ; les curseurs à effet faible restent près de zéro)
      let energy = 0;
      for (let c = 0; c < nCols; c++) for (let i = 0; i < m; i++) { const a = A.data[i * nCols + c]; energy += w[i] * a * a; }
      const lam = lambda * Math.max(energy / Math.max(nCols, 1), 1e-9);
      const before = new Map(values);
      const costOf = (vals: Map<string, number>): number => this.residual(input, vals, frontalT, profileT);
      const cost0 = costOf(before);
      let accepted = false;
      for (let attempt = 0; attempt < 6 && !accepted; attempt++) {
        const damp = lam * nu;
        // (JᵀWJ + (λ+μ)I) ds = JᵀW r − λ s : pénalise la valeur absolue du curseur (λ) et la longueur du pas (μ)
        const rhsExtra = new Float64Array(nCols);
        this.columns.forEach((c, k) => { rhsExtra[k] = -lam * (before.get(c.slider.id) ?? 0); });
        const ds = solveLeastSquares(A, b, w, lam + damp, rhsExtra);
        const trial = new Map(before);
        this.columns.forEach((c, k) => {
          const old = before.get(c.slider.id) ?? 0;
          let nv = old + Math.max(-0.5, Math.min(0.5, ds[k]));
          nv = Math.min(c.slider.max * FIT_RANGE, Math.max(c.slider.min * FIT_RANGE, nv));
          if (Math.abs(nv) < 1e-4) nv = 0;
          trial.set(c.slider.id, nv);
        });
        if (costOf(trial) < cost0 - 1e-6) { for (const [k, v] of trial) values.set(k, v); accepted = true; nu = Math.max(0.1, nu / 3); }
        else nu *= 5;
      }
      if (!accepted) { iter++; break; }
    }
    // résidu final
    const finalRes = this.residual(input, values, frontalT, profileT);
    const finalMed = this.medianResidual(input, values, frontalT, profileT);
    return { values, frontalTransform: frontalT, profileTransform: profileT, residual: finalRes, initialResidual: initial, medianResidual: finalMed, initialMedian, iterations: iter };
  }

  /** Erreur médiane (px) des repères projetés : robuste aux points aberrants. */
  medianResidual(input: FitInput, values: Map<string, number>, frontalT: Similarity2D | null, profileT: Similarity2D | null): number {
    const errs: number[] = [];
    const frontal = (input.frontal ?? []).filter((o) => o.weight > 0);
    const profile = (input.profile ?? []).filter((o) => o.weight > 0);
    if (frontalT && frontal.length) {
      const p = this.landmarkPositions(input.base, values, 'frontal', frontal.map((o) => o.index));
      frontal.forEach((o, k) => { const [u, v] = applySimilarity(frontalT, p[k * 3], -p[k * 3 + 1]); errs.push(Math.hypot(o.x - u, o.y - v)); });
    }
    if (profileT && profile.length) {
      const p = this.landmarkPositions(input.base, values, 'profile', profile.map((o) => o.index));
      profile.forEach((o, k) => { const [u, v] = applySimilarity(profileT, p[k * 3 + 2], -p[k * 3 + 1]); errs.push(Math.hypot(o.x - u, o.y - v)); });
    }
    errs.sort((a, b) => a - b);
    return errs[errs.length >> 1] ?? 0;
  }

  /** Erreur RMS (px) des repères projetés pour des valeurs données. */
  residual(input: FitInput, values: Map<string, number>, frontalT: Similarity2D | null, profileT: Similarity2D | null): number {
    let sse = 0; let sw = 0;
    const frontal = (input.frontal ?? []).filter((o) => o.weight > 0);
    const profile = (input.profile ?? []).filter((o) => o.weight > 0);
    if (frontalT && frontal.length) {
      const p = this.landmarkPositions(input.base, values, 'frontal', frontal.map((o) => o.index));
      frontal.forEach((o, k) => { const [u, v] = applySimilarity(frontalT, p[k * 3], -p[k * 3 + 1]); sse += o.weight * ((o.x - u) ** 2 + (o.y - v) ** 2); sw += o.weight; });
    }
    if (profileT && profile.length) {
      const p = this.landmarkPositions(input.base, values, 'profile', profile.map((o) => o.index));
      profile.forEach((o, k) => { const [u, v] = applySimilarity(profileT, p[k * 3 + 2], -p[k * 3 + 1]); sse += o.weight * ((o.x - u) ** 2 + (o.y - v) ** 2); sw += o.weight; });
    }
    return Math.sqrt(sse / Math.max(sw, 1e-9));
  }
}

/** Projette les repères 3D (positions complètes) dans l'image avec une similitude (plan (x|z, −y)) : affichage avant/après. */
export function projectLandmarks(mesh: BaseMesh, positions: Float32Array, kind: 'frontal' | 'profile', T: Similarity2D): Float64Array {
  const lms = kind === 'frontal' ? mesh.meta.landmarks.frontal : mesh.meta.landmarks.profile;
  const out = new Float64Array(lms.length * 2);
  const tmp = new Float32Array(3);
  lms.forEach((lm, i) => {
    const p = BaseMesh.landmarkPosition(lm, positions, tmp);
    const [u, v] = applySimilarity(T, kind === 'frontal' ? p[0] : p[2], -p[1]);
    out[i * 2] = u; out[i * 2 + 1] = v;
  });
  return out;
}
