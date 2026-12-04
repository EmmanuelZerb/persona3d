// Cibles de morphologie MakeHuman : déplacements de sommets, quantifiés (Int16 × scale) dans targets.p3d.gz.
import { readPackMaybeGz, type Pack } from './pack';

export interface TargetInfo {
  name: string;       // ex. 'nose/nose-scale-horiz-incr', 'macrodetails/caucasian-male-young'
  dense: boolean;     // dense : 3 valeurs pour chaque sommet ; sinon liste d'indices
  scale: number;
  count: number;      // nombre de sommets touchés (dense : tous)
  idxOffset: number;  // offset dans 'indices' (−1 si dense)
  deltaOffset: number;
}

export interface TargetsMeta { vertexCount: number; targets: TargetInfo[] }

export type TargetWeights = Map<string, number>;

export class TargetPack {
  readonly vertexCount: number;
  readonly targets: TargetInfo[];
  readonly byName: Map<string, TargetInfo>;
  private readonly indices: Uint16Array;
  private readonly deltas: Int16Array;
  private readonly vertexMaps = new Map<string, Map<number, number>>();

  constructor(pack: Pack<TargetsMeta>) {
    this.vertexCount = pack.meta.vertexCount;
    this.targets = pack.meta.targets;
    this.byName = new Map(this.targets.map((t) => [t.name, t]));
    this.indices = pack.get<Uint16Array>('indices');
    this.deltas = pack.get<Int16Array>('deltas');
  }

  static async fromBuffer(data: ArrayBuffer | Uint8Array): Promise<TargetPack> {
    return new TargetPack(await readPackMaybeGz<TargetsMeta>(data));
  }

  has(name: string): boolean { return this.byName.has(name); }

  names(prefix?: string): string[] {
    return this.targets.map((t) => t.name).filter((n) => !prefix || n.startsWith(prefix));
  }

  /** Ajoute weight × cible aux positions (en place). */
  addTarget(name: string, weight: number, positions: Float32Array): void {
    const t = this.byName.get(name);
    if (!t) throw new Error('Cible inconnue : ' + name);
    if (weight === 0) return;
    const k = weight * t.scale;
    const d = this.deltas;
    if (t.dense) {
      const o = t.deltaOffset;
      const n = this.vertexCount * 3;
      for (let i = 0; i < n; i++) positions[i] += k * d[o + i];
    } else {
      const io = t.idxOffset; const o = t.deltaOffset;
      for (let i = 0; i < t.count; i++) {
        const v = this.indices[io + i] * 3;
        const j = o + i * 3;
        positions[v] += k * d[j]; positions[v + 1] += k * d[j + 1]; positions[v + 2] += k * d[j + 2];
      }
    }
  }

  /** positions = base + Σ w·cible. */
  apply(weights: TargetWeights | [string, number][], base: Float32Array, out: Float32Array = new Float32Array(base.length)): Float32Array {
    out.set(base);
    const entries = weights instanceof Map ? weights.entries() : weights;
    for (const [name, w] of entries) if (w !== 0 && this.byName.has(name)) this.addTarget(name, w, out);
    return out;
  }

  /** Déplacement (dm) d'une cible pour un sommet donné (0 si non touché). */
  deltaAt(name: string, vertex: number, out: Float32Array = new Float32Array(3)): Float32Array {
    const t = this.byName.get(name);
    out[0] = 0; out[1] = 0; out[2] = 0;
    if (!t) return out;
    const d = this.deltas;
    if (t.dense) {
      const j = t.deltaOffset + vertex * 3;
      out[0] = d[j] * t.scale; out[1] = d[j + 1] * t.scale; out[2] = d[j + 2] * t.scale;
      return out;
    }
    let map = this.vertexMaps.get(name);
    if (!map) {
      map = new Map();
      for (let i = 0; i < t.count; i++) map.set(this.indices[t.idxOffset + i], i);
      this.vertexMaps.set(name, map);
    }
    const i = map.get(vertex);
    if (i === undefined) return out;
    const j = t.deltaOffset + i * 3;
    out[0] = d[j] * t.scale; out[1] = d[j + 1] * t.scale; out[2] = d[j + 2] * t.scale;
    return out;
  }

  /** Sommets touchés par une cible. */
  affectedVertices(name: string): Uint32Array {
    const t = this.byName.get(name);
    if (!t) throw new Error('Cible inconnue : ' + name);
    if (t.dense) {
      const out: number[] = [];
      const d = this.deltas; const o = t.deltaOffset;
      for (let v = 0; v < this.vertexCount; v++) if (d[o + v * 3] || d[o + v * 3 + 1] || d[o + v * 3 + 2]) out.push(v);
      return Uint32Array.from(out);
    }
    return Uint32Array.from(this.indices.subarray(t.idxOffset, t.idxOffset + t.count));
  }
}
