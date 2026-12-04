// Proxys MakeHuman (yeux, sourcils, cils, et plus tard vêtements/cheveux) : maillage attaché au corps
// par 3 sommets de référence + décalage mis à l'échelle (format .mhclo).
import { readPackMaybeGz, type Pack } from './pack';

export interface ProxyScale { a: number; b: number; ref: number }
export interface ProxyMeta {
  kind: string; name: string; uuid: string; tags: string[]; texture: string | null; alpha: boolean;
  scale: { x?: ProxyScale; y?: ProxyScale; z?: ProxyScale }; zDepth: number; deleteVerts: number[];
  material: { diffuseColor?: string | string[]; backfaceCull: boolean };
  vertexCount: number; triangleCount: number;
}

export class ProxyMesh {
  readonly meta: ProxyMeta;
  readonly restPositions: Float32Array;
  readonly triangles: Uint32Array;
  readonly triUv: Float32Array;       // 6 par triangle (uv par coin)
  readonly refs: Uint32Array;         // 3 sommets de base par sommet
  readonly refWeights: Float32Array;
  readonly refOffsets: Float32Array;

  constructor(pack: Pack<ProxyMeta>) {
    this.meta = pack.meta;
    this.restPositions = pack.get<Float32Array>('positions');
    this.triangles = pack.get<Uint32Array>('triangles');
    this.triUv = pack.get<Float32Array>('triUv');
    this.refs = pack.get<Uint32Array>('refs');
    this.refWeights = pack.get<Float32Array>('refWeights');
    this.refOffsets = pack.get<Float32Array>('refOffsets');
  }

  static async fromBuffer(data: ArrayBuffer | Uint8Array): Promise<ProxyMesh> {
    return new ProxyMesh(await readPackMaybeGz<ProxyMeta>(data));
  }

  get vertexCount(): number { return this.meta.vertexCount; }

  /** Facteurs d'échelle des décalages : |coord(a) − coord(b)| / ref, par axe. */
  scaleFactors(body: Float32Array): [number, number, number] {
    const f = (axis: 'x' | 'y' | 'z', k: number): number => {
      const s = this.meta.scale[axis];
      if (!s) return 1;
      return Math.abs(body[s.a * 3 + k] - body[s.b * 3 + k]) / s.ref;
    };
    return [f('x', 0), f('y', 1), f('z', 2)];
  }

  /** Positions du proxy pour des positions données du corps. */
  fit(body: Float32Array, out: Float32Array = new Float32Array(this.vertexCount * 3)): Float32Array {
    const [sx, sy, sz] = this.scaleFactors(body);
    const n = this.vertexCount;
    for (let i = 0; i < n; i++) {
      const r = i * 3;
      let x = 0; let y = 0; let w = 0; let z = 0;
      for (let k = 0; k < 3; k++) {
        const v = this.refs[r + k] * 3; const wk = this.refWeights[r + k];
        x += wk * body[v]; y += wk * body[v + 1]; z += wk * body[v + 2]; w += wk;
      }
      if (w > 0 && Math.abs(w - 1) > 1e-6) { x /= w; y /= w; z /= w; }
      out[r] = x + this.refOffsets[r] * sx;
      out[r + 1] = y + this.refOffsets[r + 1] * sy;
      out[r + 2] = z + this.refOffsets[r + 2] * sz;
    }
    return out;
  }

  /** Maillage de rendu non indexé (positions par coin) pour un rendu simple avec UV par coin. */
  cornerUv(): Float32Array { return this.triUv; }
}
