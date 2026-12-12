import { ShellSkin } from './ShellSkin';
import type { VehicleSoftBody } from '../../physics/softBody';
import * as THREE from 'three';
import type { WheelPart } from '../../catalog/types';
import { VM } from '../../catalog/items/_vehicleParts';
import { brokenLamps, dentFalloff, type BumperState, type DamageDims, type Dent, type LampSlot } from '../../physics/damage';

/**
 * What damage looks like on one vehicle (walk-mode play state): dents pressed into the body, scuffed
 * paint, smashed lamps, a bumper hanging down or lying on the road. `physics/damage.ts` decides what
 * breaks; this class shows it.
 *
 * The meshes of a vehicle share their geometry with every other vehicle of that model, so the first
 * dent gives this vehicle its own copy of the touched meshes' positions and normals (float, also for
 * the quantized GLB models); a repair (or the end of walk mode) puts the shared geometry back.
 * Materials are never swapped (a new material would make the car wait for its shaders, see
 * `ShaderWarmup`): the dents tilt the normals (creases catch the light), the scuffs are a thin overlay
 * with per-vertex colour and alpha, the lamps are dimmed through the vehicle's own lamp materials –
 * or the vehicle's lights contract (`userData.vehicleLights`) when the model offers one.
 *
 * Parts come from `userData.vehiclePart` tags when the model has them, else from simple rules (lamp
 * materials, glass, the lower front / rear band as the bumpers, everything else body).
 */

export type VehiclePart = 'body' | 'glass' | 'wheel' | 'light-front' | 'light-rear' | 'bumper-front' | 'bumper-rear' | 'hood' | 'door' | 'interior' | 'trim';

/** how far a panel can be pushed in, relative to the vehicle's width */
const MAX_PUSH = 0.13;
/** a dent takes this long to press in, s */
const PRESS_TIME = 0.12;
/** the repair takes this long, s */
const REPAIR_TIME = 0.9;
/** depth of the bumper band (share of the length) and its height (share of the height) */
const BUMPER_DEPTH = 0.075;
const BUMPER_TOP = 0.4;

interface Panel {
  mesh: THREE.Mesh;
  part: VehiclePart;
  /** the shared geometry (put back by a repair) */
  shared: THREE.BufferGeometry;
  geo: THREE.BufferGeometry;
  pos: THREE.BufferAttribute;
  nrm: THREE.BufferAttribute | null;
  /** positions / normals as built (geometry space) */
  base: Float32Array;
  baseN: Float32Array | null;
  /** positions / unit normals as built, vehicle space */
  local: Float32Array;
  localN: Float32Array | null;
  /** displacement (vehicle space) and normal tilt */
  disp: Float32Array;
  bend: Float32Array | null;
  /** vehicle → geometry: displacements and normals */
  toGeo: THREE.Matrix3;
  toGeoN: THREE.Matrix3;
  /** scuff overlay (opaque body panels only) */
  scuff: THREE.Mesh | null;
  scuffCol: THREE.BufferAttribute | null;
  dirty: boolean;
  touched: Uint8Array;
  /** vertex range touched since the last upload */
  lo: number;
  hi: number;
}

/** one dent being pressed in: per panel, the touched vertices and their full push / tilt */
interface Pressing {
  t: number;
  done: number;
  parts: Array<{ panel: Panel; idx: Uint32Array; push: Float32Array; tilt: Float32Array }>;
}

interface Debris {
  obj: THREE.Object3D;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  rest: boolean;
  ground: number;
}

const tmpV = new THREE.Vector3();
const tmpN = new THREE.Vector3();
const tmpM = new THREE.Matrix4();
const tmpInv = new THREE.Matrix4();
const tmpBox = new THREE.Box3();

let scuffMat: THREE.MeshStandardMaterial | null = null;
/** the scuff overlay: grime and scratches as vertex colour + alpha over the paint */
function scuffMaterial(): THREE.MeshStandardMaterial {
  if (!scuffMat) {
    scuffMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      roughness: 0.92,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -4,
    });
    scuffMat.name = 'vehicle|scuff';
  }
  return scuffMat;
}

/** stable pseudo-random 0..1 for a point (split vertices at one spot get the same value: no seams) */
function hash3(x: number, y: number, z: number, seed: number): number {
  const s = Math.sin(Math.round(x * 400) * 12.9898 + Math.round(y * 400) * 78.233 + Math.round(z * 400) * 37.719 + seed * 4.123) * 43758.5453;
  return s - Math.floor(s);
}

