import { describe, it, expect } from 'vitest';
import { buildSkeleton, buildSkinWeights, boneEndPosition, findBone } from '@core/rig';
import { buildGlb, parseGlbJson, toMeters } from '@core/gltf';
import { loadCore, loadProxy, loadRig } from './helpers';

describe('squelette', () => {
  it('construit le squelette game_engine dans l’ordre parents → enfants', async () => {
    const { mesh } = await loadCore();
    const rig = loadRig('game_engine');
    const bones = buildSkeleton(rig, mesh, mesh.positions);
    expect(bones.length).toBe(53);
    expect(bones[0].parent).toBe(-1);
    bones.forEach((b, i) => { if (b.parent >= 0) expect(b.parent).toBeLessThan(i); });
    const head = findBone(bones, 'head');
    expect(bones[head].head[1]).toBeGreaterThan(bones[findBone(bones, 'pelvis')].head[1]);
    expect(findBone(bones, 'HEAD')).toBe(head);
    expect(findBone(bones, 'zzz')).toBe(-1);
    expect(bones[findBone(bones, 'Root')].children.length).toBeGreaterThan(0);
  });
  it('calcule les extrémités selon la stratégie', async () => {
    const { mesh } = await loadCore();
    const c = boneEndPosition({ cube: 'joint-head' }, mesh, mesh.positions);
    expect(c).toEqual(mesh.jointCubeCenter('joint-head'));
    expect(boneEndPosition({ vertex: 5 }, mesh, mesh.positions)[0]).toBe(mesh.positions[15]);
    const m = boneEndPosition({ mean: [0, 1] }, mesh, mesh.positions);
    expect(m[0]).toBeCloseTo((mesh.positions[0] + mesh.positions[3]) / 2);
    expect(boneEndPosition({ mean: [] }, mesh, mesh.positions)).toEqual([0, 0, 0]);
  });
  it('normalise les poids de peau (4 influences, somme 1)', async () => {
    const { mesh } = await loadCore();
    const rig = loadRig('game_engine');
    const bones = buildSkeleton(rig, mesh, mesh.positions);
    const sw = buildSkinWeights(rig, bones, mesh.vertexCount, 1);
    const [bmin, bmax] = mesh.groupVertexRange('body');
    let withWeights = 0;
    for (let v = bmin; v <= bmax; v++) {
      let s = 0; for (let k = 0; k < 4; k++) { s += sw.weights[v * 4 + k]; expect(sw.joints[v * 4 + k]).toBeLessThan(bones.length); }
      expect(s).toBeCloseTo(1, 4);
      if (sw.weights[v * 4] < 1) withWeights++;
    }
    expect(withWeights).toBeGreaterThan(3000);
    // sommet sans poids → os de repli
    const last = mesh.vertexCount - 1;
    expect(sw.joints[last * 4]).toBe(1); expect(sw.weights[last * 4]).toBe(1);
  });
  it('charge aussi le squelette complet', async () => {
    const { mesh } = await loadCore();
    const rig = loadRig('default_no_toes');
    const bones = buildSkeleton(rig, mesh, mesh.positions);
    expect(bones.length).toBeGreaterThan(100);
  });
});

describe('proxys mhclo', () => {
  it('ajuste les yeux au corps et suit les morphs', async () => {
    const { mesh, targets } = await loadCore();
    const eyes = await loadProxy('eyes_low-poly');
    expect(eyes.vertexCount).toBeGreaterThan(50);
    expect(eyes.triangles.length % 3).toBe(0);
    expect(eyes.cornerUv().length).toBe(eyes.triangles.length * 2);
    const fitted = eyes.fit(mesh.positions);
    expect(fitted.length).toBe(eyes.vertexCount * 3);
    const eyeC = mesh.jointCubeCenter('joint-l-eye');
    // centre des sommets x>0 proche du centre de l'œil gauche
    let cx = 0; let cy = 0; let cz = 0; let n = 0;
    for (let i = 0; i < eyes.vertexCount; i++) if (fitted[i * 3] > 0) { cx += fitted[i * 3]; cy += fitted[i * 3 + 1]; cz += fitted[i * 3 + 2]; n++; }
    expect(Math.hypot(cx / n - eyeC[0], cy / n - eyeC[1], cz / n - eyeC[2])).toBeLessThan(0.15);
    const big = targets.apply([['macrodetails/universal-male-young-averagemuscle-maxweight', 1], ['eyes/l-eye-trans-up', 1]], mesh.positions);
    const fitted2 = eyes.fit(big);
    let dy = 0; for (let i = 0; i < eyes.vertexCount; i++) if (fitted[i * 3] > 0) dy += fitted2[i * 3 + 1] - fitted[i * 3 + 1];
    expect(dy / n).toBeGreaterThan(0.01);
    const [sx, sy, sz] = eyes.scaleFactors(mesh.positions);
    expect(sx).toBeGreaterThan(0); expect(sy).toBeGreaterThan(0); expect(sz).toBeGreaterThan(0);
  });
  it('charge sourcils et cils avec leur texture', async () => {
    const brow = await loadProxy('eyebrow001');
    expect(brow.meta.texture).toMatch(/eyebrows_eyebrow001\.png/);
    expect(brow.meta.alpha).toBe(true);
    const lash = await loadProxy('eyelashes01');
    expect(lash.meta.kind).toBe('eyelashes');
  });
});

