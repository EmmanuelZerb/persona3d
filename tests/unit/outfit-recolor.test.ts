import { describe, it, expect } from 'vitest';
import { rgbToHsl, hslToRgb, hueDistance, dominantHue, hueMask, recolorPixels, recolorImage, isNeutral, NEUTRAL_RECOLOR, type Recolor } from '@core/recolor';
import { toggleItem, removeItem, updateItem, sortByDepth, deleteMask, visibleTriangles, countMasked, OUTFIT_CATEGORIES, type Outfit, type OutfitAssetInfo } from '@core/outfit';
import { buildSkeleton, buildSkinWeights } from '@core/rig';
import { Human } from '@core/human';
import { loadCore, loadProxy, loadRig, readJson } from './helpers';

const px = (...colors: [number, number, number, number?][]): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(colors.length * 4);
  colors.forEach(([r, g, b, a = 255], i) => out.set([r, g, b, a], i * 4));
  return out;
};
const at = (d: Uint8ClampedArray, i: number): number[] => Array.from(d.subarray(i * 4, i * 4 + 4));

describe('couleurs HSL', () => {
  it('convertit RGB ↔ HSL sans perte notable', () => {
    for (const c of [[255, 0, 0], [0, 255, 0], [0, 0, 255], [128, 64, 200], [10, 10, 10], [250, 240, 230], [0, 0, 0], [255, 255, 255]] as [number, number, number][]) {
      const [h, s, l] = rgbToHsl(...c);
      const back = hslToRgb(h, s, l);
      back.forEach((v, k) => expect(Math.abs(v - c[k])).toBeLessThanOrEqual(1));
    }
    expect(rgbToHsl(255, 0, 0)[0]).toBe(0);
    expect(Math.round(rgbToHsl(0, 255, 0)[0])).toBe(120);
    expect(Math.round(rgbToHsl(0, 0, 255)[0])).toBe(240);
    expect(rgbToHsl(90, 90, 90)[1]).toBe(0);
    expect(hslToRgb(-120, 1, 0.5)).toEqual([0, 0, 255]);
    expect(hslToRgb(400, 1, 0.5)).toEqual([255, 170, 0]);
  });
  it('mesure l’écart de teinte sur le cercle', () => {
    expect(hueDistance(10, 350)).toBe(20);
    expect(hueDistance(0, 180)).toBe(180);
    expect(hueDistance(-30, 30)).toBe(60);
  });
  it('trouve la teinte dominante et ignore le gris', () => {
    const d = px([200, 30, 30], [210, 40, 40], [190, 20, 25], [120, 120, 120], [30, 30, 200]);
    const h = dominantHue(d, 1)!;
    expect(hueDistance(h, 0)).toBeLessThan(12);
    expect(dominantHue(px([100, 100, 100], [50, 50, 50]), 1)).toBeNull();
    expect(dominantHue(px([200, 30, 30, 0]), 1)).toBeNull(); // transparent
  });
  it('masque les pixels proches d’une teinte, bord adouci', () => {
    const d = px([220, 20, 20], [20, 20, 220], [128, 128, 128], [220, 110, 20]);
    const m = hueMask(d, 0, 40);
    expect(m[0]).toBe(255); expect(m[1]).toBe(0); expect(m[2]).toBe(0);
    expect(m[3]).toBeGreaterThan(0); expect(m[3]).toBeLessThan(255); // orange (≈27°) dans le dernier tiers
  });
});

