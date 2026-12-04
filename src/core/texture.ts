// Projection des photos (face, profil) sur l'UV de la tête MakeHuman et fondu dans une peau CC0.
// Fonctionne avec l'API Canvas 2D (navigateur / Electron). Pour chaque triangle de la zone du visage, on
// dessine la portion de photo correspondante (transformation affine triangle → triangle), pondérée par
// l'orientation de la normale (face : n·z, profil : |n·x|). Un masque adouci limite le fondu au visage.
import type { BaseMesh } from './basemesh';
import { applySimilarity, type Similarity2D } from './linalg';

export interface TextureSource { image: CanvasImageSource; width: number; height: number; transform: Similarity2D; visibleSide?: 1 | -1 } // visibleSide : côté du sujet visible sur la photo de profil (+1 = sa gauche)
export interface BlendSettings {
  brightness: number;   // −1..1
  warmth: number;       // −1..1 (teinte froide/chaude)
  feather: number;      // bord du fondu en pixels de texture
  opacity: number;      // 0..1
  matchColor: boolean;  // égalise la couleur moyenne photo/peau
}
export const DEFAULT_BLEND: BlendSettings = { brightness: 0, warmth: 0, feather: 40, opacity: 1, matchColor: true };

export interface ProjectInput {
  mesh: BaseMesh;
  positions: Float32Array;        // positions morphées (repère MH)
  normals: Float32Array;          // normales par sommet de base
  skin: CanvasImageSource;        // texture de peau (carrée)
  size: number;                   // taille de la texture de sortie (ex. 2048)
  frontal?: TextureSource;        // photo de face : transform (x, y) MH → px
  profile?: TextureSource;        // photo de profil : transform (z, y) MH → px, nez vers +u
  settings: BlendSettings;
  faceRegion?: number[];          // faces (quads) à projeter ; défaut : face_solid + lips_solid + eyelids_solid
}

export type CanvasFactory = (w: number, h: number) => HTMLCanvasElement | OffscreenCanvas;

export function defaultFaceRegion(mesh: BaseMesh): number[] {
  const l = mesh.meta.uvLayers;
  return [...new Set([...(l.face_solid ?? []), ...(l.lips_solid ?? []), ...(l.eyelids_solid ?? [])])].sort((a, b) => a - b);
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function ctxOf(c: HTMLCanvasElement | OffscreenCanvas): Ctx {
  const ctx = c.getContext('2d') as Ctx | null;
  if (!ctx) throw new Error('Canvas 2D indisponible');
  return ctx;
}

/** Matrice affine qui envoie le triangle (s0,s1,s2) sur (d0,d1,d2). */
function affineFromTriangles(s: number[], d: number[]): [number, number, number, number, number, number] | null {
  const [x0, y0, x1, y1, x2, y2] = s;
  const det = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(det) < 1e-9) return null;
  const [u0, v0, u1, v1, u2, v2] = d;
  const a = ((u1 - u0) * (y2 - y0) - (u2 - u0) * (y1 - y0)) / det;
  const c = ((u2 - u0) * (x1 - x0) - (u1 - u0) * (x2 - x0)) / det;
  const b = ((v1 - v0) * (y2 - y0) - (v2 - v0) * (y1 - y0)) / det;
  const dd = ((v2 - v0) * (x1 - x0) - (v1 - v0) * (x2 - x0)) / det;
  return [a, b, c, dd, u0 - a * x0 - c * y0, v0 - b * x0 - dd * y0];
}

interface Tri { uv: number[]; verts: number[] } // uv en pixels de texture (6), sommets de base (3)

function regionTriangles(mesh: BaseMesh, faces: number[], size: number): Tri[] {
  const out: Tri[] = [];
  for (const f of faces) {
    const q = [0, 1, 2, 3].map((k) => ({ v: mesh.quads[f * 4 + k], u: mesh.quadUv[f * 8 + k * 2] * size, w: (1 - mesh.quadUv[f * 8 + k * 2 + 1]) * size }));
    for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]]) out.push({ uv: [q[a].u, q[a].w, q[b].u, q[b].w, q[c].u, q[c].w], verts: [q[a].v, q[b].v, q[c].v] });
  }
  return out;
}

/** Dessine la projection d'une photo sur les triangles (pondération par orientation) dans ctx (espace texture). */
function drawProjection(ctx: Ctx, tris: Tri[], src: TextureSource, positions: Float32Array, normals: Float32Array, axis: 'frontal' | 'profile'): void {
  const img = src.image;
  for (const t of tris) {
    let nx = 0; let nz = 0;
    for (const v of t.verts) { nx += normals[v * 3]; nz += normals[v * 3 + 2]; }
    const weight = axis === 'frontal' ? Math.max(0, nz / 3) : Math.max(0, Math.abs(nx) / 3);
    if (weight < 0.05) continue;
    const photo: number[] = [];
    for (const v of t.verts) {
      const x = positions[v * 3]; const y = positions[v * 3 + 1]; const z = positions[v * 3 + 2];
      let [u, w] = applySimilarity(src.transform, axis === 'frontal' ? x : z, -y); // plan image : y vers le bas
      if (axis === 'profile' && x * (src.visibleSide ?? 1) < 0) u = src.width - u; // côté opposé : photo en miroir
      photo.push(u, w);
    }
    const m = affineFromTriangles(photo, t.uv);
    if (!m) continue;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(t.uv[0], t.uv[1]); ctx.lineTo(t.uv[2], t.uv[3]); ctx.lineTo(t.uv[4], t.uv[5]); ctx.closePath();
    ctx.clip();
    ctx.globalAlpha = Math.min(1, weight * 1.4);
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  }
}

