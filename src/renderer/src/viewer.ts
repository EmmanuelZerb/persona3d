// Vue 3D Three.js : corps morphé, yeux/sourcils/cils, lumière neutre, orbite à la souris, résolution adaptative.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { BaseMesh, computeVertexNormals, gatherPositions, type RenderMesh } from '@core/basemesh';
import type { ProxyMesh } from '@core/proxy';

const MH_SCALE = 0.1; // dm → m

export interface ProxyView { id: string; proxy: ProxyMesh; mesh: THREE.Mesh; positions: Float32Array; normals: Float32Array }

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  readonly root = new THREE.Group();
  readonly bodyMaterial: THREE.MeshStandardMaterial;
  readonly body: THREE.Mesh;
  readonly renderMesh: RenderMesh;
  readonly bodyFaces: [number, number][];
  readonly landmarkPoints: THREE.Points;
  readonly proxies = new Map<string, ProxyView>();
  private readonly bodyPositions: Float32Array;
  private readonly normals: Float32Array;
  private readonly renderNormals: Float32Array;
  private groundY = 0;
  private frames = 0; private lastFps = performance.now(); fps = 0;
  autoTurn = false;
  private followHead = false;             // cadrage « Visage » : la caméra suit la tête quand le corps change
  private lastHead: [number, number, number] | null = null;
  private pixelRatio = Math.min(2, window.devicePixelRatio);
  private slowFrames = 0;

  constructor(readonly canvas: HTMLCanvasElement, readonly mesh: BaseMesh) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true }); // tampon conservé : captures d'écran fiables
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.scene.background = new THREE.Color(0x1b1b1d);
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
    this.camera.position.set(0, 1.0, 4.2);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, 0.95, 0);
    this.controls.enableDamping = true; this.controls.dampingFactor = 0.12;
    this.controls.minDistance = 0.15; this.controls.maxDistance = 12;
    this.scene.add(this.root);

    // lumière : hémisphère douce + clé + contre-jour, pas d'environnement HDR (tout est local)
    this.scene.add(new THREE.HemisphereLight(0xdfe6ef, 0x2a2622, 1.1));
    const key = new THREE.DirectionalLight(0xfff2e0, 2.2); key.position.set(1.5, 3, 2.5); this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xcfe0ff, 0.8); fill.position.set(-2.5, 1.5, 1.5); this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.9); rim.position.set(0, 2.5, -3); this.scene.add(rim);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(1.4, 48), new THREE.MeshStandardMaterial({ color: 0x242428, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.001; this.scene.add(ground);
    const grid = new THREE.GridHelper(3, 12, 0x3a3a40, 0x2c2c31); grid.position.y = 0; this.scene.add(grid);

    this.bodyFaces = [mesh.groupFaces('body')];
    this.renderMesh = mesh.buildRenderMesh(this.bodyFaces);
    this.bodyPositions = new Float32Array(this.renderMesh.vertexCount * 3);
    this.normals = new Float32Array(mesh.vertexCount * 3);
    this.renderNormals = new Float32Array(this.renderMesh.vertexCount * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.bodyPositions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(this.renderNormals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(this.renderMesh.uv, 2));
    geo.setIndex(new THREE.BufferAttribute(this.renderMesh.triangles, 1));
    this.bodyMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0 });
    this.body = new THREE.Mesh(geo, this.bodyMaterial);
    this.body.frustumCulled = false;
    this.root.add(this.body);

    const lmGeo = new THREE.BufferGeometry();
    lmGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(71 * 3), 3));
    this.landmarkPoints = new THREE.Points(lmGeo, new THREE.PointsMaterial({ color: 0xe0a230, size: 0.006, sizeAttenuation: true, depthTest: false }));
    this.landmarkPoints.visible = false; this.landmarkPoints.renderOrder = 10;
    this.root.add(this.landmarkPoints);

    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); console.error('Contexte WebGL perdu'); });
    canvas.addEventListener('webglcontextrestored', () => { this.renderer.resetState(); });
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement as HTMLElement);
    this.resize();
    this.renderer.setAnimationLoop(() => this.tick());
  }

  resize(): void {
    const el = this.canvas.parentElement as HTMLElement;
    const w = el.clientWidth || 1; const h = el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  setSkinTexture(image: CanvasImageSource | null): void {
    if (this.bodyMaterial.map) this.bodyMaterial.map.dispose();
    if (image) {
      const tex = new THREE.Texture(image as HTMLImageElement);
      tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = true; tex.anisotropy = 8; tex.needsUpdate = true;
      this.bodyMaterial.map = tex;
    } else this.bodyMaterial.map = null;
    this.bodyMaterial.needsUpdate = true;
  }

  /** Met à jour le corps et les proxys à partir des positions morphées (repère MH). */
  update(positions: Float32Array): void {
    const [, gy] = this.mesh.jointCubeCenter('joint-ground', positions);
    this.groundY = gy;
    const [hx, hy, hz] = this.mesh.jointCubeCenter('joint-head', positions);
    const head: [number, number, number] = [hx * MH_SCALE, (hy - gy) * MH_SCALE, hz * MH_SCALE];
    if (this.followHead && this.lastHead) {
      const d = new THREE.Vector3(head[0] - this.lastHead[0], head[1] - this.lastHead[1], head[2] - this.lastHead[2]);
      this.controls.target.add(d); this.camera.position.add(d);
    }
    this.lastHead = head;
    this.root.position.set(0, -gy * MH_SCALE, 0);
    this.root.scale.setScalar(MH_SCALE);
    gatherPositions(this.renderMesh, positions, this.bodyPositions);
    computeVertexNormals(positions, this.mesh.vertexCount, this.mesh.quads, this.bodyFaces, this.normals);
    const bi = this.renderMesh.baseIndex;
    for (let i = 0; i < this.renderMesh.vertexCount; i++) { const v = bi[i]; this.renderNormals[i * 3] = this.normals[v * 3]; this.renderNormals[i * 3 + 1] = this.normals[v * 3 + 1]; this.renderNormals[i * 3 + 2] = this.normals[v * 3 + 2]; }
    (this.body.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.body.geometry.getAttribute('normal') as THREE.BufferAttribute).needsUpdate = true;
    this.body.geometry.computeBoundingSphere();
    for (const pv of this.proxies.values()) this.updateProxy(pv, positions);
    const lm = this.landmarkPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const tmp = new Float32Array(3);
    this.mesh.meta.landmarks.frontal.forEach((l, i) => { BaseMesh.landmarkPosition(l, positions, tmp); lm.setXYZ(i, tmp[0], tmp[1] + 0.0, tmp[2] + 0.01); });
    lm.needsUpdate = true;
  }

  get normalsPerVertex(): Float32Array { return this.normals; }
  get ground(): number { return this.groundY; }

  addProxy(id: string, proxy: ProxyMesh, texture: HTMLImageElement | null, opts: { alpha: boolean; doubleSide: boolean; color?: number }): ProxyView {
    this.removeProxy(id);
    const n = proxy.triangles.length; // non indexé : un sommet par coin
    const positions = new Float32Array(n * 3);
    const normals = new Float32Array(n * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(proxy.triUv, 2));
    const mat = new THREE.MeshStandardMaterial({ color: opts.color ?? 0xffffff, roughness: 0.4, metalness: 0, transparent: opts.alpha, alphaTest: opts.alpha ? 0.2 : 0, side: opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide, depthWrite: !opts.alpha });
    if (texture) { const tex = new THREE.Texture(texture); tex.colorSpace = THREE.SRGBColorSpace; tex.needsUpdate = true; mat.map = tex; }
    const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = opts.alpha ? 2 : 1;
    this.root.add(mesh);
    const pv: ProxyView = { id, proxy, mesh, positions, normals };
    this.proxies.set(id, pv);
    return pv;
  }

  removeProxy(id: string): void {
    const pv = this.proxies.get(id);
    if (!pv) return;
    this.root.remove(pv.mesh); pv.mesh.geometry.dispose(); (pv.mesh.material as THREE.Material).dispose();
    this.proxies.delete(id);
  }

  private updateProxy(pv: ProxyView, body: Float32Array): void {
    const fitted = pv.proxy.fit(body);
    const tri = pv.proxy.triangles;
    const p = pv.positions; const nrm = pv.normals;
    // normales lissées par sommet du proxy
    const vn = new Float32Array(pv.proxy.vertexCount * 3);
    for (let t = 0; t < tri.length; t += 3) {
      const a = tri[t]; const b = tri[t + 1]; const c = tri[t + 2];
      const ax = fitted[a * 3]; const ay = fitted[a * 3 + 1]; const az = fitted[a * 3 + 2];
      const ux = fitted[b * 3] - ax; const uy = fitted[b * 3 + 1] - ay; const uz = fitted[b * 3 + 2] - az;
      const vx = fitted[c * 3] - ax; const vy = fitted[c * 3 + 1] - ay; const vz = fitted[c * 3 + 2] - az;
      const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz; const nz = ux * vy - uy * vx;
      for (const v of [a, b, c]) { vn[v * 3] += nx; vn[v * 3 + 1] += ny; vn[v * 3 + 2] += nz; }
    }
    for (let t = 0; t < tri.length; t++) {
      const v = tri[t];
      p[t * 3] = fitted[v * 3]; p[t * 3 + 1] = fitted[v * 3 + 1]; p[t * 3 + 2] = fitted[v * 3 + 2];
      const l = Math.hypot(vn[v * 3], vn[v * 3 + 1], vn[v * 3 + 2]) || 1;
      nrm[t * 3] = vn[v * 3] / l; nrm[t * 3 + 1] = vn[v * 3 + 1] / l; nrm[t * 3 + 2] = vn[v * 3 + 2] / l;
    }
    (pv.mesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (pv.mesh.geometry.getAttribute('normal') as THREE.BufferAttribute).needsUpdate = true;
  }

  /** Cadre la caméra sur le corps entier ou le visage. */
  frame(what: 'body' | 'face', positions: Float32Array): void {
    this.followHead = what === 'face';
    if (what === 'body') {
      this.controls.target.set(0, 0.95, 0); this.camera.position.set(0, 1.0, 4.2);
    } else {
      const [x, y, z] = this.mesh.jointCubeCenter('joint-head', positions);
      const ty = (y - this.groundY) * MH_SCALE + 0.03;
      this.controls.target.set(x * MH_SCALE, ty, z * MH_SCALE);
      this.camera.position.set(0, ty, z * MH_SCALE + 0.75);
    }
    this.controls.update();
  }

  private tick(): void {
    const t0 = performance.now();
    if (this.autoTurn) this.root.rotation.y += 0.004;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.frames++;
    const now = performance.now();
    if (now - this.lastFps > 1000) { this.fps = this.frames; this.frames = 0; this.lastFps = now; }
    // résolution adaptative : si le rendu dépasse 14 ms plusieurs fois de suite, on baisse le ratio de pixels
    const dt = now - t0;
    if (dt > 14) { if (++this.slowFrames > 20 && this.pixelRatio > 1) { this.pixelRatio = Math.max(1, this.pixelRatio - 0.25); this.renderer.setPixelRatio(this.pixelRatio); this.slowFrames = 0; } }
    else if (dt < 6 && this.pixelRatio < Math.min(2, window.devicePixelRatio)) { if (--this.slowFrames < -120) { this.pixelRatio = Math.min(2, this.pixelRatio + 0.25); this.renderer.setPixelRatio(this.pixelRatio); this.slowFrames = 0; } }
  }

  /** Capture de la vue courante (PNG, data URL). */
  snapshot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.canvas.toDataURL('image/png');
  }
}
