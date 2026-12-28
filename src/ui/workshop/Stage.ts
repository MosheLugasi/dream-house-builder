/**
 * The workshop's own small 3D stage: the vehicle on a metre grid, looked at from anywhere or straight from the
 * side, above or the front. It draws only when something changed (a weak computer has nothing to do while a child
 * thinks), and a new shape is built at most as often as the machine can follow.
 */
import * as THREE from 'three';
import { buildCraft, disposeCraft } from '../../craft/build/craft';
import type { CraftDesign } from '../../craft/design';
import { boundsOf } from '../../craft/shape';
import type { ViewId } from './bench';

const FOV = 30;
const VIEWS: Record<Exclude<ViewId, 'free'>, [yaw: number, pitch: number]> = { side: [Math.PI / 2, 0.02], top: [Math.PI / 2, Math.PI / 2 - 0.001], front: [0, 0.02] };

export type Point = readonly [x: number, y: number, z: number];

export class Stage {
  /** after every drawn frame: the handles over the picture follow */
  onFrame: (() => void) | null = null;
  /** the player turned the picture by hand: it is a free view again */
  onTurn: (() => void) | null = null;
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 400);
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly sun = new THREE.DirectionalLight('#fff3e2', 2.5);
  private readonly slot = new THREE.Group();
  private readonly env: THREE.WebGLRenderTarget;
  private readonly observer: ResizeObserver | null;
  private model: THREE.Group | null = null;
  private wanted: CraftDesign | null = null;
  private shown: CraftDesign | null = null;
  private buildMs = 0;
  private builtAt = 0;
  private raf = 0;
  private last = 0;
  private yaw = 0.8;
  private pitch = 0.3;
  private to: { yaw: number; pitch: number } | null = null;
  private zoom = 1;
  private readonly centre = new THREE.Vector3(0, 0.6, 0);
  /** half the size of what is shown (light, shadow), its box, and how far away we stand */
  private radius = 3;
  private readonly box = new THREE.Vector3(1, 1, 2);
  private dist = 14;
  private readonly goal = { centre: new THREE.Vector3(0, 0.6, 0), radius: 3 };
  private gone = false;
  private readonly rayCaster = new THREE.Raycaster();

  private readonly canvas = document.createElement('canvas');

  /** (a canvas of its own in `host`: one that was given back to the browser cannot be used again) */
  constructor(host: HTMLElement) {
    const { canvas } = this;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    const pmrem = new THREE.PMREMGenerator(r);
    this.env = pmrem.fromScene(studio(), 0.02);
    pmrem.dispose();
    this.scene.environment = this.env.texture;
    this.scene.environmentIntensity = 0.65;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 4;
    host.prepend(canvas);
    this.scene.add(this.sun, this.sun.target, this.slot);
    this.scene.add(floor());
    this.observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.resize());
    this.observer?.observe(canvas);
    this.resize();
  }

  dispose(): void {
    this.gone = true;
    cancelAnimationFrame(this.raf);
    this.observer?.disconnect();
    if (this.model) disposeCraft(this.model);
    this.env.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }

  /** show this design (`fit`: come closer or step back so that all of it is seen) */
  show(d: CraftDesign, fit: boolean): void {
    this.wanted = d;
    if (fit) this.fit(d);
    this.wake();
  }

  fit(d: CraftDesign): void {
    const b = boundsOf(d);
    this.goal.centre.set(0, b.h * 0.5, (b.z0 + b.z1) / 2);
    this.box.set(b.w / 2, b.h / 2, (b.z1 - b.z0) / 2);
    this.goal.radius = Math.max(0.9, this.box.length());
    this.wake();
  }

  look(v: ViewId): void {
    this.zoom = 1;
    if (v === 'free') this.to = { yaw: 0.8, pitch: 0.3 };
    else this.to = { yaw: VIEWS[v][0], pitch: VIEWS[v][1] };
    // the short way round
    while (this.yaw - this.to.yaw > Math.PI) this.yaw -= Math.PI * 2;
    while (this.to.yaw - this.yaw > Math.PI) this.yaw += Math.PI * 2;
    this.wake();
  }

  turn(dx: number, dy: number): void {
    if (this.to || this.pitch > 1.5 || Math.abs(this.pitch - 0.02) < 1e-3) this.onTurn?.();
    this.to = null;
    this.yaw -= dx * 0.008;
    this.pitch = Math.max(-0.35, Math.min(1.5, this.pitch + dy * 0.008));
    this.wake();
  }

  zoomBy(k: number): void {
    this.zoom = Math.max(0.35, Math.min(3.5, this.zoom * k));
    this.wake();
  }

  /** where a point is on the canvas, CSS pixels */
  project(p: Point): { x: number; y: number; behind: boolean } {
    const v = new THREE.Vector3(...p).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.canvas.clientWidth, y: ((1 - v.y) / 2) * this.canvas.clientHeight, behind: v.z > 1 };
  }

  private aim(clientX: number, clientY: number): THREE.Ray {
    const b = this.canvas.getBoundingClientRect();
    this.rayCaster.setFromCamera(new THREE.Vector2(((clientX - b.left) / b.width) * 2 - 1, 1 - ((clientY - b.top) / b.height) * 2), this.camera);
    return this.rayCaster.ray;
  }

  /**
   * How a point moves when the pointer goes from one place to another, along the axes it may move on: in the plane
   * of two axes that faces us most, or along the one axis.
   */
  drag(at: Point, axes: string, from: { x: number; y: number }, to: { x: number; y: number }): [number, number, number] {
    const look = this.camera.getWorldDirection(new THREE.Vector3());
    const names = ['x', 'y', 'z'] as const;
    const n = new THREE.Vector3();
    if (axes.length === 1) {
      const axis = new THREE.Vector3();
      axis[axes as 'x'] = 1;
      n.copy(look).addScaledVector(axis, -look.dot(axis));
      if (n.lengthSq() < 0.01) return [0, 0, 0];
      n.normalize();
    } else {
      // two free axes and a third that stays (or all three: the one we look along stays)
      const stays = names.filter((a) => axes.length === 3 || !axes.includes(a)).reduce((a, b) => (Math.abs(look[b]) > Math.abs(look[a]) ? b : a));
      n[stays] = 1;
      // seen edge-on: turn the plane towards us, its depth is left alone below
      if (Math.abs(look[stays]) < 0.18) n.copy(look);
    }
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, new THREE.Vector3(...at));
    const a = this.aim(from.x, from.y).intersectPlane(plane, new THREE.Vector3());
    const b = this.aim(to.x, to.y).intersectPlane(plane, new THREE.Vector3());
    if (!a || !b) return [0, 0, 0];
    b.sub(a);
    return names.map((k) => (axes.includes(k) ? b[k] : 0)) as [number, number, number];
  }

  /** the painted skin under the pointer: whose it is, and the place on its picture */
  skinAt(clientX: number, clientY: number): { on: string; u: number; v: number } | null {
    if (!this.model) return null;
    this.aim(clientX, clientY);
    for (const hit of this.rayCaster.intersectObject(this.model, true)) {
      const on = hit.object.userData.skin as string | undefined;
      if (on && hit.uv) return { on, u: hit.uv.x, v: hit.uv.y };
      // (glass and seats are in front of what lies behind them)
      return null;
    }
    return null;
  }

  private resize(): void {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.wake();
  }

  wake(): void {
    if (!this.raf && !this.gone) this.raf = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    if (this.gone) return;
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    let more = false;
    if (this.wanted && this.wanted !== this.shown) {
      // building takes a while on a slow machine: then every second or third frame does it
      if (now - this.builtAt >= this.buildMs * 1.5) this.build(this.wanted);
      else more = true;
    }
    const k = 1 - Math.exp(-dt * 9);
    if (this.to) {
      this.yaw += (this.to.yaw - this.yaw) * k;
      this.pitch += (this.to.pitch - this.pitch) * k;
      if (Math.abs(this.to.yaw - this.yaw) + Math.abs(this.to.pitch - this.pitch) < 0.002) {
        this.yaw = this.to.yaw;
        this.pitch = this.to.pitch;
        this.to = null;
      } else more = true;
    }
    this.centre.lerp(this.goal.centre, k);
    this.radius += (this.goal.radius - this.radius) * k;
    const away = this.standOff(this.to ?? { yaw: this.yaw, pitch: this.pitch });
    this.dist += (away - this.dist) * k;
    if (this.centre.distanceTo(this.goal.centre) > 0.004 || Math.abs(this.radius - this.goal.radius) > 0.004 || Math.abs(away - this.dist) > away * 0.002) more = true;
    this.place();
    this.renderer.render(this.scene, this.camera);
    this.onFrame?.();
    if (more) this.wake();
  };

  /** how far away the whole box is seen from an angle, with room for what lies over the picture */
  private standOff({ yaw, pitch }: { yaw: number; pitch: number }): number {
    const [sy, cy, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)];
    const t = Math.tan((FOV * Math.PI) / 360);
    const h = this.canvas.clientHeight || 1;
    const tall = t * Math.max(0.5, 1 - 130 / h);
    const wide = t * this.camera.aspect * 0.86;
    let away = 1.6;
    for (let i = 0; i < 8; i++) {
      const x = (i & 1 ? 1 : -1) * this.box.x;
      const y = (i & 2 ? 1 : -1) * this.box.y;
      const z = (i & 4 ? 1 : -1) * this.box.z;
      // along the picture's own axes: right, up, towards us
      const near = x * sy * cp + y * sp + z * cy * cp;
      away = Math.max(away, Math.abs(x * cy - z * sy) / wide + near, Math.abs(y * cp - (x * sy + z * cy) * sp) / tall + near);
    }
    return away;
  }

  private place(): void {
    const c = this.camera;
    const { yaw, pitch, centre } = this;
    const dist = this.dist / this.zoom;
    c.position.set(centre.x + Math.sin(yaw) * Math.cos(pitch) * dist, Math.max(0.05, centre.y + Math.sin(pitch) * dist), centre.z + Math.cos(yaw) * Math.cos(pitch) * dist);
    c.lookAt(centre);
    c.near = Math.max(0.02, dist - this.radius * 4);
    c.far = dist + 60;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    const r = this.radius;
    this.sun.position.set(centre.x + r * 1.1, centre.y + r * 2.4, centre.z + r * 1.5);
    this.sun.target.position.copy(centre);
    const s = this.sun.shadow.camera;
    if (Math.abs(s.right - r * 1.3) > r * 0.02) {
      this.sun.shadow.normalBias = 0.012 + r * 0.008;
      s.left = s.bottom = -r * 1.3;
      s.right = s.top = r * 1.3;
      s.near = 0.1;
      s.far = r * 7;
      s.updateProjectionMatrix();
    }
  }

  private build(d: CraftDesign): void {
    const t = performance.now();
    this.shown = d;
    let next: THREE.Group;
    try {
      next = buildCraft(d);
    } catch (error) {
      console.error(error);
      return;
    }
    next.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && !((o as THREE.Mesh).material as THREE.Material).transparent) o.castShadow = o.receiveShadow = true;
    });
    this.slot.add(next);
    if (this.model) {
      this.slot.remove(this.model);
      disposeCraft(this.model);
    }
    this.model = next;
    this.builtAt = performance.now();
    this.buildMs = this.builtAt - t;
  }

  /** a picture of the stage (tests, sharing) */
  shot(): string {
    this.renderer.render(this.scene, this.camera);
    return this.canvas.toDataURL('image/png');
  }
}

