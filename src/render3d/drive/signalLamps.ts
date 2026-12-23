import * as THREE from 'three';
import type { FurnitureDef } from '../../catalog/types';
import { LEFT, RIGHT } from '../../physics/turnSignal';

/**
 * Blinking amber lamps at the four corners of a vehicle, for every model without indicators of its own (the
 * detailed road cars flash the lenses of theirs, `RoadRig.signals`): turn signals of the player and the traffic,
 * hazard lights after a crash. Plain unlit material, no light sources; nothing is drawn while they are off.
 */

const material = new THREE.MeshBasicMaterial({ color: '#ffae1a', toneMapped: false });
material.name = 'vehicle|indicator';
const geometry = new THREE.SphereGeometry(1, 10, 8);

const inv = new THREE.Matrix4();
const toHolder = new THREE.Matrix4();
const v = new THREE.Vector3();
const ray = new THREE.Raycaster();
const world = new THREE.Vector3();
/** m from the outer edge of a lamp unit in which the indicator sits */
const STRIP = 0.24;

export class SignalLamps {
  readonly group = new THREE.Group();
  private sides: [THREE.Group, THREE.Group] = [new THREE.Group(), new THREE.Group()];
  private shown = 0;
  private placed: unknown = null;

  constructor(
    private readonly holder: THREE.Object3D,
    private readonly def: FurnitureDef,
  ) {
    this.group.name = 'indicators';
    for (const s of this.sides) {
      for (let i = 0; i < 2; i++) {
        const m = new THREE.Mesh(geometry, material);
        m.castShadow = m.receiveShadow = false;
        s.add(m);
      }
      s.visible = false;
      this.group.add(s);
    }
    this.guess();
    holder.add(this.group);
  }

  /** light the lamps of the sides in `bits` (LEFT | RIGHT), the others go dark */
  show(bits: number): void {
    if (bits === this.shown) return;
    if (bits && !this.shown) this.place();
    this.shown = bits;
    this.sides[0].visible = (bits & LEFT) !== 0;
    this.sides[1].visible = (bits & RIGHT) !== 0;
  }

  /** the corners of the vehicle's box, half sunk in */
  private guess(): void {
    const { w, d, h } = this.def.size;
    const two = this.def.vehicle?.kind === 'motorcycle';
    const x = two ? 0.19 : w / 2 - 0.14;
    const y = two ? h * 0.6 : Math.min(h * 0.5, 0.85);
    for (const s of [0, 1]) for (const e of [0, 1]) this.put(s, e, x, y, (e ? -1 : 1) * (d / 2 - (two ? 0.2 : 0.02)), two);
  }

  private put(side: number, end: number, x: number, y: number, z: number, small: boolean): void {
    const m = this.sides[side].children[end];
    // (the vehicle's left is its +x)
    m.position.set(side ? -x : x, y, z);
    if (small) m.scale.set(0.034, 0.034, 0.03);
    else m.scale.set(0.085, 0.05, 0.045);
  }

  /** onto the lamp units of the model, as soon as it has some (a downloaded one replaces its stand-in later) */
  private place(): void {
    const body = (this.holder.userData.body as THREE.Object3D | undefined) ?? this.holder;
    const units: THREE.Mesh[][] = [[], []];
    const visit = (o: THREE.Object3D): void => {
      if (o === this.group) return;
      if ((o as THREE.LOD).isLOD) {
        const near = (o as THREE.LOD).levels[0]?.object;
        if (near) visit(near);
        return;
      }
      const part = (o as THREE.Mesh).isMesh ? o.userData.vehiclePart : null;
      if (part === 'light-front') units[0].push(o as THREE.Mesh);
      else if (part === 'light-rear') units[1].push(o as THREE.Mesh);
      for (const c of o.children) visit(c);
    };
    visit(body);
    const key = units[0][0]?.geometry ?? units[1][0]?.geometry ?? body.children[0] ?? null;
    if (key === this.placed) return;
    this.placed = key;
    this.holder.updateWorldMatrix(true, true);
    inv.copy(this.holder.matrixWorld).invert();
    const two = this.def.vehicle?.kind === 'motorcycle';
    for (const end of [0, 1]) {
      const sign = end ? -1 : 1;
      const each = (f: (p: THREE.Vector3) => void): void => {
        for (const m of units[end]) {
          const pos = m.geometry.getAttribute('position');
          if (!pos) continue;
          toHolder.multiplyMatrices(inv, m.matrixWorld);
          for (let i = 0; i < pos.count; i++) f(v.fromBufferAttribute(pos, i).applyMatrix4(toHolder));
        }
      };
      let out = 0;
      each((p) => (out = Math.max(out, Math.abs(p.x))));
      if (!two && out < 0.3) {
        // no lamps at this end, or a single one in the middle: onto the bodywork at the corners
        this.onBody(body, end, out);
        continue;
      }
      if (!out) continue;
      let y = 0;
      let n = 0;
      let z = -Infinity;
      const inner = Math.max(0, out - STRIP);
      each((p) => {
        if (Math.abs(p.x) < inner) return;
        y += p.y;
        n++;
        z = Math.max(z, p.z * sign);
      });
      if (!n) continue;
      const x = two ? Math.max(0.17, out + 0.07) : Math.max(0.2, out - STRIP * 0.6);
      z -= two ? 0.05 : 0.012;
      // (on the small ones a fairing or a bumper may reach out before the lamps)
      if (this.def.size.w < 1.4) z = Math.max(z, Math.min(z + 0.25, this.surface(body, x, y / n, sign)));
      for (const s of [0, 1]) this.put(s, end, x, y / n, z * sign, two);
    }
  }

  /** how far out the bodywork reaches at (x, y) of the front (1) or the back (−1), m from the middle; −∞ = nothing there */
  private surface(body: THREE.Object3D, x: number, y: number, sign: number): number {
    const d = this.def.size.d;
    ray.ray.origin.copy(this.holder.localToWorld(v.set(x, y, sign * (d / 2 + 1))));
    ray.ray.direction.set(0, 0, -sign).transformDirection(this.holder.matrixWorld);
    ray.far = d * 0.4 + 1;
    const hit = ray.intersectObject(body, true)[0];
    return hit ? d / 2 + 1 - hit.distance : -Infinity;
  }

  /** the lamps of one end where a look along the vehicle meets its bodywork (small procedural models only) */
  private onBody(body: THREE.Object3D, end: number, out: number): void {
    const { w, h } = this.def.size;
    const sign = end ? -1 : 1;
    let x = w / 2 - 0.14;
    for (let i = 0; i < 6; i++, x -= 0.07) {
      const y = Math.min(h * 0.5, 0.85) - (i % 2) * 0.12;
      const z = this.surface(body, x, y, sign);
      if (z === -Infinity || x < out) continue;
      for (const s of [0, 1]) this.put(s, end, x, y, sign * z, false);
      return;
    }
  }

  /** where the lamps of a side are (world), for tests and tools */
  at(side: 0 | 1, end: 0 | 1): THREE.Vector3 {
    return this.sides[side].children[end].getWorldPosition(world);
  }
}

const made = new WeakMap<THREE.Object3D, SignalLamps>();
/** The indicator lamps of a vehicle (made with the first call, then kept with its holder). */
export function signalLamps(holder: THREE.Object3D, def: FurnitureDef): SignalLamps {
  let l = made.get(holder);
  if (!l) made.set(holder, (l = new SignalLamps(holder, def)));
  return l;
}
