// Chargement des vraies ressources converties (resources/) pour les tests du cœur.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BaseMesh } from '@core/basemesh';
import { TargetPack } from '@core/targets';
import { ProxyMesh } from '@core/proxy';
import type { MacroConfig } from '@core/macro';
import type { SliderCatalog } from '@core/sliders';
import type { RigDef } from '@core/rig';

export const RES = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../resources');
export const readRes = (rel: string): Uint8Array => new Uint8Array(readFileSync(resolve(RES, rel)));
export const readJson = <T>(rel: string): T => JSON.parse(readFileSync(resolve(RES, rel), 'utf8')) as T;

let cache: Promise<{ mesh: BaseMesh; targets: TargetPack; macro: MacroConfig; sliders: SliderCatalog }> | null = null;
export function loadCore() {
  cache ??= (async () => ({
    mesh: await BaseMesh.fromBuffer(readRes('basemesh.p3d')),
    targets: await TargetPack.fromBuffer(readRes('targets.p3d.gz')),
    macro: readJson<MacroConfig>('macro.json'),
    sliders: readJson<SliderCatalog>('sliders.json')
  }))();
  return cache;
}
export const loadProxy = (id: string, gz = false) => ProxyMesh.fromBuffer(readRes('proxies/' + id + '.p3d' + (gz ? '.gz' : '')));
export const loadRig = (name: string) => readJson<RigDef>('rigs/' + name + '.json');