/** what the paint mirrors: a light room with long lamps under the ceiling, a bright horizon and a pale floor */
function studio(): THREE.Scene {
  const s = new THREE.Scene();
  const ball = new THREE.SphereGeometry(20, 32, 24);
  const at = ball.getAttribute('position');
  const color = new Float32Array(at.count * 3);
  const [floor, line, top] = [new THREE.Color('#b9b6ae'), new THREE.Color('#eef3f6'), new THREE.Color('#8b9cab')];
  const c = new THREE.Color();
  for (let i = 0; i < at.count; i++) {
    const h = at.getY(i) / 20;
    if (h < 0) c.lerpColors(line, floor, Math.min(1, -h * 6));
    else c.lerpColors(line, top, Math.min(1, h * 1.6));
    c.toArray(color, i * 3);
  }
  ball.setAttribute('color', new THREE.BufferAttribute(color, 3));
  s.add(new THREE.Mesh(ball, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  for (const [x, y, z, w, l, power] of [[0, 12, 0, 3, 16, 9], [-9, 9, 0, 2.4, 14, 5], [9, 9, 2, 2.4, 14, 7]]) {
    const lamp = new THREE.Mesh(new THREE.PlaneGeometry(w, l), new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power, power), side: THREE.DoubleSide }));
    lamp.position.set(x, y, z);
    lamp.lookAt(0, 0, z);
    s.add(lamp);
  }
  return s;
}

/** a round floor with a line every metre that fades out */
function floor(): THREE.Object3D {
  const g = new THREE.Group();
  const cv = document.createElement('canvas');
  cv.width = cv.height = 1024;
  const c = cv.getContext('2d')!;
  const px = 1024 / 32;
  c.fillStyle = '#e9e4d8';
  c.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i <= 32; i++) {
    c.fillStyle = i % 4 === 0 ? 'rgba(80,96,110,.42)' : 'rgba(80,96,110,.2)';
    c.fillRect(i * px - 1, 0, i % 4 === 0 ? 3 : 2, 1024);
    c.fillRect(0, i * px - 1, 1024, i % 4 === 0 ? 3 : 2);
  }
  // (alpha: a round, soft edge)
  c.globalCompositeOperation = 'destination-in';
  const r = c.createRadialGradient(512, 512, 120, 512, 512, 510);
  r.addColorStop(0, 'rgba(0,0,0,1)');
  r.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = r;
  c.fillRect(0, 0, 1024, 1024);
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(32, 32).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 1, envMapIntensity: 0.5, depthWrite: false }));
  m.position.y = -0.004;
  m.receiveShadow = true;
  m.renderOrder = -1;
  g.add(m);
  return g;
}
