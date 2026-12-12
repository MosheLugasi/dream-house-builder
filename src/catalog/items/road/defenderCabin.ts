/**
 * The Defender's cabin: rubber floor, upright seats in two rows and the load space, the dashboard around
 * its exposed cross-car beam (passenger grab handle on the beam, the touch screen floating above it, the
 * short gear selector on the centre stack below it), door cards with their exposed fixings, and the shared
 * cockpit rig (`installCabin`) re-fitted to this cabin: steering wheel, cluster, screen, mirrors, indicators
 * and the driver's eye. Driver on the left (+X).
 */
import * as THREE from 'three';
import { Kit } from '../../kit';
import { VM, memo, staticPart } from '../_vehicleParts';
import { installCabin } from '../_roadDetails';
import { seatFabric } from '../_vehicleModels';
import { fill, front, rear, roundRect } from './defenderSurface';
import { HEAD, MIRROR, TAIL } from './defenderTrim';
import { DOOR, LENGTH, SEAT, WIDTH } from './defenderSpec';

function mat<T extends THREE.Material>(key: string, make: () => T): T {
  return memo('defender:' + key, () => {
    const m = make();
    m.name = 'defender|' + key;
    return m;
  });
}
/** soft-touch dash and door tops */
export const soft = () => mat('soft', () => new THREE.MeshStandardMaterial({ color: 0x29292a, roughness: 0.86 }));
/** grained hard plastics lower down */
export const hard = () => mat('hard', () => new THREE.MeshStandardMaterial({ color: 0x1f2021, roughness: 0.74 }));
/** the powder-coated magnesium cross-car beam */
export const magnesium = () => mat('magnesium', () => new THREE.MeshStandardMaterial({ color: 0x75787c, roughness: 0.55, metalness: 0.45 }));
/** rubber floor and mats */
export const rubber = () => mat('rubber', () => new THREE.MeshStandardMaterial({ color: 0x232426, roughness: 0.95 }));
/** gloss black of screens' housings and switch panels */
export const piano = () => mat('piano', () => new THREE.MeshPhysicalMaterial({ color: 0x07080a, roughness: 0.15, metalness: 0.2, clearcoat: 1 }));
/** contrast stitching */
export const stitch = () => mat('stitch', () => new THREE.MeshStandardMaterial({ color: 0x8b8a86, roughness: 0.7 }));
/** steering-wheel leather */
const hide = () => mat('hide', () => new THREE.MeshStandardMaterial({ color: 0x1a1a1b, roughness: 0.6 }));
const bright = () => mat('bright', () => new THREE.MeshPhysicalMaterial({ color: 0xb9bec4, roughness: 0.25, metalness: 0.95 }));

const FLOOR = 0.55;

/** an upright seat with side bolsters, fluted centre panels and stitch lines; hips at (x, z), cushion top at y */
export function seat(k: Kit, x: number, z: number, y: number, m: THREE.Material, w = 0.53) {
  const base = hard();
  // cushion: bolsters either side of a fluted centre
  k.rbox(w, 0.11, 0.52, 0.045, m, x, y - 0.11, z + 0.06, 2);
  for (const s of [-1, 1]) k.rbox(0.085, 0.13, 0.5, 0.04, m, x + s * (w / 2 - 0.042), y - 0.1, z + 0.06, 2);
  for (const dz of [-0.06, 0.05, 0.16]) k.box(w - 0.19, 0.004, 0.006, stitch(), x, y + 0.0, z + dz);
  // backrest: reclined 12 degrees from upright, bolsters, flutes, headrest
  const back = new Kit();
  back.rbox(w, 0.7, 0.13, 0.05, m, 0, 0, 0, 2);
  for (const s of [-1, 1]) back.rbox(0.09, 0.62, 0.15, 0.045, m, s * (w / 2 - 0.045), 0.04, 0.012, 2);
  for (const dy of [0.16, 0.3, 0.44]) back.box(w - 0.2, 0.006, 0.004, stitch(), 0, dy, 0.066);
  back.rbox(0.27, 0.19, 0.11, 0.045, m, 0, 0.78, -0.01, 2);
  for (const s of [-1, 1]) back.rod([s * 0.07, 0.68, -0.01], [s * 0.07, 0.79, -0.01], 0.006, bright(), 0.006, 6);
  const g = k.sub(back, x, y - 0.05, z - 0.25);
  g.rotation.x = -0.21;
  // runners and the frame down to the floor
  k.rbox(w * 0.84, y - 0.11 - FLOOR - 0.01, 0.44, 0.02, base, x, FLOOR + 0.01, z + 0.03);
  for (const s of [-1, 1]) k.box(0.03, 0.025, 0.6, VM.trim(), x + s * 0.19, FLOOR, z + 0.05);
}

