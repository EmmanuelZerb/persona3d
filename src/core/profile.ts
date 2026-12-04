// Détection de la silhouette sur une photo de profil et placement initial des repères de profil.
// Algorithme classique, sans apprentissage : estimation du fond sur les bords de l'image, puis pour chaque
// ligne, premier pixel « différent du fond » depuis le côté du nez ; la courbe obtenue est lissée et ses
// extrema (pointe du nez, lèvres, menton…) donnent les repères, que l'utilisateur corrige ensuite à la main.

export interface GrayImage { width: number; height: number; data: Float32Array } // luminance 0..1
export interface ProfilePoint { id: string; x: number; y: number; auto: boolean }

export function toGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): GrayImage {
  const data = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) data[i] = (0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) / 255;
  return { width, height, data };
}

/** Distance couleur au fond estimée par pixel (fond = médiane des colonnes de bord du côté du nez). */
export function silhouette(img: { width: number; height: number; rgba: Uint8ClampedArray | Uint8Array }, noseDir: 1 | -1, threshold = 0.12): Float32Array {
  const { width, height, rgba } = img;
  const border = Math.max(2, Math.round(width * 0.03));
  const samples: number[][] = [[], [], []];
  for (let y = 0; y < height; y += 2) for (let b = 0; b < border; b++) {
    const x = noseDir < 0 ? b : width - 1 - b;
    const i = (y * width + x) * 4;
    samples[0].push(rgba[i]); samples[1].push(rgba[i + 1]); samples[2].push(rgba[i + 2]);
  }
  const median = (a: number[]): number => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1] ?? 0; };
  const bg = [median(samples[0]), median(samples[1]), median(samples[2])];
  const out = new Float32Array(height).fill(NaN);
  for (let y = 0; y < height; y++) {
    let run = 0;
    for (let k = 0; k < width; k++) {
      const x = noseDir < 0 ? k : width - 1 - k;
      const i = (y * width + x) * 4;
      const d = (Math.abs(rgba[i] - bg[0]) + Math.abs(rgba[i + 1] - bg[1]) + Math.abs(rgba[i + 2] - bg[2])) / (3 * 255);
      if (d > threshold) { run++; if (run >= 3) { out[y] = x - (noseDir < 0 ? 2 : -2); break; } } else run = 0;
    }
  }
  return out;
}

/** Lissage par moyenne glissante en ignorant les NaN. */
export function smooth(a: Float32Array, radius: number): Float32Array {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) {
    let s = 0; let n = 0;
    for (let k = -radius; k <= radius; k++) { const v = a[i + k]; if (v !== undefined && !Number.isNaN(v)) { s += v; n++; } }
    out[i] = n ? s / n : NaN;
  }
  return out;
}

export interface Extremum { y: number; x: number; kind: 'tip' | 'valley' }

/** Extrema de la silhouette dans la direction du nez (tip = le plus avancé, valley = le plus en retrait). */
export function extrema(sil: Float32Array, noseDir: 1 | -1, minProminence: number): Extremum[] {
  const s = noseDir < 0 ? sil.map((v) => -v) : sil; // on maximise « vers le nez »
  const out: Extremum[] = [];
  let dir = 0; let ref = -1;
  for (let y = 0; y < s.length; y++) {
    if (Number.isNaN(s[y])) continue;
    if (ref < 0) { ref = y; continue; }
    const d = s[y] - s[ref];
    if (dir >= 0 && d < -minProminence) { if (dir > 0) out.push({ y: ref, x: sil[ref], kind: 'tip' }); dir = -1; ref = y; }
    else if (dir <= 0 && d > minProminence) { if (dir < 0) out.push({ y: ref, x: sil[ref], kind: 'valley' }); dir = 1; ref = y; }
    else if ((dir > 0 && d > 0) || (dir < 0 && d < 0) || dir === 0) ref = y;
  }
  return out;
}

export interface DetectProfileInput { width: number; height: number; rgba: Uint8ClampedArray | Uint8Array; noseDir: 1 | -1 }

/**
 * Place les repères de profil : pointe du nez = point le plus avancé dans la moitié centrale de l'image ;
 * puis, vers le bas : sous-nez (creux), lèvre sup. (bosse), jonction (creux), lèvre inf. (bosse), sillon (creux), menton (bosse) ;
 * vers le haut : racine du nez (creux), front (bosse). Les autres repères sont estimés par proportions.
 */
