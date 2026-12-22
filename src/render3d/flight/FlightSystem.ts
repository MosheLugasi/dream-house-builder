/**
 * Flying the aircraft in walk mode: the bridge between the walk controller and the flight model
 * (`physics/flight.ts`).
 *
 * The walk controller hands an aircraft over when the player gets in (`FlightHooks`): from then on this
 * reads the keys (arrows = pitch and roll – Up pushes the nose down like a flight stick, Down pulls it up;
 * 1–5 = engine power / collective, 0 = idle; Z / X = yaw; Space = wheel brakes; R = level the wings / put
 * it back on its wheels), steps the flight model in small sub-steps, keeps the aircraft out of the
 * buildings (kid-friendly: it bounces off and goes on flying; hard bumps leave some damage – a little
 * smoke, less power – which "🔧 תיקון" repairs), lands it on the ground, on roofs, on decks (helipads)
 * and – with floats – on water, flies the chase camera, poses the pilot, moves the rig (propellers,
 * rotors, control surfaces, gear, lamps), drives the engine sound and the HUD (`store/flight.ts`).
 * E in the air starts an automatic landing (the pilot gets out once it stands still).
 * Play state only: nothing here is written to the project.
 */
import * as THREE from 'three';
import type { FurnitureDef, VehicleSpec } from '../../catalog/types';
import {
  attitudeOf,
  bounceOff,
  flightParams,
  flightReadout,
  newFlightState,
  quatFromAttitude,
  resetFlight,
  stepFlight,
  v3,
  type AircraftSpec,
  type FlightAssist,
  type FlightControls,
  type FlightEvent,
  type FlightParams,
  type FlightState,
  type FlightWorld,
  type Vec3,
} from '../../physics/flight';
import { aircraftOf, type AircraftMeta, type AircraftRuntime } from '../../catalog/items/aircraft/rig';
import type { WalkBox, WalkVehicle, WalkWorld } from '../WalkController';
import { surfaceTop } from '../walkSurfaces';
import { audio } from '../../audio';
import { useFlight } from '../../store/flight';
import { SKIRT } from './Horizon';

/** What the flight system needs from the engine. */
export interface FlightEnv {
  strikeProp?(id:string,vx:number,vz:number,mass:number,height:number):number|null;
  /** the current walk world */
  world(): WalkWorld;
  /** water at a plan point (floats land, wheels splash) */
  water(x: number, z: number): boolean;
  assist(): FlightAssist;
  shake(amount: number): void;
  particles(kind: 'smoke' | 'spark' | 'water' | 'steam', at: THREE.Vector3, count: number, spread: number): void;
  toast(text: string): void;
  /** half size of the flying area (beyond it the aircraft turns back) */
  bounds(): number;
  /** the pilot gets out (after an automatic landing) */
  exit(): void;
  /** a flight event (liftoff / landing) for the game's progress and listeners */
  event?(e: FlightEvent & { aircraft: string }): void;
}

/** The hooks the walk controller calls while an aircraft is flown. */
export interface FlightHooks {
  owns(v: WalkVehicle): boolean;
  readonly active: boolean;
  mount(v: WalkVehicle): void;
  dismount(): void;
  /** may the pilot get out now (on the ground, slow)? */
  canExit(): boolean;
  autoLand(): void;
  update(dt: number, keys: ReadonlySet<string>): void;
  /** a key pressed while flying: true = used up here */
  key(code: string, repeat: boolean): boolean;
  placeRider(root: THREE.Object3D): void;
  camera(cam: THREE.PerspectiveCamera, dt: number, view: { yaw: number; pitch: number; distance: number; dragging: boolean; firstPerson: boolean }): void;
  hint(): string;
  action(): { label: string; icon: string; run: () => void } | null;
  repairAction(): { label: string; icon: string; run: () => void } | null;
}

export function aircraftSpec(def: FurnitureDef | undefined): AircraftSpec | null {
  return def?.vehicle?.aircraft ?? null;
}

