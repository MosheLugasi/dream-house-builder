// Fiat 500 running gear and cabin: 15" multi-spoke alloys on 185/55 R15 tyres, 257 mm front discs and rear drums
// (1.2 8V), the driver's door, the light in-game cabin (body-colour dash fascia, round binnacle, centre screen above
// round vents, the high dash-mounted gear lever, retro seats with integrated headrests) and the cockpit rig.
import * as T from 'three';
import { Kit, M, bake } from '../../kit';
import type { WheelPart } from '../../types';
import type { BodyGeo } from '../_vehicleBody';
import { VM, latheX, memo, roadWheel, staticPart, type WheelSpec } from '../_vehicleParts';
import { registerRoadRig, roadGlass, roadPaint, type RoadRig } from '../_roadDetails';
import { doorDetails, fiatMats, sideWindow, wingMirror } from './fiat500Coach';
import { COCKPIT, DRL, FIAT, REPEATER, SIDE_GLASS, endField, onSurface } from './fiat500Shape';

const TAU = Math.PI * 2;
export const WHEEL: WheelSpec = { ...FIAT.wheel, style: 'alloy10' };

function near(model: T.Object3D, range = 18) {
  return new T.LOD().addLevel(model, 0).addLevel(new T.Group(), range, 0.1);
}

/** 15" alloy with eight pairs of slim spokes and a plain centre cap; the tyre has a moulded sidewall and tread grooves. */
export function fiatWheel(side: 1 | -1) {
  const { r, w, rimR } = WHEEL;
  const assembly = staticPart('fiat500-wheel', () => {
    const k = new Kit(),
      hw = w / 2;
    const alloy = VM.wheelAlloy();
    const shadow = memo('fiat:wheelShadow', () => new T.MeshStandardMaterial({ color: 0x2a2d31, metalness: 0.6, roughness: 0.35, name: 'fiat|wheelShadow' }));
    const profile: [number, number][] = [
      [rimR, -hw * 0.82],
      [rimR + 0.014, -hw * 0.98],
      [r - 0.045, -hw],
      [r - 0.012, -hw * 0.88],
      [r, -hw * 0.66],
    ];
    for (const groove of [-0.042, -0.014, 0.014, 0.042])
      profile.push([r, groove - 0.004], [r - 0.006, groove - 0.003], [r - 0.006, groove + 0.003], [r, groove + 0.004]);
    profile.push([r, hw * 0.66], [r - 0.008, hw * 0.84], [r - 0.024, hw * 0.95], [r - 0.048, hw], [rimR + 0.012, hw * 0.975], [rimR, hw * 0.86]);
    k.geo(latheX(profile, 60), VM.tire());
    // rim barrel and bright lip
    k.geo(
      latheX(
        [
          [rimR + 0.004, hw * 0.86],
          [rimR - 0.004, hw * 0.9],
          [rimR - 0.011, hw * 0.8],
          [rimR - 0.015, -hw * 0.75],
        ],
        60,
      ),
      alloy,
    );
    k.geo(new T.CircleGeometry(rimR - 0.01, 48).rotateY(-Math.PI / 2), VM.trim(), -hw * 0.6, 0, 0);
    // dished face: spokes run from the hub out and back to the lip
    const spoke = (angle: number) => {
      const pts: Array<[number, number, number]> = [
        [0.052, 0.012, hw * 0.62],
        [0.11, 0.0095, hw * 0.7],
        [rimR - 0.012, 0.0075, hw * 0.84],
      ];
      const verts: number[] = [],
        idx: number[] = [];
      pts.forEach(([rad, half, x], j) => {
        for (const [a, depth] of [
          [-1, -0.02],
          [-1, 0],
          [1, 0],
          [1, -0.02],
        ]) {
          const v = a * half;
          verts.push(x + depth, rad * Math.cos(angle) - v * Math.sin(angle), rad * Math.sin(angle) + v * Math.cos(angle));
        }
        if (!j) return;
        for (const u of [0, 1, 2]) {
          const q = j * 4 + u;
          idx.push(q - 4, q, q - 3, q, q + 1, q - 3);
        }
      });
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      k.geo(g, alloy);
    };
    for (let i = 0; i < 8; i++) for (const off of [-0.105, 0.105]) spoke((i * TAU) / 8 + off);
    k.geo(
      latheX(
        [
          [0.07, hw * 0.58],
          [0.066, hw * 0.66],
          [0.054, hw * 0.69],
          [0, hw * 0.7],
        ],
        40,
      ),
      alloy,
    );
    for (let i = 0; i < 4; i++) {
      const a = (i * TAU) / 4 + TAU / 16;
      k.geo(new T.CylinderGeometry(0.0085, 0.0085, 0.012, 8).rotateZ(Math.PI / 2), shadow, hw * 0.69, 0.045 * Math.cos(a), 0.045 * Math.sin(a));
    }
    k.geo(new T.CylinderGeometry(0.027, 0.029, 0.012, 32).rotateZ(Math.PI / 2), VM.cabin('#1b1d21'), hw * 0.72, 0, 0);
    k.geo(new T.CircleGeometry(0.022, 28).rotateY(Math.PI / 2), alloy, hw * 0.727, 0, 0);
    return k.g;
  });
  if (side < 0) assembly.rotation.y = Math.PI;
  const spin = new T.Group();
  spin.add(new T.LOD().addLevel(assembly, 0).addLevel(roadWheel(WHEEL, side, VM.wheelAlloy()), 19, 0.1));
  return spin;
}