describe('export glTF', () => {
  it('écrit un .glb valide avec squelette, peau et proxy attaché', async () => {
    const { mesh } = await loadCore();
    const rig = loadRig('game_engine');
    const bones = buildSkeleton(rig, mesh, mesh.positions);
    const sw = buildSkinWeights(rig, bones, mesh.vertexCount);
    const rm = mesh.buildRenderMesh([mesh.groupFaces('body')]);
    const [, groundY] = mesh.jointCubeCenter('joint-ground');
    const m = toMeters(mesh.positions, groundY);
    const n = rm.vertexCount;
    const positions = new Float32Array(n * 3); const normals = new Float32Array(n * 3); const uv = new Float32Array(n * 2);
    const joints = new Uint16Array(n * 4); const weights = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { const v = rm.baseIndex[i]; positions.set(m.subarray(v * 3, v * 3 + 3), i * 3); normals[i * 3 + 1] = 1; uv.set(rm.uv.subarray(i * 2, i * 2 + 2), i * 2); joints.set(sw.joints.subarray(v * 4, v * 4 + 4), i * 4); weights.set(sw.weights.subarray(v * 4, v * 4 + 4), i * 4); }
    const glb = buildGlb({
      name: 'test', bones, groundY,
      skinned: [{ name: 'Corps', positions, normals, uv, indices: rm.triangles, joints, weights, material: 0 }],
      skinnedNodes: [{ name: 'Chaussures', positions: new Float32Array([0, 0.1, 0.1, 0.01, 0.1, 0.1, 0, 0.11, 0.1]), normals: new Float32Array(9), uv: new Float32Array(6), indices: Uint32Array.from([0, 1, 2]), joints: new Uint16Array(12), weights: Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), material: 1 }],
      attached: [{ primitive: { name: 'eyes', positions: new Float32Array([0, 1.6, 0.1, 0.01, 1.6, 0.1, 0, 1.61, 0.1]), normals: new Float32Array(9), uv: new Float32Array(6), indices: Uint32Array.from([0, 1, 2]), material: 1 }, bone: findBone(bones, 'head') }],
      materials: [{ name: 'Peau', texture: { data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mimeType: 'image/png', name: 'peau.png' } }, { name: 'eyes', baseColor: [1, 1, 1, 1], alphaMode: 'BLEND', doubleSided: true }]
    });
    expect(glb.byteLength % 4).toBe(0);
    const json = parseGlbJson(glb) as { skins: { joints: number[] }[]; nodes: { name: string; translation?: number[]; children?: number[] }[]; meshes: unknown[]; materials: unknown[]; images: unknown[]; accessors: { min?: number[]; max?: number[] }[]; scenes: { nodes: number[] }[] };
    expect(json.skins[0].joints.length).toBe(53);
    expect(json.nodes.find((x) => x.name === 'head')).toBeTruthy();
    expect(json.nodes.find((x) => x.name === 'Personnage')).toBeTruthy();
    expect(json.meshes.length).toBe(3);
    expect(json.materials.length).toBe(2);
    expect(json.images.length).toBe(1);
    expect(json.scenes[0].nodes.length).toBeGreaterThanOrEqual(3);
    const shoesNode = json.nodes.find((x) => x.name === 'Chaussures') as { skin?: number; mesh?: number } | undefined;
    expect(shoesNode?.skin).toBe(0);
    expect(json.scenes[0].nodes).toContain(json.nodes.indexOf(shoesNode as never));
    const pos = json.accessors.find((a) => a.min && a.min.length === 3)!;
    expect(pos.min![1]).toBeGreaterThan(-0.05); // pieds au sol
    expect(pos.max![1]).toBeGreaterThan(1.4); expect(pos.max![1]).toBeLessThan(2.2);
    // nœud des yeux enfant de la tête
    const headIdx = json.nodes.findIndex((x) => x.name === 'head');
    expect(json.nodes[headIdx].children).toContain(json.nodes.findIndex((x) => x.name === 'eyes'));
    expect(() => parseGlbJson(new Uint8Array(20))).toThrow();
    // sans texture ni proxy
    const glb2 = buildGlb({ name: 't', bones, groundY, skinned: [], attached: [], materials: [{ name: 'x' }] });
    const j2 = parseGlbJson(glb2) as { images?: unknown };
    expect(j2.images).toBeUndefined();
  });
});