const CELL = 24;
const MAX_SUB = 1 / 90;

type Obstacle = WalkBox;

/** spatial hash of the obstacles (boxes and walls as thin boxes) */
class Grid {
  private cells = new Map<number, Obstacle[]>();
  readonly list: Obstacle[] = [];
  key(i: number, j: number): number {
    return (i + 4096) * 8192 + (j + 4096);
  }
  add(b: Obstacle): void {
    this.list.push(b);
    const r = Math.hypot(b.hw, b.hd);
    const i0 = Math.floor((b.x - r) / CELL);
    const i1 = Math.floor((b.x + r) / CELL);
    const j0 = Math.floor((b.y - r) / CELL);
    const j1 = Math.floor((b.y + r) / CELL);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) {
        const k = this.key(i, j);
        let c = this.cells.get(k);
        if (!c) this.cells.set(k, (c = []));
        c.push(b);
      }
  }
  at(x: number, z: number): readonly Obstacle[] {
    return this.cells.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? [];
  }
}

const approach = (cur: number, target: number, rate: number, dt: number) => cur + Math.max(-rate * dt, Math.min(rate * dt, target - cur));
const wrap = (a: number) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

export class FlightSystem implements FlightHooks {
  private v: WalkVehicle | null = null;
  private spec: AircraftSpec | null = null;
  private params: FlightParams | null = null;
  private meta: AircraftMeta | null = null;
  private rig: AircraftRuntime | null = null;
  private s: FlightState | null = null;
  private controls: FlightControls = { pitch: 0, roll: 0, yaw: 0, power: 0, brake: false };
  private grid: Grid | null = null;
  private gridWorld: WalkWorld | null = null;
  private gridCount = -1;
  private samples: Vec3[] = [];
  private hudT = 0;
  private bumpT = 0;
  private smokeT = 0;
  /** of the aircraft being flown (0–1) */
  private damage = 0;
  /** what the others that were flown before are left with (the damage is the aircraft's, not the pilot's) */
  private damaged = new WeakMap<WalkVehicle, number>();
  private autoLanding = false;
  /** the take-off hint was shown in this run */
  private rotateTold = false;
  private landedT = 0;
  private outside = false;
  private airborneOnce = false;
  private camUp = new THREE.Vector3(0, 1, 0);
  private camLook = new THREE.Vector3();
  private camInit = false;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private q = new THREE.Quaternion();

  constructor(private env: FlightEnv) {}

  owns(v: WalkVehicle): boolean {
    return !!aircraftSpec(v.def);
  }

  get active(): boolean {
    return !!this.v;
  }

  /** the aircraft being flown (null = none) */
  get vehicle(): WalkVehicle | null {
    return this.v;
  }

  /** the flight state (for the engine: altitude, speed) */
  get state(): FlightState | null {
    return this.s;
  }

  mount(v: WalkVehicle): void {
    const spec = aircraftSpec(v.def)!;
    this.v = v;
    this.spec = spec;
    this.params = flightParams(spec);
    const body = (v.holder.userData.body as THREE.Object3D | undefined) ?? v.holder;
    this.rig = aircraftOf(body) ?? aircraftOf(v.holder);
    this.meta = this.rig?.meta ?? null;
    const h = v.holder;
    h.rotation.order = 'YXZ';
    const heading = h.rotation.y;
    this.s = newFlightState(h.position.x, h.position.y, h.position.z, heading);
    this.s.groundY = h.position.y;
    // the engine may still be turning (got out and back in)
    this.s.rpm = this.rig?.pose.rpm ?? 0;
    this.damage = this.damaged.get(v) ?? 0;
    this.controls = { pitch: 0, roll: 0, yaw: 0, power: 0, brake: false };
    useFlight.getState().set({ active: true, kind: spec.kind, top: spec.vMax * 3.6, power: 0, autoLand: false, damage: this.damage, onGround: true });
    this.autoLanding = false;
    this.landedT = 0;
    this.outside = false;
    this.airborneOnce = false;
    this.camInit = false;
    this.samples = this.sampleSpots(v.def);
    this.grid = null;
  }