/** Couleur moyenne (RGB 0..255) des pixels opaques d'une zone. */
function meanColor(ctx: Ctx, x: number, y: number, w: number, h: number): [number, number, number] | null {
  const d = ctx.getImageData(x, y, w, h).data;
  let r = 0; let g = 0; let b = 0; let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
  return n > 50 ? [r / n, g / n, b / n] : null;
}

export interface ProjectResult { canvas: HTMLCanvasElement | OffscreenCanvas; coverage: number; colorGain: [number, number, number] }

/** Produit la texture de peau avec le visage projeté. */
export function projectFaceTexture(input: ProjectInput, makeCanvas: CanvasFactory): ProjectResult {
  const { mesh, positions, normals, size, settings } = input;
  const faces = input.faceRegion ?? defaultFaceRegion(mesh);
  const tris = regionTriangles(mesh, faces, size);
  // 1. projection brute (profil d'abord, face par-dessus)
  const proj = makeCanvas(size, size);
  const pc = ctxOf(proj);
  if (input.profile) drawProjection(pc, tris, input.profile, positions, normals, 'profile');
  if (input.frontal) drawProjection(pc, tris, input.frontal, positions, normals, 'frontal');
  // 2. zone couverte et masque adouci
  const bbox = { x0: size, y0: size, x1: 0, y1: 0 };
  for (const t of tris) for (let k = 0; k < 6; k += 2) { bbox.x0 = Math.min(bbox.x0, t.uv[k]); bbox.x1 = Math.max(bbox.x1, t.uv[k]); bbox.y0 = Math.min(bbox.y0, t.uv[k + 1]); bbox.y1 = Math.max(bbox.y1, t.uv[k + 1]); }
  const mask = makeCanvas(size, size);
  const mc = ctxOf(mask);
  mc.fillStyle = '#fff';
  for (const t of tris) { mc.beginPath(); mc.moveTo(t.uv[0], t.uv[1]); mc.lineTo(t.uv[2], t.uv[3]); mc.lineTo(t.uv[4], t.uv[5]); mc.closePath(); mc.fill(); }
  // érosion + flou : on dessine le masque en noir sur ses bords puis on floute
  const soft = makeCanvas(size, size);
  const sc = ctxOf(soft);
  const feather = Math.max(0, settings.feather);
  if (feather > 0) {
    sc.filter = `blur(${feather / 2}px)`;
    sc.drawImage(mask, 0, 0);
    sc.filter = 'none';
    // seuillage doux : garde le centre plein, bord dégradé
    const d = sc.getImageData(0, 0, size, size);
    for (let i = 0; i < d.data.length; i += 4) {
      const a = Math.min(1, Math.max(0, (d.data[i] / 255 - 0.5) * 2 + 0.5));
      d.data[i] = 255; d.data[i + 1] = 255; d.data[i + 2] = 255; d.data[i + 3] = Math.round(a * 255);
    }
    sc.putImageData(d, 0, 0);
  } else sc.drawImage(mask, 0, 0);
  // 3. égalisation de couleur et réglages
  const out = makeCanvas(size, size);
  const oc = ctxOf(out);
  oc.drawImage(input.skin, 0, 0, size, size);
  let gain: [number, number, number] = [1, 1, 1];
  const cw = Math.round((bbox.x1 - bbox.x0) * 0.3); const ch = Math.round((bbox.y1 - bbox.y0) * 0.3);
  const cx = Math.round((bbox.x0 + bbox.x1) / 2 - cw / 2); const cy = Math.round((bbox.y0 + bbox.y1) / 2 - ch / 2);
  const photoMean = meanColor(pc, cx, cy, cw, ch);
  const skinMean = meanColor(oc, cx, cy, cw, ch);
  if (settings.matchColor && photoMean && skinMean) gain = [0, 1, 2].map((k) => Math.min(2.5, Math.max(0.4, skinMean[k] / Math.max(1, photoMean[k])))) as [number, number, number];
  const bright = 1 + settings.brightness * 0.6;
  gain = [gain[0] * bright * (1 + settings.warmth * 0.15), gain[1] * bright, gain[2] * bright * (1 - settings.warmth * 0.15)];
  const adjusted = makeCanvas(size, size);
  const ac = ctxOf(adjusted);
  ac.drawImage(proj, 0, 0);
  const pd = ac.getImageData(0, 0, size, size);
  let covered = 0;
  for (let i = 0; i < pd.data.length; i += 4) {
    if (pd.data[i + 3] === 0) continue;
    covered++;
    pd.data[i] = Math.min(255, pd.data[i] * gain[0]); pd.data[i + 1] = Math.min(255, pd.data[i + 1] * gain[1]); pd.data[i + 2] = Math.min(255, pd.data[i + 2] * gain[2]);
  }
  ac.putImageData(pd, 0, 0);
  // 4. composition : projection × masque adouci, puis sur la peau
  ac.globalCompositeOperation = 'destination-in';
  ac.drawImage(soft, 0, 0);
  ac.globalCompositeOperation = 'source-over';
  oc.globalAlpha = Math.min(1, Math.max(0, settings.opacity));
  oc.drawImage(adjusted, 0, 0);
  oc.globalAlpha = 1;
  return { canvas: out, coverage: covered / (size * size), colorGain: gain };
}
