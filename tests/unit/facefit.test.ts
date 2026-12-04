import { describe, it, expect } from 'vitest';
import { BaseMesh } from '@core/basemesh';
import { FaceFitter, defaultFrontalWeights, faceSliderIds, projectLandmarks, type FitObservation } from '@core/facefit';
import { applySimilarity, choleskySolve, fitSimilarity2D, fitSimilarity2DRobust, invertSimilarity, similarityScale, solveLeastSquares, zeros } from '@core/linalg';
import { bounds, meanShapeInBox, profileIndex, LANDMARK_PATHS } from '@core/landmarks';
import { slidersToTargetWeights } from '@core/sliders';
import { loadCore } from './helpers';

describe('algèbre linéaire', () => {
  it('résout un système par Cholesky et des moindres carrés', () => {
    const N = new Float64Array([4, 2, 2, 3]);
    const x = choleskySolve(N, 2, new Float64Array([2, 1]));
    expect(x[0]).toBeCloseTo(0.5); expect(x[1]).toBeCloseTo(0);
    const A = zeros(3, 2); A.data.set([1, 0, 0, 1, 1, 1]);
    const s = solveLeastSquares(A, new Float64Array([1, 2, 3]));
    expect(s[0]).toBeCloseTo(1); expect(s[1]).toBeCloseTo(2);
    const s2 = solveLeastSquares(A, new Float64Array([1, 2, 3]), new Float64Array([1, 1, 0]), 0.5);
    expect(s2[0]).toBeLessThan(1); // régularisé vers 0
    const s3 = solveLeastSquares(A, new Float64Array([1, 2, 3]), undefined, 0, new Float64Array([10, 0]));
    expect(s3[0]).toBeGreaterThan(1);
  });
  it('retrouve une similitude 2D et son inverse', () => {
    const src = [0, 0, 1, 0, 0, 1, 1, 1];
    const T = { a: 2 * Math.cos(0.3), b: 2 * Math.sin(0.3), tx: 5, ty: -3 };
    const dst = []; for (let i = 0; i < 8; i += 2) dst.push(...applySimilarity(T, src[i], src[i + 1]));
    const f = fitSimilarity2D(src, dst, [1, 1, 1, 1]);
    expect(f.a).toBeCloseTo(T.a, 6); expect(f.b).toBeCloseTo(T.b, 6); expect(f.tx).toBeCloseTo(5, 6); expect(f.ty).toBeCloseTo(-3, 6);
    expect(similarityScale(f)).toBeCloseTo(2, 6);
    const inv = invertSimilarity(f);
    const back = applySimilarity(inv, dst[2], dst[3]);
    expect(back[0]).toBeCloseTo(1, 6); expect(back[1]).toBeCloseTo(0, 6);
    // version robuste : un point aberrant ne fausse pas l'alignement
    const src2 = [...src, 2, 2, 3, 1, 1, 3, 2, 0, 0, 2]; const dst2: number[] = [];
    for (let i = 0; i < src2.length; i += 2) dst2.push(...applySimilarity(T, src2[i], src2[i + 1]));
    dst2[dst2.length - 2] += 400; dst2[dst2.length - 1] -= 300; // un point aberrant
    const fr = fitSimilarity2DRobust(src2, dst2);
    expect(fr.a).toBeCloseTo(T.a, 1); expect(fr.tx).toBeCloseTo(5, 0);
    expect(fitSimilarity2D([], [], []).a).toBe(1);
    expect(fitSimilarity2D([1, 1, 1, 1], [2, 2, 2, 2]).tx).toBeCloseTo(1);
  });
});

describe('repères', () => {
  it('utilitaires de forme moyenne', async () => {
    const { mesh } = await loadCore();
    const ms = mesh.meta.landmarks.meanShape;
    const b = bounds(ms.flat());
    expect(b.w).toBeGreaterThan(50);
    const pts = meanShapeInBox(ms, { x: 100, y: 100, w: 200, h: 260 });
    const b2 = bounds(pts);
    expect(b2.cx).toBeCloseTo(200, 0); expect(b2.w).toBeLessThanOrEqual(200);
    expect(profileIndex(mesh.meta.landmarks.profile).get('tip')).toBeGreaterThanOrEqual(0);
    expect(LANDMARK_PATHS.flatMap((p) => p.points).every((i) => i >= 0 && i < 71)).toBe(true);
    const w = defaultFrontalWeights();
    expect(w[27]).toBe(0); expect(w[62]).toBeGreaterThan(1);
  });
});

