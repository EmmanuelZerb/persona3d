// Pont sécurisé entre le rendu et le processus principal (contextIsolation).
import { contextBridge, ipcRenderer } from 'electron';

export interface FileData { name: string; data: ArrayBuffer }

const api = {
  readResource: (rel: string): Promise<ArrayBuffer> => ipcRenderer.invoke('resource:read', rel),
  listResources: (rel: string): Promise<string[]> => ipcRenderer.invoke('resource:list', rel),
  readFile: (file: string): Promise<FileData> => ipcRenderer.invoke('file:read', file),
  openImage: (): Promise<FileData | null> => ipcRenderer.invoke('dialog:openImage'),
  saveFile: (defaultName: string, filters: { name: string; extensions: string[] }[], data: ArrayBuffer): Promise<string | null> =>
    ipcRenderer.invoke('dialog:saveFile', { defaultName, filters, data }),
  writeFile: (file: string, data: ArrayBuffer): Promise<string> => ipcRenderer.invoke('file:write', file, data),
  info: (): Promise<{ version: string; resources: string; platform: string }> => ipcRenderer.invoke('app:info')
};

export type Persona3dApi = typeof api;
contextBridge.exposeInMainWorld('persona3d', api);
