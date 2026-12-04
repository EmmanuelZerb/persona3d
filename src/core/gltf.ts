// Écriture d'un fichier glTF binaire (.glb) : maillage riggé (squelette + poids), proxys attachés à l'os de la tête,
// texture de peau intégrée. Sans dépendance : le format est simple (JSON + buffer binaire).
//
// Conventions : glTF est en mètres, Y en haut, le personnage regarde vers +Z. MakeHuman est en décimètres,
// Y en haut, +Z devant : on divise par 10 et on pose les pieds (joint-ground) à y = 0.
import type { Bone } from './rig';

export interface GltfPrimitiveInput {
  name: string;
  positions: Float32Array;    // 3 par sommet (mètres, déjà converties)
  normals: Float32Array;
  uv: Float32Array;
  indices: Uint32Array;
  joints?: Uint16Array;       // 4 par sommet (index dans la liste des os)
  weights?: Float32Array;
  material: number;
}

export interface GltfMaterialInput {
  name: string;
  baseColor?: [number, number, number, number];
  texture?: { data: Uint8Array; mimeType: 'image/png' | 'image/jpeg'; name: string };
  alphaMode?: 'OPAQUE' | 'BLEND' | 'MASK';
  doubleSided?: boolean;
  roughness?: number;
  metallic?: number;
}

export interface GltfSceneInput {
  name: string;
  bones: Bone[];                       // positions en repère MakeHuman (dm) ; converties ici
  groundY: number;                     // y (dm) du sol en repère MakeHuman
  skinned: GltfPrimitiveInput[];       // primitives du corps liées au squelette (un seul maillage « Corps »)
  skinnedNodes?: GltfPrimitiveInput[]; // vêtements, cheveux : un nœud par élément, lié au même squelette
  attached: { primitive: GltfPrimitiveInput; bone: number }[]; // proxys rigides sous un os
  materials: GltfMaterialInput[];
  generator?: string;
}

const SCALE = 0.1;

class BufferBuilder {
  private chunks: Uint8Array[] = [];
  private length = 0;
  readonly views: { buffer: number; byteOffset: number; byteLength: number; target?: number; byteStride?: number }[] = [];
  readonly accessors: Record<string, unknown>[] = [];

  push(data: ArrayBufferView, target?: number, byteStride?: number): number {
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) { this.chunks.push(new Uint8Array(pad)); this.length += pad; }
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    this.views.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.byteLength, ...(target ? { target } : {}), ...(byteStride ? { byteStride } : {}) });
    this.chunks.push(bytes);
    this.length += bytes.byteLength;
    return this.views.length - 1;
  }

  accessor(view: number, componentType: number, count: number, type: string, extra: Record<string, unknown> = {}): number {
    this.accessors.push({ bufferView: view, componentType, count, type, ...extra });
    return this.accessors.length - 1;
  }

  bytes(): Uint8Array {
    const pad = (4 - (this.length % 4)) % 4;
    const out = new Uint8Array(this.length + pad);
    let o = 0;
    for (const c of this.chunks) { out.set(c, o); o += c.byteLength; }
    return out;
  }
}

function minMax(a: Float32Array, stride: number): { min: number[]; max: number[] } {
  const min = new Array(stride).fill(Infinity); const max = new Array(stride).fill(-Infinity);
  for (let i = 0; i < a.length; i += stride) for (let k = 0; k < stride; k++) { min[k] = Math.min(min[k], a[i + k]); max[k] = Math.max(max[k], a[i + k]); }
  return { min, max };
}

/** Convertit des positions MakeHuman (dm) en mètres, sol à y = 0. */
export function toMeters(positions: Float32Array, groundY: number, out: Float32Array = new Float32Array(positions.length)): Float32Array {
  for (let i = 0; i < positions.length; i += 3) {
    out[i] = positions[i] * SCALE; out[i + 1] = (positions[i + 1] - groundY) * SCALE; out[i + 2] = positions[i + 2] * SCALE;
  }
  return out;
}