/** Tagged part of a mesh, or a guess from its material. */
function partOf(mesh: THREE.Mesh): VehiclePart {
  const tag = mesh.userData.vehiclePart as VehiclePart | undefined;
  if (tag) return tag;
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const name = (mat?.name ?? '').toLowerCase();
  if (name.endsWith('headunit')) return 'light-front';
  if (name.endsWith('tailunit')) return 'light-rear';
  if (name.includes('glass') || (mat?.transparent && mat.opacity < 0.95)) return 'glass';
  if (name.includes('cabin') || name.includes('interior') || name.includes('seat')) return 'interior';
  return 'body';
}

/** float copy of an attribute (quantized / interleaved ones included) */
function floats(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  const out = new Float32Array(a.count * 3);
  for (let i = 0; i < a.count; i++) {
    out[i * 3] = a.getX(i);
    out[i * 3 + 1] = a.getY(i);
    out[i * 3 + 2] = a.getZ(i);
  }
  return out;
}

export class VehicleDamageView {
  /** the vehicle's built object (holder.userData.body) */
  readonly body: THREE.Object3D;
  /** size of the body (vehicle space) and the centre of its footprint */
  readonly dims: DamageDims;
  readonly cx: number;
  readonly cz: number;
  readonly bottom: number;
  private skin: ShellSkin | null = null;
  private panels: Panel[] | null = null;
  private pending: Panel[] = [];
  private prepared = 0;
  private meshes: Array<{ mesh: THREE.Mesh; part: VehiclePart }> = [];
  private pressing: Pressing[] = [];
  private debris: Debris[] = [];
  private missingMirrors = new Set<number>();
  /** lamp materials of this vehicle only (dimmed when smashed) with their colours as built */
  private lampMats: Array<{ mat: THREE.MeshStandardMaterial; front: boolean; color: THREE.Color; emissive: THREE.Color }> = [];
  /** where the lamps are (vehicle space): FL, FR, RL, RR */
  readonly lampAt: THREE.Vector3[];
  /** bumper sag applied so far, per end */
  private sagShown = { front: 0, rear: 0 };
  private bumperGone = { front: false, rear: false };
  private repairT = -1;
  /** the model tags its bumpers */
  private tagged = { front: false, rear: false };
  /** meshes hidden here (a tagged bumper that fell off) */
  private hidden: THREE.Object3D[] = [];
  private readonly lightsApi: { set(s: { brake: boolean; reverse: boolean; headlights: boolean; broken?: { front: number; rear: number } }): void } | null;

