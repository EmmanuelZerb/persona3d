// Emplacement photo : image, repères déplaçables à la souris, projection du modèle (avant/après), cadrage manuel.
import { LANDMARK_PATHS, LANDMARK_LABELS } from '@core/landmarks';

export type PhotoKind = 'frontal' | 'profile';
export interface PhotoState {
  image: HTMLImageElement | HTMLCanvasElement | null;
  width: number; height: number; name: string;
  points: Float64Array | null;        // repères (px image)
  auto: boolean[];                     // repère placé automatiquement (true) ou à la main
  modelPoints: Float64Array | null;   // projection des repères du modèle (px image), pour comparer
  silhouette: Float32Array | null;    // profil : silhouette détectée (x par ligne)
  noseDir: 1 | -1;
}

export interface PhotoSlotOptions {
  kind: PhotoKind;
  labels?: string[];                  // libellés (profil)
  onChange: () => void;               // repères modifiés
  onImage: () => void;                // image chargée / retirée
}

export class PhotoSlot {
  readonly state: PhotoState = { image: null, width: 0, height: 0, name: '', points: null, auto: [], modelPoints: null, silhouette: null, noseDir: -1 };
  showModel = true;
  private readonly ctx: CanvasRenderingContext2D;
  private drag: number | null = null;
  private hover: number | null = null;
  private boxMode: ((box: { x: number; y: number; w: number; h: number } | null) => void) | null = null;
  private boxStart: [number, number] | null = null;
  private boxCur: [number, number] | null = null;

  constructor(readonly canvas: HTMLCanvasElement, readonly slotEl: HTMLElement, readonly opts: PhotoSlotOptions) {
    this.ctx = canvas.getContext('2d')!;
    canvas.width = 420; canvas.height = 280;
    canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    canvas.addEventListener('pointermove', (e) => this.onMove(e));
    canvas.addEventListener('pointerup', (e) => this.onUp(e));
    canvas.addEventListener('pointerleave', () => { if (!this.drag) { this.hover = null; this.draw(); } });
    slotEl.addEventListener('dragover', (e) => { e.preventDefault(); slotEl.classList.add('drag'); });
    slotEl.addEventListener('dragleave', () => slotEl.classList.remove('drag'));
    slotEl.addEventListener('drop', (e) => {
      e.preventDefault(); slotEl.classList.remove('drag');
      const f = e.dataTransfer?.files?.[0];
      if (f && f.type.startsWith('image/')) void this.loadFile(f);
    });
    this.draw();
  }

  async loadFile(file: File): Promise<void> {
    const url = URL.createObjectURL(file);
    try { await this.loadUrl(url, file.name); } finally { URL.revokeObjectURL(url); }
  }

  async loadBuffer(data: ArrayBuffer, name: string): Promise<void> {
    const blob = new Blob([data]);
    const url = URL.createObjectURL(blob);
    try { await this.loadUrl(url, name); } finally { URL.revokeObjectURL(url); }
  }