/** Front: 257 mm ventilated discs with a floating calliper; rear: drums (the 1.2 has rear drum brakes). */
export function fiatBrakes(root: T.Group, wheels: WheelPart[]) {
  wheels.forEach(({ spin, steer }, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    const front = !!steer;
    const key = side + '/' + front;
    const turning = staticPart('fiat500-rotor' + key, () => {
      const k = new Kit();
      if (front) {
        k.geo(new T.RingGeometry(0.06, 0.1285, 48).rotateY((side * Math.PI) / 2), VM.brushed(), side * 0.03, 0, 0);
        k.geo(new T.CylinderGeometry(0.1285, 0.1285, 0.02, 48, 1, true).rotateZ(Math.PI / 2), VM.cabin('#3a3c40'), side * 0.02, 0, 0);
      } else {
        k.geo(new T.CylinderGeometry(0.112, 0.112, 0.05, 40, 1, true).rotateZ(Math.PI / 2), VM.cabin('#2d2f33'), side * 0.012, 0, 0);
        k.geo(new T.CircleGeometry(0.112, 40).rotateY((side * Math.PI) / 2), VM.cabin('#3d4045'), side * 0.037, 0, 0);
      }
      for (let n = 0; n < 4; n++) {
        const a = (n * TAU) / 4 + TAU / 16;
        k.geo(new T.CylinderGeometry(0.008, 0.008, 0.012, 6).rotateZ(Math.PI / 2), VM.brushed(), side * 0.04, 0.045 * Math.cos(a), 0.045 * Math.sin(a));
      }
      return k.g;
    });
    spin.add(near(turning));
    const fixed = near(
      staticPart('fiat500-caliper' + key, () => {
        const k = new Kit();
        if (front) {
          k.rbox(0.04, 0.11, 0.052, 0.016, VM.cabin('#2b2d31'), side * 0.04, -0.055, -0.112);
          k.box(0.01, 0.07, 0.01, VM.brushed(), side * 0.062, -0.035, -0.112);
        } else k.geo(new T.CircleGeometry(0.118, 32).rotateY((side * Math.PI) / 2), VM.cabin('#1f2124'), side * -0.016, 0, 0);
        return k.g;
      }),
    );
    fixed.name = 'caliper';
    if (steer) steer.add(fixed);
    else {
      fixed.position.copy(spin.position);
      root.add(fixed);
    }
  });
}

