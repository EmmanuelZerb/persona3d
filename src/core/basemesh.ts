// Maillage de base MakeHuman hm08 : sommets, quads, UV par coin, groupes, cubes d'articulation, repères.
import { readPackMaybeGz, type Pack } from './pack';

export interface Landmark { v: number[]; w: number[] }
export interface ProfileLandmark extends Landmark { id: string; label: string }
export interface LandmarkSet {
  frontal: Landmark[];           // 71 repères clmtrackr
  profile: ProfileLandmark[];    // repères de profil nommés
  meanShape: number[][];         // forme moyenne clmtrackr (71 × [x, y], y vers le bas)
  center: { frontal: number[] };
}

export interface BaseMeshMeta {
  vertexCount: number;
  quadCount: number;
  groups: Record<string, [number, number]>;         // nom → [face début, face fin[
  jointCubes: Record<string, number[]>;             // 'joint-head' → 8 sommets
  uvLayers: Record<string, number[]>;               // 'face_solid' → faces
  groupsByRange: Record<string, [number, number]>;  // 'body' → [sommet min, sommet max]
  landmarks: LandmarkSet;
}

/** Maillage de rendu : sommets dédoublés aux coutures UV, triangles, correspondance vers les sommets de base. */
export interface RenderMesh {
  vertexCount: number;
  baseIndex: Uint32Array;      // sommet de rendu → sommet de base
  uv: Float32Array;            // 2 par sommet de rendu
  triangles: Uint32Array;      // 3 indices (sommets de rendu) par triangle
  faceOfTriangle: Uint32Array; // triangle → face (quad) d'origine
}

export class BaseMesh {
  readonly positions: Float32Array;   // 3 × vertexCount, repère MakeHuman (dm, Y haut, Z devant)
  readonly quads: Uint32Array;        // 4 sommets par face
  readonly quadUv: Float32Array;      // 8 valeurs par face (u,v par coin)
  readonly mirror: Int32Array;        // sommet → sommet symétrique
  readonly meta: BaseMeshMeta;

  constructor(pack: Pack<BaseMeshMeta>) {
    this.positions = pack.get<Float32Array>('positions');
    this.quads = pack.get<Uint32Array>('quads');
    this.quadUv = pack.get<Float32Array>('quadUv');
    this.mirror = pack.get<Int32Array>('mirror');
    this.meta = pack.meta;
  }

  static async fromBuffer(data: ArrayBuffer | Uint8Array): Promise<BaseMesh> {
    return new BaseMesh(await readPackMaybeGz<BaseMeshMeta>(data));
  }

  get vertexCount(): number { return this.meta.vertexCount; }
  get quadCount(): number { return this.meta.quadCount; }

  /** Faces d'un groupe nommé du .obj (ex. 'body'). */
  groupFaces(name: string): [number, number] {
    const g = this.meta.groups[name];
    if (!g) throw new Error('Groupe inconnu : ' + name);
    return g;
  }

  /** Sommets d'un groupe (plage de hm08_config). */
  groupVertexRange(name: string): [number, number] {
    const r = this.meta.groupsByRange[name];
    if (!r) throw new Error('Plage inconnue : ' + name);
    return r;
  }

  /** Position 3D d'un repère (ensemble pondéré de sommets) pour des positions données. */
  static landmarkPosition(lm: Landmark, positions: Float32Array, out: Float32Array = new Float32Array(3)): Float32Array {
    out[0] = 0; out[1] = 0; out[2] = 0;
    for (let i = 0; i < lm.v.length; i++) {
      const v = lm.v[i]; const w = lm.w[i];
      out[0] += w * positions[v * 3]; out[1] += w * positions[v * 3 + 1]; out[2] += w * positions[v * 3 + 2];
    }
    return out;
  }

  /** Moyenne des sommets d'un cube d'articulation. */
  jointCubeCenter(name: string, positions: Float32Array = this.positions): [number, number, number] {
    const vs = this.meta.jointCubes[name];
    if (!vs) throw new Error('Cube d’articulation inconnu : ' + name);
    let x = 0; let y = 0; let z = 0;
    for (const v of vs) { x += positions[v * 3]; y += positions[v * 3 + 1]; z += positions[v * 3 + 2]; }
    return [x / vs.length, y / vs.length, z / vs.length];
  }

