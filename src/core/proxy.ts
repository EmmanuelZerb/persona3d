// Proxys MakeHuman (yeux, sourcils, cils, et plus tard vêtements/cheveux) : maillage attaché au corps
// par 3 sommets de référence + décalage mis à l'échelle (format .mhclo).
import { readPackMaybeGz, type Pack } from './pack';

import type { SkinWeights } from './rig';

export interface ProxyScale { a: number; b: number; ref: number }
export interface ProxyMaterial { id: string; label: string; texture: string; alphaFrom: string | null; thumb: string | null; author: string; license: string }
export interface ProxyMeta {
  kind: string; id?: string; name: string; label?: string; category?: string; uuid: string; license?: string; author?: string; source?: string;
  tags: string[]; texture: string | null; alpha: boolean; thumb?: string | null;
  scale: { x?: ProxyScale; y?: ProxyScale; z?: ProxyScale }; zDepth: number; deleteVerts: number[]; deleteCount?: number;
  material: { diffuseColor?: string | string[]; backfaceCull: boolean }; materials?: ProxyMaterial[];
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
  readonly deleteVerts: Uint32Array;  // sommets du corps à masquer quand le proxy est porté (delete_verts)

  constructor(pack: Pack<ProxyMeta>) {
    this.meta = pack.meta;
    this.restPositions = pack.get<Float32Array>('positions');
    this.triangles = pack.get<Uint32Array>('triangles');
    this.triUv = pack.get<Float32Array>('triUv');
    this.refs = pack.get<Uint32Array>('refs');
    this.refWeights = pack.get<Float32Array>('refWeights');
    this.refOffsets = pack.get<Float32Array>('refOffsets');
    this.deleteVerts = pack.sections.has('deleteVerts') ? pack.get<Uint32Array>('deleteVerts') : Uint32Array.from(pack.meta.deleteVerts ?? []);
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

  /**
   * Poids de peau du proxy, hérités du corps : chaque sommet prend les poids du sommet de référence le plus fort
   * (approximation suffisante pour des vêtements qui suivent le corps ; MakeHuman fait de même par défaut).
   */
  skinWeights(body: SkinWeights): SkinWeights {
    const n = this.vertexCount;
    const joints = new Uint16Array(n * 4);
    const weights = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      let best = this.refs[i * 3]; let bw = this.refWeights[i * 3];
      for (let k = 1; k < 3; k++) if (this.refWeights[i * 3 + k] > bw) { bw = this.refWeights[i * 3 + k]; best = this.refs[i * 3 + k]; }
      joints.set(body.joints.subarray(best * 4, best * 4 + 4), i * 4);
      weights.set(body.weights.subarray(best * 4, best * 4 + 4), i * 4);
    }
    return { joints, weights };
  }

  /** Positions et normales lissées par coin de triangle (maillage non indexé), à partir des positions ajustées. */
  cornerGeometry(fitted: Float32Array, positions: Float32Array, normals: Float32Array): void {
    const tri = this.triangles;
    const vn = new Float32Array(this.vertexCount * 3);
    for (let t = 0; t < tri.length; t += 3) {
      const a = tri[t]; const b = tri[t + 1]; const c = tri[t + 2];
      const ax = fitted[a * 3]; const ay = fitted[a * 3 + 1]; const az = fitted[a * 3 + 2];
      const ux = fitted[b * 3] - ax; const uy = fitted[b * 3 + 1] - ay; const uz = fitted[b * 3 + 2] - az;
      const vx = fitted[c * 3] - ax; const vy = fitted[c * 3 + 1] - ay; const vz = fitted[c * 3 + 2] - az;
      const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz; const nz = ux * vy - uy * vx;
      for (const v of [a, b, c]) { vn[v * 3] += nx; vn[v * 3 + 1] += ny; vn[v * 3 + 2] += nz; }
    }
    for (let t = 0; t < tri.length; t++) {
      const v = tri[t];
      positions[t * 3] = fitted[v * 3]; positions[t * 3 + 1] = fitted[v * 3 + 1]; positions[t * 3 + 2] = fitted[v * 3 + 2];
      const l = Math.hypot(vn[v * 3], vn[v * 3 + 1], vn[v * 3 + 2]) || 1;
      normals[t * 3] = vn[v * 3] / l; normals[t * 3 + 1] = vn[v * 3 + 1] / l; normals[t * 3 + 2] = vn[v * 3 + 2] / l;
    }
  }

  /** Poids de peau par coin (maillage non indexé), à partir des poids par sommet du proxy. */
  cornerSkin(sw: SkinWeights): SkinWeights {
    const tri = this.triangles;
    const joints = new Uint16Array(tri.length * 4);
    const weights = new Float32Array(tri.length * 4);
    for (let t = 0; t < tri.length; t++) { const v = tri[t]; joints.set(sw.joints.subarray(v * 4, v * 4 + 4), t * 4); weights.set(sw.weights.subarray(v * 4, v * 4 + 4), t * 4); }
    return { joints, weights };
  }
}