  dismount(): void {
    const v = this.v;
    if (!v) return;
    // parked: level on its wheels where it stands
    const s = this.s;
    if (s) {
      const a = attitudeOf(s.q);
      v.holder.quaternion.copy(this.q.set(0, 0, 0, 1));
      v.holder.rotation.set(0, a.heading, 0);
      v.holder.position.y = s.onGround ? s.p.y : s.groundY;
    }
    // its obstacle box (a placed aircraft) goes where it was left
    for (const b of this.env.world().boxes) {
      if (b.id !== v.id) continue;
      b.x = v.holder.position.x;
      b.y = v.holder.position.z;
      b.rotation = -v.holder.rotation.y;
      b.y1 = v.holder.position.y + (b.y1 - b.y0);
      b.y0 = v.holder.position.y;
    }
    this.rig?.set({ airborne: false, landingLight: false, gear: 1 });
    this.damaged.set(v, this.damage);
    this.v = null;
    this.s = null;
    this.rig = null;
    audio.setVehicle(null);
    useFlight.getState().set({ active: false, autoLand: false });
  }

  canExit(): boolean {
    const s = this.s;
    return !s || (s.onGround && Math.hypot(s.v.x, s.v.z) < 4);
  }

  autoLand(): void {
    if (!this.s || this.autoLanding) return;
    this.autoLanding = true;
    useFlight.getState().set({ autoLand: true });
    this.env.toast(this.spec?.kind === 'helicopter' ? '🛬 נוחתים בעדינות…' : '🛬 טייס אוטומטי: נוחתים…');
  }

  key(code: string, repeat: boolean): boolean {
    const st = useFlight.getState();
    const digit = /^(Digit|Numpad)([0-9])$/.exec(code);
    if (digit) {
      const n = Number(digit[2]);
      if (!repeat && n <= 5) {
        st.setPower(n);
        if (this.autoLanding) this.cancelAutoLand();
      }
      return true;
    }
    if (code === 'KeyR') {
      if (!repeat) this.level();
      return true;
    }
    return false;
  }

  private cancelAutoLand(): void {
    this.autoLanding = false;
    useFlight.getState().set({ autoLand: false });
  }

  /** R: wings level and nose on the horizon (in the air), back on the wheels (on the ground) */
  level(): void {
    const s = this.s;
    if (!s) return;
    const a = attitudeOf(s.q);
    if (s.onGround) {
      resetFlight(s, s.p.x, s.p.y, s.p.z, a.heading);
      s.rpm = this.rig?.pose.rpm ?? s.rpm;
      return;
    }
    quatFromAttitude(a.heading, 0, 0, s.q);
    s.heading = a.heading;
    s.tilt.pitch = s.tilt.bank = 0;
    s.rate.x = s.rate.y = s.rate.z = 0;
    // keep going the way the nose points
    const speed = Math.max(Math.hypot(s.v.x, s.v.y, s.v.z), this.params?.kind === 'plane' ? this.params.vStall * 1.3 : 0);
    if (this.params?.kind === 'plane') {
      s.v.x = Math.sin(a.heading) * speed;
      s.v.z = Math.cos(a.heading) * speed;
      s.v.y = 0;
    }
  }

  /** "🔧 תיקון": as good as new (and upright) */
  repair(): void {
    this.damage = 0;
    useFlight.getState().set({ damage: 0 });
    audio.play('repair');
    this.env.toast('🔧 תוקן! כמו חדש');
    if (this.s?.onGround) this.level();
  }

  repairAction(): { label: string; icon: string; run: () => void } | null {
    return this.damage > 0.04 ? { label: 'תיקון', icon: '🔧', run: () => this.repair() } : null;
  }