  /**
   * Construit un maillage de rendu pour une liste de faces : les sommets partagés par des coins d'UV
   * différents sont dédoublés. Les quads sont découpés en deux triangles (0,1,2) (0,2,3).
   */
  buildRenderMesh(faceRanges: [number, number][]): RenderMesh {
    const key2index = new Map<string, number>();
    const baseIndex: number[] = [];
    const uv: number[] = [];
    const triangles: number[] = [];
    const faceOfTriangle: number[] = [];
    const corner = (f: number, k: number): number => {
      const v = this.quads[f * 4 + k];
      const u = this.quadUv[f * 8 + k * 2];
      const vv = this.quadUv[f * 8 + k * 2 + 1];
      const key = v + '|' + Math.round(u * 8192) + '|' + Math.round(vv * 8192);
      let idx = key2index.get(key);
      if (idx === undefined) {
        idx = baseIndex.length;
        key2index.set(key, idx);
        baseIndex.push(v);
        uv.push(u, vv);
      }
      return idx;
    };
    for (const [start, end] of faceRanges) {
      for (let f = start; f < end; f++) {
        const a = corner(f, 0); const b = corner(f, 1); const c = corner(f, 2); const d = corner(f, 3);
        triangles.push(a, b, c, a, c, d);
        faceOfTriangle.push(f, f);
      }
    }
    return {
      vertexCount: baseIndex.length,
      baseIndex: Uint32Array.from(baseIndex),
      uv: Float32Array.from(uv),
      triangles: Uint32Array.from(triangles),
      faceOfTriangle: Uint32Array.from(faceOfTriangle)
    };
  }
}

/** Copie les positions de base vers les sommets de rendu (dédoublés). */
export function gatherPositions(mesh: RenderMesh, positions: Float32Array, out: Float32Array = new Float32Array(mesh.vertexCount * 3)): Float32Array {
  const bi = mesh.baseIndex;
  for (let i = 0; i < mesh.vertexCount; i++) {
    const v = bi[i];
    out[i * 3] = positions[v * 3]; out[i * 3 + 1] = positions[v * 3 + 1]; out[i * 3 + 2] = positions[v * 3 + 2];
  }
  return out;
}

/** Normales lissées par sommet de base (partagées entre coins dédoublés, donc sans couture visible). */
export function computeVertexNormals(positions: Float32Array, vertexCount: number, quads: Uint32Array, faceRanges: [number, number][], out: Float32Array = new Float32Array(vertexCount * 3)): Float32Array {
  out.fill(0);
  for (const [start, end] of faceRanges) {
    for (let f = start; f < end; f++) {
      const a = quads[f * 4]; const b = quads[f * 4 + 1]; const c = quads[f * 4 + 2]; const d = quads[f * 4 + 3];
      // normale du quad = produit vectoriel des diagonales
      const d1x = positions[c * 3] - positions[a * 3]; const d1y = positions[c * 3 + 1] - positions[a * 3 + 1]; const d1z = positions[c * 3 + 2] - positions[a * 3 + 2];
      const d2x = positions[d * 3] - positions[b * 3]; const d2y = positions[d * 3 + 1] - positions[b * 3 + 1]; const d2z = positions[d * 3 + 2] - positions[b * 3 + 2];
      const nx = d1y * d2z - d1z * d2y; const ny = d1z * d2x - d1x * d2z; const nz = d1x * d2y - d1y * d2x;
      for (const v of [a, b, c, d]) { out[v * 3] += nx; out[v * 3 + 1] += ny; out[v * 3 + 2] += nz; }
    }
  }
  for (let v = 0; v < vertexCount; v++) {
    const x = out[v * 3]; const y = out[v * 3 + 1]; const z = out[v * 3 + 2];
    const l = Math.hypot(x, y, z) || 1;
    out[v * 3] = x / l; out[v * 3 + 1] = y / l; out[v * 3 + 2] = z / l;
  }
  return out;
}
