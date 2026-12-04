// Recoloration d'une texture par teinte / saturation / luminosité (HSL), sur tous les pixels ou sur une zone
// définie par proximité de teinte avec une couleur de référence. Calcul pur sur un tableau RGBA, testé sans navigateur.

export interface Recolor {
  hue: number;         // décalage de teinte en degrés, −180..180
  saturation: number;  // −1..1 (−1 : gris, +1 : saturation doublée)
  lightness: number;   // −1..1 (−1 : noir, +1 : blanc)
  zone: 'all' | 'dominant'; // tout le pixel, ou seulement les pixels proches de la teinte dominante
  tolerance: number;   // largeur de la zone en degrés de teinte (zone « dominant »)
}

export const NEUTRAL_RECOLOR: Recolor = { hue: 0, saturation: 0, lightness: 0, zone: 'all', tolerance: 35 };

export function isNeutral(r: Recolor): boolean {
  return Math.abs(r.hue) < 0.5 && Math.abs(r.saturation) < 0.005 && Math.abs(r.lightness) < 0.005;
}

/** RGB 0..255 → HSL (h en degrés 0..360, s et l 0..1). */
export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255; const gn = g / 255; const bn = b / 255;
  const max = Math.max(rn, gn, bn); const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hueToRgb(p: number, q: number, t: number): number {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

/** HSL (h degrés, s et l 0..1) → RGB 0..255. */
export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = (((h % 360) + 360) % 360) / 360;
  if (s <= 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [Math.round(hueToRgb(p, q, hn + 1 / 3) * 255), Math.round(hueToRgb(p, q, hn) * 255), Math.round(hueToRgb(p, q, hn - 1 / 3) * 255)];
}

/** Écart angulaire minimal entre deux teintes (0..180). */
export function hueDistance(a: number, b: number): number {
  const d = Math.abs(((a - b) % 360 + 360) % 360);
  return d > 180 ? 360 - d : d;
}

/**
 * Teinte dominante d'une image : histogramme des teintes des pixels assez saturés et opaques (36 classes de 10°),
 * pondéré par la saturation. Renvoie null si l'image est (presque) grise.
 */
export function dominantHue(rgba: Uint8ClampedArray | Uint8Array, step = 4): number | null {
  const bins = new Float64Array(36);
  let total = 0;
  for (let i = 0; i < rgba.length; i += 4 * step) {
    if (rgba[i + 3] < 128) continue;
    const [h, s, l] = rgbToHsl(rgba[i], rgba[i + 1], rgba[i + 2]);
    if (s < 0.15 || l < 0.08 || l > 0.95) continue;
    bins[Math.floor(h / 10) % 36] += s; total += s;
  }
  if (total < 1e-6) return null;
  let best = 0;
  for (let k = 1; k < 36; k++) if (bins[k] > bins[best]) best = k;
  // centre pondéré sur la classe gagnante et ses deux voisines
  const w0 = bins[(best + 35) % 36]; const w1 = bins[best]; const w2 = bins[(best + 1) % 36];
  const center = best * 10 + 5 + ((w2 - w0) / (w0 + w1 + w2 || 1)) * 10;
  return ((center % 360) + 360) % 360;
}

/**
 * Masque 0..255 des pixels dont la teinte est à moins de `tolerance` degrés de `refHue` (bord adouci sur le dernier tiers),
 * et suffisamment saturés pour avoir une teinte. Les pixels gris ne sont jamais dans la zone.
 */
export function hueMask(rgba: Uint8ClampedArray | Uint8Array, refHue: number, tolerance: number): Uint8Array {
  const n = rgba.length / 4;
  const mask = new Uint8Array(n);
  const soft = Math.max(1, tolerance / 3);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const [h, s] = rgbToHsl(rgba[o], rgba[o + 1], rgba[o + 2]);
    if (s < 0.12) continue;
    const d = hueDistance(h, refHue);
    if (d >= tolerance) continue;
    const t = d > tolerance - soft ? (tolerance - d) / soft : 1;
    mask[i] = Math.round(Math.min(1, t * Math.min(1, s / 0.3)) * 255);
  }
  return mask;
}

/**
 * Applique la recoloration à un tableau RGBA (modifié sur place et renvoyé). `mask` (0..255 par pixel) limite l'effet ;
 * l'alpha n'est jamais modifié. Luminosité : interpolation vers le noir ou le blanc ; saturation : facteur 1 + s.
 */
export function recolorPixels(rgba: Uint8ClampedArray | Uint8Array, r: Recolor, mask?: Uint8Array | null): typeof rgba {
  if (isNeutral(r)) return rgba;
  const n = rgba.length / 4;
  const satFactor = r.saturation >= 0 ? 1 + r.saturation : 1 + r.saturation; // −1..1 → 0..2
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const m = mask ? mask[i] / 255 : 1;
    if (m <= 0) continue;
    const [h, s, l] = rgbToHsl(rgba[o], rgba[o + 1], rgba[o + 2]);
    const h2 = h + r.hue;
    const s2 = Math.min(1, Math.max(0, s * satFactor));
    const l2 = r.lightness >= 0 ? l + (1 - l) * r.lightness : l * (1 + r.lightness);
    const [nr, ng, nb] = hslToRgb(h2, s2, l2);
    if (m >= 1) { rgba[o] = nr; rgba[o + 1] = ng; rgba[o + 2] = nb; }
    else { rgba[o] = Math.round(rgba[o] + (nr - rgba[o]) * m); rgba[o + 1] = Math.round(rgba[o + 1] + (ng - rgba[o + 1]) * m); rgba[o + 2] = Math.round(rgba[o + 2] + (nb - rgba[o + 2]) * m); }
  }
  return rgba;
}

/** Recoloration complète : calcule le masque de zone si demandé, puis recolore. Renvoie la teinte de référence utilisée. */
export function recolorImage(rgba: Uint8ClampedArray | Uint8Array, r: Recolor): { refHue: number | null } {
  let mask: Uint8Array | null = null;
  let refHue: number | null = null;
  if (r.zone === 'dominant') {
    refHue = dominantHue(rgba);
    mask = refHue === null ? new Uint8Array(rgba.length / 4) : hueMask(rgba, refHue, r.tolerance);
  }
  recolorPixels(rgba, r, mask);
  return { refHue };
}
