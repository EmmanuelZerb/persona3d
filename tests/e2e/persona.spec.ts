// Parcours de bout en bout (Electron réel) : ouvrir, régler des curseurs, charger les deux photos de test
// synthétiques (MakeHuman CC0, aucune vraie personne), détecter, ajuster, projeter, exporter un .glb valide,
// puis habiller (vêtements, chaussures, coiffure, lunettes), recolorer et exporter la tenue skinnée.
import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
const OUT = resolve(ROOT, 'tests/e2e/output');
const SHOTS = resolve(ROOT, 'docs/captures');
mkdirSync(OUT, { recursive: true }); mkdirSync(SHOTS, { recursive: true });

let app: ElectronApplication; let page: Page;

/** Capture de toute la fenêtre ; la vue WebGL est recopiée via viewer.snapshot() (le compositeur d'Electron la laisse noire). */
async function capture(file: string): Promise<void> {
  await page.evaluate(async () => {
    const url = window.p3d.viewer.snapshot();
    const gl = document.querySelector('#gl') as HTMLCanvasElement; const r = gl.getBoundingClientRect();
    const img = document.createElement('img'); img.id = 'gl-shot'; img.src = url;
    Object.assign(img.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', zIndex: '5', pointerEvents: 'none' });
    await img.decode();
    document.body.appendChild(img);
  });
  await page.waitForTimeout(250);
  await page.screenshot({ path: file });
  await page.evaluate(() => document.getElementById('gl-shot')?.remove());
}

test.beforeAll(async () => {
  app = await electron.launch({ args: [resolve(ROOT, 'out/main/index.js')], env: { ...process.env, NODE_ENV: 'test' } });
  page = await app.firstWindow();
  await page.setViewportSize({ width: 1480, height: 940 });
  await expect(page.locator('#status')).toContainText('Prêt', { timeout: 120_000 });
});
test.afterAll(async () => { await app?.close(); });

async function loadPhoto(kind: 'front' | 'profile', file: string): Promise<void> {
  const b64 = readFileSync(resolve(ROOT, 'tests/fixtures', file)).toString('base64');
  await page.evaluate(async ({ kind, b64, file }) => {
    const bin = atob(b64); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    await window.p3d[kind].loadBuffer(bytes.buffer, file);
  }, { kind, b64, file });
}

test('parcours complet : curseurs, photos, ajustement, texture, export, tenue, recoloration', async () => {
  await capture(resolve(SHOTS, '01-ouverture.png'));
  const height0 = await page.locator('#height-readout').textContent();

  // --- curseurs : taille et corpulence changent le corps en direct
  const setRange = async (id: string, v: number): Promise<void> => {
    await page.locator(`.slider[data-slider="${id}"] input[type=range]`).evaluate((el, v) => { (el as HTMLInputElement).value = String(v); el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
  };
  await setRange('macro.height', 1);
  await setRange('macro.weight', 0.85);
  await setRange('macro.gender', 0.1);
  await page.waitForTimeout(300);
  const height1 = await page.locator('#height-readout').textContent();
  expect(height1).not.toBe(height0);
  await page.locator('#group-tabs button[data-group="nose"]').click();
  await setRange('nose.nose-scale-horiz-decr-incr', 0.8);
  await page.locator('#view-tools [data-frame="face"]').click();
  await page.waitForTimeout(400);
  await capture(resolve(SHOTS, '02-curseurs.png'));
  await page.locator('#btn-reset').click();
  await page.locator('#group-tabs button[data-group="macro"]').click();
  await setRange('macro.gender', 1);
  await setRange('macro.age', 0.55);

  // --- photos de test synthétiques
  await loadPhoto('front', 'synth_a_face.png');
  await loadPhoto('profile', 'synth_a_profil.png');
  await expect(page.locator('#info-front')).toContainText('synth_a_face');
  await page.locator('[data-detect="frontal"]').click();
  await expect(page.locator('#status')).toContainText(/Repères (détectés|placés)/, { timeout: 90_000 });
  const frontPts = await page.evaluate(() => window.p3d.front.state.points?.length ?? 0);
  expect(frontPts).toBe(142);
  await page.locator('[data-detect="profile"]').click();
  await expect(page.locator('#status')).toContainText(/Silhouette/);
  const profilePts = await page.evaluate(() => window.p3d.profile.state.points?.length ?? 0);
  expect(profilePts).toBeGreaterThan(20);
  await capture(resolve(SHOTS, '03-reperes.png'));

  // --- correction à la main (comme l'utilisateur le ferait) : les yeux et sourcils détectés sur ce rendu sont trop hauts ;
  //     on les replace (ainsi que le contour) à leur vraie position, connue ici grâce à la projection Blender des sommets ;
  //     le nez et la bouche gardent la détection automatique
  const proj = JSON.parse(readFileSync(resolve(ROOT, 'tests/fixtures/synth_a_face_proj.json'), 'utf8')) as number[][];
  const corrected = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 28, 29, 30, 31, 63, 64, 65, 66, 67, 68, 69, 70]; // contour, sourcils, yeux
  await page.evaluate(({ proj, corrected }) => {
    const s = window.p3d.front.state; const lms = window.p3d.res.mesh.meta.landmarks.frontal;
    for (const i of corrected) {
      const lm = lms[i]; let x = 0; let y = 0;
      if (lm.v.some((v: number) => !proj[v])) continue;
      lm.v.forEach((v: number, k: number) => { x += lm.w[k] * proj[v][0]; y += lm.w[k] * proj[v][1]; });
      s.points![i * 2] = x; s.points![i * 2 + 1] = y; s.auto[i] = false;
    }
    window.p3d.front.draw(); window.p3d.refresh();
  }, { proj, corrected });
  const manual = await page.evaluate(() => window.p3d.front.state.auto.filter((a) => !a).length);
  expect(manual).toBeGreaterThan(8);

  // --- ajustement
  await page.locator('#btn-fit').click();
  await expect(page.locator('#fit-report')).toContainText('Erreur médiane', { timeout: 60_000 });
  const rep = await page.locator('#fit-report').textContent();
  const m = rep!.match(/([\d.]+) px → ([\d.]+) px/)!;
  expect(+m[2]).toBeLessThan(+m[1]);
  await page.waitForTimeout(300);
  await capture(resolve(SHOTS, '04-ajustement.png'));

  // --- texture
  await page.locator('#btn-project').click();
  await expect(page.locator('#tex-report')).toContainText('Projection', { timeout: 60_000 });
  await expect(page.locator('#tex-report')).toHaveClass(/ok/);
  await page.locator('#btn-turn').click();
  await page.waitForTimeout(1200);
  await page.locator('#btn-turn').click();
  await capture(resolve(SHOTS, '05-texture.png'));
  await page.locator('#view-tools [data-frame="body"]').click();
  await page.waitForTimeout(300);
  await capture(resolve(SHOTS, '06-corps-final.png'));

  // --- export glb (sans boîte de dialogue : via l'API exposée aux tests)
  const glbPath = resolve(OUT, 'personnage.glb');
  const size = await page.evaluate(async (glbPath) => {
    const glb = await window.p3d.exportGlb({ rig: 'game_engine', texSize: 1024, proxies: true });
    await window.persona3d.writeFile(glbPath, glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer);
    return glb.byteLength;
  }, glbPath);
  expect(size).toBeGreaterThan(1_000_000);
  expect(existsSync(glbPath)).toBe(true);
  const glb = readFileSync(glbPath);
  expect(glb.readUInt32LE(0)).toBe(0x46546c67);
  const jsonLen = glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, 20 + jsonLen).toString('utf8'));
  expect(json.skins[0].joints.length).toBe(53);
  expect(json.meshes.length).toBe(4); // corps + yeux + sourcils + cils
  expect(json.images.length).toBe(4);
  expect(json.accessors.some((a: { max?: number[] }) => a.max && a.max[1] > 1.5 && a.max[1] < 2.2)).toBe(true);
  writeFileSync(resolve(OUT, 'export-info.json'), JSON.stringify({ size, nodes: json.nodes.length, meshes: json.meshes.length }, null, 1));

  // --- tenue : vêtements, chaussures, coiffure, lunettes (la coiffure et les chaussures sont exclusives)
  const wear = async (category: string, id: string): Promise<void> => {
    await page.locator(`#outfit-tabs button[data-category="${category}"]`).click();
    await page.locator(`#outfit-grid .thumb[data-id="${id}"]`).click();
    await page.evaluate(() => window.p3d.outfitReady());
  };
  await wear('clothes', 'male_casualsuit02');
  await wear('shoes', 'shoes01');
  await wear('shoes', 'shoes03'); // remplace shoes01
  await wear('hair', 'short02');
  await wear('glasses', 'kwnet_at_optical_glasses');
  await expect(page.locator('#outfit-report')).toContainText('4 éléments');
  const maskedTxt = await page.locator('#outfit-report').textContent();
  expect(parseInt(maskedTxt!.match(/(\d+) sommets du corps masqués/)![1], 10)).toBeGreaterThan(5000);
  expect(await page.locator('#outfit-grid .thumb.worn').count()).toBe(4);
  expect(await page.evaluate(() => window.p3d.human.outfit.items.map((i) => i.id))).toEqual(['male_casualsuit02', 'shoes03', 'short02', 'kwnet_at_optical_glasses']);
  await page.locator('#view-tools [data-frame="body"]').click();
  await page.waitForTimeout(300);
  await capture(resolve(SHOTS, '08-tenue.png'));

  // --- matière alternative puis recoloration en direct (teinte, zone dominante)
  await page.locator('.worn-item[data-id="short02"] select.mat').selectOption('bogdan666_short_02_red');
  await page.evaluate(() => window.p3d.outfitReady());
  await page.locator('.worn-item[data-id="male_casualsuit02"] .color-toggle').click();
  const hue = page.locator('.worn-item[data-id="male_casualsuit02"] input.hue');
  await hue.evaluate((el) => { (el as HTMLInputElement).value = '150'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.locator('.worn-item[data-id="male_casualsuit02"] input[data-key="lightness"]').evaluate((el) => { (el as HTMLInputElement).value = '-0.2'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.p3d.human.outfit.items[0].color?.hue)).toBe(150);
  expect(await page.evaluate(() => window.p3d.viewer.proxyTextureKind('outfit:male_casualsuit02'))).toBe('CANVAS');
  await page.locator('#view-tools [data-frame="face"]').click();
  await page.waitForTimeout(300);
  await capture(resolve(SHOTS, '09-recoloration.png'));
  await page.locator('#view-tools [data-frame="body"]').click();

  // --- export avec la tenue : un nœud skinné par élément, textures intégrées
  const glbPath2 = resolve(OUT, 'personnage-tenue.glb');
  const size2 = await page.evaluate(async (glbPath) => {
    const glb = await window.p3d.exportGlb({ rig: 'game_engine', texSize: 1024, proxies: true, outfit: true });
    await window.persona3d.writeFile(glbPath, glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer);
    return glb.byteLength;
  }, glbPath2);
  expect(size2).toBeGreaterThan(size);
  const glb2 = readFileSync(glbPath2);
  const json2 = JSON.parse(glb2.subarray(20, 20 + glb2.readUInt32LE(12)).toString('utf8'));
  expect(json2.meshes.length).toBe(8); // corps + yeux + sourcils + cils + 4 éléments de tenue
  expect(json2.nodes.filter((n: { skin?: number }) => n.skin === 0).length).toBe(5);
  expect(json2.images.length).toBe(8);
  const bodyMesh = json2.meshes.find((m: { name: string }) => m.name === 'Corps');
  const bodyIdx = json2.accessors[bodyMesh.primitives[0].indices].count;
  const bodyIdx1 = json.accessors[json.meshes.find((m: { name: string }) => m.name === 'Corps').primitives[0].indices].count;
  expect(bodyIdx).toBeLessThan(bodyIdx1); // faces du corps masquées sous les vêtements

  // --- retrait d'un élément
  await page.locator('.worn-item[data-id="kwnet_at_optical_glasses"] .remove').click();
  await page.evaluate(() => window.p3d.outfitReady());
  await expect(page.locator('#outfit-report')).toContainText('3 éléments');

  // --- performance : la vue 3D (habillée) tourne à un rythme fluide
  await page.waitForTimeout(1500);
  const fps = await page.locator('#fps').textContent();
  expect(parseInt(fps!, 10)).toBeGreaterThan(30);
});

declare global {
  interface Window {
    p3d: { viewer: { snapshot(): string; proxyTextureKind(id: string): string | null }; front: { state: { points: Float64Array | null; auto: boolean[] }; loadBuffer(b: ArrayBuffer, n: string): Promise<void>; draw(): void }; profile: { state: { points: Float64Array | null }; loadBuffer(b: ArrayBuffer, n: string): Promise<void> }; res: { mesh: { meta: { landmarks: { frontal: { v: number[]; w: number[] }[] } } } }; human: { outfit: { items: { id: string; color?: { hue: number } | null }[] } }; refresh(): void; outfitReady(): Promise<void>; exportGlb(o: { rig: string; texSize: number; proxies: boolean; outfit?: boolean }): Promise<Uint8Array> };
  }
}
