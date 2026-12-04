// Cibles « macro » MakeHuman (genre, âge, musculature, corpulence, taille, proportions, origine, poitrine) :
// interpolation des composantes puis combinaisons, comme dans MPFB (TargetService.calculate_target_stack_from_macro_info_dict).

export interface MacroPart { lowest: number; highest: number; low: string; high: string }
export interface MacroConfig { macrotargets: Record<string, { label: string; parts: MacroPart[] }> }

export interface MacroValues {
  gender: number; age: number; muscle: number; weight: number; proportions: number; height: number;
  cupsize: number; firmness: number;
  race: { caucasian: number; asian: number; african: number };
}

export const DEFAULT_MACRO: MacroValues = {
  gender: 0.5, age: 0.5, muscle: 0.5, weight: 0.5, proportions: 0.5, height: 0.5, cupsize: 0.5, firmness: 0.5,
  race: { caucasian: 1 / 3, asian: 1 / 3, african: 1 / 3 }
};

export type Component = [string, number];

const round4 = (x: number): number => Math.round(x * 10000) / 10000;

export function interpolateMacroComponents(config: MacroConfig, name: string, value: number): Component[] {
  const target = config.macrotargets[name];
  if (!target) throw new Error('Macro inconnue : ' + name);
  const out: Component[] = [];
  for (const p of target.parts) {
    if (value > p.lowest && value < p.highest) {
      const pct = (value - p.lowest) / (p.highest - p.lowest);
      if (p.low) out.push([p.low, round4(1 - pct)]);
      if (p.high) out.push([p.high, round4(pct)]);
    }
  }
  return out;
}

/** Normalise les origines pour que la somme fasse 1 (comme MakeHuman). */
export function normalizeRace(race: MacroValues['race']): MacroValues['race'] {
  const s = race.caucasian + race.asian + race.african;
  if (s <= 0) return { caucasian: 1 / 3, asian: 1 / 3, african: 1 / 3 };
  return { caucasian: race.caucasian / s, asian: race.asian / s, african: race.african / s };
}

/** Liste des cibles (nom relatif, poids) pour un jeu de valeurs macro. */
export function macroTargetStack(config: MacroConfig, macro: MacroValues, cutoff = 0.01): Component[] {
  const c: Record<string, Component[]> = {};
  for (const name of ['gender', 'age', 'muscle', 'weight', 'proportions', 'height', 'cupsize', 'firmness'] as const) {
    c[name] = interpolateMacroComponents(config, name, macro[name]);
  }
  const race = normalizeRace(macro.race);
  const out: Component[] = [];
  for (const [r, rv] of Object.entries(race)) {
    if (rv <= 0.0001) continue;
    for (const [age, aw] of c.age) for (const [gender, gw] of c.gender) {
      const w = rv * gw * aw;
      if (w > cutoff) out.push([`macrodetails/${r}-${gender}-${age}`, w]);
    }
  }
  for (const [g, gw] of c.gender) for (const [a, aw] of c.age) for (const [m, mw] of c.muscle) for (const [wt, ww] of c.weight) {
    const w = gw * aw * mw * ww;
    if (w > cutoff) out.push([`macrodetails/universal-${g}-${a}-${m}-${wt}`, w]);
    for (const [h, hw] of c.height) {
      const w2 = w * hw;
      if (w2 > cutoff) out.push([`macrodetails/height/${g}-${a}-${m}-${wt}-${h}`, w2]);
    }
    for (const [p, pw] of c.proportions) {
      const w2 = w * pw;
      if (w2 > cutoff && a !== 'baby') out.push([`macrodetails/proportions/${g}-${a}-${m}-${wt}-${p}`, w2]);
    }
    if (g === 'female') {
      for (const [cup, cw] of c.cupsize) for (const [firm, fw] of c.firmness) {
        const w2 = aw * mw * ww * cw * fw; // pas de pondération par le genre (pas de cible masculine)
        const name = `breast/${g}-${a}-${m}-${wt}-${cup}-${firm}`;
        if (w2 > cutoff && !name.includes('averagecup-averagefirmness') && a !== 'baby') out.push([name, w2]);
      }
    }
  }
  return out;
}