export function buildGlb(input: GltfSceneInput): Uint8Array {
  const bb = new BufferBuilder();
  const FLOAT = 5126; const USHORT = 5123; const UINT = 5125; const ARRAY = 34962; const ELEMENT = 34963;
  const json: Record<string, unknown> & { nodes: Record<string, unknown>[]; meshes: Record<string, unknown>[]; materials: Record<string, unknown>[]; images: Record<string, unknown>[]; textures: Record<string, unknown>[]; samplers: Record<string, unknown>[]; skins: Record<string, unknown>[] } & { images?: unknown; textures?: unknown; samplers?: unknown } = {
    asset: { version: '2.0', generator: input.generator ?? 'Persona 3D' },
    scene: 0, scenes: [{ name: input.name, nodes: [] as number[] }],
    nodes: [], meshes: [], materials: [], images: [], textures: [], samplers: [], skins: []
  };

  // --- matériaux
  for (const m of input.materials) {
    const pbr: Record<string, unknown> = { metallicFactor: m.metallic ?? 0, roughnessFactor: m.roughness ?? 0.6 };
    if (m.baseColor) pbr.baseColorFactor = m.baseColor;
    if (m.texture) {
      const view = bb.push(m.texture.data);
      json.images.push({ name: m.texture.name, mimeType: m.texture.mimeType, bufferView: view });
      if (!json.samplers.length) json.samplers.push({ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 });
      json.textures.push({ source: json.images.length - 1, sampler: 0 });
      pbr.baseColorTexture = { index: json.textures.length - 1 };
    }
    json.materials.push({ name: m.name, pbrMetallicRoughness: pbr, alphaMode: m.alphaMode ?? 'OPAQUE', doubleSided: m.doubleSided ?? false });
  }

  // --- squelette : nœuds avec translation locale (pas de rotation au repos)
  const boneNode: number[] = [];
  const bonePos = input.bones.map((b) => [b.head[0] * SCALE, (b.head[1] - input.groundY) * SCALE, b.head[2] * SCALE]);
  input.bones.forEach((b, i) => {
    const p = bonePos[i];
    const parent = b.parent >= 0 ? bonePos[b.parent] : [0, 0, 0];
    json.nodes.push({ name: b.name, translation: [p[0] - parent[0], p[1] - parent[1], p[2] - parent[2]], children: [] as number[] });
    boneNode.push(json.nodes.length - 1);
  });
  input.bones.forEach((b, i) => { if (b.parent >= 0) (json.nodes[boneNode[b.parent]].children as number[]).push(boneNode[i]); });
  const rootBones = input.bones.map((b, i) => (b.parent < 0 ? boneNode[i] : -1)).filter((i) => i >= 0);
  const ibm = new Float32Array(input.bones.length * 16);
  input.bones.forEach((_, i) => {
    const p = bonePos[i];
    ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], i * 16);
  });
  const ibmView = bb.push(ibm);
  const ibmAcc = bb.accessor(ibmView, FLOAT, input.bones.length, 'MAT4');
  json.skins.push({ name: 'Squelette', inverseBindMatrices: ibmAcc, joints: boneNode, skeleton: rootBones[0] });

  const addPrimitive = (p: GltfPrimitiveInput): Record<string, unknown> => {
    const n = p.positions.length / 3;
    const posView = bb.push(p.positions, ARRAY);
    const mm = minMax(p.positions, 3);
    const attributes: Record<string, number> = {
      POSITION: bb.accessor(posView, FLOAT, n, 'VEC3', { min: mm.min, max: mm.max }),
      NORMAL: bb.accessor(bb.push(p.normals, ARRAY), FLOAT, n, 'VEC3'),
      TEXCOORD_0: bb.accessor(bb.push(p.uv, ARRAY), FLOAT, n, 'VEC2')
    };
    if (p.joints && p.weights) {
      attributes.JOINTS_0 = bb.accessor(bb.push(p.joints, ARRAY), USHORT, n, 'VEC4');
      attributes.WEIGHTS_0 = bb.accessor(bb.push(p.weights, ARRAY), FLOAT, n, 'VEC4');
    }
    const idxView = bb.push(p.indices, ELEMENT);
    const indices = bb.accessor(idxView, UINT, p.indices.length, 'SCALAR');
    return { attributes, indices, material: p.material, mode: 4 };
  };

  const sceneNodes = json.scenes as { nodes: number[] }[];
  // --- corps riggé
  if (input.skinned.length) {
    json.meshes.push({ name: 'Corps', primitives: input.skinned.map(addPrimitive) });
    json.nodes.push({ name: 'Personnage', mesh: json.meshes.length - 1, skin: 0 });
    sceneNodes[0].nodes.push(json.nodes.length - 1);
  }
  for (const r of rootBones) sceneNodes[0].nodes.push(r);
  // --- vêtements et cheveux : nœuds séparés, même squelette (sélectionnables un par un dans Blender)
  for (const p of input.skinnedNodes ?? []) {
    json.meshes.push({ name: p.name, primitives: [addPrimitive(p)] });
    json.nodes.push({ name: p.name, mesh: json.meshes.length - 1, skin: 0 });
    sceneNodes[0].nodes.push(json.nodes.length - 1);
  }
  // --- proxys attachés à un os (positions relatives à l'os)
  for (const { primitive, bone } of input.attached) {
    const p = bonePos[bone];
    const local = new Float32Array(primitive.positions.length);
    for (let i = 0; i < local.length; i += 3) { local[i] = primitive.positions[i] - p[0]; local[i + 1] = primitive.positions[i + 1] - p[1]; local[i + 2] = primitive.positions[i + 2] - p[2]; }
    json.meshes.push({ name: primitive.name, primitives: [addPrimitive({ ...primitive, positions: local, joints: undefined, weights: undefined })] });
    json.nodes.push({ name: primitive.name, mesh: json.meshes.length - 1 });
    (json.nodes[boneNode[bone]].children as number[]).push(json.nodes.length - 1);
  }
  for (const n of json.nodes) if (Array.isArray(n.children) && (n.children as number[]).length === 0) delete n.children;

  const bin = bb.bytes();
  json.bufferViews = bb.views;
  json.accessors = bb.accessors;
  json.buffers = [{ byteLength: bin.byteLength }];
  if (!json.images.length) { delete (json as { images?: unknown }).images; delete (json as { textures?: unknown }).textures; delete (json as { samplers?: unknown }).samplers; }

  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const total = 12 + 8 + jsonBytes.length + jsonPad + 8 + bin.byteLength;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length + jsonPad, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20); out.fill(0x20, 20 + jsonBytes.length, 20 + jsonBytes.length + jsonPad);
  const binStart = 20 + jsonBytes.length + jsonPad;
  dv.setUint32(binStart, bin.byteLength, true); dv.setUint32(binStart + 4, 0x004e4942, true);
  out.set(bin, binStart + 8);
  return out;
}

/** Lit l'en-tête JSON d'un .glb (pour les tests et la vérification). */
export function parseGlbJson(glb: Uint8Array): Record<string, unknown> {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('Pas un fichier glb');
  const len = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + len)));
}