describe('recoloration', () => {
  const red = (): Uint8ClampedArray => px([200, 20, 20], [20, 20, 200, 128], [100, 100, 100]);
  it('tourne la teinte sans toucher l’alpha', () => {
    const d = recolorPixels(red(), { ...NEUTRAL_RECOLOR, hue: 120 });
    const [r, g, b, a] = at(d, 0);
    expect(g).toBeGreaterThan(r); expect(g).toBeGreaterThan(b); expect(a).toBe(255);
    expect(at(d, 1)[3]).toBe(128);
    expect(at(d, 2)).toEqual([100, 100, 100, 255]); // le gris n'a pas de teinte
  });
  it('désature, éclaircit et assombrit', () => {
    const grey = at(recolorPixels(red(), { ...NEUTRAL_RECOLOR, saturation: -1 }), 0);
    expect(Math.abs(grey[0] - grey[1])).toBeLessThanOrEqual(1);
    expect(at(recolorPixels(red(), { ...NEUTRAL_RECOLOR, lightness: 1 }), 0).slice(0, 3)).toEqual([255, 255, 255]);
    expect(at(recolorPixels(red(), { ...NEUTRAL_RECOLOR, lightness: -1 }), 0).slice(0, 3)).toEqual([0, 0, 0]);
    const darker = at(recolorPixels(red(), { ...NEUTRAL_RECOLOR, lightness: -0.5 }), 0);
    expect(darker[0]).toBeLessThan(200); expect(darker[0]).toBeGreaterThan(50);
    const sat = at(recolorPixels(px([150, 100, 100]), { ...NEUTRAL_RECOLOR, saturation: 1 }), 0);
    expect(sat[0] - sat[1]).toBeGreaterThan(50);
  });
  it('respecte le masque (plein, partiel, nul) et laisse intact un réglage neutre', () => {
    const src = red();
    expect(recolorPixels(src, NEUTRAL_RECOLOR)).toBe(src);
    expect(isNeutral(NEUTRAL_RECOLOR)).toBe(true); expect(isNeutral({ ...NEUTRAL_RECOLOR, hue: 5 })).toBe(false);
    const mask = Uint8Array.from([0, 255, 128]);
    const d = recolorPixels(red(), { ...NEUTRAL_RECOLOR, lightness: 1 }, mask);
    expect(at(d, 0)).toEqual([200, 20, 20, 255]);
    expect(at(d, 1).slice(0, 3)).toEqual([255, 255, 255]);
    const mid = at(d, 2); expect(mid[0]).toBeGreaterThan(150); expect(mid[0]).toBeLessThan(200);
  });
  it('recolore seulement la zone de teinte dominante', () => {
    const d = px([200, 30, 30], [210, 40, 40], [30, 30, 200], [120, 120, 120]);
    const r: Recolor = { hue: 120, saturation: 0, lightness: 0, zone: 'dominant', tolerance: 35 };
    const { refHue } = recolorImage(d, r);
    expect(hueDistance(refHue!, 0)).toBeLessThan(12);
    expect(at(d, 0)[1]).toBeGreaterThan(at(d, 0)[0]); // rouge → vert
    expect(at(d, 2)).toEqual([30, 30, 200, 255]);     // bleu intact
    expect(at(d, 3)).toEqual([120, 120, 120, 255]);
    const grey = px([100, 100, 100]);
    expect(recolorImage(grey, r).refHue).toBeNull();
    expect(at(grey, 0)).toEqual([100, 100, 100, 255]);
    const all = px([200, 30, 30], [30, 30, 200]);
    recolorImage(all, { ...r, zone: 'all' });
    expect(at(all, 1)[0]).toBeGreaterThan(100); // tout est tourné : bleu (240°) + 120° → rouge
  });
});

describe('tenue', () => {
  const infos: Record<string, OutfitAssetInfo> = {
    suit: { id: 'suit', category: 'clothes', zDepth: 50 }, coat: { id: 'coat', category: 'clothes', zDepth: 60 },
    shoes1: { id: 'shoes1', category: 'shoes', zDepth: 5 }, shoes2: { id: 'shoes2', category: 'shoes', zDepth: 5 },
    hair1: { id: 'hair1', category: 'hair', zDepth: 50 }, hair2: { id: 'hair2', category: 'hair', zDepth: 50 }
  };
  const infoOf = (id: string): OutfitAssetInfo | undefined => infos[id];
  it('empile les vêtements, remplace dans les catégories exclusives, retire au second clic', () => {
    let o: Outfit = { items: [] };
    o = toggleItem(o, { id: 'suit' }, infoOf); o = toggleItem(o, { id: 'coat' }, infoOf);
    expect(o.items.map((i) => i.id)).toEqual(['suit', 'coat']);
    o = toggleItem(o, { id: 'hair1' }, infoOf); o = toggleItem(o, { id: 'hair2' }, infoOf);
    expect(o.items.map((i) => i.id)).toEqual(['suit', 'coat', 'hair2']);
    o = toggleItem(o, { id: 'shoes1' }, infoOf); o = toggleItem(o, { id: 'shoes2' }, infoOf);
    expect(o.items.filter((i) => infoOf(i.id)?.category === 'shoes').map((i) => i.id)).toEqual(['shoes2']);
    o = toggleItem(o, { id: 'coat' }, infoOf);
    expect(o.items.map((i) => i.id)).toEqual(['suit', 'hair2', 'shoes2']);
    o = toggleItem(o, { id: 'inconnu' }, infoOf); // catégorie inconnue : simple ajout
    expect(o.items.length).toBe(4);
    o = removeItem(o, 'inconnu'); expect(o.items.length).toBe(3);
    o = updateItem(o, 'suit', { material: 'kaki', color: { ...NEUTRAL_RECOLOR, hue: 30 } });
    expect(o.items[0].material).toBe('kaki'); expect(o.items[0].color?.hue).toBe(30);
    expect(OUTFIT_CATEGORIES.find((c) => c.id === 'hair')?.exclusive).toBe(true);
  });
  it('trie par profondeur en gardant l’ordre d’habillage', () => {
    const s = sortByDepth([{ id: 'a', zDepth: 50 }, { id: 'b', zDepth: 5 }, { id: 'c', zDepth: 50 }, { id: 'd', zDepth: 20 }]);
    expect(s.map((x) => x.id)).toEqual(['b', 'd', 'a', 'c']);
  });
  it('masque les sommets couverts et cache les faces concernées', async () => {
    const { mesh } = await loadCore();
    const suit = await loadProxy('male_casualsuit02', true);
    expect(suit.deleteVerts.length).toBe(suit.meta.deleteCount);
    expect(suit.deleteVerts.length).toBeGreaterThan(5000);
    const mask = deleteMask([suit.deleteVerts, [0, 1, 2]], mesh.vertexCount);
    expect(countMasked(mask)).toBe(suit.deleteVerts.length + 3);
    expect(deleteMask([[mesh.vertexCount + 5]], mesh.vertexCount).every((v) => v === 0)).toBe(true);
    const rm = mesh.buildRenderMesh([mesh.groupFaces('body')]);
    const vis = visibleTriangles(rm, mesh.quads, mask);
    expect(vis.length % 3).toBe(0);
    expect(vis.length).toBeLessThan(rm.triangles.length * 0.8);
    expect(vis.length).toBeGreaterThan(rm.triangles.length * 0.2);
    expect(visibleTriangles(rm, mesh.quads, null)).toBe(rm.triangles);
    // aucune face visible ne touche un sommet masqué
    for (let t = 0; t < vis.length; t += 3) for (let k = 0; k < 3; k++) expect(mask[rm.baseIndex[vis[t + k]]]).toBe(0);
  });
  it('est enregistrée et relue avec le personnage', async () => {
    const { mesh, targets, sliders, macro } = await loadCore();
    const h = new Human(mesh, targets, sliders, macro);
    h.outfit = { items: [{ id: 'short02', material: null, color: { ...NEUTRAL_RECOLOR, hue: 40 } }] };
    const json = JSON.parse(JSON.stringify(h.toJSON()));
    const h2 = new Human(mesh, targets, sliders, macro);
    h2.load(json);
    expect(h2.outfit.items[0].id).toBe('short02'); expect(h2.outfit.items[0].color?.hue).toBe(40);
    expect(h2.outfit.items[0].color).not.toBe(h.outfit.items[0].color);
    h2.load({ outfit: { items: [{ id: 5 as unknown as string }] } });
    expect(h2.outfit.items.length).toBe(0);
    h2.load({ sliders: {} });
    expect(h2.outfit.items.length).toBe(0);
  });
});

