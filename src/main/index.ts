// Processus principal Electron : fenêtre, accès disque (ressources, photos, export). Aucun accès réseau.
import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const isDev = !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL;
const RESOURCES = app.isPackaged ? path.join(process.resourcesPath, 'resources') : path.resolve(__dirname, '../../resources'); // out/main → racine du dépôt

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1480, height: 940, minWidth: 1100, minHeight: 700,
    title: 'Persona 3D', backgroundColor: '#1b1b1d',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: { preload: path.join(__dirname, '../preload/index.mjs'), sandbox: false, contextIsolation: true, nodeIntegration: false }
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' }; });
  if (isDev) win.loadURL(process.env.ELECTRON_RENDERER_URL as string);
  else win.loadFile(path.join(__dirname, '../renderer/index.html'));
  return win;
}

app.whenReady().then(() => {
  // Garantie « rien ne sort de la machine » : toute requête réseau du rendu est bloquée.
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    const allowed = isDev && details.url.startsWith(process.env.ELECTRON_RENDERER_URL as string);
    callback({ cancel: !allowed });
  });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// ---- IPC
ipcMain.handle('resource:read', async (_e, rel: string) => {
  const p = path.normalize(path.join(RESOURCES, rel));
  if (!p.startsWith(RESOURCES)) throw new Error('Chemin de ressource refusé');
  const buf = await fs.readFile(p);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
});
ipcMain.handle('resource:list', async (_e, rel: string) => {
  const p = path.normalize(path.join(RESOURCES, rel));
  if (!p.startsWith(RESOURCES)) throw new Error('Chemin de ressource refusé');
  return fs.readdir(p);
});
ipcMain.handle('file:read', async (_e, file: string) => {
  const buf = await fs.readFile(file);
  return { name: path.basename(file), data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
});
ipcMain.handle('dialog:openImage', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win!, { title: 'Choisir une photo', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
  if (r.canceled || !r.filePaths.length) return null;
  const file = r.filePaths[0];
  const buf = await fs.readFile(file);
  return { name: path.basename(file), data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
});
ipcMain.handle('dialog:saveFile', async (e, opts: { defaultName: string; filters: { name: string; extensions: string[] }[]; data: ArrayBuffer }) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showSaveDialog(win!, { title: 'Enregistrer', defaultPath: opts.defaultName, filters: opts.filters });
  if (r.canceled || !r.filePath) return null;
  await fs.writeFile(r.filePath, Buffer.from(opts.data));
  return r.filePath;
});
ipcMain.handle('file:write', async (_e, file: string, data: ArrayBuffer) => {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, Buffer.from(data));
  return file;
});
ipcMain.handle('app:info', () => ({ version: app.getVersion(), resources: RESOURCES, platform: process.platform }));
