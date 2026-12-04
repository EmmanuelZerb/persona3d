import { describe, it, expect } from 'vitest';
import { estimateFaceBox, isSkin } from '@core/facebox';

function face(w: number, h: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  const cx = w / 2; const cy = h * 0.4; const rx = w * 0.15; const ry = h * 0.2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inFace = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1;
    const hair = inFace && y < cy - ry * 0.6;
    const neck = Math.abs(x - cx) < rx * 0.4 && y > cy + ry * 0.9 && y < cy + ry * 1.4;
    const c = hair ? [40, 30, 20] : inFace || neck ? [225, 180, 150] : [70, 80, 120];
    const i = (y * w + x) * 4; rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2]; rgba[i + 3] = 255;
  }
  return rgba;
}

describe('cadre de visage par couleur de peau', () => {
  it('classe les couleurs de peau', () => {
    expect(isSkin(225, 180, 150)).toBe(true);
    expect(isSkin(150, 100, 70)).toBe(true);
    expect(isSkin(70, 80, 120)).toBe(false);
    expect(isSkin(20, 20, 20)).toBe(false);
  });
  it('trouve un cadre autour du visage synthétique', () => {
    const w = 400; const h = 500;
    const box = estimateFaceBox({ width: w, height: h, rgba: face(w, h) });
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThan(w * 0.3); expect(box!.x + box!.w).toBeLessThan(w * 0.7);
    expect(box!.y).toBeGreaterThan(h * 0.2); expect(box!.y).toBeLessThan(h * 0.35);
    expect(box!.h).toBeGreaterThan(box!.w);
  });
  it('renvoie null sans peau', () => {
    expect(estimateFaceBox({ width: 50, height: 50, rgba: new Uint8ClampedArray(50 * 50 * 4).fill(30) })).toBeNull();
  });
});