/** the second-row 40/20/40 bench, a step higher than the front seats */
function bench(k: Kit, m: THREE.Material) {
  const z = -0.93,
    y = 0.9;
  for (const [x, w] of [
    [-0.43, 0.56],
    [0, 0.3],
    [0.43, 0.56],
  ]) {
    k.rbox(w - 0.01, 0.12, 0.5, 0.04, m, x, y - 0.12, z + 0.05, 2);
    const back = new Kit();
    back.rbox(w - 0.01, 0.66, 0.12, 0.045, m, 0, 0, 0, 2);
    if (w > 0.4) back.rbox(0.25, 0.17, 0.1, 0.04, m, 0, 0.72, -0.01, 2);
    for (const dy of [0.2, 0.36]) back.box(w - 0.12, 0.005, 0.004, stitch(), 0, dy, 0.061);
    k.sub(back, x, y - 0.04, z - 0.24).rotation.x = -0.24;
    k.box(w - 0.12, 0.004, 0.006, stitch(), x, y, z + 0.06);
  }
  k.rbox(1.4, y - 0.12 - FLOOR, 0.44, 0.02, hard(), 0, FLOOR, z + 0.05);
}

function dashboard(k: Kit, hi: boolean) {
  const xd = SEAT.x;
  // firewall and the footwells rising to it
  k.box(1.74, 0.5, 0.04, hard(), 0, FLOOR, 1.12);
  const toe = k.box(1.7, 0.02, 0.4, rubber(), 0, FLOOR + 0.08, 0.95);
  toe.rotation.x = -0.55;
  // the padded upper dash under the windscreen, an open shelf below it on the passenger side
  k.rbox(1.76, 0.08, 0.44, 0.032, soft(), 0, 1.155, 1.08, 3);
  k.rbox(1.74, 0.06, 0.06, 0.025, soft(), 0, 1.115, 0.89, 2);
  k.rbox(0.6, 0.012, 0.14, 0.006, rubber(), -0.5, 1.112, 0.83);
  // lower dash face
  k.rbox(1.72, 0.27, 0.08, 0.03, hard(), 0, 0.8, 0.9, 2);
  // the cross-car beam, exposed across the cabin, and its brackets
  const beam = k.rbox(1.64, 0.06, 0.07, 0.012, magnesium(), 0, 1.05, 0.8, 2);
  beam.castShadow = true;
  for (const x of [-0.8, -0.25, 0.25, 0.8]) k.rbox(0.045, 0.1, 0.09, 0.01, magnesium(), x, 1.02, 0.83);
  // grab handle on the beam in front of the passenger
  for (const x of [-0.62, -0.28]) k.rod([x, 1.1, 0.79], [x, 1.16, 0.775], 0.012, hide(), 0.012, 10);
  k.rod([-0.635, 1.163, 0.772], [-0.265, 1.163, 0.772], 0.016, hide(), 0.016, 12);
  // glovebox below the beam, the knee panel on the driver's side
  k.rbox(0.58, 0.17, 0.06, 0.02, hard(), -0.47, 0.86, 0.85);
  k.rbox(0.07, 0.014, 0.012, 0.005, magnesium(), -0.47, 0.995, 0.815);
  k.rbox(0.6, 0.2, 0.1, 0.03, hard(), xd, 0.8, 0.84);
  // driver's display under its hood
  k.rbox(0.44, 0.032, 0.15, 0.014, soft(), xd, 1.245, 0.81, 2);
  for (const s of [-1, 1]) k.rbox(0.02, 0.15, 0.13, 0.008, soft(), xd + s * 0.205, 1.1, 0.82);
  k.rbox(0.4, 0.15, 0.02, 0.01, piano(), xd, 1.105, 0.815);
  // steering column shroud and stalks
  k.rod([xd, 1.13, 0.6], [xd, 1.07, 0.85], 0.045, hard(), 0.06, 18);
  for (const s of [-1, 1]) k.rbox(0.07, 0.014, 0.02, 0.006, hard(), xd + s * 0.085, 1.13, 0.62).rotation.z = s * 0.2;
  // the touch screen's housing floating above the beam, vents either side and at the ends
  const housing = k.rbox(0.25, 0.145, 0.03, 0.014, piano(), 0, 1.125, 0.817);
  housing.rotation.x = -0.12;
  for (const x of [-0.2, 0.2, -0.76, 0.76]) {
    k.rbox(0.1, 0.075, 0.03, 0.012, piano(), x, 1.13, 0.84);
    for (let i = 0; i < 4; i++) k.box(0.086, 0.004, 0.02, magnesium(), x, 1.14 + i * 0.016, 0.828);
  }
  // centre stack under the beam: climate panel with its knobs, the short gear selector, the cubby
  k.rbox(0.38, 0.21, 0.08, 0.02, piano(), 0, 0.83, 0.84);
  for (const x of [-0.12, 0.12]) {
    k.rod([x, 0.98, 0.8], [x, 0.98, 0.77], 0.026, bright(), 0.025, 24);
    k.geo(new THREE.CircleGeometry(0.019, 20).rotateY(Math.PI), VM.cabin('#0d1a22'), x, 0.98, 0.769);
  }
  for (let i = 0; i < 5; i++) k.rbox(0.03, 0.018, 0.01, 0.004, hard(), -0.06 + i * 0.03, 0.965, 0.795);
  k.rbox(0.07, 0.05, 0.05, 0.02, hard(), 0.05, 0.88, 0.78);
  k.rod([0.05, 0.905, 0.77], [0.05, 0.925, 0.71], 0.016, hide(), 0.02, 14);
  k.sphere(0.022, hide(), 0.05, 0.93, 0.7, 1, 0.9, 1.2);
  // centre console between the seats, armrest and cup holders
  k.rbox(0.25, 0.27, 0.62, 0.04, hard(), 0, FLOOR, 0.15);
  k.rbox(0.24, 0.06, 0.32, 0.03, soft(), 0, FLOOR + 0.27, 0.0);
  for (const z of [0.33, 0.42]) k.rod([0, FLOOR + 0.271, z], [0, FLOOR + 0.27, z], 0.04, VM.trim(), 0.04, 18);
  // pedals
  k.rbox(0.09, 0.07, 0.014, 0.008, rubber(), xd - 0.05, 0.62, 0.86).rotation.x = -0.4;
  k.rbox(0.045, 0.14, 0.012, 0.006, rubber(), xd + 0.13, 0.6, 0.88).rotation.x = -0.35;
  // the beam's exposed bolt heads
  if (hi) for (let i = 0; i < 7; i++) k.rod([-0.75 + i * 0.25, 1.08, 0.764], [-0.75 + i * 0.25, 1.08, 0.762], 0.006, bright(), 0.006, 8);
}