/** Door card of the in-game cabin (the GLB brings the detailed one). */
function doorCard(k: Kit, s: number, z: number, length: number, paint: T.Material) {
  k.rbox(0.06, 0.55, length, 0.03, VM.cabin('#2b2c30'), s * 0.725, 0.33, z);
  k.rbox(0.03, 0.09, length * 0.9, 0.015, paint, s * 0.7, 0.84, z);
  k.geo(new T.CylinderGeometry(0.068, 0.068, 0.02, 28).rotateZ(Math.PI / 2), VM.cabin('#111214'), s * 0.69, 0.47, z + length * 0.28);
  k.rbox(0.07, 0.05, 0.3, 0.02, VM.cabin('#3a3b40'), s * 0.685, 0.6, z - 0.05);
}

/** The driver's door on its front hinge: skin, window, seals, chrome belt strip, handle, mirror and the card. */
export function fiatDoor(root: T.Group, body: BodyGeo, color: string, studio: boolean, trim?: (k: Kit, paint: T.Material) => void) {
  const [d0, d1] = FIAT.door;
  const hinge = new T.Group();
  hinge.name = 'driver-hinge';
  hinge.position.set(body.sideX(d1, 0.8), 0, d1);
  const leaf = staticPart((studio ? 'studio|' : '') + 'fiat500-door|' + color, () => {
    const k = new Kit(),
      paint = roadPaint(color),
      skin = body.door!;
    k.geo(skin.paint, paint);
    k.geo(skin.glass, roadGlass());
    k.geo(skin.lining, VM.liner('#2e2f33'));
    sideWindow(k, body, 1, SIDE_GLASS[0][0], SIDE_GLASS[0][1]);
    doorDetails(k, body, 1, paint);
    wingMirror(k, 1, paint, body);
    if (trim) trim(k, paint);
    else doorCard(k, 1, (d0 + d1) / 2, d1 - d0 - 0.1, fiatFascia(color));
    return k.g;
  });
  leaf.position.copy(hinge.position).negate();
  hinge.add(leaf);
  root.add(hinge);
  return hinge;
}

/** Retro front seat with an integrated headrest, two-tone (centre panels in the seat colour). */
function lowSeat(k: Kit, x: number, z: number, y: number, centre: T.Material, frame: T.Material) {
  k.rbox(0.48, 0.11, 0.5, 0.045, frame, x, y - 0.11, z + 0.08, 2);
  k.rbox(0.3, 0.02, 0.42, 0.01, centre, x, y - 0.002, z + 0.09);
  const back = new Kit();
  back.rbox(0.47, 0.72, 0.11, 0.05, frame, 0, 0, 0, 2);
  back.rbox(0.29, 0.4, 0.02, 0.01, centre, 0, 0.1, 0.055);
  back.geo(new T.CylinderGeometry(0.05, 0.05, 0.03, 20).rotateX(Math.PI / 2), VM.cabin('#141518'), 0, 0.6, 0.0);
  const g = k.add(back.g, x, y - 0.02, z - 0.22);
  g.rotation.x = -0.16;
  k.box(0.36, y - 0.11 - 0.24, 0.38, VM.cabin('#1b1c1f'), x, 0.24, z + 0.08);
}

/**
 * The dash fascia and the door-card panels: body colour, but a smooth solid finish (painted plastic, no metallic
 * flake). One material per colour; the GLB's `fiat|fascia` slot resolves to it.
 */
export function fiatFascia(color: string) {
  return memo('fiat:fascia|' + color, () => {
    const m = new T.MeshPhysicalMaterial({ color, roughness: 0.3, metalness: 0.04, clearcoat: 0.7, clearcoatRoughness: 0.07 });
    m.name = 'fiat|fascia';
    return m;
  });
}

