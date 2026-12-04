import { describe, it, expect } from 'vitest';
import { loadCore } from './helpers';

describe('TargetPack', () => {
  it('contient les cibles attendues', async () => {
    const { targets } = await loadCore();
    expect(targets.targets.length).toBe(1258);
    expect(targets.has('nose/nose-scale-horiz-incr')).toBe(true);
    expect(targets.has('macrodetails/caucasian-male-young')).toBe(true);
    expect(targets.names('head/').length).toBeGreaterThan(20);
    expect(targets.byName.get('macrodetails/caucasian-male-young')!.dense).toBe(true);
    expect(targets.byName.get('nose/nose-scale-horiz-incr')!.dense).toBe(false);
  });
  it('applique une cible creuse et une cible dense', async () => {
    const { mesh, targets } = await loadCore();
    const out = targets.apply(new Map([['nose/nose-scale-horiz-incr', 1]]), mesh.positions);
    const aff = targets.affectedVertices('nose/nose-scale-horiz-incr');
    expect(aff.length).toBeGreaterThan(100);
    let moved = 0;
    for (const v of aff) if (out[v * 3] !== mesh.positions[v * 3] || out[v * 3 + 1] !== mesh.positions[v * 3 + 1] || out[v * 3 + 2] !== mesh.positions[v * 3 + 2]) moved++;
    expect(moved).toBeGreaterThan(aff.length * 0.9);
    // sommet hors nez inchangé
    expect(out[0]).toBe(mesh.positions[0]);
    const dense = targets.apply([['macrodetails/caucasian-male-young', 1]], mesh.positions);
    expect(targets.affectedVertices('macrodetails/caucasian-male-young').length).toBeGreaterThan(10000);
    let diff = 0;
    for (let i = 0; i < dense.length; i++) diff += Math.abs(dense[i] - mesh.positions[i]);
    expect(diff).toBeGreaterThan(100);
    // poids nul ou cible inconnue : sans effet / erreur
    const same = targets.apply(new Map([['nose/nose-scale-horiz-incr', 0], ['inconnue', 1]]), mesh.positions);
    expect(Array.from(same.subarray(0, 30))).toEqual(Array.from(mesh.positions.subarray(0, 30)));
    expect(() => targets.addTarget('inconnue', 1, out)).toThrow();
    expect(() => targets.affectedVertices('inconnue')).toThrow();
  });
  it('deltaAt renvoie le déplacement par sommet', async () => {
    const { mesh, targets } = await loadCore();
    const aff = targets.affectedVertices('nose/nose-scale-horiz-incr');
    const v = aff[0];
    const d = targets.deltaAt('nose/nose-scale-horiz-incr', v);
    const out = targets.apply([['nose/nose-scale-horiz-incr', 1]], mesh.positions);
    expect(out[v * 3] - mesh.positions[v * 3]).toBeCloseTo(d[0], 5);
    expect(Array.from(targets.deltaAt('nose/nose-scale-horiz-incr', 0))).toEqual([0, 0, 0]);
    expect(Array.from(targets.deltaAt('inconnue', 0))).toEqual([0, 0, 0]);
    const dd = targets.deltaAt('macrodetails/caucasian-male-young', v);
    const out2 = targets.apply([['macrodetails/caucasian-male-young', 1]], mesh.positions);
    expect(out2[v * 3 + 1] - mesh.positions[v * 3 + 1]).toBeCloseTo(dd[1], 5);
  });
});
