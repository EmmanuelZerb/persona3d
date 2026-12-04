import { describe, it, expect } from 'vitest';
import { allSliders, clampSlider, findSlider, sliderValue, slidersToTargetWeights } from '@core/sliders';
import { Human } from '@core/human';
import { loadCore } from './helpers';

describe('catalogue de curseurs', () => {
  it('liste des groupes et des curseurs cohérents avec les cibles', async () => {
    const { sliders, targets } = await loadCore();
    expect(sliders.groups.map((g) => g.id)).toContain('nose');
    expect(allSliders(sliders).length).toBeGreaterThan(200);
    for (const s of allSliders(sliders)) {
      if (s.kind === 'simple') { for (const n of [s.neg, s.pos]) if (n) expect(targets.has(n), n).toBe(true); }
      if (s.kind === 'sided') { for (const n of [s.neg.left, s.neg.right, s.pos.left, s.pos.right]) if (n) expect(targets.has(n), n).toBe(true); }
      expect(s.label.length).toBeGreaterThan(1);
    }
    expect(findSlider(sliders, 'nose.nose-scale-horiz-decr-incr')?.kind).toBe('simple');
    expect(findSlider(sliders, 'eyes.eye-scale-decr-incr')?.kind).toBe('sided');
    expect(findSlider(sliders, 'inconnu')).toBeUndefined();
  });
  it('convertit les valeurs en poids de cibles (bipolaire, latéralisé, bornes)', async () => {
    const { sliders } = await loadCore();
    const s = findSlider(sliders, 'nose.nose-scale-horiz-decr-incr')!;
    expect(clampSlider(s, 5)).toBe(1); expect(clampSlider(s, -5)).toBe(-1); expect(clampSlider(s, NaN)).toBe(0);
    let w = slidersToTargetWeights(sliders, new Map([['nose.nose-scale-horiz-decr-incr', 0.5]]));
    expect(w.get('nose/nose-scale-horiz-incr')).toBeCloseTo(0.5);
    expect(w.has('nose/nose-scale-horiz-decr')).toBe(false);
    w = slidersToTargetWeights(sliders, new Map([['nose.nose-scale-horiz-decr-incr', -0.25]]));
    expect(w.get('nose/nose-scale-horiz-decr')).toBeCloseTo(0.25);
    w = slidersToTargetWeights(sliders, new Map([['eyes.eye-scale-decr-incr', 0.4]]));
    expect(w.get('eyes/l-eye-scale-incr')).toBeCloseTo(0.4); expect(w.get('eyes/r-eye-scale-incr')).toBeCloseTo(0.4);
    w = slidersToTargetWeights(sliders, new Map([['eyes.eye-scale-decr-incr@L', 0.4], ['eyes.eye-scale-decr-incr@R', -0.2]]));
    expect(w.get('eyes/l-eye-scale-incr')).toBeCloseTo(0.4); expect(w.get('eyes/r-eye-scale-decr')).toBeCloseTo(0.2);
    const sided = findSlider(sliders, 'eyes.eye-scale-decr-incr')!;
    expect(sliderValue(sided, new Map([['eyes.eye-scale-decr-incr@L', 0.4], ['eyes.eye-scale-decr-incr@R', -0.2]]))).toBeCloseTo(0.1);
    expect(sliderValue(sided, new Map([['eyes.eye-scale-decr-incr', 0.3]]))).toBeCloseTo(0.3);
  });
});

describe('Human', () => {
  it('morphe en direct et expose son état', async () => {
    const { mesh, targets, sliders, macro } = await loadCore();
    const h = new Human(mesh, targets, sliders, macro);
    const p0 = new Float32Array(h.update());
    expect(h.update()).toBe(h.positions); // pas de recalcul inutile
    h.setMacro('height', 1);
    const tall = h.heightMeters();
    h.setMacro('height', 0);
    const short = h.heightMeters();
    expect(tall).toBeGreaterThan(short + 0.2);
    expect(short).toBeGreaterThan(1.0); expect(tall).toBeLessThan(2.6);
    h.setMacro('height', 0.5);
    h.setSlider('nose.nose-scale-horiz-decr-incr', 1);
    const p1 = h.update();
    const tip = mesh.meta.landmarks.frontal[39].v[0];
    expect(Math.abs(p1[tip * 3]) ).toBeGreaterThan(Math.abs(p0[tip * 3]));
    h.clearSlider('nose.nose-scale-horiz-decr-incr');
    h.setRace('african', 1); h.setRace('caucasian', 0); h.setRace('asian', 0);
    const w = h.targetWeights();
    expect([...w.keys()].some((n) => n.startsWith('macrodetails/african-'))).toBe(true);
    const json = h.toJSON();
    expect(json.macro.race.african).toBe(1);
    const h2 = new Human(mesh, targets, sliders, macro);
    h2.load(json);
    expect(h2.macro.race.african).toBe(1);
    h2.load({ sliders: { 'chin.chin-width-decr-incr': 0.5 } });
    expect(h2.sliders.get('chin.chin-width-decr-incr')).toBe(0.5);
    h2.invalidate();
    expect(h2.update()).toBeInstanceOf(Float32Array);
  });
});
