import { describe, it, expect } from 'vitest';
import { BaseMesh, computeVertexNormals, gatherPositions } from '@core/basemesh';
import { loadCore } from './helpers';

describe('BaseMesh hm08', () => {
  it('charge le maillage avec ses métadonnées', async () => {
    const { mesh } = await loadCore();
    expect(mesh.vertexCount).toBe(19158);
    expect(mesh.quadCount).toBe(18486);
    expect(mesh.positions.length).toBe(19158 * 3);
    expect(mesh.groupFaces('body')).toEqual([0, 13378]);
    expect(mesh.groupVertexRange('body')).toEqual([0, 13379]);
    expect(() => mesh.groupFaces('inconnu')).toThrow();
    expect(() => mesh.groupVertexRange('inconnu')).toThrow();
    expect(mesh.meta.jointCubes['joint-head']).toHaveLength(8);
    expect(mesh.meta.landmarks.frontal).toHaveLength(71);
    expect(mesh.meta.landmarks.profile.map((p) => p.id)).toContain('tip');
  });
  it('calcule les centres de cubes et positions de repères', async () => {
    const { mesh } = await loadCore();
    const g = mesh.jointCubeCenter('joint-ground');
    expect(g[0]).toBeCloseTo(0, 3);
    expect(g[1]).toBeLessThan(-8);
    expect(() => mesh.jointCubeCenter('joint-nul')).toThrow();
    const tip = BaseMesh.landmarkPosition(mesh.meta.landmarks.frontal[62], mesh.positions);
    const chin = BaseMesh.landmarkPosition(mesh.meta.landmarks.frontal[7], mesh.positions);
    const eyeL = BaseMesh.landmarkPosition(mesh.meta.landmarks.frontal[32], mesh.positions);
    const eyeR = BaseMesh.landmarkPosition(mesh.meta.landmarks.frontal[27], mesh.positions);
    expect(tip[1]).toBeGreaterThan(chin[1]);       // nez au-dessus du menton
    expect(tip[2]).toBeGreaterThan(chin[2]);       // nez plus en avant
    expect(eyeL[0]).toBeGreaterThan(0); expect(eyeR[0]).toBeLessThan(0); // œil droit de l'image = +X
    expect(Math.abs(eyeL[0] + eyeR[0])).toBeLessThan(1e-3); // symétrie
    expect(eyeL[1]).toBeGreaterThan(tip[1]);
  });
  it('construit un maillage de rendu cohérent', async () => {
    const { mesh } = await loadCore();
    const rm = mesh.buildRenderMesh([mesh.groupFaces('body')]);
    expect(rm.triangles.length).toBe(13378 * 6);
    expect(rm.vertexCount).toBeGreaterThanOrEqual(13380);
    expect(rm.vertexCount).toBeLessThan(13380 * 2);
    for (let i = 0; i < rm.triangles.length; i++) expect(rm.triangles[i]).toBeLessThan(rm.vertexCount);
    const p = gatherPositions(rm, mesh.positions);
    expect(p[0]).toBe(mesh.positions[rm.baseIndex[0] * 3]);
    const n = computeVertexNormals(mesh.positions, mesh.vertexCount, mesh.quads, [mesh.groupFaces('body')]);
    const tipV = mesh.meta.landmarks.frontal[62].v[0];
    expect(n[tipV * 3 + 2]).toBeGreaterThan(0.5); // normale du nez vers l'avant
    expect(Math.hypot(n[tipV * 3], n[tipV * 3 + 1], n[tipV * 3 + 2])).toBeCloseTo(1, 5);
  });
});