/** The light cabin of the in-game car (studio parts replace it in the GLB). */
export function lowCabin(k: Kit, fascia: T.Material, seats: string) {
  const { driverX: dx, hipZ: z, seatY: y } = FIAT;
  const dark = VM.cabin('#1c1d21'),
    soft = VM.cabin('#2a2b30');
  const centre = M.fabric(seats, 14);
  const frame = VM.cabin('#26272b');
  k.box(1.36, 0.03, 2.3, dark, 0, 0.22, -0.3);
  // dash top, body-colour fascia spanning the dash, the round binnacle and the centre stack
  k.rbox(1.38, 0.13, 0.24, 0.05, soft, 0, 0.87, z + 0.86);
  k.rbox(1.3, 0.1, 0.2, 0.04, soft, 0, 0.82, z + 1.07);
  k.rbox(1.3, 0.15, 0.05, 0.03, fascia, 0, 0.79, z + 0.75);
  k.geo(new T.CylinderGeometry(0.1, 0.105, 0.12, 32).rotateX(Math.PI / 2 - COCKPIT.dialTilt), soft, dx, COCKPIT.dialY + 0.005, z + 0.69);
  k.geo(new T.CircleGeometry(0.086, 32).rotateY(Math.PI).rotateX(COCKPIT.dialTilt), VM.cabin('#06080b'), dx, COCKPIT.dialY, z + 0.63);
  k.rbox(0.25, 0.4, 0.2, 0.04, dark, 0, 0.5, z + 0.72);
  k.rbox(0.15, 0.09, 0.02, 0.01, VM.cabin('#06080b'), 0, 0.875, z + 0.735);
  for (const s of [-1, 1]) {
    k.geo(new T.CylinderGeometry(0.03, 0.03, 0.02, 20).rotateX(Math.PI / 2), VM.cabin('#0d0e10'), s * 0.055, 0.79, z + 0.74);
    k.geo(new T.CylinderGeometry(0.036, 0.036, 0.02, 20).rotateX(Math.PI / 2), VM.cabin('#0d0e10'), s * 0.6, 0.875, z + 0.74);
  }
  // the gear lever high on the centre stack
  k.rod([0, 0.64, z + 0.64], [0, 0.7, z + 0.56], 0.012, VM.cabin('#111214'), 0.009, 10);
  k.sphere(0.028, VM.brushed(), 0, 0.71, z + 0.55, 1, 1, 1, 14);
  k.rbox(0.18, 0.1, 0.4, 0.03, dark, 0, 0.24, z + 0.26);
  // steering column shroud
  k.rod([dx, COCKPIT.wheelY - 0.09, z + 0.62], [dx, COCKPIT.wheelY - 0.03, z + 0.5], 0.04, dark, 0.035, 12);
  for (const s of [-1, 1]) {
    lowSeat(k, s * dx, z, y, centre, frame);
    doorCard(k, s, -0.45, 0.4, fascia);
    if (s < 0) doorCard(k, s, 0.15, 0.95, fascia);
  }
  // rear bench with two shaped places
  k.rbox(1.1, 0.12, 0.46, 0.05, frame, 0, y - 0.15, -1.04);
  for (const s of [-1, 1]) k.rbox(0.36, 0.02, 0.36, 0.01, centre, s * 0.27, y - 0.032, -1.03);
  const back = k.rbox(1.1, 0.6, 0.1, 0.05, frame, 0, y - 0.09, -1.3);
  back.rotation.x = -0.2;
  k.box(1.2, 0.025, 0.36, VM.cabin('#202124'), 0, 0.93, -1.46);
}

/* ------------------------------------------------------------------ instruments */

type Sim = { rpm: number; gear: number; controls: { throttle: number; brake: number } };
/** Canvas regions shared by the round binnacle display and the centre screen (one 1072 × 240 upload). */
export const CLUSTER = { w: 1072, h: 240, dial: [0, 240] as const, screen: [640, 1072] as const };

/**
 * The 500's single round binnacle: the speedometer on the outer ring, the tachometer on an inner arc, the gear
 * (a manual: 1–5, R, N) and fuel in the middle; and the 5" Uconnect screen. No logos or wordmarks.
 */