describe('ajustement du visage', () => {
  it('retrouve des curseurs connus à partir de repères synthétiques (face + profil)', async () => {
    const { mesh, targets, sliders } = await loadCore();
    const ids = faceSliderIds(sliders);
    expect(ids.length).toBeGreaterThan(40);
    expect(ids.some((i) => i.startsWith('ears.'))).toBe(false);
    const fitter = new FaceFitter(mesh, targets, sliders);
    // vérité terrain : quelques curseurs
    const truth = new Map([['nose.nose-scale-horiz-decr-incr', 0.7], ['chin.chin-prominent-decr-incr', 0.5], ['eyes.eye-scale-decr-incr', -0.4], ['mouth.mouth-scale-horiz-decr-incr', 0.5]]);
    const pos = targets.apply(slidersToTargetWeights(sliders, truth), mesh.positions);
    // ~300 px par dm, légère rotation ; projectLandmarks applique la convention « y image vers le bas »
    const frontalPts = projectLandmarks(mesh, pos, 'frontal', { a: 300 * Math.cos(0.05), b: 300 * Math.sin(0.05), tx: 400, ty: 2500 });
    const w = defaultFrontalWeights();
    const frontal: FitObservation[] = Array.from({ length: 71 }, (_, i) => ({ index: i, x: frontalPts[i * 2], y: frontalPts[i * 2 + 1], weight: w[i] }));
    const profilePts = projectLandmarks(mesh, pos, 'profile', { a: 300, b: 0, tx: 0, ty: 2500 });
    const profile: FitObservation[] = mesh.meta.landmarks.profile.map((_, i) => ({ index: i, x: profilePts[i * 2], y: profilePts[i * 2 + 1], weight: 1 }));
    const r = fitter.fit({ base: mesh.positions, frontal, profile, lambda: 0.02, iterations: 10 });
    expect(r.residual).toBeLessThan(r.initialResidual * 0.5);
    expect(r.residual).toBeLessThan(3);
    // les curseurs sont colinéaires (plusieurs élargissent le nez) : on vérifie le sens, pas la valeur exacte
    for (const [id, v] of truth) expect(Math.sign(r.values.get(id)!), id).toBe(Math.sign(v));
    expect(r.medianResidual).toBeLessThan(2);
    expect(r.frontalTransform).not.toBeNull(); expect(r.profileTransform).not.toBeNull();
    expect(Math.abs(r.frontalTransform!.a)).toBeGreaterThan(250);
    // résidu recalculé cohérent et positions des repères
    expect(fitter.residual({ base: mesh.positions, frontal, profile }, r.values, r.frontalTransform, r.profileTransform)).toBeCloseTo(r.residual, 6);
    const lp = fitter.landmarkPositions(mesh.positions, r.values, 'frontal', [62]);
    expect(lp.length).toBe(3);
    expect(fitter.sliderIds).toEqual(ids);
  });
  it('fonctionne avec la face seule et refuse sans repères', async () => {
    const { mesh, targets, sliders } = await loadCore();
    const fitter = new FaceFitter(mesh, targets, sliders, ['nose.nose-scale-horiz-decr-incr', 'macro.gender', 'inconnu']);
    expect(fitter.sliderIds).toEqual(['nose.nose-scale-horiz-decr-incr']);
    const pos = targets.apply([['nose/nose-scale-horiz-incr', 0.8]], mesh.positions);
    const pts = projectLandmarks(mesh, pos, 'frontal', { a: 200, b: 0, tx: 0, ty: 0 });
    const frontal: FitObservation[] = [33, 35, 39, 62, 37, 23, 28, 44, 50, 7].map((i) => ({ index: i, x: pts[i * 2], y: pts[i * 2 + 1], weight: 1 }));
    const r = fitter.fit({ base: mesh.positions, frontal, lambda: 0.02 });
    expect(r.values.get('nose.nose-scale-horiz-decr-incr')!).toBeGreaterThan(0.4);
    expect(r.medianResidual).toBeLessThanOrEqual(r.initialMedian);
    expect(r.profileTransform).toBeNull();
    expect(() => fitter.fit({ base: mesh.positions, frontal: [] })).toThrow();
    // observations de poids nul ignorées
    const r2 = fitter.fit({ base: mesh.positions, frontal: frontal.map((o) => ({ ...o, weight: 0 })).concat(frontal.slice(0, 5)) });
    expect(r2.iterations).toBeGreaterThan(0);
  });
  it('positions des repères cohérentes avec le maillage complet', async () => {
    const { mesh, targets, sliders } = await loadCore();
    const fitter = new FaceFitter(mesh, targets, sliders);
    const values = new Map([['nose.nose-scale-horiz-decr-incr', -0.6]]);
    const full = targets.apply(slidersToTargetWeights(sliders, values), mesh.positions);
    const exp = BaseMesh.landmarkPosition(mesh.meta.landmarks.frontal[39], full);
    const got = fitter.landmarkPositions(mesh.positions, values, 'frontal', [39]);
    expect(got[0]).toBeCloseTo(exp[0], 4); expect(got[1]).toBeCloseTo(exp[1], 4); expect(got[2]).toBeCloseTo(exp[2], 4);
  });
});