export function detectProfile(input: DetectProfileInput): { points: ProfilePoint[]; silhouette: Float32Array; found: boolean } {
  const { width, height, noseDir } = input;
  const raw = silhouette(input, noseDir);
  const sil = smooth(raw, Math.max(1, Math.round(height / 300)));
  const prom = Math.max(1.5, width * 0.004);
  const ext = extrema(sil, noseDir, prom);
  const fwd = (x: number): number => (noseDir < 0 ? -x : x);
  // pointe du nez : extremum « tip » le plus avancé entre 20 % et 80 % de la hauteur
  const tips = ext.filter((e) => e.kind === 'tip' && e.y > height * 0.2 && e.y < height * 0.8);
  if (!tips.length) return { points: fallbackPoints(width, height, noseDir), silhouette: sil, found: false };
  const tip = tips.reduce((a, b) => (fwd(b.x) > fwd(a.x) ? b : a));
  const below = ext.filter((e) => e.y > tip.y);
  const above = ext.filter((e) => e.y < tip.y).reverse();
  const nextOf = (list: Extremum[], kind: 'tip' | 'valley', after: number): Extremum | undefined => list.find((e) => e.kind === kind && e.y > after);
  const prevOf = (list: Extremum[], kind: 'tip' | 'valley', before: number): Extremum | undefined => list.find((e) => e.kind === kind && e.y < before);
  const subnasale = nextOf(below, 'valley', tip.y);
  const upperLip = subnasale && nextOf(below, 'tip', subnasale.y);
  const stomion = upperLip && nextOf(below, 'valley', upperLip.y);
  const lowerLip = stomion && nextOf(below, 'tip', stomion.y);
  const fold = lowerLip && nextOf(below, 'valley', lowerLip.y);
  const pogonion = fold && nextOf(below, 'tip', fold.y);
  const sellion = prevOf(above, 'valley', tip.y);
  const glabella = sellion && prevOf(above, 'tip', sellion.y);
  const at = (y: number): number => { const v = sil[Math.max(0, Math.min(height - 1, Math.round(y)))]; return Number.isNaN(v) ? tip.x : v; };
  const noseH = subnasale ? subnasale.y - tip.y : height * 0.05;
  const pts: ProfilePoint[] = [];
  const add = (id: string, e: Extremum | undefined, fy: number, fx?: number): void => {
    const y = e ? e.y : fy; const x = e ? e.x : (fx ?? at(fy));
    pts.push({ id, x, y, auto: !!e });
  };
  add('tip', tip, tip.y);
  add('subnasale', subnasale, tip.y + noseH);
  add('upperLip', upperLip, tip.y + noseH * 1.8);
  add('stomion', stomion, tip.y + noseH * 2.6);
  add('lowerLip', lowerLip, tip.y + noseH * 3.2);
  add('fold', fold, tip.y + noseH * 4.0);
  add('pogonion', pogonion, tip.y + noseH * 4.8);
  const mentonY = (pogonion ? pogonion.y : tip.y + noseH * 4.8) + noseH * 0.9;
  pts.push({ id: 'menton', x: at(mentonY) - fwd(1) * noseH * 0.3, y: mentonY, auto: false });
  add('sellion', sellion, tip.y - noseH * 2.2);
  add('dorsum', undefined, (tip.y + (sellion ? sellion.y : tip.y - noseH * 2.2)) / 2);
  add('glabella', glabella, tip.y - noseH * 3.4);
  const hairY = tip.y - noseH * 5.5;
  pts.push({ id: 'hairline', x: at(hairY), y: hairY, auto: false });
  const eyeY = (sellion ? sellion.y : tip.y - noseH * 2.2) + noseH * 0.3;
  const eyeX = at(eyeY) - fwd(1) * noseH * 1.1;
  pts.push({ id: 'eyeOuter', x: eyeX, y: eyeY, auto: false });
  pts.push({ id: 'browOuter', x: eyeX - fwd(1) * noseH * 0.2, y: eyeY - noseH * 0.9, auto: false });
  pts.push({ id: 'tragus', x: at(tip.y) - fwd(1) * noseH * 5.2, y: tip.y - noseH * 0.9, auto: false });
  return { points: pts, silhouette: sil, found: true };
}

export function fallbackPoints(width: number, height: number, noseDir: 1 | -1): ProfilePoint[] {
  const cx = width * (noseDir < 0 ? 0.35 : 0.65); const u = height * 0.045; const f = (k: number): number => cx + (noseDir < 0 ? -1 : 1) * k * u;
  const y0 = height * 0.5;
  const def: [string, number, number][] = [['hairline', -0.5, -5.5], ['glabella', 0.3, -3.4], ['sellion', 0, -2.2], ['dorsum', 0.8, -1.1], ['tip', 1.5, 0], ['subnasale', 0.3, 1], ['upperLip', 0.6, 1.8], ['stomion', 0.3, 2.6], ['lowerLip', 0.5, 3.2], ['fold', 0.1, 4], ['pogonion', 0.4, 4.8], ['menton', -0.2, 5.7], ['eyeOuter', -1.2, -1.9], ['browOuter', -1.4, -2.8], ['tragus', -5.2, -0.9]];
  return def.map(([id, kx, ky]) => ({ id, x: f(kx), y: y0 + ky * u, auto: false }));
}

/** Devine le côté du nez : le côté dont la silhouette présente la plus forte avancée relative. */
export function guessNoseDirection(img: { width: number; height: number; rgba: Uint8ClampedArray | Uint8Array }): 1 | -1 {
  const score = (dir: 1 | -1): number => {
    const sil = smooth(silhouette(img, dir), 3);
    const band = sil.subarray(Math.round(img.height * 0.3), Math.round(img.height * 0.75)).filter((v) => !Number.isNaN(v));
    if (!band.length) return -Infinity;
    const vals = Array.from(band).map((v) => (dir < 0 ? -v : v));
    const max = Math.max(...vals); const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    return max - mean;
  };
  return score(-1) >= score(1) ? -1 : 1;
}
