// Petite algèbre linéaire dense (matrices en Float64Array, ligne par ligne).

export interface Mat { rows: number; cols: number; data: Float64Array }

export function zeros(rows: number, cols: number): Mat { return { rows, cols, data: new Float64Array(rows * cols) }; }

/** Résout (AᵀWA + λI) x = AᵀW b + rhsExtra par Cholesky. W : poids par ligne (ou undefined). */
export function solveLeastSquares(A: Mat, b: Float64Array, weights?: Float64Array, lambda = 0, rhsExtra?: Float64Array): Float64Array {
  const n = A.cols; const m = A.rows;
  const N = new Float64Array(n * n);
  const r = new Float64Array(n);
  if (rhsExtra) r.set(rhsExtra);
  for (let i = 0; i < m; i++) {
    const w = weights ? weights[i] : 1;
    if (w === 0) continue;
    const row = i * n;
    for (let j = 0; j < n; j++) {
      const aj = A.data[row + j];
      if (aj === 0) continue;
      const waj = w * aj;
      r[j] += waj * b[i];
      for (let k = j; k < n; k++) N[j * n + k] += waj * A.data[row + k];
    }
  }
  for (let j = 0; j < n; j++) {
    N[j * n + j] += lambda;
    for (let k = 0; k < j; k++) N[j * n + k] = N[k * n + j];
  }
  return choleskySolve(N, n, r);
}

/** Résout N x = r pour N symétrique définie positive (Cholesky, en place sur une copie). */
export function choleskySolve(N: Float64Array, n: number, r: Float64Array): Float64Array {
  const L = new Float64Array(N);
  for (let j = 0; j < n; j++) {
    let d = L[j * n + j];
    for (let k = 0; k < j; k++) d -= L[j * n + k] * L[j * n + k];
    if (d <= 1e-12) d = 1e-12;
    const s = Math.sqrt(d);
    L[j * n + j] = s;
    for (let i = j + 1; i < n; i++) {
      let v = L[i * n + j];
      for (let k = 0; k < j; k++) v -= L[i * n + k] * L[j * n + k];
      L[i * n + j] = v / s;
    }
  }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let v = r[i];
    for (let k = 0; k < i; k++) v -= L[i * n + k] * y[k];
    y[i] = v / L[i * n + i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let v = y[i];
    for (let k = i + 1; k < n; k++) v -= L[k * n + i] * x[k];
    x[i] = v / L[i * n + i];
  }
  return x;
}

export interface Similarity2D { a: number; b: number; tx: number; ty: number } // [u;v] = [a −b; b a]·[x;y] + [tx;ty]

/** Transformation de similitude (échelle, rotation, translation) qui envoie au mieux src sur dst (moindres carrés pondérés). */
export function fitSimilarity2D(src: ArrayLike<number>, dst: ArrayLike<number>, weights?: ArrayLike<number>): Similarity2D {
  const n = src.length / 2;
  let sw = 0; let mx = 0; let my = 0; let mu = 0; let mv = 0;
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i] : 1;
    sw += w; mx += w * src[i * 2]; my += w * src[i * 2 + 1]; mu += w * dst[i * 2]; mv += w * dst[i * 2 + 1];
  }
  if (sw === 0) return { a: 1, b: 0, tx: 0, ty: 0 };
  mx /= sw; my /= sw; mu /= sw; mv /= sw;
  let sxx = 0; let sxu = 0; let sxv = 0;
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i] : 1;
    const x = src[i * 2] - mx; const y = src[i * 2 + 1] - my; const u = dst[i * 2] - mu; const v = dst[i * 2 + 1] - mv;
    sxx += w * (x * x + y * y);
    sxu += w * (x * u + y * v);
    sxv += w * (x * v - y * u);
  }
  if (sxx === 0) return { a: 1, b: 0, tx: mu - mx, ty: mv - my };
  const a = sxu / sxx; const b = sxv / sxx;
  return { a, b, tx: mu - (a * mx - b * my), ty: mv - (b * mx + a * my) };
}

/** Similitude robuste : deux repondérations (Huber) pour que les points aberrants ne faussent pas l'alignement. */
export function fitSimilarity2DRobust(src: ArrayLike<number>, dst: ArrayLike<number>, weights?: ArrayLike<number>, passes = 4): Similarity2D {
  const n = src.length / 2;
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = weights ? weights[i] : 1;
  let T = fitSimilarity2D(src, dst, w);
  for (let p = 0; p < passes; p++) {
    const errs = new Float64Array(n);
    for (let i = 0; i < n; i++) { const [u, v] = applySimilarity(T, src[i * 2], src[i * 2 + 1]); errs[i] = Math.hypot(dst[i * 2] - u, dst[i * 2 + 1] - v); }
    const sorted = Array.from(errs).filter((_, i) => w[i] > 0).sort((a, b) => a - b);
    const med = sorted[sorted.length >> 1] || 1;
    const huber = 1.5 * med;
    for (let i = 0; i < n; i++) w[i] = (weights ? weights[i] : 1) * (errs[i] > huber ? (huber / errs[i]) ** 2 : 1);
    T = fitSimilarity2D(src, dst, w);
  }
  return T;
}

export function applySimilarity(s: Similarity2D, x: number, y: number): [number, number] {
  return [s.a * x - s.b * y + s.tx, s.b * x + s.a * y + s.ty];
}

export function similarityScale(s: Similarity2D): number { return Math.hypot(s.a, s.b); }

export function invertSimilarity(s: Similarity2D): Similarity2D {
  const d = s.a * s.a + s.b * s.b || 1e-12;
  const a = s.a / d; const b = -s.b / d;
  return { a, b, tx: -(a * s.tx - b * s.ty), ty: -(b * s.tx + a * s.ty) };
}