export function drawCluster(ctx: CanvasRenderingContext2D, speed: number, sim: Sim, signals: number[]) {
  ctx.fillStyle = '#05070a';
  ctx.fillRect(0, 0, CLUSTER.w, CLUSTER.h);
  const cx = 120,
    cy = 120;
  const label = (str: string, x: number, y: number, size: number, color = '#f3f6f8', weight = 'bold') => {
    ctx.fillStyle = color;
    ctx.font = weight + ' ' + size + 'px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(str, x, y);
  };
  // outer speedometer: 0..200 km/h over 260°
  const sweep = (v: number, max: number, a0 = 0.65, span = 1.45) => Math.PI * (a0 + (span * v) / max);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#2b3138';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 116, 0, TAU);
  ctx.stroke();
  for (let v = 0; v <= 200; v += 10) {
    const a = sweep(v, 200),
      major = v % 20 === 0;
    ctx.strokeStyle = '#e9eef2';
    ctx.lineWidth = major ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 110, cy + Math.sin(a) * 110);
    ctx.lineTo(cx + Math.cos(a) * (major ? 96 : 102), cy + Math.sin(a) * (major ? 96 : 102));
    ctx.stroke();
    if (major) label(String(v), cx + Math.cos(a) * 83, cy + Math.sin(a) * 83, 14);
  }
  // inner tachometer arc 0..7 ×1000 rpm, red from 6
  const rpm = sim.rpm / 1000;
  for (let n = 0; n <= 7; n += 0.5) {
    const a = sweep(n, 7, 0.75, 1.25);
    ctx.strokeStyle = n >= 6 ? '#ff4433' : '#9fb3c2';
    ctx.lineWidth = n % 1 ? 1.5 : 3;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * 66, cy + Math.sin(a) * 66);
    ctx.lineTo(cx + Math.cos(a) * (n % 1 ? 61 : 57), cy + Math.sin(a) * (n % 1 ? 61 : 57));
    ctx.stroke();
  }
  ctx.strokeStyle = '#d83a2c';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, 71, sweep(0, 7, 0.75, 1.25), sweep(Math.min(7, rpm), 7, 0.75, 1.25));
  ctx.stroke();
  const a = sweep(Math.min(205, speed), 200);
  ctx.strokeStyle = '#ff5a2a';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(a) * 14, cy - Math.sin(a) * 14);
  ctx.lineTo(cx + Math.cos(a) * 108, cy + Math.sin(a) * 108);
  ctx.stroke();
  ctx.fillStyle = '#1a1e24';
  ctx.beginPath();
  ctx.arc(cx, cy, 44, 0, TAU);
  ctx.fill();
  label(String(Math.round(speed)), cx, cy - 8, 30);
  label('km/h', cx, cy + 14, 11, '#9fb3c2', 'normal');
  label(sim.gear < 0 ? 'R' : sim.gear === 0 ? 'N' : String(sim.gear), cx, cy + 32, 15, '#7fd3ff');
  // fuel bar along the bottom of the dial
  ctx.fillStyle = '#2b3138';
  ctx.fillRect(cx - 34, 205, 68, 6);
  ctx.fillStyle = '#e9eef2';
  ctx.fillRect(cx - 34, 205, 49, 6);
  signals.forEach((on, i) => {
    if (on) label(i ? '▶' : '◀', cx + (i ? 46 : -46), 30, 18, '#4fff85');
  });
  // ---- the 5" Uconnect screen: clock, radio and a trip page with throttle / brake
  const x0 = CLUSTER.screen[0];
  ctx.fillStyle = '#0b1118';
  ctx.fillRect(x0, 0, 432, 240);
  ctx.fillStyle = '#162433';
  ctx.fillRect(x0, 0, 432, 40);
  label('FM  99.5', x0 + 110, 20, 22, '#eaf2f8');
  label('12:00', x0 + 360, 20, 20, '#eaf2f8', 'normal');
  label('♪', x0 + 60, 110, 64, '#d9534f');
  label('ECO', x0 + 300, 92, 22, '#8fe0a0');
  const bar = (caption: string, value: number, y: number, color: string) => {
    label(caption, x0 + 216, y, 16, '#9fb3c2', 'normal');
    ctx.fillStyle = '#25313d';
    ctx.fillRect(x0 + 120, y + 14, 260, 10);
    ctx.fillStyle = color;
    ctx.fillRect(x0 + 120, y + 14, 260 * Math.min(1, Math.max(0, value)), 10);
  };
  bar('▲', sim.controls.throttle, 150, '#8fe0a0');
  bar('■', sim.controls.brake, 190, '#ff755c');
}