  action(): { label: string; icon: string; run: () => void } | null {
    if (!this.s) return null;
    if (this.canExit()) return null;
    if (this.autoLanding) return null;
    return { label: 'נחיתה אוטומטית', icon: '🛬', run: () => this.autoLand() };
  }

  hint(): string {
    const heli = this.spec?.kind === 'helicopter';
    if (this.autoLanding) return 'נוחתים לבד… (1–5 כדי לטוס בעצמכם)';
    if (heli) return '1–5 עוצמה (3 = ריחוף) · חצים: ↑ קדימה ↓ אחורה ←→ הצדה · Z/X סיבוב · E לרדת';
    return '1–5 מנוע · ↓ אף למעלה · ↑ אף למטה · ←→ הטיה · Z/X הגה כיוון · רווח בלמים · E לרדת';
  }

  /* ---------------------------------------------------------------- world queries */

  private obstacles(): Grid {
    const w = this.env.world();
    if (this.grid && this.gridWorld === w && this.gridCount === w.boxes.length + w.walls.length * 7919) return this.grid;
    const g = new Grid();
    const own = this.v?.id;
    for (const b of w.boxes) {
      if (b.id !== undefined && b.id === own) continue;
      // low things (benches, kerbs, small props) are rolled over or flown above
      if (b.y1 - b.y0 < 0.9) continue;
      g.add(b);
    }
    for (const wl of w.walls) {
      const dx = wl.b.x - wl.a.x;
      const dy = wl.b.y - wl.a.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.05) continue;
      g.add({ x: (wl.a.x + wl.b.x) / 2, y: (wl.a.y + wl.b.y) / 2, hw: len / 2, hd: Math.max(0.12, wl.half), rotation: Math.atan2(dy, dx), y0: wl.y0, y1: wl.y1 });
    }
    this.grid = g;
    this.gridWorld = w;
    this.gridCount = w.boxes.length + w.walls.length * 7919;
    return g;
  }

  /** the ground, a roof, a deck or the water under a point, not above `y` (+ a step) */
  private readonly flightWorld: FlightWorld = {
    ground: (x, z, y) => {
      const w = this.env.world();
      let g = w.groundAt(x, z);
      // a lake or stream of the open country: its water is the surface (floats land on it)
      const lake = w.terrain?.waterAt(x, z);
      if (lake && lake.level > g) g = lake.level;
      const top = surfaceTop(w.surfaces, x, z, y + 0.35);
      if (top && top.h > g) g = top.h;
      // flat roofs of the buildings (their boxes) are landing places too
      const grid = this.grid;
      if (grid)
        for (const b of grid.at(x, z)) {
          if (b.y1 > y + 0.35 || b.y1 <= g) continue;
          if (this.inside(b, x, z, 0)) g = b.y1;
        }
      return g;
    },
    water: (x, z) => this.env.water(x, z),
  };

  /** is a plan point inside a box (grown by `m`)? */
  private inside(b: Obstacle, x: number, z: number, m: number): boolean {
    const c = Math.cos(-b.rotation);
    const s = Math.sin(-b.rotation);
    const rx = x - b.x;
    const ry = z - b.y;
    const lx = rx * c - ry * s;
    const ly = rx * s + ry * c;
    return Math.abs(lx) < b.hw + m && Math.abs(ly) < b.hd + m;
  }

  /** points of the aircraft that touch obstacles: nose, tail, wing tips / rotor tips, fin */
  private sampleSpots(def: FurnitureDef): Vec3[] {
    const m = aircraftOf((this.v?.holder.userData.body as THREE.Object3D | undefined) ?? this.v?.holder)?.meta;
    if (!m) {
      const { w, d, h } = def.size;
      return [v3(0, h / 2, d / 2), v3(0, h / 2, -d / 2), v3(w / 2, h / 2, 0), v3(-w / 2, h / 2, 0)];
    }
    const L = m.lights;
    const out = [v3(...L.nose), v3(L.tail[0], L.tail[1] * 0.8, L.tail[2]), v3(...L.beacon), v3(0, m.size[1] * 0.45, 0)];
    const rotor = m.parts.rotor;
    if (rotor) {
      const r = rotor.radius * 0.92;
      const [px, py, pz] = rotor.pivot;
      out.push(v3(px + r, py, pz), v3(px - r, py, pz), v3(px, py, pz + r), v3(px, py, pz - r));
    } else out.push(v3(...L.left), v3(...L.right));
    return out;
  }

  /* ---------------------------------------------------------------- flying */

  update(dt: number, keys: ReadonlySet<string>): void {
    const v = this.v;
    const s = this.s;
    const p = this.params;
    if (!v || !s || !p) return;
    const env = this.env;
    let assist = env.assist();
    const st = useFlight.getState();
    const heli = p.kind === 'helicopter';
    // ---- controls (keyboard: ramped, so a tap is a gentle nudge)
    const k = keys;
    const pitchIn = (k.has('ArrowDown') || k.has('KeyS') ? 1 : 0) - (k.has('ArrowUp') || k.has('KeyW') ? 1 : 0);
    const rollIn = (k.has('ArrowRight') || k.has('KeyD') ? 1 : 0) - (k.has('ArrowLeft') || k.has('KeyA') ? 1 : 0);
    const yawIn = (k.has('KeyX') ? 1 : 0) - (k.has('KeyZ') ? 1 : 0);
    const c = this.controls;
    c.pitch = approach(c.pitch, pitchIn, pitchIn === 0 ? 6 : 2.6, dt);
    c.roll = approach(c.roll, rollIn, rollIn === 0 ? 7 : 3.2, dt);
    c.yaw = approach(c.yaw, yawIn, 4, dt);
    c.brake = k.has('Space');
    let power = st.power;
    // damage: a little less power, never so much that it cannot take off (on 3 a helicopter only hovers)
    if (this.damage > 0.3 && power > 1) power--;
    // ---- the automatic landing
    if (this.autoLanding) {
      assist = 'easy';
      if (pitchIn || rollIn) this.cancelAutoLand();
      else {
        c.roll = 0;
        c.yaw = 0;
        if (heli) power = 1;
        else {
          const agl = s.p.y - s.groundY;
          power = s.onGround ? 0 : agl < 8 ? 1 : 2;
          c.brake = s.onGround;
          // flare: the nose comes up just before the wheels touch
          c.pitch = !s.onGround && agl < 5 && s.v.y < -1.2 ? 0.45 : 0;
        }
      }
    }
    // ---- turn back at the edge of the world
    const lim = env.bounds();
    const out = Math.abs(s.p.x) > lim || Math.abs(s.p.z) > lim;
    if (out && !s.onGround) {
      if (!this.outside) env.toast('↩️ חוזרים לכיוון העיר');
      const a = attitudeOf(s.q);
      const want = Math.atan2(-s.p.x, -s.p.z);
      const err = wrap(want - a.heading);
      if (heli) c.yaw = Math.max(-1, Math.min(1, -err * 2));
      else c.roll = Math.max(-0.8, Math.min(0.8, -err * 1.5)) - (a.bank * 0.5);
    }
    this.outside = out;
    c.power = power;

    // ---- step the flight model in small steps (fast aircraft: about half a metre each)
    const grid = this.obstacles();
    const speed = Math.hypot(s.v.x, s.v.y, s.v.z);
    const n = Math.min(10, Math.max(1, Math.ceil(dt / MAX_SUB), Math.ceil((speed * dt) / 0.6)));
    const h = dt / n;
    let event: FlightEvent | null = null;
    for (let i = 0; i < n; i++) {
      const e = stepFlight(p, s, c, this.flightWorld, assist, h);
      if (e && (!event || e.kind !== 'liftoff')) event = e;
      this.collide(grid);
    }
    this.bumpT = Math.max(0, this.bumpT - dt);
    if (event) this.onEvent(event);
    // a take-off run: say when to pull (once a run)
    if (!heli && s.onGround) {
      const ground = Math.hypot(s.v.x, s.v.z);
      if (ground < 3) this.rotateTold = false;
      else if (!this.rotateTold && assist === 'realistic' && c.pitch < 0.3 && ground > p.vRotate) {
        this.rotateTold = true;
        env.toast('⬇️ מהירות המראה! חץ למטה מרים את האף');
      }
    }

    // ---- the aircraft object
    const holder = v.holder;
    holder.position.set(s.p.x, s.p.y, s.p.z);
    holder.quaternion.set(s.q.x, s.q.y, s.q.z, s.q.w);
    const agl = s.p.y - s.groundY;
    this.rig?.set({
      rpm: s.rpm,
      aileron: s.aileron,
      elevator: s.elevator,
      rudder: s.rudder,
      flaps: s.flaps,
      gear: s.gear,
      running: s.rpm > 0.1 || power > 0,
      airborne: !s.onGround,
      landingLight: !s.onGround && agl < 120 && !heli ? true : heli && !s.onGround && agl < 40,
    });
    // ---- after the automatic landing: out once it stands
    if (this.autoLanding && s.onGround && Math.hypot(s.v.x, s.v.z) < 0.6) {
      this.landedT += dt;
      if (this.landedT > 0.8) {
        this.cancelAutoLand();
        st.setPower(0);
        env.exit();
        return;
      }
    } else this.landedT = 0;
    // ---- smoke when damaged
    if (this.damage > 0.45) {
      this.smokeT -= dt;
      if (this.smokeT <= 0) {
        this.smokeT = 0.18;
        const m = this.meta;
        const at = this.tmp.set(0, m ? m.lights.nose[1] + 0.3 : 1.5, m ? m.lights.nose[2] - 1.2 : 0);
        holder.localToWorld(at);
        env.particles('smoke', at, 2, 0.3);
      }
    }
    // ---- sound and HUD
    const kindSound: 'prop' | 'jet' | 'rotor' = heli ? 'rotor' : p.jet ? 'jet' : 'prop';
    audio.setVehicle({ kind: 'other', speed: Math.hypot(s.v.x, s.v.z), throttle: s.throttle, rpm: s.rpm, aircraft: kindSound, skid: 0 });
    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.1;
      const r = flightReadout(s);
      st.set({
        speed: Math.round(Math.hypot(s.v.x, s.v.y, s.v.z) * 3.6),
        height: Math.round(Math.max(0, r.agl)),
        climb: r.vs,
        pitch: r.pitch,
        bank: r.bank,
        // compass bearing (0 = north = −y on the map, clockwise) from the plan heading (0 = +y, +π/2 = +x)
        heading: Math.PI - r.heading,
        stall: s.stall,
        onGround: s.onGround,
        gear: s.gear,
        damage: this.damage,
      });
    }
  }

  private onEvent(e: FlightEvent): void {
    const env = this.env;
    const id = this.v?.def.id ?? '';
    env.event?.({ ...e, aircraft: id });
    switch (e.kind) {
      case 'liftoff':
        if (!this.airborneOnce) env.toast(this.spec?.kind === 'helicopter' ? '🚁 ממריאים!' : '🛫 המראה!');
        this.airborneOnce = true;
        audio.play('whoosh', { volume: 0.4 });
        break;
      case 'touchdown':
        if (this.airborneOnce && e.impact < 1.6) env.toast('🛬 נחיתה רכה! כל הכבוד ⭐');
        audio.play('land', { volume: Math.min(1, 0.3 + e.impact * 0.2) });
        env.shake(Math.min(0.25, e.impact * 0.06));
        break;
      case 'bounce':
        audio.play('bounce', { volume: 0.6 });
        env.shake(0.3);
        break;
      case 'hard':
        audio.play('crunch', { volume: 0.8 });
        env.shake(0.65);
        this.hurt(0.25);
        env.toast('😬 אוי! נחיתה קשה');
        if (this.v) env.particles('spark', this.tmp.copy(this.v.holder.position).setY(this.v.holder.position.y + 0.3), 14, 1.2);
        break;
    }
  }

  private hurt(amount: number): void {
    this.damage = Math.min(1, this.damage + amount);
    useFlight.getState().set({ damage: this.damage });
  }

  /** keep the aircraft out of the buildings, walls and big props: bounce off */
  private collide(grid: Grid): void {
    const s = this.s!;
    this.q.set(s.q.x, s.q.y, s.q.z, s.q.w);
    for (const sp of this.samples) {
      const w = this.tmp.set(sp.x, sp.y, sp.z).applyQuaternion(this.q).add(this.tmp2.set(s.p.x, s.p.y, s.p.z));
      for (const b of grid.at(w.x, w.z)) {
        if (w.y <= b.y0 || w.y >= b.y1) continue;
        const c = Math.cos(-b.rotation);
        const sn = Math.sin(-b.rotation);
        const rx = w.x - b.x;
        const ry = w.z - b.y;
        const lx = rx * c - ry * sn;
        const ly = rx * sn + ry * c;
        const px = b.hw - Math.abs(lx);
        const py = b.hd - Math.abs(ly);
        if (px <= 0 || py <= 0) continue;
        const top = b.y1 - w.y;
        // just over the top edge while coming down: that is a roof landing (the ground function's)
        if (top < 0.6 && s.v.y <= 0.5) continue;
        let n: Vec3;
        let depth: number;
        if (top < Math.min(px, py) && top < 2.5) {
          n = v3(0, 1, 0);
          depth = top;
        } else if (px < py) {
          const sx = Math.sign(lx) || 1;
          const c2 = Math.cos(b.rotation);
          const s2 = Math.sin(b.rotation);
          n = v3(sx * c2, 0, sx * s2);
          depth = px;
        } else {
          const sy = Math.sign(ly) || 1;
          const c2 = Math.cos(b.rotation);
          const s2 = Math.sin(b.rotation);
          n = v3(-sy * s2, 0, sy * c2);
          depth = py;
        }
        if (b.id && this.env.strikeProp && this.params) {
          const loss = this.env.strikeProp(b.id,s.v.x,s.v.z,this.params.mass,w.y);
          if (loss !== null) {
            const dv = Math.hypot(s.v.x,s.v.z)*loss;
            s.v.x *= 1-loss;
            s.v.z *= 1-loss;
            if (dv>.5) this.bump(dv,w);
            continue;
          }
        }
        const push = Math.min(depth + 0.05, 3);
        s.p.x += n.x * push;
        s.p.y += n.y * push;
        s.p.z += n.z * push;
        const impact = bounceOff(s, n, 0.3);
        if (impact > 0.5) this.bump(impact, w);
        // (one obstacle per sample and step)
        break;
      }
    }
  }

  private bump(impact: number, at: THREE.Vector3): void {
    if (this.bumpT > 0) return;
    this.bumpT = 0.35;
    const env = this.env;
    env.shake(Math.min(1, 0.2 + impact / 25));
    if (impact > 4) {
      audio.play('crunch', { volume: Math.min(1, 0.4 + impact / 30) });
      env.particles('spark', at.clone(), Math.min(24, 6 + Math.round(impact)), 0.8);
      this.hurt(Math.min(0.35, impact / 90));
      if (impact > 12) env.toast('💥 בום! קפצנו מהקיר');
    } else audio.play('bounce', { volume: 0.5 });
  }

  /* ---------------------------------------------------------------- pilot and camera */

  placeRider(root: THREE.Object3D): void {
    const v = this.v;
    if (!v) return;
    const r: VehicleSpec['rider'] = v.def.vehicle!.rider;
    const h = v.holder;
    h.updateMatrixWorld();
    root.position.set(r.x, 0, r.z).applyMatrix4(h.matrixWorld);
    root.quaternion.copy(h.quaternion);
  }

  camera(cam: THREE.PerspectiveCamera, dt: number, view: { yaw: number; pitch: number; distance: number; dragging: boolean; firstPerson: boolean }): void {
    const v = this.v;
    const s = this.s;
    if (!v || !s) return;
    const h = v.holder;
    const meta = this.meta;
    const att = attitudeOf(s.q);
    const speed = Math.hypot(s.v.x, s.v.y, s.v.z);
    if (view.firstPerson) {
      const r = v.def.vehicle!.rider;
      h.updateMatrixWorld();
      cam.position.set(r.x * 0.4, r.y + 0.72, r.z + 0.15).applyMatrix4(h.matrixWorld);
      // look along the nose (the camera looks down its −Z)
      cam.quaternion.copy(h.quaternion).multiply(this.q.setFromAxisAngle(this.tmp.set(0, 1, 0), Math.PI));
      cam.quaternion.multiply(this.q.setFromAxisAngle(this.tmp.set(1, 0, 0), -0.08));
      return;
    }
    // where the aircraft is going: along the flight path when flying fast, else the nose
    const fast = !s.onGround && speed > 10;
    const pathYaw = fast ? Math.atan2(s.v.x, s.v.z) : att.heading;
    const pathPitch = fast ? Math.asin(Math.max(-1, Math.min(1, s.v.y / speed))) : 0;
    if (!view.dragging) {
      const wantYaw = pathYaw + Math.PI;
      const wantPitch = 0.2 - pathPitch * 0.75 + (s.onGround ? 0.05 : 0);
      const k = Math.min(1, dt * (this.camInit ? 2.4 : 60));
      view.yaw += wrap(wantYaw - view.yaw) * k;
      view.pitch += (wantPitch - view.pitch) * k;
    }
    this.camInit = true;
    const height = meta ? meta.size[1] : v.def.size.h;
    const pivot = this.tmp.set(h.position.x, h.position.y + height * 0.62, h.position.z);
    const dist = view.distance;
    const cp = Math.cos(view.pitch);
    cam.position.set(pivot.x + Math.sin(view.yaw) * cp * dist, pivot.y + Math.sin(view.pitch) * dist, pivot.z + Math.cos(view.yaw) * cp * dist);
    // never under the ground
    const g = this.env.world().groundAt(cam.position.x, cam.position.z) + 1.2;
    if (cam.position.y < g) cam.position.y = g;
    // look a little ahead of the aircraft
    this.camLook.set(pivot.x + Math.sin(pathYaw) * dist * 0.25, pivot.y, pivot.z + Math.cos(pathYaw) * dist * 0.25);
    // the horizon tilts a little with the bank (aeroplanes)
    const bank = this.spec?.kind === 'plane' && !s.onGround ? att.bank * 0.3 : 0;
    const fwd = this.tmp2.subVectors(this.camLook, cam.position).normalize();
    this.camUp.set(0, 1, 0).applyAxisAngle(fwd, bank);
    cam.up.copy(this.camUp);
    cam.lookAt(this.camLook);
    cam.up.set(0, 1, 0);
  }
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * How far one sees while flying, by the camera's height: the world's edge of the haze (`fog.far`, 620 m
 * on the ground) moves out to 2 km, the camera's far plane follows it, and the near plane moves out a
 * little (depth precision far away; not in the cockpit, whose panel is right in front of the eyes).
 */
export function flightRange(height: number, firstPerson: boolean): { near: number; far: number; fog: number } {
  const k = smooth(12, 320, height);
  const fog = 620 + (2000 - 620) * k;
  // the far plane also reaches the ground 6° below the horizon (where the sky panoramas end; Horizon.SKIRT)
  const far = Math.max(1200, fog + 150, Math.min(SKIRT - 500, 10 * height + 300));
  return { near: firstPerson ? 0.1 : 0.1 + 0.9 * smooth(5, 120, height), far, fog };
}
