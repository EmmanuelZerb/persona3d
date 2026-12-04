// État d'un personnage (macros + curseurs + apparence) et calcul des positions morphées.
import type { BaseMesh } from './basemesh';
import { DEFAULT_MACRO, macroTargetStack, type MacroConfig, type MacroValues } from './macro';
import type { SliderCatalog, SliderValues } from './sliders';
import { slidersToTargetWeights } from './sliders';
import type { TargetPack, TargetWeights } from './targets';
import { EMPTY_OUTFIT, type Outfit } from './outfit';

export interface Appearance {
  skin: string;        // id de peau (resources/assets.json)
  eyes: string;        // couleur d'yeux
  eyebrows: string;    // id de proxy sourcils
  eyelashes: string;   // id de proxy cils
}

export interface HumanState {
  macro: MacroValues;
  sliders: Record<string, number>;
  appearance: Appearance;
  outfit?: Outfit;
}

export const DEFAULT_APPEARANCE: Appearance = { skin: 'young_caucasian_male', eyes: 'brown', eyebrows: 'eyebrow001', eyelashes: 'eyelashes01' };

export class Human {
  macro: MacroValues = { ...DEFAULT_MACRO, race: { ...DEFAULT_MACRO.race } };
  sliders: SliderValues = new Map();
  appearance: Appearance = { ...DEFAULT_APPEARANCE };
  outfit: Outfit = EMPTY_OUTFIT;
  readonly positions: Float32Array;
  private dirty = true;

  constructor(readonly mesh: BaseMesh, readonly targets: TargetPack, readonly catalog: SliderCatalog, readonly macroConfig: MacroConfig) {
    this.positions = new Float32Array(mesh.positions);
  }

  setMacro<K extends keyof Omit<MacroValues, 'race'>>(key: K, value: number): void {
    this.macro[key] = Math.min(1, Math.max(0, value)); this.dirty = true;
  }

  setRace(key: keyof MacroValues['race'], value: number): void {
    this.macro.race[key] = Math.min(1, Math.max(0, value)); this.dirty = true;
  }

  setSlider(id: string, value: number): void {
    this.sliders.set(id, value); this.dirty = true;
  }

  clearSlider(id: string): void {
    this.sliders.delete(id); this.sliders.delete(id + '@L'); this.sliders.delete(id + '@R'); this.dirty = true;
  }

  /** Poids de toutes les cibles actives (macro + micro). */
  targetWeights(): TargetWeights {
    const out: TargetWeights = new Map(macroTargetStack(this.macroConfig, this.macro));
    return slidersToTargetWeights(this.catalog, this.sliders, out);
  }

  /** Recalcule les positions si nécessaire et les renvoie (repère MakeHuman, dm). */
  update(): Float32Array {
    if (!this.dirty) return this.positions;
    this.targets.apply(this.targetWeights(), this.mesh.positions, this.positions);
    this.dirty = false;
    return this.positions;
  }

  invalidate(): void { this.dirty = true; }

  toJSON(): HumanState {
    return { macro: { ...this.macro, race: { ...this.macro.race } }, sliders: Object.fromEntries(this.sliders), appearance: { ...this.appearance }, outfit: { items: this.outfit.items.map((i) => ({ ...i, color: i.color ? { ...i.color } : i.color })) } };
  }

  load(state: Partial<HumanState>): void {
    if (state.macro) this.macro = { ...DEFAULT_MACRO, ...state.macro, race: { ...DEFAULT_MACRO.race, ...state.macro.race } };
    if (state.sliders) this.sliders = new Map(Object.entries(state.sliders));
    if (state.appearance) this.appearance = { ...DEFAULT_APPEARANCE, ...state.appearance };
    this.outfit = state.outfit && Array.isArray(state.outfit.items) ? { items: state.outfit.items.filter((i) => typeof i.id === 'string').map((i) => ({ ...i })) } : EMPTY_OUTFIT;
    this.dirty = true;
  }

  /** Hauteur du personnage en mètres (sommet du crâne − sol). */
  heightMeters(): number {
    const p = this.update();
    const [, groundY] = this.mesh.jointCubeCenter('joint-ground', p);
    const [bmin, bmax] = this.mesh.groupVertexRange('body');
    let top = -Infinity;
    for (let v = bmin; v <= bmax; v++) if (p[v * 3 + 1] > top) top = p[v * 3 + 1];
    return (top - groundY) * 0.1;
  }
}
