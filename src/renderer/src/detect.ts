// Détection des repères de face avec clmtrackr (modèle local contraint, MIT) sur une image fixe.
// clmtrackr est pensé pour la vidéo : on appelle track() en boucle sur un canvas jusqu'à convergence.
import clm from 'clmtrackr';

export interface DetectResult { points: Float64Array; converged: boolean; iterations: number; score: number }

interface Tracker {
  init(): void; reset(): void; start(el: HTMLCanvasElement, box?: number[]): void; stop(): void;
  track(el: HTMLCanvasElement, box?: number[]): boolean;
  getCurrentPosition(): number[][] | false;
  getConvergence(): number; getScore(): number;
}

let shared: Tracker | null = null;
/** Un seul traqueur partagé, sans WebGL : chaque contexte WebGL supplémentaire risquerait de faire perdre celui de la vue 3D. */
function makeTracker(): Tracker {
  if (shared) { shared.reset(); return shared; }
  const T = (clm as unknown as { tracker: new (p: Record<string, unknown>) => Tracker }).tracker;
  shared = new T({ useWebGL: false, searchWindow: 11, scoreThreshold: 0.2, stopOnConvergence: false, constantVelocity: false, faceDetection: { useWebWorkers: false, equalizeHistogram: true, workSize: 260 } });
  shared.init();
  return shared;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Détecte les 71 repères. `box` = [x, y, w, h] si l'utilisateur a cadré le visage à la main (sinon détection Haar interne).
 * L'image est réduite à ~800 px de large pour la vitesse ; les points sont renvoyés dans les pixels de l'image d'origine.
 */
export async function detectFrontalLandmarks(image: CanvasImageSource, width: number, height: number, box?: { x: number; y: number; w: number; h: number }, onProgress?: (i: number, conv: number) => void): Promise<DetectResult | null> {
  const scale = Math.min(1, 800 / width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const tracker = makeTracker();
  let notFound = false;
  const onNotFound = (): void => { notFound = true; };
  document.addEventListener('clmtrackrNotFound', onNotFound);
  try {
    const b = box ? [box.x * scale, box.y * scale, box.w * scale, box.h * scale] : undefined;
    // clmtrackr n'initialise son détecteur que dans start() : on démarre puis on coupe aussitôt sa boucle d'animation
    tracker.start(canvas, b);
    tracker.stop();
    // 1. position initiale (détection asynchrone dans clmtrackr)
    let pos: number[][] | false = false;
    for (let i = 0; i < 100 && !pos && !notFound; i++) {
      tracker.track(canvas, b);
      pos = tracker.getCurrentPosition();
      if (!pos) await sleep(30);
    }
    if (!pos) return null;
    // 2. itérations jusqu'à convergence
    let it = 0; let conv = Infinity;
    for (it = 0; it < 80; it++) {
      tracker.track(canvas);
      conv = tracker.getConvergence();
      onProgress?.(it, conv);
      if (it > 6 && conv < 0.25) break;
      if (it % 10 === 9) await sleep(0);
    }
    const p = tracker.getCurrentPosition();
    if (!p) return null;
    const out = new Float64Array(p.length * 2);
    p.forEach(([x, y], i) => { out[i * 2] = x / scale; out[i * 2 + 1] = y / scale; });
    return { points: out, converged: conv < 0.25, iterations: it, score: tracker.getScore() };
  } finally {
    document.removeEventListener('clmtrackrNotFound', onNotFound);
  }
}