  private async loadUrl(url: string, name: string): Promise<void> {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('Image illisible')); img.src = url; });
    // on travaille sur une copie ≤ 1600 px : assez pour la texture, rapide pour la détection
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    Object.assign(this.state, { image: c, width: c.width, height: c.height, name, points: null, auto: [], modelPoints: null, silhouette: null });
    this.slotEl.classList.add('loaded');
    this.fitCanvas();
    this.draw();
    this.opts.onImage();
  }

  clear(): void {
    Object.assign(this.state, { image: null, width: 0, height: 0, name: '', points: null, auto: [], modelPoints: null, silhouette: null });
    this.slotEl.classList.remove('loaded');
    this.canvas.width = 420; this.canvas.height = 280;
    this.draw();
    this.opts.onImage();
  }

  /** Image normalisée pour la texture : profil retourné pour que le nez pointe vers +x. */
  normalizedImage(): HTMLCanvasElement | null {
    const img = this.state.image;
    if (!img) return null;
    if (this.opts.kind === 'frontal' || this.state.noseDir > 0) return img as HTMLCanvasElement;
    const c = document.createElement('canvas'); c.width = this.state.width; c.height = this.state.height;
    const ctx = c.getContext('2d')!; ctx.translate(c.width, 0); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0);
    return c;
  }

  /** Repères dans le repère normalisé (profil : x retourné si le nez pointe à gauche). */
  normalizedPoints(): Float64Array | null {
    const p = this.state.points;
    if (!p) return null;
    if (this.opts.kind === 'frontal' || this.state.noseDir > 0) return p;
    const out = new Float64Array(p.length);
    for (let i = 0; i < p.length; i += 2) { out[i] = this.state.width - p[i]; out[i + 1] = p[i + 1]; }
    return out;
  }

  setPoints(points: Float64Array, auto: boolean[] | boolean): void {
    this.state.points = points;
    this.state.auto = Array.isArray(auto) ? auto : new Array(points.length / 2).fill(auto);
    this.draw(); this.opts.onChange();
  }

  setModelPoints(points: Float64Array | null): void { this.state.modelPoints = points; this.draw(); }

  /** Demande à l'utilisateur de tracer un cadre ; résout avec le cadre (px image) ou null. */
  askBox(): Promise<{ x: number; y: number; w: number; h: number } | null> {
    return new Promise((res) => { this.boxMode = res; this.canvas.style.cursor = 'crosshair'; this.draw(); });
  }

  private fitCanvas(): void {
    const w = 420; const h = Math.round((w * this.state.height) / Math.max(1, this.state.width));
    this.canvas.width = w; this.canvas.height = Math.max(120, Math.min(560, h));
  }

  private scale(): number { return this.state.width ? this.canvas.width / this.state.width : 1; }

  private toImage(e: PointerEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    const sx = this.canvas.width / r.width; const s = this.scale();
    return [((e.clientX - r.left) * sx) / s, ((e.clientY - r.top) * sx) / s];
  }

  private nearest(x: number, y: number): number | null {
    const p = this.state.points; if (!p) return null;
    let best = -1; let bd = Infinity;
    for (let i = 0; i < p.length / 2; i++) { const d = Math.hypot(p[i * 2] - x, p[i * 2 + 1] - y); if (d < bd) { bd = d; best = i; } }
    return bd * this.scale() < 10 ? best : null;
  }

  private onDown(e: PointerEvent): void {
    if (!this.state.image) return;
    const [x, y] = this.toImage(e);
    if (this.boxMode) { this.boxStart = [x, y]; this.boxCur = [x, y]; this.canvas.setPointerCapture(e.pointerId); return; }
    const i = this.nearest(x, y);
    if (i !== null) { this.drag = i; this.canvas.setPointerCapture(e.pointerId); }
  }

  private onMove(e: PointerEvent): void {
    if (!this.state.image) return;
    const [x, y] = this.toImage(e);
    if (this.boxMode && this.boxStart) { this.boxCur = [x, y]; this.draw(); return; }
    if (this.drag !== null && this.state.points) {
      this.state.points[this.drag * 2] = x; this.state.points[this.drag * 2 + 1] = y; this.state.auto[this.drag] = false;
      this.draw(); return;
    }
    const h = this.nearest(x, y);
    if (h !== this.hover) { this.hover = h; this.canvas.style.cursor = h !== null ? 'grab' : 'crosshair'; this.draw(); }
  }

  private onUp(e: PointerEvent): void {
    if (this.boxMode && this.boxStart && this.boxCur) {
      const [x0, y0] = this.boxStart; const [x1, y1] = this.boxCur;
      const box = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
      const cb = this.boxMode; this.boxMode = null; this.boxStart = null; this.boxCur = null;
      this.canvas.releasePointerCapture(e.pointerId);
      this.draw();
      cb(box.w > 10 && box.h > 10 ? box : null);
      return;
    }
    if (this.drag !== null) { this.drag = null; this.canvas.releasePointerCapture(e.pointerId); this.opts.onChange(); }
  }

  draw(): void {
    const { ctx, canvas } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const img = this.state.image;
    if (!img) return;
    const s = this.scale();
    ctx.drawImage(img, 0, 0, this.state.width * s, this.state.height * s);
    ctx.save(); ctx.scale(s, s);
    ctx.lineWidth = 1 / s;
    const sil = this.state.silhouette;
    if (sil && this.opts.kind === 'profile') {
      ctx.strokeStyle = 'rgba(90,169,230,0.6)'; ctx.beginPath(); let started = false;
      for (let y = 0; y < sil.length; y += 2) { const x = sil[y]; if (Number.isNaN(x)) { started = false; continue; } if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y); }
      ctx.stroke();
    }
    const mp = this.state.modelPoints;
    if (mp && this.showModel) {
      ctx.strokeStyle = 'rgba(90,169,230,0.9)'; ctx.fillStyle = 'rgba(90,169,230,0.9)';
      if (this.opts.kind === 'frontal') this.strokePaths(ctx, mp);
      for (let i = 0; i < mp.length / 2; i++) { ctx.beginPath(); ctx.arc(mp[i * 2], mp[i * 2 + 1], 2 / s, 0, Math.PI * 2); ctx.fill(); }
    }
    const p = this.state.points;
    if (p) {
      ctx.strokeStyle = 'rgba(224,162,48,0.8)';
      if (this.opts.kind === 'frontal') this.strokePaths(ctx, p);
      for (let i = 0; i < p.length / 2; i++) {
        const manual = !this.state.auto[i];
        ctx.beginPath(); ctx.arc(p[i * 2], p[i * 2 + 1], (i === this.hover || i === this.drag ? 5 : 3.2) / s, 0, Math.PI * 2);
        ctx.fillStyle = manual ? '#ffffff' : '#e0a230'; ctx.fill();
        ctx.strokeStyle = '#1b1b1d'; ctx.stroke();
      }
      if (this.hover !== null) {
        const label = this.opts.kind === 'frontal' ? (LANDMARK_LABELS[this.hover] ?? `repère ${this.hover}`) : (this.opts.labels?.[this.hover] ?? '');
        if (label) { ctx.font = `${12 / s}px -apple-system, sans-serif`; ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 3 / s; ctx.strokeText(label, p[this.hover * 2] + 8 / s, p[this.hover * 2 + 1] - 8 / s); ctx.fillText(label, p[this.hover * 2] + 8 / s, p[this.hover * 2 + 1] - 8 / s); }
      }
    }
    if (this.boxMode && this.boxStart && this.boxCur) {
      ctx.strokeStyle = '#e0a230'; ctx.lineWidth = 2 / s; ctx.setLineDash([6 / s, 4 / s]);
      ctx.strokeRect(this.boxStart[0], this.boxStart[1], this.boxCur[0] - this.boxStart[0], this.boxCur[1] - this.boxStart[1]);
      ctx.setLineDash([]);
    }
    ctx.restore();
    if (this.boxMode && !this.boxStart) {
      ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(0, 0, canvas.width, 26);
      ctx.fillStyle = '#e0a230'; ctx.font = '12px -apple-system, sans-serif'; ctx.fillText('Trace un rectangle autour du visage (front → menton)', 8, 17);
    }
  }

  private strokePaths(ctx: CanvasRenderingContext2D, p: Float64Array): void {
    for (const path of LANDMARK_PATHS) {
      ctx.beginPath();
      path.points.forEach((i, k) => { if (k === 0) ctx.moveTo(p[i * 2], p[i * 2 + 1]); else ctx.lineTo(p[i * 2], p[i * 2 + 1]); });
      if (path.closed) ctx.closePath();
      ctx.stroke();
    }
  }
}
