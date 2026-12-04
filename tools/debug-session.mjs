// Session de débogage : lance l'app construite, charge les photos de test, détecte, ajuste, écrit l'état dans tests/e2e/output/.
import { _electron as electron } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
const ROOT = '/Users/emmanuel.zerbib/Desktop/persona3d';
const app = await electron.launch({ args: [ROOT + '/out/main/index.js'] });
const page = await app.firstWindow();
const logs = [];
page.on('console', (m) => logs.push(m.type() + ': ' + m.text()));
page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message));
await page.setViewportSize({ width: 1480, height: 940 });
await page.waitForFunction(() => document.querySelector('#status').textContent.includes('Prêt'), null, { timeout: 120000 });
const load = async (kind, file) => { const b64 = readFileSync(ROOT + '/tests/fixtures/' + file).toString('base64'); await page.evaluate(async ({ kind, b64, file }) => { const bin = atob(b64); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); await window.p3d[kind].loadBuffer(bytes.buffer, file); }, { kind, b64, file }); };
await load('front', 'synth_a_face.png'); await load('profile', 'synth_a_profil.png');
const dbg = await page.evaluate(async () => {
  const s = window.p3d.front.state; const out = { box: null, err: null, res: null };
  try {
    const c = document.createElement('canvas'); c.width = s.width; c.height = s.height; const ctx = c.getContext('2d'); ctx.drawImage(s.image, 0, 0);
    out.box = window.p3d.estimateFaceBox({ width: s.width, height: s.height, rgba: ctx.getImageData(0, 0, s.width, s.height).data });
    const r = await window.p3d.detect(s.image, s.width, s.height, { x: 330, y: 220, w: 360, h: 430 });
    out.res = r ? { it: r.iterations, conv: r.converged, score: r.score, p62: [r.points[124], r.points[125]], p7: [r.points[14], r.points[15]] } : null;
  } catch (e) { out.err = String(e && e.stack || e); }
  return out;
});
logs.push('DETECT DEBUG ' + JSON.stringify(dbg));
await page.locator('[data-detect="frontal"]').click();
await page.waitForFunction(() => /Repères (détectés|placés)|non trouvé/.test(document.querySelector('#status').textContent), null, { timeout: 90000 });
logs.push('STATUS front: ' + await page.locator('#status').textContent());
await page.locator('[data-detect="profile"]').click();
await page.waitForTimeout(500);
const info = await page.evaluate(() => {
  const gl = document.querySelector('#gl');
  const v = window.p3d.viewer;
  return { canvas: [gl.width, gl.height, gl.clientWidth, gl.clientHeight], cam: v.camera.position.toArray(), target: v.controls.target.toArray(), rootPos: v.root.position.toArray(), rootScale: v.root.scale.toArray(),
    bodyBS: v.body.geometry.boundingSphere ? [v.body.geometry.boundingSphere.center.toArray(), v.body.geometry.boundingSphere.radius] : null, visible: v.body.visible, nProxies: v.proxies.size, mapOk: !!v.bodyMaterial.map,
    front: { pts: Array.from(window.p3d.front.state.points || []), model: Array.from(window.p3d.front.state.modelPoints || []), w: window.p3d.front.state.width, h: window.p3d.front.state.height },
    profile: { pts: Array.from(window.p3d.profile.state.points || []), model: Array.from(window.p3d.profile.state.modelPoints || []), noseDir: window.p3d.profile.state.noseDir, w: window.p3d.profile.state.width },
    frontalT: window.p3d.frontalT, profileT: window.p3d.profileT };
});
await page.locator('#btn-fit').click();
await page.waitForTimeout(3000);
info.fitReport = await page.locator('#fit-report').textContent();
info.viewport = await page.evaluate(() => { const v = window.p3d.viewer; const gl = v.renderer.getContext(); const c = document.querySelector('#gl'); return { lost: gl.isContextLost(), canvas: [c.width, c.height, c.clientWidth, c.clientHeight], cam: v.camera.position.toArray(), target: v.controls.target.toArray(), rootPos: v.root.position.toArray(), bodyVisible: v.body.visible, near: v.camera.near, far: v.camera.far, drawCalls: v.renderer.info.render.calls, tris: v.renderer.info.render.triangles, pixelRatio: v.renderer.getPixelRatio() }; });
await page.locator('#gl').screenshot({ path: ROOT + '/tests/e2e/output/debug-gl.png' });
const snap = await page.evaluate(() => window.p3d.viewer.snapshot());
writeFileSync(ROOT + '/tests/e2e/output/debug-snapshot.png', Buffer.from(snap.split(',')[1], 'base64'));
info.snapshotLen = snap.length;
info.logs = logs;
writeFileSync(ROOT + '/tests/e2e/output/debug.json', JSON.stringify(info, null, 1));
await page.locator('#slot-front canvas').screenshot({ path: ROOT + '/tests/e2e/output/debug-front.png' });
await page.locator('#slot-profile canvas').screenshot({ path: ROOT + '/tests/e2e/output/debug-profile.png' });
await page.screenshot({ path: ROOT + '/tests/e2e/output/debug-full.png' });
await app.close();
console.log(JSON.stringify({ fitReport: info.fitReport, viewport: info.viewport, logs: info.logs.filter((l) => !l.startsWith('warning')) }, null, 1));
