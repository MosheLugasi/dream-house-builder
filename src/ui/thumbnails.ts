import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { getFurniture, resolveColors } from '../catalog';

/**
 * Lazily renders small 3D previews of catalog items with one shared offscreen renderer.
 * Results are cached as data URLs; listeners are notified when a thumbnail becomes ready.
 *
 * Nothing here may block the page: the renderer is set up in idle time, one step per task, shaders are
 * compiled in parallel where the browser can (`compileAsync`) and the image is read back only once the
 * GPU has finished drawing it (a fence) – the first preview used to stall the page for over a second.
 */
const SIZE = 160;
const cache = new Map<string, string>();
const waiting = new Map<string, Set<(url: string) => void>>();
const queue: string[] = [];
let busy = false;
/** Previews of things that are not catalog items (balcony styles…): a builder and a view direction. */
const custom = new Map<string, { build: () => THREE.Object3D; dir?: [number, number, number] }>();
let ctx: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; slot: THREE.Group } | null | undefined;

/** resolves in a later task, when the page is idle (or after `timeout` ms at the latest) */
function idle(timeout = 400): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout });
    else setTimeout(resolve, 0);
  });
}

/** resolves once the GPU has executed every command issued so far (polled, never blocking the page) */
function gpuFinished(renderer: THREE.WebGLRenderer): Promise<void> {
  const gl = renderer.getContext();
  const sync = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
  if (!sync) return Promise.resolve();
  const gl2 = gl as WebGL2RenderingContext;
  gl2.flush();
  return new Promise((resolve) => {
    let tries = 0;
    const poll = () => {
      if (gl2.isContextLost() || gl2.getSyncParameter(sync, gl2.SYNC_STATUS) === gl2.SIGNALED || ++tries > 300) {
        gl2.deleteSync(sync);
        resolve();
      } else setTimeout(poll, 16);
    };
    setTimeout(poll, 16);
  });
}

async function init(): Promise<typeof ctx> {
  if (ctx !== undefined) return ctx;
  try {
    await idle();
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setSize(SIZE, SIZE);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    const scene = new THREE.Scene();
    await idle();
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    scene.environmentIntensity = 0.8;
    await gpuFinished(renderer);
    const key = new THREE.DirectionalLight('#ffffff', 2.2);
    key.position.set(3, 6, 4);
    scene.add(key);
    const slot = new THREE.Group();
    scene.add(slot);
    ctx = { renderer, scene, camera: new THREE.PerspectiveCamera(28, 1, 0.05, 100), slot };
  } catch {
    ctx = null;
  }
  return ctx;
}

/** Register a preview builder for a non-catalog id (its geometry is disposed after rendering). */
export function registerThumbnail(id: string, build: () => THREE.Object3D, dir?: [number, number, number]): void {
  if (!custom.has(id)) custom.set(id, { build, dir });
}

async function renderOne(id: string): Promise<string | null> {
  const c = await init();
  const extra = custom.get(id);
  // ('…|rev=…': one version of a design of the player's own)
  const [catalogId, body] = id.replace(/\|rev=\d+/, '').split('|paint=');
  const def = extra ? undefined : getFurniture(catalogId);
  if (!c || (!def && !extra)) return null;
  let obj: THREE.Object3D;
  try {
    obj = extra ? extra.build() : def!.build({ colors: resolveColors(def!, body ? { body } : undefined) });
  } catch {
    return null;
  }
  // a model that is still downloading (vehicles: `userData.ready`) – show it, not its stand-in
  const ready = obj.userData.ready as Promise<unknown> | undefined;
  if (ready) await Promise.race([ready, new Promise((r) => setTimeout(r, 8000))]);
  c.slot.clear();
  c.slot.add(obj);
  const box = new THREE.Box3().setFromObject(obj);
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2 || 0.5;
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(c.camera.fov / 2)) * 1.02;
  const dir = new THREE.Vector3(...(extra?.dir ?? [0.62, 0.52, 0.78])).normalize();
  c.camera.position.copy(center).addScaledVector(dir, dist);
  c.camera.lookAt(center);
  // vehicles (long ones reach the corners of the bounding sphere's view): fit the box itself, with a margin
  if (def?.vehicle) fitBox(c.camera, box, dir, 0.84);
  try {
    await c.renderer.compileAsync(c.scene, c.camera);
    c.renderer.render(c.scene, c.camera);
    await gpuFinished(c.renderer);
    return c.renderer.domElement.toDataURL('image/png');
  } catch {
    return null;
  } finally {
    c.slot.clear();
    if (extra) obj.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    if (obj.userData.craft)
      obj.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        if (!o.userData.sharedGeo) m.geometry.dispose();
        if ((m.material as THREE.Material).userData.instanceOwned) (m.material as THREE.Material).dispose();
      });
  }
}

/**
 * Point `camera` along -`dir` so that the corners of `box` fill `fill` of the view (centred on them):
 * the distance where every corner fits, then the view moved onto the middle of the projected corners.
 */
function fitBox(camera: THREE.PerspectiveCamera, box: THREE.Box3, dir: THREE.Vector3, fill: number): void {
  const f = dir.clone().negate();
  const r = new THREE.Vector3().crossVectors(f, camera.up).normalize();
  const u = new THREE.Vector3().crossVectors(r, f);
  const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * fill;
  const center = box.getCenter(new THREE.Vector3());
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
    pts.push(new THREE.Vector3(p.dot(r), p.dot(u), p.dot(f)));
  }
  let target = center.clone();
  let d = 0;
  for (let pass = 0; pass < 2; pass++) {
    d = 0;
    for (const p of pts) d = Math.max(d, Math.abs(p.x) / t - p.z, Math.abs(p.y) / t - p.z);
    // re-centre on the projected corners (then fit again around the new centre)
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const p of pts) {
      const k = 1 / (d + p.z);
      x0 = Math.min(x0, p.x * k);
      x1 = Math.max(x1, p.x * k);
      y0 = Math.min(y0, p.y * k);
      y1 = Math.max(y1, p.y * k);
    }
    const sx = ((x0 + x1) / 2) * d;
    const sy = ((y0 + y1) / 2) * d;
    target = target.addScaledVector(r, sx).addScaledVector(u, sy);
    for (const p of pts) {
      p.x -= sx;
      p.y -= sy;
    }
  }
  camera.position.copy(target).addScaledVector(dir, d);
  camera.lookAt(target);
}

function pump(): void {
  if (busy) return;
  const id = queue.shift();
  if (!id) return;
  busy = true;
  setTimeout(() => {
    void renderOne(id).then((url) => {
      busy = false;
      if (url) {
        cache.set(id, url);
        waiting.get(id)?.forEach((fn) => fn(url));
      }
      waiting.delete(id);
      pump();
    });
  }, 0);
}

export function getThumbnail(id: string): string | undefined {
  return cache.get(id);
}

export function requestThumbnail(id: string, onReady: (url: string) => void): () => void {
  const hit = cache.get(id);
  if (hit) {
    onReady(hit);
    return () => {};
  }
  let set = waiting.get(id);
  if (!set) {
    set = new Set();
    waiting.set(id, set);
    queue.push(id);
  }
  set.add(onReady);
  pump();
  return () => set!.delete(onReady);
}
