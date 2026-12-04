// Squelette MakeHuman : positions des os à partir des cubes d'articulation / sommets, poids de peau.
import type { BaseMesh } from './basemesh';

export type BoneEnd = { cube: string } | { vertex: number } | { mean: number[] };
export interface BoneDef { parent: string | null; head: BoneEnd; tail: BoneEnd; roll: number }
export interface RigDef { name: string; bones: Record<string, BoneDef>; weights: Record<string, [number, number][]> }

export interface Bone { name: string; parent: number; head: [number, number, number]; tail: [number, number, number]; children: number[] }

export interface SkinWeights {
  joints: Uint16Array;   // 4 par sommet (index d'os)
  weights: Float32Array; // 4 par sommet, somme 1
}

export function boneEndPosition(end: BoneEnd, mesh: BaseMesh, positions: Float32Array): [number, number, number] {
  if ('cube' in end) return mesh.jointCubeCenter(end.cube, positions);
  if ('vertex' in end) return [positions[end.vertex * 3], positions[end.vertex * 3 + 1], positions[end.vertex * 3 + 2]];
  let x = 0; let y = 0; let z = 0;
  for (const v of end.mean) { x += positions[v * 3]; y += positions[v * 3 + 1]; z += positions[v * 3 + 2]; }
  const n = end.mean.length || 1;
  return [x / n, y / n, z / n];
}

/** Os ordonnés parents d'abord, avec positions (repère MakeHuman, dm) calculées sur les positions données. */
export function buildSkeleton(rig: RigDef, mesh: BaseMesh, positions: Float32Array): Bone[] {
  const names = Object.keys(rig.bones);
  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (n: string): void => {
    if (seen.has(n)) return;
    const p = rig.bones[n].parent;
    if (p && rig.bones[p]) visit(p);
    seen.add(n); order.push(n);
  };
  for (const n of names) visit(n);
  const index = new Map(order.map((n, i) => [n, i]));
  const bones: Bone[] = order.map((name) => {
    const def = rig.bones[name];
    return { name, parent: def.parent && index.has(def.parent) ? index.get(def.parent)! : -1, head: boneEndPosition(def.head, mesh, positions), tail: boneEndPosition(def.tail, mesh, positions), children: [] };
  });
  bones.forEach((b, i) => { if (b.parent >= 0) bones[b.parent].children.push(i); });
  return bones;
}

/** Poids de peau par sommet (4 influences max, normalisés). Les sommets sans poids suivent l'os le plus proche de leur parent 'spine'. */
export function buildSkinWeights(rig: RigDef, bones: Bone[], vertexCount: number, fallbackBone = 0): SkinWeights {
  const index = new Map(bones.map((b, i) => [b.name, i]));
  const per: Map<number, [number, number][]> = new Map();
  for (const [bone, list] of Object.entries(rig.weights)) {
    const bi = index.get(bone);
    if (bi === undefined) continue;
    for (const [v, w] of list) {
      if (v >= vertexCount || w <= 0) continue;
      let l = per.get(v);
      if (!l) { l = []; per.set(v, l); }
      l.push([bi, w]);
    }
  }
  const joints = new Uint16Array(vertexCount * 4);
  const weights = new Float32Array(vertexCount * 4);
  for (let v = 0; v < vertexCount; v++) {
    const l = per.get(v);
    if (!l || l.length === 0) { joints[v * 4] = fallbackBone; weights[v * 4] = 1; continue; }
    l.sort((a, b) => b[1] - a[1]);
    const top = l.slice(0, 4);
    const s = top.reduce((a, [, w]) => a + w, 0) || 1;
    top.forEach(([bi, w], k) => { joints[v * 4 + k] = bi; weights[v * 4 + k] = w / s; });
  }
  return { joints, weights };
}

/** Index de l'os dont le nom contient `needle` (ex. 'head'). */
export function findBone(bones: Bone[], needle: string): number {
  const exact = bones.findIndex((b) => b.name === needle);
  if (exact >= 0) return exact;
  return bones.findIndex((b) => b.name.toLowerCase().includes(needle.toLowerCase()));
}