/* ------------------------------------------------------------------ the cockpit rig */

function signalGeometry(body: BodyGeo) {
  return memo('fiat500:signals', () => {
    // front: the lower arc of the day lamp's ring; rear: the amber bar at the foot of the tail lamp; side repeater
    const out: T.BufferGeometry[] = [];
    for (const end of [1, -1] as const) {
      const k = new Kit();
      const field = endField('fiat500', body.paint, end);
      const { line, face, ellipse, rounded } = onSurface(k, field, 1);
      if (end > 0) line(ellipse(DRL.x, DRL.y, DRL.rx - 0.003, DRL.ry - 0.003, 36).slice(19, 36), VM.trim(), 0.0045, 0.0125);
      else face(rounded(0.632, 0.632, 0.742, 0.663, 0.012, 4), VM.trim(), 0.0115, 0.008);
      out.push((bake(k.g).children[0] as T.Mesh).geometry);
    }
    const rz = REPEATER.z,
      ry = REPEATER.y;
    out.push(new T.SphereGeometry(0.0215, 14, 8).scale(0.35, 0.45, 1.25).translate(body.sideX(rz, ry) - 0.003, ry, rz));
    return out;
  });
}

/**
 * The cockpit rig (the `RoadRig` contract: door hinge, steering wheel, displays, live mirrors, blinkers, eye).
 * `cluster` draws the 500's own round binnacle and centre screen; `footprint` sizes the contact shadow.
 */