describe('proxys v2 : vêtements et cheveux', () => {
  it('hérite des poids de peau du corps et produit un maillage par coin', async () => {
    const { mesh } = await loadCore();
    const rig = loadRig('game_engine');
    const bones = buildSkeleton(rig, mesh, mesh.positions);
    const body = buildSkinWeights(rig, bones, mesh.vertexCount);
    const shoes = await loadProxy('shoes01', true);
    expect(shoes.meta.category).toBe('shoes'); expect(shoes.meta.license).toBe('CC0');
    const sw = shoes.skinWeights(body);
    expect(sw.joints.length).toBe(shoes.vertexCount * 4);
    for (let i = 0; i < shoes.vertexCount; i++) {
      let s = 0; for (let k = 0; k < 4; k++) { s += sw.weights[i * 4 + k]; expect(sw.joints[i * 4 + k]).toBeLessThan(bones.length); }
      expect(s).toBeCloseTo(1, 4);
    }
    const footBones = new Set(bones.map((b, i) => (/foot|toe|calf|ball/i.test(b.name) ? i : -1)).filter((i) => i >= 0));
    let onFeet = 0; for (let i = 0; i < shoes.vertexCount; i++) if (footBones.has(sw.joints[i * 4])) onFeet++;
    expect(onFeet / shoes.vertexCount).toBeGreaterThan(0.8);
    const fitted = shoes.fit(mesh.positions);
    const n = shoes.triangles.length;
    const pos = new Float32Array(n * 3); const nrm = new Float32Array(n * 3);
    shoes.cornerGeometry(fitted, pos, nrm);
    expect(pos[0]).toBe(fitted[shoes.triangles[0] * 3]);
    for (let t = 0; t < 50; t++) expect(Math.hypot(nrm[t * 3], nrm[t * 3 + 1], nrm[t * 3 + 2])).toBeCloseTo(1, 4);
    const cs = shoes.cornerSkin(sw);
    expect(cs.joints.length).toBe(n * 4);
    expect(cs.joints[0]).toBe(sw.joints[shoes.triangles[0] * 4]);
  });
  it('charge une coiffure avec ses matières alternatives et l’index des actifs', async () => {
    const hair = await loadProxy('short02', true);
    expect(hair.meta.kind).toBe('hair'); expect(hair.meta.alpha).toBe(true);
    expect(hair.meta.materials!.length).toBeGreaterThan(2);
    expect(hair.meta.materials![0].alphaFrom).toMatch(/hair_short02\.png/);
    expect(hair.deleteVerts.length).toBe(0);
    const assets = readJson<{ clothes: { id: string; category: string; file: string }[]; hair: { id: string }[]; skins: { id: string; label?: string }[] }>('assets.json');
    expect(assets.clothes.length).toBeGreaterThan(30); expect(assets.hair.length).toBe(10);
    expect(new Set(assets.clothes.map((c) => c.category))).toEqual(new Set(['clothes', 'shoes', 'hat', 'glasses']));
    expect(assets.skins.length).toBeGreaterThan(30);
    expect(assets.skins.some((s) => s.label)).toBe(true);
  });
});