/** door card for a door between z0 and z1 on side s: armrest, pull, speaker, bin and the exposed fixings */
function card(k: Kit, s: number, z0: number, z1: number) {
  const x = s * 0.875,
    mid = (z0 + z1) / 2,
    span = z1 - z0;
  k.rbox(0.05, 0.42, span - 0.06, 0.02, hard(), x - s * 0.01, 0.6, mid);
  k.rbox(0.04, 0.16, span - 0.08, 0.02, soft(), x - s * 0.012, 1.02, mid);
  k.rbox(0.1, 0.05, span * 0.45, 0.02, soft(), x - s * 0.05, 0.93, mid - span * 0.1);
  k.rbox(0.03, 0.03, 0.14, 0.01, magnesium(), x - s * 0.06, 0.99, mid + span * 0.12);
  k.geo(new THREE.CircleGeometry(0.075, 24).rotateY((-s * Math.PI) / 2), VM.trim(), x - s * 0.036, 0.72, mid + span * 0.28);
  k.rbox(0.05, 0.08, span * 0.5, 0.015, rubber(), x - s * 0.04, 0.62, mid - span * 0.12);
  for (let i = 0; i < 3; i++) k.rod([x - s * 0.031, 1.09, z0 + 0.12 + i * (span - 0.24) / 2], [x - s * 0.036, 1.09, z0 + 0.12 + i * (span - 0.24) / 2], 0.007, bright(), 0.007, 8);
}

