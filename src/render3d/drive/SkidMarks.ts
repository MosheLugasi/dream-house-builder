import * as THREE from 'three';
import type { GroundKind } from '../../physics/vehicleParams';

/**
 * Tyre marks: black rubber on the road, dark ruts in grass, dirt and sand. One pooled mesh (a ring
 * buffer of quads, one draw call): every sliding / spinning / locked wheel extends its own strip,
 * the oldest quads are reused, and marks fade out over half a minute. The marks multiply the colour of
 * the ground under them (unlit: as dark by day as at night, whatever the ground's own lighting).
 */

const MAX = 1200;
/** seconds a mark stays (it fades over the last part) */
const LIFE = 32;
const FADE_FROM = 0.45;
/** shortest / longest piece of a strip, m */
const MIN_STEP = 0.12;
const MAX_STEP = 2.2;

/** what a mark multiplies the ground's colour with (rgb) at full strength (a) */
const TINT: Record<GroundKind, [number, number, number, number]> = {
  ice: [0.65,0.77,0.85,0.16],
  asphalt: [0.12, 0.12, 0.12, 0.85],
  stone: [0.25, 0.25, 0.25, 0.6],
  tile: [0.3, 0.3, 0.3, 0.5],
  wood: [0.35, 0.3, 0.26, 0.45],
  carpet: [0.5, 0.5, 0.5, 0.3],
  metal: [0.25, 0.25, 0.25, 0.45],
  grass: [0.42, 0.36, 0.22, 0.8],
  dirt: [0.48, 0.38, 0.28, 0.72],
  sand: [0.66, 0.6, 0.5, 0.75],
  water: [1, 1, 1, 0],
};

interface Track {
  x: number;
  y: number;
  z: number;
  /** left / right edge where the strip goes on */
  lx: number;
  lz: number;
  rx: number;
  rz: number;
  alpha: number;
  /** last frame it was extended */
  frame: number;
}

export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private pos = new Float32Array(MAX * 4 * 3);
  private col = new Float32Array(MAX * 4 * 4);
  /** each quad's colour as laid down (the fade multiplies its alpha) */
  private alpha0 = new Float32Array(MAX * 4);
  private born = new Float32Array(MAX).fill(-1e9);
  private next = 0;
  private live = 0;
  private time = 0;
  private frame = 0;
  private fadeT = 0;
  private tracks = new Map<number, Track>();
  private geo = new THREE.BufferGeometry();

  constructor() {
    const idx = new Uint32Array(MAX * 6);
    for (let i = 0; i < MAX; i++) {
      const v = i * 4;
      idx.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], i * 6);
    }
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    // premultiplied multiply blending: ground × (1 − a·(1 − tint)), so a fading mark fades to nothing
    const mat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      vertexColors: true,
      transparent: true,
      premultipliedAlpha: true,
      blending: THREE.MultiplyBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    mat.name = 'skid-marks';
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.name = 'skid-marks';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.raycast = () => {};
    this.mesh.visible = false;
  }

  /** marks on the ground right now (diagnostics) */
  get count(): number {
    return this.live;
  }

  /**
   * Extend the strip of wheel `key` to a ground point. `strength` 0..1 (how hard it slides),
   * `width` of the tyre (m).
   */
  mark(key: number, x: number, y: number, z: number, width: number, strength: number, ground: GroundKind): void {
    const tint = TINT[ground];
    const t = this.tracks.get(key);
    const alpha = tint[3] * Math.min(1, strength);
    if (!t || this.frame - t.frame > 2 || alpha <= 0) {
      this.tracks.set(key, { x, y, z, lx: x, lz: z, rx: x, rz: z, alpha: 0, frame: this.frame });
      return;
    }
    const dx = x - t.x;
    const dz = z - t.z;
    const d = Math.hypot(dx, dz);
    t.frame = this.frame;
    if (d < MIN_STEP) return;
    const half = width / 2;
    const px = (-dz / d) * half;
    const pz = (dx / d) * half;
    if (d > MAX_STEP || t.alpha <= 0) {
      // (a jump: start a new strip here)
      Object.assign(t, { x, y, z, lx: x + px, lz: z + pz, rx: x - px, rz: z - pz, alpha, frame: this.frame });
      return;
    }
    const q = this.next;
    this.next = (this.next + 1) % MAX;
    if (this.born[q] < this.time - LIFE) this.live++;
    this.born[q] = this.time;
    const yy = Math.max(y, t.y) + 0.025;
    const p = this.pos;
    const v = q * 12;
    p[v] = t.lx;
    p[v + 1] = yy;
    p[v + 2] = t.lz;
    p[v + 3] = t.rx;
    p[v + 4] = yy;
    p[v + 5] = t.rz;
    p[v + 6] = x + px;
    p[v + 7] = yy;
    p[v + 8] = z + pz;
    p[v + 9] = x - px;
    p[v + 10] = yy;
    p[v + 11] = z - pz;
    const a = [t.alpha, t.alpha, alpha, alpha];
    for (let k = 0; k < 4; k++) {
      const c = (q * 4 + k) * 4;
      this.col[c] = tint[0];
      this.col[c + 1] = tint[1];
      this.col[c + 2] = tint[2];
      this.col[c + 3] = a[k];
      this.alpha0[q * 4 + k] = a[k];
    }
    Object.assign(t, { x, y, z, lx: x + px, lz: z + pz, rx: x - px, rz: z - pz, alpha });
    const pa = this.geo.getAttribute('position') as THREE.BufferAttribute;
    pa.addUpdateRange(v, 12);
    pa.needsUpdate = true;
    const ca = this.geo.getAttribute('color') as THREE.BufferAttribute;
    ca.addUpdateRange(q * 16, 16);
    ca.needsUpdate = true;
    this.mesh.visible = true;
  }

  update(dt: number): void {
    this.time += dt;
    this.frame++;
    this.fadeT -= dt;
    if (this.fadeT > 0 || !this.live) return;
    // fading: a few times a second is plenty
    this.fadeT = 0.25;
    let live = 0;
    const ca = this.geo.getAttribute('color') as THREE.BufferAttribute;
    for (let q = 0; q < MAX; q++) {
      const age = this.time - this.born[q];
      if (age > LIFE + 1) continue;
      const k = age > LIFE ? 0 : Math.min(1, (1 - age / LIFE) / (1 - FADE_FROM));
      if (age <= LIFE) live++;
      for (let j = 0; j < 4; j++) this.col[(q * 4 + j) * 4 + 3] = this.alpha0[q * 4 + j] * k;
    }
    this.live = live;
    ca.clearUpdateRanges();
    ca.needsUpdate = true;
    if (!live) this.mesh.visible = false;
  }

  /** wipe every mark (walk mode over) */
  clear(): void {
    this.born.fill(-1e9);
    this.col.fill(0);
    this.live = 0;
    this.tracks.clear();
    (this.geo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
