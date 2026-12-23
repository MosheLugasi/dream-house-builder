import * as THREE from 'three';

type P = [number, number, number];

const BOX = new THREE.BoxGeometry(1, 1, 1);
const BALL = new THREE.SphereGeometry(1, 9, 6);
/** berries, flames, little lamps */
const BEAD = new THREE.SphereGeometry(1, 6, 4);
const tubes = new Map<string, THREE.BufferGeometry>();
/** a cylinder or cone standing on y = 0, 1 high, 1 wide at the foot (`open`: without its two ends) */
function tube(taper: number, sides: number, open = false): THREE.BufferGeometry {
  const key = `${taper}|${sides}|${open}`;
  let g = tubes.get(key);
  if (!g) tubes.set(key, (g = new THREE.CylinderGeometry(taper, 1, 1, sides, 1, open).translate(0, 0.5, 0)));
  return g;
}

const m = new THREE.Matrix4();
const q = new THREE.Quaternion();
const e = new THREE.Euler();
const at = new THREE.Vector3();
const size = new THREE.Vector3();
const n3 = new THREE.Matrix3();
const v = new THREE.Vector3();
const up = new THREE.Vector3(0, 1, 0);
const c = new THREE.Color();

/**
 * Collects simple coloured shapes into one geometry with vertex colours: whatever the holiday, the decorations
 * of a whole street are one or two draw calls.
 */
export class Paint {
  private pos: number[] = [];
  private nrm: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];
  /** where the shapes that follow are placed (a door, a yard) */
  readonly frame = new THREE.Matrix4();

  get empty(): boolean {
    return this.idx.length === 0;
  }

  private add(g: THREE.BufferGeometry, color: string): void {
    m.premultiply(this.frame);
    n3.getNormalMatrix(m);
    c.set(color);
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const base = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m);
      this.pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i).applyMatrix3(n3).normalize();
      this.nrm.push(v.x, v.y, v.z);
      this.col.push(c.r, c.g, c.b);
    }
    const ix = g.index!;
    for (let i = 0; i < ix.count; i++) this.idx.push(base + ix.getX(i));
  }

  /** a box standing on y, turned by `yaw` and tipped by `tip` */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: string, yaw = 0, tip = 0): void {
    m.compose(at.set(x, y + h / 2, z), q.setFromEuler(e.set(tip, yaw, 0, 'YXZ')), size.set(w, h, d));
    this.add(BOX, color);
  }

  /** a ball around (x, y, z), flattened by ky and kz (`few`: one of many, seen from afar) */
  ball(x: number, y: number, z: number, r: number, color: string, ky = 1, kz = 1, few = r < 0.03): void {
    m.compose(at.set(x, y, z), q.identity(), size.set(r, r * ky, r * kz));
    this.add(few ? BEAD : BALL, color);
  }

  /** a cylinder (taper 1), a cone (taper 0) or anything between, standing on y */
  tube(x: number, y: number, z: number, r: number, h: number, color: string, taper = 1, sides = 9): void {
    m.compose(at.set(x, y, z), q.identity(), size.set(r, h, r));
    this.add(tube(taper, sides), color);
  }

  /** a thin round rod between two points */
  rod(a: P, b: P, r: number, color: string, sides = 5): void {
    at.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = at.length();
    if (len < 1e-4) return;
    q.setFromUnitVectors(up, at.divideScalar(len));
    m.compose(at.set(a[0], a[1], a[2]), q, size.set(r, len, r));
    this.add(tube(1, sides, r < 0.03), color);
  }

  /** a flat piece seen from both sides, corners in order */
  sheet(pts: P[], color: string): void {
    const w = pts.map((p) => new THREE.Vector3(...p).applyMatrix4(this.frame));
    const n = new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(w[1], w[0]), new THREE.Vector3().subVectors(w[2], w[0])).normalize();
    c.set(color);
    for (const s of [1, -1]) {
      const base = this.pos.length / 3;
      for (const p of w) {
        this.pos.push(p.x, p.y, p.z);
        this.nrm.push(n.x * s, n.y * s, n.z * s);
        this.col.push(c.r, c.g, c.b);
      }
      for (let i = 1; i + 1 < w.length; i++) this.idx.push(base, base + (s > 0 ? i : i + 1), base + (s > 0 ? i + 1 : i));
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}