  constructor(
    readonly holder: THREE.Object3D,
    /** debris that falls off goes here (world space) */
    private readonly scene: THREE.Object3D,
    private readonly groundAt: (x: number, z: number) => number,
  ) {
    this.body = (holder.userData.body as THREE.Object3D | undefined) ?? (holder.userData.wheels ? holder : holder.children[0] ?? holder);
    this.lightsApi = (this.body.userData.vehicleLights ?? holder.userData.vehicleLights ?? null) as VehicleDamageView['lightsApi'];
    // the meshes of the body, without the wheels (they turn) and the far level of detail
    const skip = new Set<THREE.Object3D>();
    for (const w of (this.body.userData.wheels ?? holder.userData.wheels ?? []) as WheelPart[]) {
      skip.add(w.spin);
      if (w.steer) skip.add(w.steer);
    }
    const visit = (o: THREE.Object3D) => {
      if (skip.has(o) || o.name === 'character' || o.name === 'contact') return;
      if ((o as THREE.LOD).isLOD) {
        const first = (o as THREE.LOD).levels[0]?.object;
        if (first) visit(first);
        return;
      }
      const m = o as THREE.Mesh;
      if (m.isMesh && !(m as THREE.InstancedMesh).isInstancedMesh && m.geometry?.getAttribute('position')) {
        const part = partOf(m);
        if (part !== 'wheel') this.meshes.push({ mesh: m, part });
      }
      for (const c of o.children) visit(c);
    };
    visit(this.body);
    this.tagged.front = this.meshes.some((m) => m.part === 'bumper-front');
    this.tagged.rear = this.meshes.some((m) => m.part === 'bumper-rear');
    // size of the body in vehicle space
    holder.updateWorldMatrix(true, true);
    tmpInv.copy(holder.matrixWorld).invert();
    const box = new THREE.Box3();
    for (const { mesh, part } of this.meshes) {
      if (part === 'interior') continue;
      const g = mesh.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      tmpBox.copy(g.boundingBox!).applyMatrix4(tmpM.multiplyMatrices(tmpInv, mesh.matrixWorld));
      box.union(tmpBox);
    }
    if (box.isEmpty()) box.set(new THREE.Vector3(-0.9, 0, -2), new THREE.Vector3(0.9, 1.5, 2));
    this.dims = { w: box.max.x - box.min.x, d: box.max.z - box.min.z, h: box.max.y - Math.max(0, box.min.y) };
    this.cx = (box.max.x + box.min.x) / 2;
    this.cz = (box.max.z + box.min.z) / 2;
    this.bottom = Math.max(0, box.min.y);
    // lamps: the centres of the lamp meshes per corner (or a guess)
    const hw = this.dims.w / 2;
    const hd = this.dims.d / 2;
    const guessY = this.bottom + this.dims.h * 0.42;
    this.lampAt = [
      new THREE.Vector3(this.cx + hw * 0.72, guessY, this.cz + hd),
      new THREE.Vector3(this.cx - hw * 0.72, guessY, this.cz + hd),
      new THREE.Vector3(this.cx + hw * 0.72, guessY, this.cz - hd),
      new THREE.Vector3(this.cx - hw * 0.72, guessY, this.cz - hd),
    ];
    const sharedHead = VM.headUnit();
    const sharedTail = VM.tailUnit();
    const seenMats = new Set<THREE.Material>();
    for (const { mesh, part } of this.meshes) {
      if (part !== 'light-front' && part !== 'light-rear') continue;
      const front = part === 'light-front';
      const g = mesh.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      tmpBox.copy(g.boundingBox!).applyMatrix4(tmpM.multiplyMatrices(tmpInv, mesh.matrixWorld));
      const c = tmpBox.getCenter(tmpV);
      // a mesh may hold both lamps of an end (merged): put each corner at its side of it
      const half = (tmpBox.max.x - tmpBox.min.x) / 2;
      for (const side of [0, 1]) {
        const slot = (front ? 0 : 2) + side;
        const x = half > hw * 0.4 ? (side === 0 ? tmpBox.max.x - half * 0.35 : tmpBox.min.x + half * 0.35) : c.x;
        if ((side === 0 && x >= this.cx) || (side === 1 && x <= this.cx)) this.lampAt[slot].set(x, c.y, c.z);
      }
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        const sm = m as THREE.MeshStandardMaterial;
        // only materials owned by this vehicle (a shared one would dim every car of the model)
        if (!sm.emissive || seenMats.has(sm) || sm === sharedHead || sm === sharedTail) continue;
        seenMats.add(sm);
        this.lampMats.push({ mat: sm, front, color: sm.color.clone(), emissive: sm.emissive.clone() });
      }
    }
  }

  /** the vehicle's own lights contract, if its model has one */
  get lights(): VehicleDamageView['lightsApi'] {
    return this.lightsApi;
  }

  get busy(): boolean {
    return !!this.skin?.shell.active || this.pressing.length > 0 || this.repairT >= 0 || this.debris.some((d) => !d.rest);
  }

  get repairing(): boolean {
    return this.repairT >= 0;
  }

  /** a world point in vehicle space, relative to the footprint centre */
  toVehicle(world: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    this.holder.updateWorldMatrix(true, false);
    out.copy(world);
    this.holder.worldToLocal(out);
    out.x -= this.cx;
    out.z -= this.cz;
    return out;
  }

  /** a vehicle-space point (relative to the footprint centre) in the world */
  toWorld(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    out.set(x + this.cx, y, z + this.cz);
    return this.holder.localToWorld(out);
  }

  // ---- geometry copies -------------------------------------------------------------------------

  private prepare(): Panel[] {
    if (this.panels) return this.panels;
    this.warm(this.meshes.length);
    this.panels = this.pending;
    this.pending = [];
    for (const p of this.panels) p.mesh.geometry = p.geo;
    return this.panels;
  }

  // Amortize CPU copies for the player's detailed car. Keep drawing the shared
  // model until a real impact and never prepare the entire parked fleet.
  warm(limit = 1): void {
    if (this.prepared >= this.meshes.length) return;
    this.holder.updateWorldMatrix(true, false);
    tmpInv.copy(this.holder.matrixWorld).invert();
    while (limit-- > 0 && this.prepared < this.meshes.length) {
      const { mesh, part } = this.meshes[this.prepared++];
      if (part === 'interior') continue;
      mesh.updateWorldMatrix(true, false);
      const shared = mesh.geometry;
      const srcPos = shared.getAttribute('position');
      const srcNrm = shared.getAttribute('normal') as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
      const base = floats(srcPos);
      const baseN = srcNrm ? floats(srcNrm) : null;
      const geo = new THREE.BufferGeometry();
      // everything but the positions and normals stays shared with the other vehicles
      if (shared.index) geo.setIndex(shared.index);
      for (const [name, attr] of Object.entries(shared.attributes)) {
        if (name !== 'position' && name !== 'normal') geo.setAttribute(name, attr);
      }
      const pos = new THREE.BufferAttribute(base.slice(), 3);
      pos.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', pos);
      let nrm: THREE.BufferAttribute | null = null;
      if (baseN) {
        nrm = new THREE.BufferAttribute(baseN.slice(), 3);
        nrm.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('normal', nrm);
      }
      for (const g of shared.groups) geo.addGroup(g.start, g.count, g.materialIndex);
      geo.drawRange = { ...shared.drawRange };
      if (!shared.boundingSphere) shared.computeBoundingSphere();
      geo.boundingSphere = shared.boundingSphere!.clone();
      geo.boundingSphere.radius *= 1.05;
      if (shared.boundingBox) geo.boundingBox = shared.boundingBox.clone();
      geo.userData.damageCopy = true;
      // geometry → vehicle space, and back
      const toVeh = new THREE.Matrix4().multiplyMatrices(tmpInv, mesh.matrixWorld);
      const n = base.length / 3;
      const local = new Float32Array(base.length);
      for (let i = 0; i < n; i++) {
        tmpV.fromArray(base, i * 3).applyMatrix4(toVeh);
        tmpV.x -= this.cx;
        tmpV.z -= this.cz;
        tmpV.toArray(local, i * 3);
      }
      const normalM = new THREE.Matrix3().getNormalMatrix(toVeh);
      let localN: Float32Array | null = null;
      if (baseN) {
        localN = new Float32Array(baseN.length);
        for (let i = 0; i < n; i++) tmpN.fromArray(baseN, i * 3).applyMatrix3(normalM).normalize().toArray(localN, i * 3);
      }
      const lin = new THREE.Matrix3().setFromMatrix4(toVeh);
      const toGeo = lin.clone().invert();
      const toGeoN = lin.clone().transpose();
      this.pending.push({
        mesh,
        part,
        shared,
        geo,
        pos,
        nrm,
        base,
        baseN,
        local,
        localN,
        disp: new Float32Array(base.length),
        bend: baseN ? new Float32Array(base.length) : null,
        toGeo,
        toGeoN,
        scuff: null,
        scuffCol: null,
        dirty: false,
        touched: new Uint8Array(n),
        lo: n,
        hi: -1,
      });
    }

  }

  private scuffOf(p: Panel): THREE.BufferAttribute | null {
    if (p.scuffCol) return p.scuffCol;
    if (p.part === 'glass' || p.part === 'light-front' || p.part === 'light-rear' || p.part === 'trim') return null;
    const mat = (Array.isArray(p.mesh.material) ? p.mesh.material[0] : p.mesh.material) as THREE.Material;
    if (mat.transparent) return null;
    const n = p.base.length / 3;
    const col = new THREE.BufferAttribute(new Float32Array(n * 4), 4);
    col.setUsage(THREE.DynamicDrawUsage);
    const geo = new THREE.BufferGeometry();
    if (p.geo.index) geo.setIndex(p.geo.index);
    geo.setAttribute('position', p.pos);
    if (p.nrm) geo.setAttribute('normal', p.nrm);
    geo.setAttribute('color', col);
    geo.drawRange = { ...p.geo.drawRange };
    geo.boundingSphere = p.geo.boundingSphere?.clone() ?? null;
    const m = new THREE.Mesh(geo, scuffMaterial());
    m.name = 'scuff';
    m.matrixAutoUpdate = false;
    m.matrix.copy(p.mesh.matrix);
    m.castShadow = false;
    m.receiveShadow = p.mesh.receiveShadow;
    m.renderOrder = 1;
    m.raycast = () => {};
    p.mesh.parent?.add(m);
    p.scuff = m;
    p.scuffCol = col;
    return col;
  }

  // ---- damage ----------------------------------------------------------------------------------

  bindShell(shell: VehicleSoftBody): void {
    if (this.skin?.shell === shell) return;
    this.skin = new ShellSkin(shell, this.prepare(), this.cx, this.cz);
  }

  /** press a dent in (animated over a few frames) and scuff the paint around it */
  dent(d: Dent, scuff: number): void {
    // The space frame supplies bulk motion. Retain only short-wavelength
    // sheet-metal wrinkles and paint damage on top of the physical shape.
    if (this.skin) d = { ...d, depth: d.depth * 0.18, radius: d.radius * 0.8 };
    const panels = this.prepare();
    const maxPush = MAX_PUSH * this.dims.w;
    const job: Pressing = { t: 0, done: 0, parts: [] };
    const seed = Math.random() * 100;
    const r2 = d.radius * d.radius;
    for (const p of panels) {
      const n = p.local.length / 3;
      const idx: number[] = [];
      const push: number[] = [];
      const tilt: number[] = [];
      const loc = p.local;
      const dsp = p.disp;
      let col: THREE.BufferAttribute | null = null;
      for (let i = 0; i < n; i++) {
        const k = i * 3;
        const x = loc[k] + dsp[k] - d.x;
        const y = (loc[k + 1] + dsp[k + 1] - d.y) * 1.25;
        const z = loc[k + 2] + dsp[k + 2] - d.z;
        const rr = x * x + y * y + z * z;
        if (rr >= r2) continue;
        const r = Math.sqrt(rr);
        const { w, dw } = dentFalloff(r, d.radius);
        // creases: a little noise in how far each spot goes in
        // Coherent folds across adjacent triangles and panel seams, strongest on sheet metal.
        const along = x * d.nz - z * d.nx;
        const ridge = Math.sin(32 * along + 8 * y + 1.4 * Math.sin(13 * y) + seed);
        const noise = p.part === 'glass' ? 0.5 : 0.5 + 0.4 * ridge + 0.1 * Math.sin(55 * y + 11 * along);
        let depth = d.depth * w * (1 - d.crumple * 0.35 + d.crumple * 0.7 * noise);
        // never through the cabin: the push is capped
        const already = dsp[k] * d.nx + dsp[k + 2] * d.nz;
        depth = Math.max(0, Math.min(depth, maxPush - already));
        if (!idx.length && scuff > 0) col = this.scuffOf(p);
        idx.push(i);
        push.push(d.nx * depth, -depth * 0.12 * w, d.nz * depth);
        if (p.localN) {
          // the dent's slope tilts the normal towards its centre, plus crumple noise
          const g = r > 1e-5 ? (d.depth * dw) / r : 0;
          let gx = g * x;
          let gy = (g * y) / 1.25;
          let gz = g * z;
          const nx = p.localN[k];
          const ny = p.localN[k + 1];
          const nz = p.localN[k + 2];
          const along = gx * nx + gy * ny + gz * nz;
          gx -= along * nx;
          gy -= along * ny;
          gz -= along * nz;
          const c = d.crumple * w * 0.3;
          tilt.push(gx * 1.6 + (hash3(loc[k], loc[k + 1], 0, seed + 1) - 0.5) * c, gy * 1.6 + (hash3(loc[k], 0, loc[k + 2], seed + 2) - 0.5) * c, gz * 1.6 + (hash3(0, loc[k + 1], loc[k + 2], seed + 3) - 0.5) * c);
        } else tilt.push(0, 0, 0);
        if (col) {
          // grime in the dent, a few bright scratches
          const a = col.getW(i);
          const s = hash3(loc[k] * 3, loc[k + 1] * 7, loc[k + 2] * 3, seed + 5);
          const add = Math.min(1, w * 1.6) * (0.4 + 0.6 * scuff) * (0.45 + 0.55 * s);
          const na = Math.min(0.88, a + add * 0.85);
          if (na > a) {
            // mostly grime, here and there a bright scratch down to the metal
            const metal = s > 0.74;
            const mix = a > 0 ? a / na : 0;
            const r = metal ? 0.68 : 0.07;
            const g = metal ? 0.68 : 0.062;
            const b = metal ? 0.66 : 0.052;
            col.setXYZW(i, col.getX(i) * mix + r * (1 - mix), col.getY(i) * mix + g * (1 - mix), col.getZ(i) * mix + b * (1 - mix), na);
          }
        }
      }
      if (col) col.needsUpdate = true;
      if (idx.length) job.parts.push({ panel: p, idx: Uint32Array.from(idx), push: Float32Array.from(push), tilt: Float32Array.from(tilt) });
    }
    if (job.parts.length) this.pressing.push(job);
  }

  /** a light scrape: paint scuffs only, no dent */
  scrape(x: number, y: number, z: number, amount: number): void {
    this.dent({ x, y: Math.max(this.bottom + 0.2, Math.min(y, this.bottom + this.dims.h * 0.6)), z, nx: 0, nz: 0, radius: 0.3, depth: 0, crumple: 0, zone: 'front' }, amount);
  }

  /** show the bumpers' state: hanging at one end (animated), or fallen off */
  bumpers(front: BumperState, rear: BumperState, vel: { x: number; z: number }): void {
    for (const end of ['front', 'rear'] as const) {
      const b = end === 'front' ? front : rear;
      if (b.off && !this.bumperGone[end]) this.dropBumper(end, vel);
      else if (!b.off && b.sag > this.sagShown[end] + 0.01) this.sagBumper(end, b.sag - this.sagShown[end], b.side);
    }
  }

  private bumperVerts(p: Panel, end: 'front' | 'rear', i: number): number {
    const tag = end === 'front' ? 'bumper-front' : 'bumper-rear';
    if (p.part === tag) return 1;
    if (this.tagged[end] || (p.part !== 'body' && p.part !== 'trim' && p.part !== 'light-front' && p.part !== 'light-rear')) return 0;
    // untagged: the lower band of the nose / tail, blended so that nothing tears
    const k = i * 3;
    const s = end === 'front' ? 1 : -1;
    const hd = this.dims.d / 2;
    const z = p.local[k + 2] * s;
    const y = p.local[k + 1] - this.bottom;
    const zIn = hd - this.dims.d * BUMPER_DEPTH;
    const wz = smooth01((z - (zIn - 0.12)) / 0.12);
    const wy = smooth01((this.dims.h * BUMPER_TOP - y) / 0.08);
    return wz * wy;
  }

  private sagBumper(end: 'front' | 'rear', more: number, side: 1 | -1): void {
    const panels = this.prepare();
    this.sagShown[end] += more;
    const hw = this.dims.w / 2;
    const drop = Math.min(0.22, this.dims.h * 0.16) * more;
    const job: Pressing = { t: 0, done: 0, parts: [] };
    for (const p of panels) {
      const idx: number[] = [];
      const push: number[] = [];
      const tilt: number[] = [];
      const n = p.local.length / 3;
      for (let i = 0; i < n; i++) {
        const w = this.bumperVerts(p, end, i);
        if (w <= 0) continue;
        // hinged at the far end: the loose end drops the most
        const t = Math.max(0, Math.min(1, (p.local[i * 3] * side + hw) / (2 * hw)));
        const dy = -drop * t * t * w;
        idx.push(i);
        push.push(0, dy, (end === 'front' ? 1 : -1) * Math.abs(dy) * 0.25);
        tilt.push(0, 0, 0);
      }
      if (idx.length) job.parts.push({ panel: p, idx: Uint32Array.from(idx), push: Float32Array.from(push), tilt: Float32Array.from(tilt) });
    }
    if (job.parts.length) this.pressing.push(job);
  }

  // The road models batch the mirror into paint, trim and glass meshes.
  // Partition only the damaged car's private index buffers, once per side.
  dropMirror(side: number, z: number, width: number, vx: number, vz: number, y = 1): void {
    if (this.missingMirrors.has(side)) return;
    const piece = new THREE.Group();
    const x = side * (width / 2 - 0.08);
    this.toWorld(x, y, z, piece.position);
    this.holder.getWorldQuaternion(piece.quaternion);
    for (const p of this.prepare()) {
      const a = p.local;
      const inside = (i: number) => side * a[i*3] > width/2 - 0.187 &&
        Math.abs(a[i*3+1] - y) < 0.104 && Math.abs(a[i*3+2] - z) < 0.145;
      const index = p.geo.index;
      const n = index?.count ?? a.length/3;
      const at = (i: number) => index ? index.getX(i) : i;
      const keep: number[] = [], take: number[] = [];
      for (let i = 0; i < n; i += 3) {
        const u = at(i), v = at(i+1), w = at(i+2);
        (inside(u) && inside(v) && inside(w) ? take : keep).push(u,v,w);
      }
      if (!take.length) continue;
      p.geo.setIndex(keep);
      p.scuff?.geometry.setIndex(p.geo.index);
      const g = new THREE.BufferGeometry();
      const points = new Float32Array(take.length * 3);
      for (let j = 0; j < take.length; j++) {
        const i = take[j]*3;
        points[3*j] = a[i]-x;
        points[3*j+1] = a[i+1]-y;
        points[3*j+2] = a[i+2]-z;
      }
      g.setAttribute('position', new THREE.BufferAttribute(points, 3));
      g.computeVertexNormals();
      const uv = p.geo.getAttribute('uv');
      if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(take.flatMap(i => [uv.getX(i), uv.getY(i)]), 2));
      piece.add(new THREE.Mesh(g, p.mesh.material));
    }
    if (!piece.children.length) return;
    this.missingMirrors.add(side);
    piece.userData.damageOf = this.holder;
    this.scene.add(piece);
    const vel = new THREE.Vector3(side * 1.7, 1.25, -0.4).applyQuaternion(piece.quaternion);
    vel.x += vx * 0.55;
    vel.z += vz * 0.55;
    this.debris.push({ obj: piece, vel, spin: new THREE.Vector3(6, side * 4, -7), rest: false,
      ground: this.groundAt(piece.position.x, piece.position.z) });
  }

  private dropBumper(end: 'front' | 'rear', vel: { x: number; z: number }): void {
    this.bumperGone[end] = true;
    const panels = this.prepare();
    const s = end === 'front' ? 1 : -1;
    const hd = this.dims.d / 2;
    const zCut = hd - this.dims.d * BUMPER_DEPTH;
    let tagged: THREE.Mesh | null = null;
    for (const p of panels) {
      if (p.part === (end === 'front' ? 'bumper-front' : 'bumper-rear')) {
        tagged = p.mesh;
        continue;
      }
      // untagged band: pressed flat against the body (the bumper is gone; the debris lies on the road)
      const n = p.local.length / 3;
      for (let i = 0; i < n; i++) {
        const w = this.bumperVerts(p, end, i);
        if (w <= 0.5) continue;
        const k = i * 3;
        const z = (p.local[k + 2] + p.disp[k + 2]) * s;
        if (z <= zCut) continue;
        p.disp[k + 2] += (zCut - z) * s;
        p.disp[k + 1] *= 0.3;
        this.touch(p, i);
      }
    }
    // the piece that falls: the tagged mesh itself, or a dark plastic bar the width of the vehicle
    let piece: THREE.Object3D;
    if (tagged) {
      this.holder.updateWorldMatrix(true, true);
      const copy = new THREE.Mesh(tagged.geometry, tagged.material);
      tagged.matrixWorld.decompose(copy.position, copy.quaternion, copy.scale);
      tagged.visible = false;
      this.hidden.push(tagged);
      piece = copy;
    } else {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(this.dims.w * 0.9, Math.min(0.24, this.dims.h * 0.15), 0.12), VM.plastic());
      bar.geometry.userData.damageCopy = true;
      this.toWorld(0, this.bottom + this.dims.h * 0.22, s * (hd - 0.06), bar.position);
      bar.quaternion.copy(this.holder.getWorldQuaternion(new THREE.Quaternion()));
      piece = bar;
    }
    piece.castShadow = true;
    piece.userData.damageOf = this.holder;
    this.scene.add(piece);
    this.debris.push({
      obj: piece,
      vel: new THREE.Vector3(vel.x * 0.6, 1.2, vel.z * 0.6),
      spin: new THREE.Vector3((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 3),
      rest: false,
      ground: this.groundAt(piece.position.x, piece.position.z),
    });
  }

  /** smash lamps: the lights contract or the vehicle's own lamp materials; returns where (world) */
  smash(slots: LampSlot[], out: THREE.Vector3[]): void {
    for (const s of slots) out.push(this.toWorld(this.lampAt[s].x - this.cx, this.lampAt[s].y, this.lampAt[s].z - this.cz, new THREE.Vector3()));
  }

  /** dim the vehicle's own lamp materials by the share of smashed lamps (no lights contract) */
  showLamps(lamps: readonly boolean[]): void {
    if (this.lightsApi) return;
    const b = brokenLamps({ lamps });
    for (const l of this.lampMats) {
      const share = l.front ? b.front : b.rear;
      l.mat.emissive.copy(l.emissive).multiplyScalar(1 - share * 0.92);
      l.mat.color.copy(l.color).lerp(DARK_LENS, share * 0.8);
    }
  }

  private touch(p: Panel, i: number): void {
    p.dirty = true;
    p.touched[i] = 1;
    if (i < p.lo) p.lo = i;
    if (i > p.hi) p.hi = i;
  }

  /** start putting everything back (animated); `done` when finished */
  repair(): void {
    if (this.repairT < 0) this.repairT = 0;
  }

  // ---- per frame -------------------------------------------------------------------------------

  update(dt: number): void {
    if (this.repairT < 0) this.skin?.update();
    // dents pressing in
    for (let j = 0; j < this.pressing.length; j++) {
      const job = this.pressing[j];
      job.t = Math.min(PRESS_TIME, job.t + dt);
      const k = job.t / PRESS_TIME;
      const target = k * k * (3 - 2 * k);
      const step = target - job.done;
      job.done = target;
      for (const part of job.parts) {
        const p = part.panel;
        for (let m = 0; m < part.idx.length; m++) {
          const i = part.idx[m];
          const a = i * 3;
          const b = m * 3;
          p.disp[a] += part.push[b] * step;
          p.disp[a + 1] += part.push[b + 1] * step;
          p.disp[a + 2] += part.push[b + 2] * step;
          if (p.bend) {
            p.bend[a] += part.tilt[b] * step;
            p.bend[a + 1] += part.tilt[b + 1] * step;
            p.bend[a + 2] += part.tilt[b + 2] * step;
          }
          this.touch(p, i);
        }
      }
      if (job.t >= PRESS_TIME) this.pressing.splice(j--, 1);
    }
    // repair: everything eases back
    if (this.repairT >= 0 && this.panels) {
      this.repairT += dt;
      const f = Math.max(0, 1 - dt / Math.max(0.05, REPAIR_TIME - this.repairT + dt));
      for (const p of this.panels) {
        for (let i = 0; i < p.disp.length; i++) p.disp[i] *= f;
        if (p.bend) for (let i = 0; i < p.bend.length; i++) p.bend[i] *= f;
        if (p.scuffCol) {
          const c = p.scuffCol.array as Float32Array;
          for (let i = 3; i < c.length; i += 4) c[i] *= f;
          p.scuffCol.needsUpdate = true;
        }
        p.dirty = true;
        p.touched.fill(1);
        p.lo = 0;
        p.hi = p.local.length / 3 - 1;
      }
    }
    // upload what changed
    if (this.panels) for (const p of this.panels) if (p.dirty) this.write(p);
    // falling debris
    for (const d of this.debris) {
      if (d.rest) continue;
      d.vel.y -= 9.8 * dt;
      d.obj.position.addScaledVector(d.vel, dt);
      d.obj.rotation.x += d.spin.x * dt;
      d.obj.rotation.y += d.spin.y * dt;
      d.obj.rotation.z += d.spin.z * dt;
      d.ground = this.groundAt(d.obj.position.x, d.obj.position.z);
      if (d.obj.position.y <= d.ground + 0.05) {
        d.obj.position.y = d.ground + 0.05;
        if (d.vel.y < -1.35) {
          d.vel.y *= -0.28;
          d.vel.x *= 0.54;
          d.vel.z *= 0.54;
          d.spin.multiplyScalar(0.45);
          continue;
        }
        // lies flat on the road
        const yaw = d.obj.rotation.y;
        d.obj.rotation.set(0, yaw, 0);
        d.rest = true;
      }
    }
    if (this.repairT >= REPAIR_TIME) this.finishRepair();
  }

  /** the repair has finished (the vehicle is as built again) */
  get repaired(): boolean {
    return this.repairT < 0 && !this.panels;
  }

  private write(p: Panel): void {
    p.dirty = false;
    if (p.hi < p.lo) return;
    const pos = p.pos.array as Float32Array;
    const nrm = p.nrm ? (p.nrm.array as Float32Array) : null;
    const e = p.toGeo.elements;
    const en = p.toGeoN.elements;
    const { disp, base, baseN, localN, bend, touched } = p;
    for (let i = p.lo; i <= p.hi; i++) {
      if (!touched[i]) continue;
      touched[i] = 0;
      const k = i * 3;
      const dx = disp[k];
      const dy = disp[k + 1];
      const dz = disp[k + 2];
      pos[k] = base[k] + e[0] * dx + e[3] * dy + e[6] * dz;
      pos[k + 1] = base[k + 1] + e[1] * dx + e[4] * dy + e[7] * dz;
      pos[k + 2] = base[k + 2] + e[2] * dx + e[5] * dy + e[8] * dz;
      if (nrm && localN && bend && baseN) {
        const bx = bend[k];
        const by = bend[k + 1];
        const bz = bend[k + 2];
        if (bx === 0 && by === 0 && bz === 0) {
          nrm[k] = baseN[k];
          nrm[k + 1] = baseN[k + 1];
          nrm[k + 2] = baseN[k + 2];
          continue;
        }
        const nx = localN[k] + bx, ny = localN[k+1] + by, nz = localN[k+2] + bz;
        const gx = en[0] * nx + en[3] * ny + en[6] * nz;
        const gy = en[1] * nx + en[4] * ny + en[7] * nz;
        const gz = en[2] * nx + en[5] * ny + en[8] * nz;
        const l = Math.sqrt(gx*gx + gy*gy + gz*gz) || 1;
        nrm[k] = gx / l;
        nrm[k + 1] = gy / l;
        nrm[k + 2] = gz / l;
      }
    }
    p.pos.clearUpdateRanges();
    p.pos.addUpdateRange(p.lo * 3, (p.hi - p.lo + 1) * 3);
    p.pos.needsUpdate = true;
    if (p.nrm) {
      p.nrm.clearUpdateRanges();
      p.nrm.addUpdateRange(p.lo * 3, (p.hi - p.lo + 1) * 3);
      p.nrm.needsUpdate = true;
    }
    p.lo = p.local.length / 3;
    p.hi = -1;
  }

  private finishRepair(): void {
    this.repairT = -1;
    this.restore();
  }

  /** put the vehicle back as built at once (repair done, walk mode over, vehicle gone) */
  restore(): void {
    this.skin = null;
    this.pressing.length = 0;
    this.repairT = -1;
    if (this.panels) {
      for (const p of this.panels) {
        if (p.mesh.geometry === p.geo) p.mesh.geometry = p.shared;
        p.geo.dispose();
        if (p.scuff) {
          p.scuff.removeFromParent();
          p.scuff.geometry.dispose();
        }
      }
    }
    this.panels = null;
    this.prepared = 0;
    this.pending = [];
    for (const o of this.hidden) o.visible = true;
    this.hidden.length = 0;
    for (const d of this.debris) {
      d.obj.removeFromParent();
      const g = (d.obj as THREE.Mesh).geometry;
      if (g?.userData.damageCopy) g.dispose();
      for (const child of d.obj.children) (child as THREE.Mesh).geometry.dispose();
    }
    this.debris.length = 0;
    this.missingMirrors.clear();
    this.sagShown = { front: 0, rear: 0 };
    this.bumperGone = { front: false, rear: false };
    for (const l of this.lampMats) {
      l.mat.color.copy(l.color);
      l.mat.emissive.copy(l.emissive);
    }
  }
}

const DARK_LENS = new THREE.Color('#1b1c1e');

function smooth01(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}