export function cabin(k: Kit, c: Record<string, string>, hi = false, seatMat?: THREE.Material) {
  const m = seatMat ?? seatFabric(c);
  // rubber floor with its ribs, the transmission tunnel, the load floor
  k.box(1.74, 0.02, 2.4, rubber(), 0, FLOOR - 0.02, -0.25);
  for (let i = 0; i < 9; i++) k.box(1.6, 0.004, 0.012, VM.trim(), 0, FLOOR, -1.2 + i * 0.25);
  k.rbox(0.3, 0.12, 2.0, 0.03, rubber(), 0, FLOOR - 0.02, -0.2);
  k.box(1.76, 0.03, 0.9, rubber(), 0, 0.76, -1.75);
  k.box(1.74, 0.22, 0.05, hard(), 0, FLOOR, -1.3);
  for (const s of [-1, 1]) {
    seat(k, s * SEAT.x, SEAT.z, SEAT.y, m);
    // load space trims and the wheel-arch boxes
    k.rbox(0.04, 0.42, 0.85, 0.015, hard(), s * 0.84, 0.76, -1.75);
    k.rbox(0.22, 0.24, 0.7, 0.04, hard(), s * 0.76, 0.76, -1.62);
  }
  bench(k, m);
  dashboard(k, hi);
  // door cards: the passenger's front door and both rear doors (the driver's is on the door)
  card(k, -1, DOOR[0] + 0.02, DOOR[1] - 0.02);
  for (const s of [-1, 1]) card(k, s, -1.08, -0.24);
  // headliner details: sun visors, the overhead console
  for (const s of [-1, 1]) k.rbox(0.42, 0.022, 0.18, 0.01, VM.liner('#4a4946'), s * 0.4, 1.875, 0.74);
  k.rbox(0.3, 0.04, 0.2, 0.015, hard(), 0, 1.87, 0.66);
}

export function doorCard(k: Kit) {
  card(k, 1, DOOR[0] + 0.02, DOOR[1] - 0.02);
}

/* ---------------------------------------------------------------- steering wheel and the rig */

/** the chunky steering wheel, wheel plane XY, the driver at -Z (shared with the studio recipe) */
export function handwheel(k: Kit, hi = false) {
  const leather = hide(),
    trim = piano();
  k.geo(new THREE.TorusGeometry(0.185, 0.0195, hi ? 16 : 10, hi ? 72 : 48), leather);
  // horizontal spokes with the switch pads
  for (const s of [-1, 1]) {
    k.rbox(0.13, 0.055, 0.03, 0.014, leather, s * 0.11, -0.03, 0.006);
    k.rbox(0.075, 0.038, 0.006, 0.008, trim, s * 0.105, -0.02, -0.011);
    for (let i = 0; i < 3; i++) k.rbox(0.012, 0.009, 0.004, 0.002, VM.cabin('#8b9096'), s * (0.085 + i * 0.019), -0.002, -0.015);
    // lower spokes meeting under the hub
    k.rod([s * 0.03, -0.06, 0.004], [s * 0.05, -0.17, 0.0], 0.016, leather, 0.014, 10);
  }
  k.rbox(0.085, 0.032, 0.03, 0.012, leather, 0, -0.18, -0.002);
  // hub: rounded square airbag cover, blank
  k.rbox(0.15, 0.12, 0.07, 0.035, leather, 0, -0.085, 0.01);
  k.rbox(0.05, 0.022, 0.004, 0.01, bright(), 0, -0.022, -0.026);
  return k;
}

