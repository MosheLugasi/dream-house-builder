import * as THREE from 'three';
import { lineAt, type Line, type RoutePoint } from './route';

/**
 * The way to go, painted on the road: a row of chevrons along the next stretch of the route. They lie at fixed
 * places (every SPACING meters), so their matrices change only when the car passes one: nearly free per frame,
 * one draw call.
 */
const SPACING = 6;
const COUNT = 15;
/** the first one this far ahead of the car's middle */
const AHEAD = 7;

export class RouteGuide {
  readonly mesh: THREE.InstancedMesh;
  private first = -1;
  private line: Line | null = null;
  private p: RoutePoint = { x: 0, y: 0, z: 0, heading: 0 };
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private v = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
  private geometry: THREE.BufferGeometry;
  private material: THREE.MeshBasicMaterial;

  constructor() {
    // a chevron on the ground, 1.5 m wide, pointing to +z
    const w = 0.75;
    const t = 0.55;
    const d = 0.7;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, d, w, 0, 0, w, 0, -t, 0, 0, d - t, -w, 0, -t, -w, 0, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5]);
    this.geometry = g;
    this.material = new THREE.MeshBasicMaterial({ color: '#35b6ff', transparent: true, opacity: 0.78, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
    this.mesh = new THREE.InstancedMesh(g, this.material, COUNT);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = false;
    this.mesh.renderOrder = 3;
    this.mesh.name = 'route-guide';
  }

  /** a new line (the start, a way back) */
  setLine(line: Line | null): void {
    this.line = line;
    this.first = -1;
    if (!line) this.mesh.count = 0;
  }

  update(s: number): void {
    const l = this.line;
    if (!l) return;
    const first = Math.ceil((s + AHEAD) / SPACING);
    if (first === this.first) return;
    this.first = first;
    let n = 0;
    for (let i = 0; i < COUNT; i++) {
      const at = (first + i) * SPACING;
      if (at > l.len - 1.5) break;
      const p = lineAt(l, at, this.p);
      const z1 = p.z;
      const h = p.heading;
      const x = p.x;
      const y = p.y;
      const up = lineAt(l, at + 1.5, this.p).z - z1;
      this.e.set(-Math.atan2(up, 1.5), h, 0);
      this.m.compose(this.v.set(x, z1 + 0.075, y), this.q.setFromEuler(this.e), this.one);
      this.mesh.setMatrixAt(n++, this.m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
