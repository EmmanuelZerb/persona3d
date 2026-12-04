// Chargement des ressources converties (resources/) via le pont Electron.
import { BaseMesh } from '@core/basemesh';
import { TargetPack } from '@core/targets';
import { ProxyMesh, type ProxyMaterial } from '@core/proxy';
import type { MacroConfig } from '@core/macro';
import type { SliderCatalog } from '@core/sliders';
import type { RigDef } from '@core/rig';
import type { OutfitCategory } from '@core/outfit';

export interface SkinInfo { id: string; file: string; age: string | null; origin: string | null; sex: string; label?: string; author?: string }
/** Fiche d'un vêtement, accessoire ou coiffure (resources/assets.json). */
export interface OutfitAsset {
  id: string; label: string; category: OutfitCategory; file: string; texture: string | null; alpha: boolean; thumb: string | null;
  zDepth: number; tags: string[]; deleteCount: number; vertexCount: number; license: string; author: string; materials: ProxyMaterial[];
}
export interface AssetIndex { skins: SkinInfo[]; eyes: string[]; eyeMaterials: Record<string, string>; eyebrows: string[]; eyelashes: string[]; clothes: OutfitAsset[]; hair: OutfitAsset[] }

export interface Resources {
  mesh: BaseMesh;
  targets: TargetPack;
  macro: MacroConfig;
  sliders: SliderCatalog;
  assets: AssetIndex;
  proxies: Map<string, ProxyMesh>;       // yeux, sourcils, cils (chargés au démarrage)
  outfitAssets: Map<string, OutfitAsset>; // vêtements + cheveux par identifiant
  outfitProxies: Map<string, Promise<ProxyMesh>>; // chargés à la demande, en cache
}

const api = (): Window['persona3d'] => window.persona3d;

export async function loadJson<T>(rel: string): Promise<T> {
  const buf = await api().readResource(rel);
  return JSON.parse(new TextDecoder().decode(buf)) as T;
}

const urlCache = new Map<string, Promise<string>>();
/** URL blob (persistante) d'une ressource image, pour les vignettes <img>. */
export function resourceUrl(rel: string): Promise<string> {
  let p = urlCache.get(rel);
  if (!p) {
    p = api().readResource(rel).then((buf) => URL.createObjectURL(new Blob([buf], { type: rel.endsWith('.png') ? 'image/png' : 'image/jpeg' })));
    urlCache.set(rel, p);
  }
  return p;
}

export async function loadImage(rel: string): Promise<HTMLImageElement> {
  const buf = await api().readResource(rel);
  const blob = new Blob([buf], { type: rel.endsWith('.png') ? 'image/png' : 'image/jpeg' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('Image illisible : ' + rel)); img.src = url; });
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

/**
 * Texture d'un élément de tenue pour une matière donnée (null = texture de base). Une matière alternative de
 * coiffure est stockée en JPEG (couleur) : son alpha est repris de la texture de base, de même découpe UV.
 */
export async function loadOutfitTexture(asset: OutfitAsset, materialId: string | null): Promise<HTMLImageElement | HTMLCanvasElement | null> {
  const mat = materialId ? asset.materials.find((m) => m.id === materialId) : undefined;
  if (!mat) return asset.texture ? loadImage(asset.texture) : null;
  const color = await loadImage(mat.texture);
  if (!mat.alphaFrom) return color;
  const alpha = await loadImage(mat.alphaFrom);
  const c = document.createElement('canvas'); c.width = alpha.naturalWidth; c.height = alpha.naturalHeight;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(color, 0, 0, c.width, c.height);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(alpha, 0, 0, c.width, c.height);
  return c;
}

export function loadOutfitProxy(res: Resources, id: string): Promise<ProxyMesh> {
  let p = res.outfitProxies.get(id);
  if (!p) {
    const asset = res.outfitAssets.get(id);
    if (!asset) return Promise.reject(new Error('Élément de tenue inconnu : ' + id));
    p = api().readResource(asset.file).then((buf) => ProxyMesh.fromBuffer(buf));
    res.outfitProxies.set(id, p);
  }
  return p;
}

export async function loadResources(onProgress: (msg: string) => void): Promise<Resources> {
  onProgress('Maillage de base…');
  const mesh = await BaseMesh.fromBuffer(await api().readResource('basemesh.p3d'));
  onProgress('Cibles de morphologie (1258)…');
  const targets = await TargetPack.fromBuffer(await api().readResource('targets.p3d.gz'));
  onProgress('Catalogue…');
  const [macro, sliders, assets] = await Promise.all([loadJson<MacroConfig>('macro.json'), loadJson<SliderCatalog>('sliders.json'), loadJson<AssetIndex>('assets.json')]);
  const proxies = new Map<string, ProxyMesh>();
  for (const id of [...assets.eyes, ...assets.eyebrows, ...assets.eyelashes]) {
    proxies.set(id, await ProxyMesh.fromBuffer(await api().readResource('proxies/' + id + '.p3d')));
  }
  const outfitAssets = new Map<string, OutfitAsset>([...(assets.clothes ?? []), ...(assets.hair ?? [])].map((a) => [a.id, a]));
  return { mesh, targets, macro, sliders, assets, proxies, outfitAssets, outfitProxies: new Map() };
}

export async function loadRig(name: string): Promise<RigDef> {
  return loadJson<RigDef>('rigs/' + name + '.json');
}

declare global {
  interface Window {
    persona3d: {
      readResource(rel: string): Promise<ArrayBuffer>;
      listResources(rel: string): Promise<string[]>;
      readFile(file: string): Promise<{ name: string; data: ArrayBuffer }>;
      openImage(): Promise<{ name: string; data: ArrayBuffer } | null>;
      saveFile(defaultName: string, filters: { name: string; extensions: string[] }[], data: ArrayBuffer): Promise<string | null>;
      writeFile(file: string, data: ArrayBuffer): Promise<string>;
      info(): Promise<{ version: string; resources: string; platform: string }>;
    };
  }
}