function signalMeshes(root: THREE.Group, hinge: THREE.Group, signals: THREE.Material[]) {
  signals.forEach((m, i) => {
    const s = i === 0 ? 1 : -1;
    const k = new Kit();
    // front: the amber arc under the round lamp
    const cx = s * HEAD.x - s * 0.012;
    const p = front.at(cx, HEAD.y - 0.07);
    k.geo(new THREE.TorusGeometry(0.083, 0.0045, 6, 24, Math.PI * 0.5).rotateZ(-Math.PI * 0.75), m, cx, HEAD.y + 0.004, p.z - 0.016);
    // rear: the middle element of the tail lamp column
    const xm = (s * (TAIL.x0 + TAIL.x1)) / 2,
      hw = (TAIL.x1 - TAIL.x0) / 2 - 0.014;
    k.geo(fill(rear, roundRect(xm - hw, xm + hw, 0.93, 1.075, 0.012, 3), 0.009, 2), m);
    root.add(k.g);
    // repeater along the outer edge of the mirror head
    const r = new Kit();
    r.rbox(0.008, 0.014, 0.07, 0.004, m, s * (MIRROR.x + MIRROR.w / 2 - 0.004), MIRROR.y - MIRROR.h / 2 + 0.02, MIRROR.z + 0.02);
    if (s > 0) {
      r.g.position.sub(hinge.position);
      hinge.add(r.g);
    } else root.add(r.g);
  });
}

/** the shared cockpit rig, re-fitted: own wheel, cluster, screen, mirrors, indicators and eye */
export function fitCockpit(root: THREE.Group, hinge: THREE.Group) {
  const before = new Set(root.children);
  const rig = installCabin(root, hinge, false, SEAT.z, SEAT.y, WIDTH, LENGTH);
  // drop the indicator rods and the mirror housing laid out for the saloon
  for (const o of root.children.filter((c) => !before.has(c))) {
    if (o === rig.wheel || o === rig.panel || o === rig.consoleScreen || (rig.mirrors as THREE.Object3D[]).includes(o)) continue;
    o.removeFromParent();
  }
  const wheel = staticPart('defender-steering', () => handwheel(new Kit()).g);
  rig.wheel.clear();
  rig.wheel.add(...wheel.children);
  rig.wheel.position.set(SEAT.x, 1.19, 0.44);
  rig.wheel.rotation.x = 0.4;
  // 12.3" driver display under its hood, 10" touch screen above the beam
  rig.panel.position.set(SEAT.x, 1.18, 0.803);
  rig.panel.rotation.set(0.12, Math.PI, 0);
  rig.panel.scale.set(1.08, 1.12, 1);
  rig.consoleScreen.position.set(0, 1.198, 0.8);
  rig.consoleScreen.rotation.set(0.12, Math.PI, 0);
  rig.consoleScreen.scale.setScalar(1.05);
  const [left, centre, right] = rig.mirrors;
  for (const [m, s] of [
    [left, -1],
    [right, 1],
  ] as const) {
    m.position.set(s * MIRROR.x, MIRROR.y, MIRROR.z - MIRROR.d / 2 - 0.009);
    m.scale.set(1.02, 1.95, 1);
    if (s > 0) m.position.sub(hinge.position);
  }
  // the rear-view mirror hangs from the top of the windscreen
  centre.position.set(0.0, 1.765, 0.79);
  centre.rotation.set(0.08, Math.PI, 0);
  const housing = new Kit();
  housing.rbox(0.27, 0.082, 0.032, 0.014, hard(), 0, 1.722, 0.808);
  housing.rod([0, 1.8, 0.81], [0, 1.9, 0.86], 0.012, hard(), 0.016, 10);
  housing.rbox(0.07, 0.03, 0.08, 0.015, hard(), 0, 1.89, 0.86);
  root.add(housing.g);
  signalMeshes(root, hinge, rig.signals);
  rig.eye.set(SEAT.x, SEAT.y + 0.68, SEAT.z - 0.05);
  // the rig extras read by the cockpit view (`RigExtras` in render3d/drive/CockpitView.ts): own instruments and
  // the contact shadow's footprint (length incl. the spare wheel, body width)
  Object.assign(rig, {
    footprint: [5.02, 2.0] as [number, number],
    cluster(ctx: CanvasRenderingContext2D, speed: number, sim: Sim) {
      drawCluster(
        ctx,
        speed,
        sim,
        rig.signals.map((m) => m.emissiveIntensity),
      );
    },
  });
  return rig;
}

