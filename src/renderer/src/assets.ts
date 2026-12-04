// Chargement des ressources converties (resources/) via le pont Electron.
import { BaseMesh } from '@core/basemesh';
import { TargetPack } from '@core/targets';
import { ProxyMesh } from '@core/proxy';
import type { MacroConfig } from '@core/macro';
import type { SliderCatalog } from '@core/sliders';
import type { RigDef } from '@core/rig';

export interface SkinInfo { id: string; file: string; age: string; origin: string; sex: string }
export interface AssetIndex { skins: SkinInfo[]; eyes: string[]; eyeMaterials: Record<string, string>; eyebrows: string[]; eyelashes: string[] }

export interface Resources {
  mesh: BaseMesh;
  targets: TargetPack;
  macro: MacroConfig;
  sliders: SliderCatalog;
  assets: AssetIndex;
  proxies: Map<string, ProxyMesh>;
}

const api = (): Window['persona3d'] => window.persona3d;

export async function loadJson<T>(rel: string): Promise<T> {
  const buf = await api().readResource(rel);
  return JSON.parse(new TextDecoder().decode(buf)) as T;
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
  return { mesh, targets, macro, sliders, assets, proxies };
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
