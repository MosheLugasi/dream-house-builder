import * as THREE from 'three';
import { roadRig, type RoadRig } from '../../catalog/items/_roadDetails';
import { contactShade } from '../../catalog/items/_roadModel';
import type { MotorDriver } from './MotorDriver';

export function driverCamera(camera: THREE.PerspectiveCamera, holder: THREE.Object3D, rig: RoadRig, yaw = Math.PI, pitch = 0.165) {
  camera.position.copy(rig.eye).applyQuaternion(holder.quaternion).add(holder.position);
  camera.rotation.set(-pitch, yaw, 0, 'YXZ');
  camera.quaternion.premultiply(holder.quaternion);
}

function instruments(ctx: CanvasRenderingContext2D, rig: RoadRig, speed: number, sim: MotorDriver['sim']) {
  const { rpm, gear } = sim;
  ctx.fillStyle = '#070c13';
  ctx.fillRect(0, 0, 1072, 240);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const accent = rig.gt ? '#68dcff' : '#7effae';
  function label(str: string, x: number, y: number, size: number, color = '#fff') {
    ctx.fillStyle = color;
    ctx.font = 'bold ' + size + 'px system-ui';
    ctx.fillText(str, x, y);
  }
  function dial(x: number, value: number, limit: number, step: number, units: string) {
    const angle = (n: number) => Math.PI * (0.76 + (1.48 * n) / limit);
    ctx.beginPath();
    ctx.arc(x, 124, 105, angle(0), angle(limit));
    ctx.lineWidth = 4;
    ctx.strokeStyle = accent;
    ctx.stroke();
    for (let i = 0; i <= (limit * 4) / step; i++) {
      const n = (i * step) / 4,
        a = angle(n),
        c = Math.cos(a),
        s = Math.sin(a);
      const color = units === '×1000' && n >= (rig.gt ? 7 : 6) ? '#ff4f40' : '#e6f8ff';
      ctx.strokeStyle = color;
      ctx.lineWidth = i % 4 ? 1.5 : 4;
      const r = i % 4 ? 95 : 88;
      ctx.beginPath();
      ctx.moveTo(x + c * 101, 124 + s * 101);
      ctx.lineTo(x + c * r, 124 + s * r);
      ctx.stroke();
      if (!(i % 4)) label(String(n), x + c * 72, 124 + s * 72, 19, color);
    }
    label(units, x, 184, 17, accent);
    const a = angle(Math.min(value, limit));
    ctx.strokeStyle = '#ff543b';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x, 124);
    ctx.lineTo(x + 96 * Math.cos(a), 124 + 96 * Math.sin(a));
    ctx.stroke();
    ctx.fillStyle = '#dadfe4';
    ctx.beginPath();
    ctx.arc(x, 124, 8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#2b4859';
  ctx.lineWidth = 3;
  for (const r of [38, 80]) {
    ctx.beginPath();
    ctx.arc(748, 111, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = '#2b4859';
  ctx.fillRect(747, 31, 2, 160);
  ctx.fillRect(668, 110, 160, 2);
  const scale = 80 / Math.max(9.81, Math.hypot(sim.aLat, sim.aLong));
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(748 - sim.aLat * scale, 111 - sim.aLong * scale, 10, 0, Math.PI * 2);
  ctx.fill();
  label((Math.hypot(sim.aLong, sim.aLat) / 9.81).toFixed(2) + ' G', 748, 215, 24);
  label(rig.gt ? 'GT   •   V8' : 'TSI   •   DSG', 945, 40, 26, accent);
  function bar(caption: string, value: number, y: number, color: string) {
    label(caption, 945, y, 21);
    ctx.fillStyle = '#25404f';
    ctx.fillRect(860, y + 19, 170, 12);
    ctx.fillStyle = color;
    ctx.fillRect(860, y + 19, value * 170, 12);
  }
  bar('THROTTLE', sim.controls.throttle, 92, accent);
  bar('BRAKE', sim.controls.brake, 164, '#ff755c');
  dial(122, rpm / 1000, rig.gt ? 8 : 7, 1, '×1000');
  dial(518, speed, 280, 40, 'km/h');
  label(String(Math.round(speed)), 320, 103, 76);
  label('km/h', 320, 153, 20, accent);
  label(gear < 0 ? 'R' : 'D' + gear, 320, 201, 31);
  label(rig.gt ? 'GT  5.0' : 'TSI   DSG', 320, 31, 20, accent);
  rig.signals.forEach((m, i) => {
    if (m.emissiveIntensity) label(i ? '▶' : '◀', i ? 397 : 243, 36, 30, '#4fff85');
  });
}

/** Optional per-car extras of a rig: its own instrument drawing and its footprint (length, width) for the contact shade. */
type RigExtras = { cluster?: (ctx: CanvasRenderingContext2D, speed: number, sim: MotorDriver['sim']) => void; footprint?: [number, number] };

// Only the active driver allocates a display and a single rear panorama.
export class CockpitView {
  private shade = new THREE.Group();
  private active?: RoadRig;
  private target?: THREE.WebGLRenderTarget;
  private rear = new THREE.PerspectiveCamera(32, 4, 0.08, 450);
  private display?: THREE.MeshBasicMaterial;
  private mirror?: THREE.MeshBasicMaterial;
  private ctx?: CanvasRenderingContext2D;
  private nextMirror = 0;
  private nextPanel = 0;
  private originals: THREE.Material[] = [];
  private detach() {
    const rig = this.active;
    if (rig)
      [rig.panel, rig.consoleScreen, ...rig.mirrors].forEach((mesh, i) => {
        (mesh as THREE.Mesh).material = this.originals[i];
      });
    this.shade.removeFromParent();
    this.shade.children.forEach((mesh) => (mesh as THREE.Mesh).geometry.dispose());
    this.shade.clear();
    this.active = undefined;
  }
  dispose() {
    this.detach();
    this.target?.dispose();
    this.display?.map?.dispose();
    this.display?.dispose();
    this.mirror?.dispose();
  }
  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    holder: THREE.Object3D | undefined,
    motor: MotorDriver | null,
    speed: number,
    cockpit: boolean,
    now: number,
  ) {
    const rig = roadRig(holder);
    if (this.active !== rig) this.detach();
    if (!rig || !holder || !motor) return;
    this.shade.position.copy(holder.position);
    this.shade.quaternion.copy(holder.quaternion);
    this.shade.visible = motor.sim.wheels.every((w) => w.load > 0);
    if (!this.ctx) {
      const c = document.createElement('canvas');
      c.width = 1072;
      c.height = 240;
      this.ctx = c.getContext('2d')!;
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.display = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    }
    if (!this.active) {
      const [length, width] = (rig as RoadRig & RigExtras).footprint ?? (rig.gt ? [4.78, 1.92] : [4.86, 1.86]);
      contactShade(this.shade, length, width);
      scene.add(this.shade);
      this.active = rig;
      this.originals = [rig.panel, rig.consoleScreen, ...rig.mirrors].map((m) => m.material);
      (rig.consoleScreen as THREE.Mesh).material = this.display!;
      (rig.panel as THREE.Mesh).material = this.display!;
      this.nextPanel = this.nextMirror = 0;
    }
    if (now >= this.nextPanel) {
      const own = (rig as RoadRig & RigExtras).cluster;
      if (own) own.call(rig, this.ctx, Math.abs(speed) * 3.6, motor.sim);
      else instruments(this.ctx, rig, Math.abs(speed) * 3.6, motor.sim);
      this.display!.map!.needsUpdate = true;
      // (from outside the dials are a few pixels behind the glass: now and then is enough)
      this.nextPanel = now + (cockpit ? 45 : 700);
    }
    if (!cockpit) {
      rig.mirrors.forEach((m, i) => {
        (m as THREE.Mesh).material = this.originals[i + 2];
      });
      this.nextMirror = 0;
      return;
    }
    if (now < this.nextMirror) return;
    this.nextMirror = now + 100;
    if (!this.target) {
      this.target = new THREE.WebGLRenderTarget(640, 160);
      this.mirror = new THREE.MeshBasicMaterial({ map: this.target.texture });
    }
    rig.mirrors.forEach((m) => {
      (m as THREE.Mesh).material = this.mirror!;
    });
    this.rear.position.set(0, 1.18, -1.55).applyQuaternion(holder.quaternion).add(holder.position);
    this.rear.quaternion.copy(holder.quaternion);
    this.rear.rotateX(-0.084);
    const previous = renderer.getRenderTarget(),
      visible = holder.visible,
      shadow = renderer.shadowMap.autoUpdate;
    try {
      holder.visible = false;
      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(this.target);
      renderer.render(scene, this.rear);
    } finally {
      renderer.setRenderTarget(previous);
      renderer.shadowMap.autoUpdate = shadow;
      holder.visible = visible;
    }
  }
}
