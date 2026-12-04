// Persona 3D — application : chargement, vue 3D, curseurs, photos → visage, texture, export.
import { BaseMesh } from '@core/basemesh';
import { Human, DEFAULT_APPEARANCE } from '@core/human';
import { FaceFitter, defaultFrontalWeights, projectLandmarks, type FitObservation, type FitResult } from '@core/facefit';
import { fitSimilarity2DRobust, type Similarity2D } from '@core/linalg';
import { meanShapeInBox } from '@core/landmarks';
import { detectProfile, guessNoseDirection } from '@core/profile';
import { estimateFaceBox } from '@core/facebox';
import { DEFAULT_BLEND, projectFaceTexture, type BlendSettings } from '@core/texture';
import { buildGlb, toMeters, type GltfMaterialInput, type GltfPrimitiveInput } from '@core/gltf';
import { buildSkeleton, buildSkinWeights, findBone } from '@core/rig';
import { computeVertexNormals } from '@core/basemesh';
import { loadImage, loadOutfitProxy, loadOutfitTexture, loadResources, loadRig, type OutfitAsset, type Resources } from './assets';
import type { ProxyMesh } from '@core/proxy';
import { countMasked, deleteMask } from '@core/outfit';
import { isNeutral, recolorImage } from '@core/recolor';
import { Viewer } from './viewer';
import { buildSliderPanel } from './ui/sliders';
import { buildOutfitPanel, outfitReport, type OutfitPanel } from './ui/outfit';
import { PhotoSlot } from './ui/photo';
import { detectFrontalLandmarks } from './detect';

const $ = <T extends HTMLElement>(sel: string): T => { const el = document.querySelector<T>(sel); if (!el) throw new Error('Élément absent : ' + sel); return el; };
const status = (msg: string): void => { $('#status').textContent = msg; };
const report = (sel: string, msg: string, cls: '' | 'ok' | 'err' = ''): void => { const el = $(sel); el.textContent = msg; el.className = 'report ' + cls; };

/** Élément de tenue chargé dans la vue : maillage, texture de base (matière courante) et texture recolorée. */
interface OutfitView { id: string; asset: OutfitAsset; proxy: ProxyMesh; materialId: string | null | undefined; baseTexture: HTMLImageElement | HTMLCanvasElement | null }

interface App {
  res: Resources; human: Human; viewer: Viewer; fitter: FaceFitter;
  skinImage: HTMLImageElement | null; skinCanvas: HTMLCanvasElement | null; // peau d'origine / avec visage projeté
  front: PhotoSlot; profile: PhotoSlot;
  lastFit: FitResult | null; beforeFit: Map<string, number> | null;
  frontalT: Similarity2D | null; profileT: Similarity2D | null;
  outfitViews: Map<string, OutfitView>; outfitQueue: Promise<void>; outfitPanel: OutfitPanel | null;
}

