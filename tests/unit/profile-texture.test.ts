import { describe, it, expect } from 'vitest';
import { detectProfile, extrema, fallbackPoints, guessNoseDirection, silhouette, smooth, toGray } from '@core/profile';
import { DEFAULT_BLEND, defaultFaceRegion, projectFaceTexture, type CanvasFactory } from '@core/texture';
import { computeVertexNormals } from '@core/basemesh';
import { loadCore } from './helpers';

/** Image synthétique : fond gris uni, « tête » de profil = disque + nez triangulaire pointant vers la gauche. */
function syntheticProfile(w: number, h: number, noseLeft = true): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  const cx = w * (noseLeft ? 0.55 : 0.45); const cy = h * 0.45; const r = h * 0.28;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let inside = Math.hypot(x - cx, y - cy) < r;
    // nez : triangle entre y 0.45h et 0.55h, pointe à cx ∓ 1.25 r
    const ny = (y - h * 0.48) / (h * 0.09);
    if (ny >= 0 && ny <= 1) {
      const depth = (1 - Math.abs(ny * 2 - 1)) * r * 0.3;
      if (noseLeft ? x > cx - r - depth && x < cx : x < cx + r + depth && x > cx) inside = true;
    }
    // lèvres : petite bosse sous le nez
    const ly = (y - h * 0.62) / (h * 0.05);
    if (ly >= 0 && ly <= 1) { const d = (1 - Math.abs(ly * 2 - 1)) * r * 0.12; if (noseLeft ? x > cx - r * 0.97 - d && x < cx : x < cx + r * 0.97 + d && x > cx) inside = true; }
    const i = (y * w + x) * 4;
    const c = inside ? [210, 170, 150] : [60, 62, 66];
    rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2]; rgba[i + 3] = 255;
  }
  return rgba;
}

describe('silhouette de profil', () => {
  it('convertit en gris et lisse', () => {
    const g = toGray(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]), 2, 1);
    expect(g.data[0]).toBeCloseTo(1); expect(g.data[1]).toBe(0);
    const s = smooth(Float32Array.from([0, NaN, 2, 4]), 1);
    expect(s[0]).toBe(0); expect(s[1]).toBe(1); expect(s[3]).toBe(3);
    expect(Number.isNaN(smooth(Float32Array.from([NaN, NaN]), 0)[0])).toBe(true);
  });
  it('trouve la silhouette, le nez et les repères sur une image synthétique', () => {
    const w = 400; const h = 500;
    const rgba = syntheticProfile(w, h, true);
    expect(guessNoseDirection({ width: w, height: h, rgba })).toBe(-1);
    const sil = silhouette({ width: w, height: h, rgba }, -1);
    expect(Number.isNaN(sil[2])).toBe(true); // au-dessus de la tête : rien
    expect(sil[Math.round(h * 0.45)]).toBeLessThan(w * 0.55);
    const ex = extrema(smooth(sil, 2), -1, 2);
    expect(ex.some((e) => e.kind === 'tip')).toBe(true);
    const d = detectProfile({ width: w, height: h, rgba, noseDir: -1 });
    expect(d.found).toBe(true);
    const tip = d.points.find((p) => p.id === 'tip')!;
    expect(tip.auto).toBe(true);
    expect(tip.y).toBeGreaterThan(h * 0.45); expect(tip.y).toBeLessThan(h * 0.58);
    const ids = d.points.map((p) => p.id);
    for (const id of ['hairline', 'glabella', 'sellion', 'dorsum', 'subnasale', 'upperLip', 'stomion', 'lowerLip', 'fold', 'pogonion', 'menton', 'eyeOuter', 'browOuter', 'tragus']) expect(ids).toContain(id);
    const sub = d.points.find((p) => p.id === 'subnasale')!;
    expect(sub.y).toBeGreaterThan(tip.y);
    // nez à droite
    const rgba2 = syntheticProfile(w, h, false);
    expect(guessNoseDirection({ width: w, height: h, rgba: rgba2 })).toBe(1);
    const d2 = detectProfile({ width: w, height: h, rgba: rgba2, noseDir: 1 });
    expect(d2.found).toBe(true);
    expect(d2.points.find((p) => p.id === 'tip')!.x).toBeGreaterThan(w * 0.5);
  });
  it('retombe sur des points par défaut sans silhouette', () => {
    const w = 200; const h = 200;
    const rgba = new Uint8ClampedArray(w * h * 4).fill(80);
    const d = detectProfile({ width: w, height: h, rgba, noseDir: -1 });
    expect(d.found).toBe(false);
    expect(d.points.length).toBe(15);
    expect(fallbackPoints(w, h, 1).find((p) => p.id === 'tip')!.x).toBeGreaterThan(w / 2);
  });
});

/** Canvas factice : enregistre les appels, renvoie des pixels neutres. */
function fakeCanvasFactory(): { factory: CanvasFactory; calls: string[] } {
  const calls: string[] = [];
  const factory: CanvasFactory = (w, h) => {
    const ctx = {
      filter: 'none', globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '',
      save: () => calls.push('save'), restore: () => calls.push('restore'), beginPath: () => {}, moveTo: () => {}, lineTo: () => {}, closePath: () => {}, clip: () => calls.push('clip'), fill: () => calls.push('fill'),
      setTransform: () => calls.push('setTransform'), drawImage: () => calls.push('drawImage'),
      getImageData: (_x: number, _y: number, gw: number, gh: number) => ({ data: new Uint8ClampedArray(gw * gh * 4).fill(128), width: gw, height: gh }),
      putImageData: () => calls.push('putImageData')
    };
    return { width: w, height: h, getContext: () => ctx } as unknown as HTMLCanvasElement;
  };
  return { factory, calls };
}

describe('projection de texture', () => {
  it('parcourt les triangles du visage et compose la peau (canvas factice)', async () => {
    const { mesh } = await loadCore();
    const region = defaultFaceRegion(mesh);
    expect(region.length).toBeGreaterThan(500);
    const normals = computeVertexNormals(mesh.positions, mesh.vertexCount, mesh.quads, [mesh.groupFaces('body')]);
    const { factory, calls } = fakeCanvasFactory();
    const skin = {} as CanvasImageSource;
    const r = projectFaceTexture({ mesh, positions: mesh.positions, normals, skin, size: 256, settings: { ...DEFAULT_BLEND, feather: 20 },
      frontal: { image: {} as CanvasImageSource, width: 1000, height: 1000, transform: { a: 300, b: 0, tx: 500, ty: -1500 } },
      profile: { image: {} as CanvasImageSource, width: 1000, height: 1000, transform: { a: 300, b: 0, tx: 200, ty: -1500 }, visibleSide: 1 } }, factory);
    expect(calls.filter((c) => c === 'clip').length).toBeGreaterThan(region.length);
    expect(calls).toContain('putImageData');
    expect(r.coverage).toBeGreaterThan(0);
    expect(r.colorGain.length).toBe(3);
    const r2 = projectFaceTexture({ mesh, positions: mesh.positions, normals, skin, size: 128, settings: { ...DEFAULT_BLEND, feather: 0, matchColor: false, brightness: 0.5, warmth: -0.5 }, frontal: { image: {} as CanvasImageSource, width: 100, height: 100, transform: { a: 30, b: 0, tx: 50, ty: -150 } } }, factory);
    expect(r2.colorGain[0]).toBeGreaterThan(1);
    const bad = () => projectFaceTexture({ mesh, positions: mesh.positions, normals, skin, size: 64, settings: DEFAULT_BLEND }, () => ({ getContext: () => null } as unknown as HTMLCanvasElement));
    expect(bad).toThrow();
  });
});
