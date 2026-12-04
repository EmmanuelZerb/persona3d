// Estimation d'un cadre de visage sans apprentissage, par couleur de peau (YCbCr) :
// secours quand le détecteur de clmtrackr ne trouve pas le visage. Le cadre sert à poser la forme
// moyenne, que l'ajustement local affine ensuite et que l'utilisateur peut corriger.

export interface Box { x: number; y: number; w: number; h: number }

/** Vrai si le pixel a une teinte de peau plausible (seuils classiques de Chai & Ngan en CbCr). */
export function isSkin(r: number, g: number, b: number): boolean {
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && r > 60;
}

/**
 * Cadre du visage : première bande de lignes contenant de la peau (sous les cheveux), largeur
 * de peau maximale dans cette bande, hauteur ≈ 1,3 × largeur. Renvoie null si trop peu de peau.
 */
export function estimateFaceBox(img: { width: number; height: number; rgba: Uint8ClampedArray | Uint8Array }, step = 2): Box | null {
  const { width, height, rgba } = img;
  const rows: { left: number; right: number; count: number }[] = [];
  for (let y = 0; y < height; y += step) {
    let left = width; let right = -1; let count = 0;
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      if (isSkin(rgba[i], rgba[i + 1], rgba[i + 2])) { count++; if (x < left) left = x; if (x > right) right = x; }
    }
    rows.push({ left, right, count });
  }
  const minCount = Math.max(3, (width / step) * 0.04);
  const firstIdx = rows.findIndex((r, i) => r.count >= minCount && rows.slice(i, i + 4).every((q) => q.count >= minCount));
  if (firstIdx < 0) return null;
  const top = firstIdx * step;
  // largeur : plus large plage de peau dans le quart d'image sous la racine des cheveux (au-dessus des épaules)
  let best = 0; let bestLeft = 0; let bestRight = 0;
  const limit = Math.min(rows.length, firstIdx + Math.round((height * 0.25) / step));
  for (let i = firstIdx; i < limit; i++) {
    const r = rows[i];
    if (r.count < minCount) continue;
    const w = r.right - r.left;
    if (w > best) { best = w; bestLeft = r.left; bestRight = r.right; }
  }
  if (best < width * 0.05) return null;
  const w = bestRight - bestLeft;
  const h = Math.min(height - top, w * 1.3);
  return { x: bestLeft, y: top, w, h };
}