async function boot(): Promise<void> {
  const t0 = performance.now();
  const res = await loadResources(status);
  const human = new Human(res.mesh, res.targets, res.sliders, res.macro);
  const viewer = new Viewer($('#gl'), res.mesh);
  const fitter = new FaceFitter(res.mesh, res.targets, res.sliders);
  const profileLabels = res.mesh.meta.landmarks.profile.map((p) => p.label);
  const app: App = {
    res, human, viewer, fitter, skinImage: null, skinCanvas: null, lastFit: null, beforeFit: null, frontalT: null, profileT: null,
    outfitViews: new Map(), outfitQueue: Promise.resolve(), outfitPanel: null,
    front: new PhotoSlot($('#canvas-front'), $('#slot-front'), { kind: 'frontal', onChange: () => onLandmarksChanged(app), onImage: () => onPhotosChanged(app) }),
    profile: new PhotoSlot($('#canvas-profile'), $('#slot-profile'), { kind: 'profile', labels: profileLabels, onChange: () => onLandmarksChanged(app), onImage: () => onPhotosChanged(app) })
  };
  // pour les tests de bout en bout (Playwright) : accès à l'état et à l'export sans boîte de dialogue
  (window as unknown as { p3d: App & { core: { computeVertexNormals: typeof computeVertexNormals }; detect: typeof detectFrontalLandmarks; estimateFaceBox: typeof estimateFaceBox; exportGlb: (o: ExportOptions) => Promise<Uint8Array>; refresh: () => void; outfitReady: () => Promise<void> } }).p3d = Object.assign(app, { core: { computeVertexNormals }, detect: detectFrontalLandmarks, estimateFaceBox, exportGlb: (o: ExportOptions) => buildExport(app, o), refresh: () => { viewer.update(human.update()); updateModelOverlays(app); }, outfitReady: () => app.outfitQueue });

  // --- apparence
  const skinSel = $<HTMLSelectElement>('#sel-skin');
  for (const s of res.assets.skins) {
    const o = document.createElement('option'); o.value = s.id;
    o.textContent = s.label ?? `${{ young: 'Jeune', middleage: 'Âge moyen', old: 'Âgé' }[s.age ?? ''] ?? s.age} · ${{ caucasian: 'européen', asian: 'asiatique', african: 'africain' }[s.origin ?? ''] ?? s.origin} · ${s.sex === 'male' ? 'homme' : 'femme'}`;
    if (s.author && s.author !== 'MakeHuman') o.title = 'Auteur : ' + s.author;
    skinSel.appendChild(o);
  }
  const eyeSel = $<HTMLSelectElement>('#sel-eyes');
  const eyeNames: Record<string, string> = { brown: 'Marron', brownlight: 'Noisette', blue: 'Bleu', deepblue: 'Bleu profond', bluegreen: 'Bleu-vert', green: 'Vert', grey: 'Gris', ice: 'Gris clair' };
  for (const id of Object.keys(res.assets.eyeMaterials)) { const o = document.createElement('option'); o.value = id; o.textContent = eyeNames[id] ?? id; eyeSel.appendChild(o); }
  const browSel = $<HTMLSelectElement>('#sel-brows'); for (const id of res.assets.eyebrows) { const o = document.createElement('option'); o.value = id; o.textContent = 'Sourcils ' + id.replace(/\D/g, ''); browSel.appendChild(o); }
  const lashSel = $<HTMLSelectElement>('#sel-lashes'); for (const id of res.assets.eyelashes) { const o = document.createElement('option'); o.value = id; o.textContent = 'Cils ' + id.replace(/\D/g, ''); lashSel.appendChild(o); }
  const applyAppearance = async (): Promise<void> => {
    const a = human.appearance;
    skinSel.value = a.skin; eyeSel.value = a.eyes; browSel.value = a.eyebrows; lashSel.value = a.eyelashes;
    const skin = res.assets.skins.find((s) => s.id === a.skin) ?? res.assets.skins[0];
    app.skinImage = await loadImage(skin.file);
    app.skinCanvas = null; $('#btn-unproject').toggleAttribute('disabled', true);
    viewer.setSkinTexture(app.skinImage);
    const eyeTex = await loadImage('textures/' + res.assets.eyeMaterials[a.eyes]);
    viewer.addProxy('eyes', res.proxies.get(res.assets.eyes[0])!, eyeTex, { alpha: false, doubleSide: false });
    viewer.addProxy('eyebrows', res.proxies.get(a.eyebrows)!, await loadImage('textures/eyebrows_' + a.eyebrows + '.png'), { alpha: true, doubleSide: true, color: 0x3a2a20 });
    viewer.addProxy('eyelashes', res.proxies.get(a.eyelashes)!, await loadImage('textures/eyelashes_' + a.eyelashes + '.png'), { alpha: true, doubleSide: true, color: 0x1a1210 });
    viewer.update(human.update());
  };
  skinSel.addEventListener('change', () => { human.appearance.skin = skinSel.value; void applyAppearance(); });
  eyeSel.addEventListener('change', () => { human.appearance.eyes = eyeSel.value; void applyAppearance(); });
  browSel.addEventListener('change', () => { human.appearance.eyebrows = browSel.value; void applyAppearance(); });
  lashSel.addEventListener('change', () => { human.appearance.eyelashes = lashSel.value; void applyAppearance(); });

  // --- tenue
  app.outfitPanel = buildOutfitPanel($('#outfit'), [...res.assets.clothes, ...res.assets.hair], human, {
    onChange: () => { applyOutfit(app); },
    onRecolor: (id, live) => applyRecolor(app, id, live)
  });

  // --- curseurs
  let pending = false;
  const refreshModel = (): void => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      viewer.update(human.update());
      $('#height-readout').textContent = human.heightMeters().toFixed(2) + ' m';
      updateModelOverlays(app);
    });
  };
  const panel = buildSliderPanel($('#sliders'), $('#group-tabs'), res.sliders, human, refreshModel);
  $('#btn-reset').addEventListener('click', () => { human.load({ macro: { ...human.macro, ...{ gender: 0.5, age: 0.5, muscle: 0.5, weight: 0.5, proportions: 0.5, height: 0.5, cupsize: 0.5, firmness: 0.5, race: { caucasian: 1 / 3, asian: 1 / 3, african: 1 / 3 } } }, sliders: {} }); panel.refresh(); refreshModel(); });

  // --- vue
  for (const b of document.querySelectorAll<HTMLButtonElement>('#view-tools [data-frame]')) b.addEventListener('click', () => { viewer.frame(b.dataset.frame as 'body' | 'face', human.update()); for (const o of document.querySelectorAll('#view-tools [data-frame]')) o.classList.toggle('active', o === b); });
  $('#btn-wire').addEventListener('click', (e) => { viewer.landmarkPoints.visible = !viewer.landmarkPoints.visible; (e.currentTarget as HTMLElement).classList.toggle('active', viewer.landmarkPoints.visible); });
  $('#btn-turn').addEventListener('click', (e) => { viewer.autoTurn = !viewer.autoTurn; (e.currentTarget as HTMLElement).classList.toggle('active', viewer.autoTurn); });
  setInterval(() => { $('#fps').textContent = viewer.fps + ' i/s'; }, 1000);

  // --- photos
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-open]')) b.addEventListener('click', async () => {
    const f = await window.persona3d.openImage();
    if (f) await (b.dataset.open === 'frontal' ? app.front : app.profile).loadBuffer(f.data, f.name);
  });
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-clear]')) b.addEventListener('click', () => (b.dataset.clear === 'frontal' ? app.front : app.profile).clear());
  $('[data-detect="frontal"]').addEventListener('click', () => void detectFront(app));
  $('[data-box="frontal"]').addEventListener('click', () => void detectFront(app, true));
  $('[data-detect="profile"]').addEventListener('click', () => detectSide(app));
  $<HTMLSelectElement>('#sel-nosedir').addEventListener('change', (e) => { app.profile.state.noseDir = +(e.target as HTMLSelectElement).value as 1 | -1; app.profile.draw(); updateModelOverlays(app); });
  $<HTMLInputElement>('#show-mesh-front').addEventListener('change', (e) => { app.front.showModel = (e.target as HTMLInputElement).checked; app.front.draw(); });
  $<HTMLInputElement>('#show-mesh-profile').addEventListener('change', (e) => { app.profile.showModel = (e.target as HTMLInputElement).checked; app.profile.draw(); });

  // --- ajustement
  const lam = $<HTMLInputElement>('#fit-lambda');
  lam.addEventListener('input', () => { $('#fit-lambda-val').textContent = (+lam.value).toFixed(2); });
  $('#btn-fit').addEventListener('click', () => { runFit(app, +lam.value); panel.refresh(); refreshModel(); });
  $('#btn-unfit').addEventListener('click', () => { if (app.beforeFit) { human.sliders = new Map(app.beforeFit); app.beforeFit = null; app.lastFit = null; $('#btn-unfit').toggleAttribute('disabled', true); report('#fit-report', 'Ajustement annulé.'); panel.refresh(); refreshModel(); } });

  // --- texture
  for (const [id, key] of [['#tex-opacity', 'opacity'], ['#tex-bright', 'brightness'], ['#tex-warm', 'warmth'], ['#tex-feather', 'feather']] as const) {
    const el = $<HTMLInputElement>(id);
    el.addEventListener('input', () => { (el.nextElementSibling as HTMLElement).textContent = key === 'feather' ? el.value : (+el.value).toFixed(2); });
    el.addEventListener('change', () => { if (app.skinCanvas) void runProjection(app); });
  }
  $('#tex-match').addEventListener('change', () => { if (app.skinCanvas) void runProjection(app); });
  $('#btn-project').addEventListener('click', () => void runProjection(app));
  $('#btn-unproject').addEventListener('click', () => { app.skinCanvas = null; viewer.setSkinTexture(app.skinImage); $('#btn-unproject').toggleAttribute('disabled', true); report('#tex-report', 'Projection retirée.'); drawTexPreview(app); });

  // --- export / fichiers
  $('#btn-export').addEventListener('click', () => void exportGlb(app));
  $('#btn-save').addEventListener('click', async () => {
    const json = JSON.stringify({ app: 'persona3d', version: 1, human: human.toJSON() }, null, 1);
    const p = await window.persona3d.saveFile('personnage.p3d.json', [{ name: 'Personnage Persona 3D', extensions: ['json'] }], new TextEncoder().encode(json).buffer as ArrayBuffer);
    status(p ? 'Enregistré : ' + p : 'Enregistrement annulé');
  });
  $('#btn-load').addEventListener('click', async () => {
    const input = document.createElement('input'); input.type = 'file'; input.accept = '.json';
    input.addEventListener('change', async () => {
      const f = input.files?.[0]; if (!f) return;
      try { const d = JSON.parse(await f.text()); human.load(d.human ?? d); panel.refresh(); app.outfitPanel?.refresh(); await applyAppearance(); applyOutfit(app); await app.outfitQueue; refreshModel(); status('Ouvert : ' + f.name); } catch (e) { status('Fichier illisible : ' + (e as Error).message); }
    });
    input.click();
  });

  // --- état initial
  human.appearance = { ...DEFAULT_APPEARANCE };
  await applyAppearance();
  viewer.update(human.update());
  viewer.frame('body', human.update());
  $('#height-readout').textContent = human.heightMeters().toFixed(2) + ' m';
  status(`Prêt · ${res.targets.targets.length} cibles · ${res.mesh.vertexCount} sommets · ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  onPhotosChanged(app);
}

// ------------------------------------------------------------------ tenue
/** Met la vue 3D en accord avec human.outfit (chargements sérialisés : les clics rapides s'enchaînent sans se croiser). */
function applyOutfit(app: App): void {
  app.outfitQueue = app.outfitQueue.then(() => syncOutfit(app)).catch((e) => { report('#outfit-report', 'Tenue : ' + (e as Error).message, 'err'); console.error(e); });
}

async function syncOutfit(app: App): Promise<void> {
  const { res, human, viewer } = app;
  const want = human.outfit.items;
  for (const id of [...app.outfitViews.keys()]) if (!want.some((i) => i.id === id)) { viewer.removeProxy('outfit:' + id); app.outfitViews.delete(id); }
  for (const item of want) {
    const asset = res.outfitAssets.get(item.id);
    if (!asset) { human.outfit = { items: human.outfit.items.filter((i) => i.id !== item.id) }; continue; }
    let ov = app.outfitViews.get(item.id);
    if (!ov) {
      const proxy = await loadOutfitProxy(res, item.id);
      ov = { id: item.id, asset, proxy, materialId: undefined, baseTexture: null };
      app.outfitViews.set(item.id, ov);
      const hair = asset.category === 'hair';
      viewer.addProxy('outfit:' + item.id, proxy, null, { alpha: asset.alpha, doubleSide: hair || !proxy.meta.material.backfaceCull, skinned: true, zDepth: asset.zDepth, cutout: hair, roughness: hair ? 0.55 : 0.75 });
    }
    const matId = item.material ?? null;
    if (ov.materialId !== matId) {
      ov.materialId = matId;
      ov.baseTexture = await loadOutfitTexture(asset, matId);
      applyRecolor(app, item.id, false);
    }
  }
  const mask = deleteMask(want.map((i) => app.outfitViews.get(i.id)?.proxy.deleteVerts ?? []), res.mesh.vertexCount);
  const masked = countMasked(mask);
  viewer.setBodyMask(masked ? mask : null);
  viewer.update(human.update());
  app.outfitPanel?.refresh();
  report('#outfit-report', outfitReport(want.length, masked, (viewer.renderMesh.triangles.length - viewer.bodyIndices.length) / 3));
}

const recolorPending = new Map<string, boolean>();
/** Recolore la texture d'un élément porté ; en direct (glisser), sur une version réduite, une fois par image. */
function applyRecolor(app: App, id: string, live: boolean): void {
  const ov = app.outfitViews.get(id);
  if (!ov || !ov.baseTexture) return;
  const item = app.human.outfit.items.find((i) => i.id === id);
  const color = item?.color;
  if (!color || (isNeutral(color) && color.zone === 'all')) { app.viewer.setProxyTexture('outfit:' + id, ov.baseTexture); recolorPending.delete(id); return; }
  if (recolorPending.get(id)) { recolorPending.set(id, live); return; }
  recolorPending.set(id, live);
  requestAnimationFrame(() => {
    const wasLive = recolorPending.get(id) ?? live;
    recolorPending.delete(id);
    const base = ov.baseTexture!;
    const w = base instanceof HTMLImageElement ? base.naturalWidth : base.width;
    const h = base instanceof HTMLImageElement ? base.naturalHeight : base.height;
    const scale = wasLive ? Math.min(1, 384 / Math.max(w, h)) : 1;
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(base, 0, 0, c.width, c.height);
    const d = ctx.getImageData(0, 0, c.width, c.height);
    recolorImage(d.data, color);
    ctx.putImageData(d, 0, 0);
    app.viewer.setProxyTexture('outfit:' + id, c);
  });
}

// ------------------------------------------------------------------ photos → repères
async function detectFront(app: App, manualBox = false): Promise<void> {
  const s = app.front.state;
  if (!s.image) { report('#fit-report', 'Charge d’abord une photo de face.', 'err'); return; }
  let box: { x: number; y: number; w: number; h: number } | undefined;
  if (manualBox) { const b = await app.front.askBox(); if (!b) return; box = b; }
  status('Détection des repères (clmtrackr, local)…');
  const t0 = performance.now();
  let result = null;
  try { result = await detectFrontalLandmarks(s.image, s.width, s.height, box, (i, c) => status(`Repères : itération ${i}, convergence ${c.toFixed(2)}`)); }
  catch (e) { console.error('clmtrackr', e); status('Détection impossible : ' + (e as Error).message); }
  let how = 'détecteur Haar';
  if (!result && !box) {
    // secours algorithmique : cadre par couleur de peau, puis ajustement local de clmtrackr dans ce cadre
    const c = document.createElement('canvas'); c.width = s.width; c.height = s.height;
    const ctx = c.getContext('2d')!; ctx.drawImage(s.image, 0, 0);
    const est = estimateFaceBox({ width: s.width, height: s.height, rgba: ctx.getImageData(0, 0, s.width, s.height).data });
    if (est) {
      status('Visage non trouvé par le détecteur : essai avec un cadre estimé par la couleur de peau…');
      box = est; how = 'cadre par couleur de peau';
      try { result = await detectFrontalLandmarks(s.image, s.width, s.height, box, (i, cv) => status(`Repères (cadre estimé) : itération ${i}, convergence ${cv.toFixed(2)}`)); } catch (e) { console.error('clmtrackr (cadre estimé)', e); result = null; }
    }
  }
  if (!result) {
    if (!box) { status('Visage non trouvé automatiquement : trace un cadre autour du visage.'); const b = await app.front.askBox(); if (!b) return; box = b; }
    app.front.setPoints(meanShapeInBox(app.res.mesh.meta.landmarks.meanShape, box), false);
    status('Repères placés d’après le cadre : ajuste-les à la main (glisser les points).');
    return;
  }
  app.front.setPoints(result.points, true);
  status(`Repères détectés en ${((performance.now() - t0) / 1000).toFixed(1)} s (${how}, ${result.iterations} itérations, ${result.converged ? 'convergé' : 'non convergé : vérifie les points'})`);
}

function detectSide(app: App): void {
  const s = app.profile.state;
  if (!s.image) { report('#fit-report', 'Charge d’abord une photo de profil.', 'err'); return; }
  const c = document.createElement('canvas'); c.width = s.width; c.height = s.height;
  const ctx = c.getContext('2d')!; ctx.drawImage(s.image, 0, 0);
  const rgba = ctx.getImageData(0, 0, s.width, s.height).data;
  const dir = guessNoseDirection({ width: s.width, height: s.height, rgba });
  s.noseDir = dir; $<HTMLSelectElement>('#sel-nosedir').value = String(dir);
  const det = detectProfile({ width: s.width, height: s.height, rgba, noseDir: dir });
  const order = app.res.mesh.meta.landmarks.profile.map((p) => p.id);
  const pts = new Float64Array(order.length * 2); const auto: boolean[] = [];
  order.forEach((id, i) => { const p = det.points.find((q) => q.id === id)!; pts[i * 2] = p.x; pts[i * 2 + 1] = p.y; auto.push(p.auto); });
  s.silhouette = det.silhouette;
  app.profile.setPoints(pts, auto);
  status(det.found ? `Silhouette trouvée, nez vers ${dir < 0 ? 'la gauche' : 'la droite'} : vérifie les points blancs (estimés).` : 'Silhouette non trouvée (fond trop chargé ?) : place les points à la main.');
}

function onPhotosChanged(app: App): void {
  $('#info-front').textContent = app.front.state.image ? `${app.front.state.name} · ${app.front.state.width}×${app.front.state.height}` : 'aucune';
  $('#info-profile').textContent = app.profile.state.image ? `${app.profile.state.name} · ${app.profile.state.width}×${app.profile.state.height}` : 'aucune';
  onLandmarksChanged(app);
}

function observations(app: App): { frontal: FitObservation[]; profile: FitObservation[] } {
  const fw = defaultFrontalWeights();
  const fp = app.front.state.points;
  const frontal: FitObservation[] = fp ? Array.from({ length: 71 }, (_, i) => ({ index: i, x: fp[i * 2], y: fp[i * 2 + 1], weight: fw[i] })) : [];
  const pp = app.profile.normalizedPoints();
  const profile: FitObservation[] = pp ? app.res.mesh.meta.landmarks.profile.map((_, i) => ({ index: i, x: pp[i * 2], y: pp[i * 2 + 1], weight: ['tragus', 'hairline', 'browOuter'].includes(app.res.mesh.meta.landmarks.profile[i].id) ? 0.5 : 1 })) : [];
  return { frontal, profile };
}

function onLandmarksChanged(app: App): void {
  const { frontal, profile } = observations(app);
  const ready = frontal.length > 0 || profile.length > 0;
  $('#btn-fit').toggleAttribute('disabled', !ready);
  $('#btn-project').toggleAttribute('disabled', !ready);
  if (ready) report('#fit-report', `Repères : ${frontal.length ? 'face ✓' : 'face —'} · ${profile.length ? 'profil ✓' : 'profil —'}. Points blancs = placés à la main ou estimés.`);
  updateModelOverlays(app);
}

/** Projette les repères du modèle courant dans chaque photo (similitude de Procrustes) : comparaison avant/après. */
function updateModelOverlays(app: App): void {
  const pos = app.human.update();
  const { frontal, profile } = observations(app);
  const tmp = new Float32Array(3);
  if (frontal.length) {
    const src = new Float64Array(71 * 2); const dst = new Float64Array(71 * 2); const w = new Float64Array(71);
    frontal.forEach((o, k) => { const p = BaseMesh.landmarkPosition(app.res.mesh.meta.landmarks.frontal[o.index], pos, tmp); src[k * 2] = p[0]; src[k * 2 + 1] = -p[1]; dst[k * 2] = o.x; dst[k * 2 + 1] = o.y; w[k] = o.weight; });
    app.frontalT = fitSimilarity2DRobust(src, dst, w);
    app.front.setModelPoints(projectLandmarks(app.res.mesh, pos, 'frontal', app.frontalT));
  } else { app.frontalT = null; app.front.setModelPoints(null); }
  if (profile.length) {
    const n = profile.length;
    const src = new Float64Array(n * 2); const dst = new Float64Array(n * 2); const w = new Float64Array(n);
    profile.forEach((o, k) => { const p = BaseMesh.landmarkPosition(app.res.mesh.meta.landmarks.profile[o.index], pos, tmp); src[k * 2] = p[2]; src[k * 2 + 1] = -p[1]; dst[k * 2] = o.x; dst[k * 2 + 1] = o.y; w[k] = o.weight; });
    app.profileT = fitSimilarity2DRobust(src, dst, w);
    const mp = projectLandmarks(app.res.mesh, pos, 'profile', app.profileT);
    if (app.profile.state.noseDir < 0) for (let i = 0; i < mp.length; i += 2) mp[i] = app.profile.state.width - mp[i];
    app.profile.setModelPoints(mp);
  } else { app.profileT = null; app.profile.setModelPoints(null); }
}

// ------------------------------------------------------------------ ajustement
function runFit(app: App, lambda: number): void {
  const { frontal, profile } = observations(app);
  const t0 = performance.now();
  // base = positions sans les curseurs du visage (macros + autres curseurs conservés)
  const faceIds = new Set(app.fitter.sliderIds);
  const keep = new Map([...app.human.sliders].filter(([k]) => !faceIds.has(k.replace(/@[LR]$/, ''))));
  const saved = new Map(app.human.sliders);
  app.human.sliders = keep; app.human.invalidate();
  const base = new Float32Array(app.human.update());
  app.human.sliders = saved; app.human.invalidate();
  try {
    const r = app.fitter.fit({ base, frontal, profile, lambda });
    app.beforeFit = app.beforeFit ?? saved;
    for (const [id, v] of r.values) { app.human.clearSlider(id); if (Math.abs(v) > 1e-4) app.human.setSlider(id, v); }
    app.lastFit = r;
    const changed = [...r.values].filter(([, v]) => Math.abs(v) > 0.02).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    const names = new Map(app.res.sliders.groups.flatMap((g) => g.sliders.map((s) => [s.id, `${g.label} › ${s.label}`])));
    report('#fit-report', `Erreur médiane : ${r.initialMedian.toFixed(1)} px → ${r.medianResidual.toFixed(1)} px (moyenne ${r.initialResidual.toFixed(1)} → ${r.residual.toFixed(1)} px) en ${r.iterations} itérations (${((performance.now() - t0) / 1000).toFixed(2)} s).\n${changed.length} curseurs modifiés, les plus forts :\n` + changed.slice(0, 12).map(([id, v]) => `  ${names.get(id) ?? id} : ${v > 0 ? '+' : ''}${v.toFixed(2)}`).join('\n'), 'ok');
    $('#btn-unfit').toggleAttribute('disabled', false);
  } catch (e) { report('#fit-report', 'Ajustement impossible : ' + (e as Error).message, 'err'); }
}

// ------------------------------------------------------------------ texture
function blendSettings(): BlendSettings {
  return { ...DEFAULT_BLEND, opacity: +$<HTMLInputElement>('#tex-opacity').value, brightness: +$<HTMLInputElement>('#tex-bright').value, warmth: +$<HTMLInputElement>('#tex-warm').value, feather: +$<HTMLInputElement>('#tex-feather').value, matchColor: $<HTMLInputElement>('#tex-match').checked };
}

async function runProjection(app: App): Promise<void> {
  if (!app.skinImage) return;
  updateModelOverlays(app);
  const t0 = performance.now();
  const pos = app.human.update();
  const normals = computeVertexNormals(pos, app.res.mesh.vertexCount, app.res.mesh.quads, [app.res.mesh.groupFaces('body')]);
  const frontal = app.front.state.image && app.frontalT ? { image: app.front.normalizedImage()!, width: app.front.state.width, height: app.front.state.height, transform: app.frontalT } : undefined;
  const profile = app.profile.state.image && app.profileT ? { image: app.profile.normalizedImage()!, width: app.profile.state.width, height: app.profile.state.height, transform: app.profileT, visibleSide: (app.profile.state.noseDir < 0 ? 1 : -1) as 1 | -1 } : undefined;
  if (!frontal && !profile) { report('#tex-report', 'Il faut des repères sur au moins une photo.', 'err'); return; }
  const size = +$<HTMLSelectElement>('#sel-texsize').value;
  try {
    const r = projectFaceTexture({ mesh: app.res.mesh, positions: pos, normals, skin: app.skinImage, size, frontal, profile, settings: blendSettings() }, (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; });
    app.skinCanvas = r.canvas as HTMLCanvasElement;
    app.viewer.setSkinTexture(app.skinCanvas);
    $('#btn-unproject').toggleAttribute('disabled', false);
    report('#tex-report', `Projection ${frontal ? 'face' : ''}${frontal && profile ? ' + ' : ''}${profile ? 'profil' : ''} en ${((performance.now() - t0) / 1000).toFixed(2)} s · ${(r.coverage * 100).toFixed(1)} % de la texture · gain couleur R ${r.colorGain[0].toFixed(2)} V ${r.colorGain[1].toFixed(2)} B ${r.colorGain[2].toFixed(2)}`, 'ok');
    drawTexPreview(app);
  } catch (e) { report('#tex-report', 'Projection impossible : ' + (e as Error).message, 'err'); }
}

function drawTexPreview(app: App): void {
  const c = $<HTMLCanvasElement>('#tex-preview'); const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);
  const src = app.skinCanvas ?? app.skinImage;
  if (src) ctx.drawImage(src, 0, 0, c.width, c.height);
}

// ------------------------------------------------------------------ export glTF
async function canvasBytes(src: CanvasImageSource, w: number, h: number, type: 'image/png' | 'image/jpeg', quality = 0.92): Promise<Uint8Array> {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d')!.drawImage(src, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, type, quality));
  if (!blob) throw new Error('Encodage de la texture impossible');
  return new Uint8Array(await blob.arrayBuffer());
}

export interface ExportOptions { rig: string; texSize: number; proxies: boolean; outfit?: boolean }

function imageSize(src: CanvasImageSource): [number, number] {
  if (src instanceof HTMLImageElement) return [src.naturalWidth || 512, src.naturalHeight || 512];
  const c = src as HTMLCanvasElement; return [c.width || 512, c.height || 512];
}

export async function buildExport(app: App, opts: ExportOptions): Promise<Uint8Array> {
  const { res, human, viewer } = app;
  const pos = human.update();
  const rigDef = await loadRig(opts.rig);
  const bones = buildSkeleton(rigDef, res.mesh, pos);
  const skin = buildSkinWeights(rigDef, bones, res.mesh.vertexCount, Math.max(0, findBone(bones, 'pelvis')));
  const [, groundY] = res.mesh.jointCubeCenter('joint-ground', pos);
  const rm = viewer.renderMesh;
  const n = rm.vertexCount;
  const positions = new Float32Array(n * 3); const normals = new Float32Array(n * 3); const uv = new Float32Array(n * 2);
  const joints = new Uint16Array(n * 4); const weights = new Float32Array(n * 4);
  const baseNormals = computeVertexNormals(pos, res.mesh.vertexCount, res.mesh.quads, [res.mesh.groupFaces('body')]);
  const metersAll = toMeters(pos, groundY);
  for (let i = 0; i < n; i++) {
    const v = rm.baseIndex[i];
    positions[i * 3] = metersAll[v * 3]; positions[i * 3 + 1] = metersAll[v * 3 + 1]; positions[i * 3 + 2] = metersAll[v * 3 + 2];
    normals[i * 3] = baseNormals[v * 3]; normals[i * 3 + 1] = baseNormals[v * 3 + 1]; normals[i * 3 + 2] = baseNormals[v * 3 + 2];
    uv[i * 2] = rm.uv[i * 2]; uv[i * 2 + 1] = 1 - rm.uv[i * 2 + 1];
    for (let k = 0; k < 4; k++) { joints[i * 4 + k] = skin.joints[v * 4 + k]; weights[i * 4 + k] = skin.weights[v * 4 + k]; }
  }
  const skinSrc = app.skinCanvas ?? app.skinImage;
  const materials: GltfMaterialInput[] = [{ name: 'Peau', roughness: 0.6, texture: skinSrc ? { data: await canvasBytes(skinSrc, opts.texSize, opts.texSize, 'image/jpeg'), mimeType: 'image/jpeg', name: 'peau.jpg' } : undefined }];
  const skinned: GltfPrimitiveInput[] = [{ name: 'Corps', positions, normals, uv, indices: viewer.bodyIndices, joints, weights, material: 0 }];
  const attached: { primitive: GltfPrimitiveInput; bone: number }[] = [];
  const skinnedNodes: GltfPrimitiveInput[] = [];
  const head = findBone(bones, 'head');
  for (const pv of viewer.proxies.values()) {
    if (pv.skinned ? !(opts.outfit ?? true) : !opts.proxies) continue;
    const mat = pv.mesh.material as import('three').MeshStandardMaterial;
    const img = mat.map?.image as CanvasImageSource | undefined;
    const alpha = mat.transparent || mat.alphaTest > 0;
    const cutout = mat.alphaTest > 0 && !mat.transparent;
    const label = pv.skinned ? (app.outfitViews.get(pv.id.replace(/^outfit:/, ''))?.asset.label ?? pv.id) : pv.id;
    const [tw, th] = img ? imageSize(img) : [0, 0];
    materials.push({ name: label, roughness: mat.roughness, alphaMode: alpha ? (cutout ? 'MASK' : 'BLEND') : 'OPAQUE', doubleSided: mat.side !== 0, baseColor: [mat.color.r, mat.color.g, mat.color.b, 1], texture: img ? { data: await canvasBytes(img, tw, th, alpha ? 'image/png' : 'image/jpeg'), mimeType: alpha ? 'image/png' : 'image/jpeg', name: label + (alpha ? '.png' : '.jpg') } : undefined });
    const m = pv.positions.length / 3;
    const p = new Float32Array(m * 3);
    for (let i = 0; i < m; i++) { p[i * 3] = pv.positions[i * 3] * 0.1; p[i * 3 + 1] = (pv.positions[i * 3 + 1] - groundY) * 0.1; p[i * 3 + 2] = pv.positions[i * 3 + 2] * 0.1; }
    const puv = new Float32Array(pv.proxy.triUv.length);
    for (let i = 0; i < puv.length; i += 2) { puv[i] = pv.proxy.triUv[i]; puv[i + 1] = 1 - pv.proxy.triUv[i + 1]; }
    const primitive: GltfPrimitiveInput = { name: label, positions: p, normals: new Float32Array(pv.normals), uv: puv, indices: Uint32Array.from({ length: m }, (_, i) => i), material: materials.length - 1 };
    if (pv.skinned) {
      // vêtements, cheveux : poids de peau hérités du corps (sommet de référence le plus fort), par coin
      const cs = pv.proxy.cornerSkin(pv.proxy.skinWeights(skin));
      skinnedNodes.push({ ...primitive, joints: cs.joints, weights: cs.weights });
    } else attached.push({ primitive, bone: head >= 0 ? head : 0 });
  }
  return buildGlb({ name: 'Persona 3D', bones, groundY, skinned, skinnedNodes, attached, materials, generator: 'Persona 3D 0.2 (MakeHuman CC0)' });
}

async function exportGlb(app: App): Promise<void> {
  const t0 = performance.now();
  report('#export-report', 'Construction du fichier…');
  try {
    const glb = await buildExport(app, { rig: $<HTMLSelectElement>('#sel-rig').value, texSize: +$<HTMLSelectElement>('#sel-texsize').value, proxies: $<HTMLInputElement>('#exp-eyes').checked, outfit: $<HTMLInputElement>('#exp-outfit').checked });
    const p = await window.persona3d.saveFile('personnage.glb', [{ name: 'glTF binaire', extensions: ['glb'] }], glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer);
    report('#export-report', p ? `Exporté : ${p}\n${(glb.byteLength / 1e6).toFixed(1)} Mo · ${((performance.now() - t0) / 1000).toFixed(1)} s` : 'Export annulé.', p ? 'ok' : '');
  } catch (e) { report('#export-report', 'Export impossible : ' + (e as Error).message, 'err'); }
}

boot().catch((e) => { status('Erreur au chargement : ' + (e as Error).message); console.error(e); });
