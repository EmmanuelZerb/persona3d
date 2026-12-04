import { describe, it, expect } from 'vitest';
import { DEFAULT_MACRO, interpolateMacroComponents, macroTargetStack, normalizeRace } from '@core/macro';
import { loadCore } from './helpers';

describe('macro MakeHuman', () => {
  it('interpole les composantes comme MPFB', async () => {
    const { macro } = await loadCore();
    expect(interpolateMacroComponents(macro, 'gender', 0.5)).toEqual([['female', 0.5], ['male', 0.5]]);
    expect(interpolateMacroComponents(macro, 'gender', 1)).toEqual([['female', 0.0098], ['male', 0.9902]]);
    expect(interpolateMacroComponents(macro, 'age', 0.5)[0][0]).toBe('young');
    expect(interpolateMacroComponents(macro, 'height', 0.5)).toEqual([]); // zone morte autour de 0.5
    expect(() => interpolateMacroComponents(macro, 'nope', 0.5)).toThrow();
  });
  it('normalise les origines', () => {
    expect(normalizeRace({ caucasian: 2, asian: 0, african: 0 })).toEqual({ caucasian: 1, asian: 0, african: 0 });
    expect(normalizeRace({ caucasian: 0, asian: 0, african: 0 }).asian).toBeCloseTo(1 / 3);
  });
  it('produit la pile de cibles par défaut et toutes existent', async () => {
    const { macro, targets } = await loadCore();
    const stack = macroTargetStack(macro, DEFAULT_MACRO);
    expect(stack.length).toBeGreaterThan(5);
    for (const [name, w] of stack) { expect(targets.has(name), name).toBe(true); expect(w).toBeGreaterThan(0); }
    const race = stack.filter(([n]) => /^macrodetails\/(caucasian|asian|african)-/.test(n));
    expect(race.reduce((a, [, w]) => a + w, 0)).toBeCloseTo(1, 1);
  });
  it('réagit aux valeurs extrêmes (grand, poitrine, proportions)', async () => {
    const { macro, targets } = await loadCore();
    const stack = macroTargetStack(macro, { ...DEFAULT_MACRO, gender: 0, height: 1, proportions: 1, cupsize: 1, firmness: 1, age: 0.5, race: { caucasian: 1, asian: 0, african: 0 } });
    const names = stack.map(([n]) => n);
    expect(names.some((n) => n.startsWith('macrodetails/height/female-young') && n.endsWith('maxheight'))).toBe(true);
    expect(names.some((n) => n.startsWith('breast/female-young'))).toBe(true);
    expect(names.some((n) => n.includes('idealproportions'))).toBe(true);
    for (const [name] of stack) expect(targets.has(name), name).toBe(true);
    const baby = macroTargetStack(macro, { ...DEFAULT_MACRO, age: 0, gender: 0, cupsize: 1, firmness: 1 });
    expect(baby.some(([n]) => n.includes('proportions'))).toBe(false);
    expect(baby.some(([n]) => n.startsWith('breast/') && n.includes('-baby-'))).toBe(false);
  });
});