export function installFiatCabin(root: T.Group, hinge: T.Group, body: BodyGeo) {
  const { driverX: dx, hipZ: z, seatY: y } = FIAT;
  // steering wheel: two-tone three-spoke wheel with a round hub (the GLB swaps in the detailed one)
  const wheel = staticPart('fiat500-steering', () => {
    const k = new Kit(),
      dark = VM.cabin('#17181b');
    k.geo(new T.TorusGeometry(0.183, 0.016, 12, 64), dark);
    for (const s of [-1, 1]) k.rbox(0.13, 0.04, 0.02, 0.01, dark, s * 0.1, -0.03, 0.005);
    k.rbox(0.04, 0.12, 0.02, 0.01, dark, 0, -0.16, 0.005);
    k.geo(new T.CylinderGeometry(0.06, 0.062, 0.05, 32).rotateX(Math.PI / 2), dark, 0, -0.008, -0.012);
    return k.g;
  });
  wheel.rotation.order = 'XYZ';
  wheel.rotation.x = COCKPIT.wheelTilt;
  wheel.position.set(dx, COCKPIT.wheelY, COCKPIT.wheelZ);
  root.add(wheel);
  const panel = new T.Mesh(new T.CircleGeometry(0.078, 48), VM.cabin('#080d12'));
  panel.position.set(dx, COCKPIT.dialY, COCKPIT.dialZ);
  panel.rotation.set(COCKPIT.dialTilt, Math.PI, 0);
  const consoleScreen = new T.Mesh(new T.PlaneGeometry(0.128, 0.072), VM.cabin('#080d12'));
  consoleScreen.position.set(0, 0.905, z + 0.744);
  consoleScreen.rotation.set(0.18, Math.PI, 0);
  for (const screen of [panel, consoleScreen]) {
    const uv = screen.geometry.attributes.uv;
    const [a, c] = screen === panel ? CLUSTER.dial : CLUSTER.screen;
    for (let i = 0; i < uv.count; i++) uv.setX(i, (a + uv.getX(i) * (c - a)) / CLUSTER.w);
  }
  root.add(panel, consoleScreen);
  const mirrorZ = 0.598 - 0.0355,
    mirrorX = FIAT.mirrors / 2 - 0.088;
  const mirrors = [-1, 0, 1].map((side) => {
    const geo = new T.PlaneGeometry(side ? 0.158 : 0.22, side ? 0.09 : 0.06);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, 0.5 + side * 0.316 + (0.5 - uv.getX(i)) * (side ? 0.342 : 0.62), 0.5 + (uv.getY(i) - 0.5) * (side ? 0.94 : 0.84));
    const m = new T.Mesh(geo, M.chrome());
    m.rotation.y = Math.PI;
    if (side) m.position.set(side * mirrorX, 1.002, mirrorZ - 0.001);
    else {
      // glued high on the windscreen by a short stem
      m.position.set(0.02, 1.29, 0.287);
      const k = new Kit(),
        dark = VM.cabin('#1c1d20');
      k.rbox(0.235, 0.072, 0.03, 0.02, dark, 0.02, 1.254, 0.304);
      k.rod([0.02, 1.31, 0.312], [0.02, 1.328, 0.343], 0.009, dark, 0.012, 10);
      k.rbox(0.05, 0.008, 0.035, 0.003, dark, 0.02, 1.326, 0.352).rotation.x = -0.53;
      root.add(k.g);
    }
    if (side === 1) {
      m.position.sub(hinge.position);
      hinge.add(m);
    } else root.add(m);
    return m;
  });
  const geos = signalGeometry(body);
  const signals = [1, -1].map((side) => {
    const mat = new T.MeshStandardMaterial({ color: 0x63350e, emissive: 0xff7300, emissiveIntensity: 0 });
    const g = new T.Group();
    for (const geo of geos) g.add(new T.Mesh(geo, mat));
    g.scale.x = side;
    // the mirrored group flips the winding: draw both faces of these small lenses
    mat.side = side < 0 ? T.BackSide : T.FrontSide;
    root.add(g);
    return mat;
  });
  const rear = root.children.filter((c) => c.name === 'caliper');
  const rig = {
    gt: false,
    hinge,
    wheel,
    panel: panel as unknown as RoadRig['panel'],
    consoleScreen,
    mirrors: mirrors as unknown as RoadRig['mirrors'],
    signals,
    eye: new T.Vector3(dx, y + 0.682, z - 0.065),
    open: false,
    signal: 0,
    clock: 0,
    footprint: [FIAT.d, FIAT.w] as [number, number],
    cluster(ctx: CanvasRenderingContext2D, speed: number, sim: Sim) {
      drawCluster(
        ctx,
        speed,
        sim,
        signals.map((m) => m.emissiveIntensity),
      );
    },
    key(code: string, speed: number) {
      if (code === 'KeyO') {
        if (Math.abs(speed) < 0.15) this.open = !this.open;
        return true;
      }
      const val = code === 'Comma' ? 1 : code === 'Period' ? 2 : code === 'Slash' ? 3 : 0;
      if (!val) return false;
      this.signal = this.signal === val ? 0 : val;
      this.clock = 0;
      return true;
    },
    update(dt: number, speed: number, steer: number) {
      if (Math.abs(speed) > 0.15) this.open = false;
      hinge.rotation.y = T.MathUtils.damp(hinge.rotation.y, this.open ? -1.08 : 0, 9, dt);
      if (Math.abs(hinge.rotation.y) < 0.001) hinge.rotation.y = 0;
      // 2.9 turns lock to lock for ~0.56 rad at the road wheels: about 16 : 1
      wheel.rotation.z = steer * 16;
      rear.forEach((c, i) => c.position.copy(root.userData.wheels[i + 2].spin.position));
      this.clock = (this.clock + dt) % 0.78;
      signals.forEach((m, i) => (m.emissiveIntensity = this.signal & (1 << i) && this.clock < 0.39 ? 5 : 0));
    },
    reset() {
      this.signal = 0;
      this.open = false;
      this.clock = 0;
      this.update(1, 0, 0);
      hinge.rotation.y = 0;
    },
  };
  registerRoadRig(root, rig);
  return rig;
}