type Sim = { rpm: number; gear: number; aLat: number; aLong: number; controls: { throttle: number; brake: number } };

/**
 * The instrument canvas (1072 × 240: the driver display on the left 640 px, the touch screen on the rest): a diesel
 * rev dial to 6000 rpm, red from 4500, a 240 km/h speed dial, digital speed and gear, and on the centre screen a
 * g-meter with throttle and brake bars. Amber on black; no marks or lettering beyond the engine and gearbox.
 */
export function drawCluster(ctx: CanvasRenderingContext2D, speed: number, sim: Sim, signals: number[]) {
  const accent = '#ffb347';
  ctx.fillStyle = '#07090c';
  ctx.fillRect(0, 0, 1072, 240);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const label = (str: string, x: number, y: number, size: number, color = '#fff') => {
    ctx.fillStyle = color;
    ctx.font = 'bold ' + size + 'px system-ui';
    ctx.fillText(str, x, y);
  };
  const dial = (x: number, value: number, limit: number, step: number, units: string, red = Infinity) => {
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
      const color = n >= red ? '#ff4f40' : '#f3ece2';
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
  };
  // centre screen: g-meter, throttle and brake
  ctx.strokeStyle = '#4a3b26';
  ctx.lineWidth = 3;
  for (const r of [38, 80]) {
    ctx.beginPath();
    ctx.arc(748, 111, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = '#4a3b26';
  ctx.fillRect(747, 31, 2, 160);
  ctx.fillRect(668, 110, 160, 2);
  const scale = 80 / Math.max(9.81, Math.hypot(sim.aLat, sim.aLong));
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(748 - sim.aLat * scale, 111 - sim.aLong * scale, 10, 0, Math.PI * 2);
  ctx.fill();
  label((Math.hypot(sim.aLong, sim.aLat) / 9.81).toFixed(2) + ' G', 748, 215, 24);
  label('D300   •   AWD', 945, 40, 26, accent);
  const bar = (caption: string, value: number, y: number, color: string) => {
    label(caption, 945, y, 21);
    ctx.fillStyle = '#3d3122';
    ctx.fillRect(860, y + 19, 170, 12);
    ctx.fillStyle = color;
    ctx.fillRect(860, y + 19, value * 170, 12);
  };
  bar('THROTTLE', sim.controls.throttle, 92, accent);
  bar('BRAKE', sim.controls.brake, 164, '#ff755c');
  // driver display
  dial(122, sim.rpm / 1000, 6, 1, '×1000', 4.5);
  dial(518, speed, 240, 40, 'km/h');
  label(String(Math.round(speed)), 320, 103, 76);
  label('km/h', 320, 153, 20, accent);
  label(sim.gear < 0 ? 'R' : 'D' + sim.gear, 320, 201, 31);
  label('D300  8AT', 320, 31, 20, accent);
  signals.forEach((v, i) => {
    if (v) label(i ? '▶' : '◀', i ? 397 : 243, 36, 30, '#4fff85');
  });
}
