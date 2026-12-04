// Constantes et utilitaires sur les repères du visage (numérotation clmtrackr, 71 points).

export const LM = {
  contour: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  browRight: [15, 16, 17, 18], // côté droit de l'image (gauche du sujet)
  browLeft: [19, 20, 21, 22],
  eyeLeft: [23, 63, 24, 64, 25, 65, 26, 66],  // œil gauche de l'image, boucle fermée
  eyeRight: [28, 67, 29, 68, 30, 69, 31, 70],
  pupilLeft: 27, pupilRight: 32,
  noseLine: [33, 41, 62],
  noseBase: [34, 35, 36, 42, 37, 43, 38, 39, 40],
  mouthOuter: [44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55],
  mouthInner: [44, 56, 57, 58, 50, 59, 60, 61],
  chin: 7, noseTip: 62
} as const;

/** Polylignes à tracer pour visualiser les repères. */
export const LANDMARK_PATHS: { points: number[]; closed: boolean }[] = [
  { points: [...LM.contour], closed: false },
  { points: [...LM.browRight], closed: false }, { points: [...LM.browLeft], closed: false },
  { points: [...LM.eyeLeft], closed: true }, { points: [...LM.eyeRight], closed: true },
  { points: [...LM.noseLine], closed: false }, { points: [...LM.noseBase], closed: false },
  { points: [...LM.mouthOuter], closed: true }, { points: [...LM.mouthInner], closed: true }
];

export const LANDMARK_LABELS: Record<number, string> = {
  7: 'Menton', 62: 'Pointe du nez', 33: 'Racine du nez', 37: 'Sous le nez', 44: 'Commissure', 50: 'Commissure',
  47: 'Arc de Cupidon', 53: 'Bas de la lèvre', 23: 'Coin externe', 25: 'Coin interne', 28: 'Coin externe', 30: 'Coin interne',
  27: 'Pupille', 32: 'Pupille', 15: 'Sourcil (ext.)', 18: 'Sourcil (int.)', 19: 'Sourcil (ext.)', 22: 'Sourcil (int.)', 0: 'Tempe', 14: 'Tempe'
};

/** Centre et taille d'un ensemble de points 2D (x0,y0,x1,y1,...). */
export function bounds(points: ArrayLike<number>): { cx: number; cy: number; w: number; h: number } {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (let i = 0; i < points.length; i += 2) { x0 = Math.min(x0, points[i]); x1 = Math.max(x1, points[i]); y0 = Math.min(y0, points[i + 1]); y1 = Math.max(y1, points[i + 1]); }
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}

/** Place la forme moyenne clmtrackr dans un cadre (x, y, w, h) de l'image : point de départ quand la détection échoue. */
export function meanShapeInBox(meanShape: number[][], box: { x: number; y: number; w: number; h: number }): Float64Array {
  const b = bounds(meanShape.flat());
  const s = Math.min(box.w / b.w, box.h / b.h) * 0.92;
  const out = new Float64Array(meanShape.length * 2);
  meanShape.forEach(([x, y], i) => { out[i * 2] = box.x + box.w / 2 + (x - b.cx) * s; out[i * 2 + 1] = box.y + box.h / 2 + (y - b.cy) * s; });
  return out;
}

/** Index des repères de profil par identifiant (ordre de resources landmarks.profile). */
export function profileIndex(profile: { id: string }[]): Map<string, number> {
  return new Map(profile.map((p, i) => [p.id, i]));
}
