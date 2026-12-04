// Catalogue des curseurs (resources/sliders.json) et conversion valeurs de curseurs → poids de cibles.
import type { TargetWeights } from './targets';

export interface SliderBase { id: string; label: string; min: number; max: number; default: number; poles?: [string, string] | null; marks?: Record<string, string> }
export interface MacroSlider extends SliderBase { kind: 'macro'; key: string }
export interface RaceSlider extends SliderBase { kind: 'race'; key: string }
export interface SimpleSlider extends SliderBase { kind: 'simple'; neg: string | null; pos: string | null }
export interface SidedSlider extends SliderBase { kind: 'sided'; neg: { left: string | null; right: string | null }; pos: { left: string | null; right: string | null } }
export type Slider = MacroSlider | RaceSlider | SimpleSlider | SidedSlider;
export interface SliderGroup { id: string; label: string; face: boolean; sliders: Slider[] }
export interface SliderCatalog { groups: SliderGroup[] }

/** Valeurs des curseurs : id → valeur ; pour un curseur latéralisé, `id` (symétrique) ou `id@L` / `id@R`. */
export type SliderValues = Map<string, number>;

export function allSliders(catalog: SliderCatalog): Slider[] {
  return catalog.groups.flatMap((g) => g.sliders);
}

export function findSlider(catalog: SliderCatalog, id: string): Slider | undefined {
  for (const g of catalog.groups) for (const s of g.sliders) if (s.id === id) return s;
  return undefined;
}

export function clampSlider(s: Slider, v: number): number {
  return Math.min(s.max, Math.max(s.min, Number.isFinite(v) ? v : s.default));
}

function addWeight(out: TargetWeights, name: string | null, w: number): void {
  if (!name || w === 0) return;
  out.set(name, (out.get(name) ?? 0) + w);
}

/** Convertit les curseurs « micro » (simple, latéralisé) en poids de cibles. Les macros sont traitées par macro.ts. */
export function slidersToTargetWeights(catalog: SliderCatalog, values: SliderValues, out: TargetWeights = new Map()): TargetWeights {
  for (const s of allSliders(catalog)) {
    if (s.kind === 'macro' || s.kind === 'race') continue;
    if (s.kind === 'simple') {
      const v = clampSlider(s, values.get(s.id) ?? s.default);
      if (v < 0) addWeight(out, s.neg, -v); else addWeight(out, s.pos, v);
    } else {
      const sym = values.get(s.id);
      const vl = clampSlider(s, values.get(s.id + '@L') ?? sym ?? s.default);
      const vr = clampSlider(s, values.get(s.id + '@R') ?? sym ?? s.default);
      if (vl < 0) addWeight(out, s.neg.left, -vl); else addWeight(out, s.pos.left, vl);
      if (vr < 0) addWeight(out, s.neg.right, -vr); else addWeight(out, s.pos.right, vr);
    }
  }
  return out;
}

/** Valeur effective d'un curseur (pour l'affichage) : symétrique ou moyenne gauche/droite. */
export function sliderValue(s: Slider, values: SliderValues): number {
  if (s.kind === 'sided') {
    const l = values.get(s.id + '@L'); const r = values.get(s.id + '@R');
    if (l !== undefined || r !== undefined) return ((l ?? values.get(s.id) ?? s.default) + (r ?? values.get(s.id) ?? s.default)) / 2;
  }
  return values.get(s.id) ?? s.default;
}
