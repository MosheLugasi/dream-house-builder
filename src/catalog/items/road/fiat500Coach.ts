// Fiat 500 coachwork details laid on the lofted skin: the round headlamps low on the nose with the round LED day
// lamps above them, the chrome "whisker" between the day lamps, the smiling lower intake, the tall rear lamps with
// body-colour centres, the chrome belt strip, window seals, wipers, mirrors, spoiler and shut lines.
import * as T from 'three';
import { Kit } from '../../kit';
import type { BodyGeo } from '../_vehicleBody';
import { VM, memo, plate } from '../_vehicleParts';
import {
  DRL,
  FIAT,
  GLASS,
  REPEATER,
  SHUT,
  SIDE_GLASS,
  ZF,
  ZR,
  endField,
  fiatQuarter,
  fiatSweep,
  onSurface,
  railEdge,
  sideGlassTop,
  type XY,
  type XYZ,
} from './fiat500Shape';

const mix = T.MathUtils.lerp,
  smoothstep = T.MathUtils.smoothstep;
export function fiatMats() {
  return memo('fiat:mats', () => {
    const named = <M extends T.Material>(name: string, m: M) => {
      m.name = 'fiat|' + name;
      return m;
    };
    return {
      chrome: VM.chrome(),
      satin: named('satin', new T.MeshPhysicalMaterial({ color: 0xc9ced4, metalness: 0.85, roughness: 0.24, envMapIntensity: 1.4 })),
      gloss: named('gloss', new T.MeshPhysicalMaterial({ color: 0x07090c, roughness: 0.18, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 })),
      seal: VM.cabin('#0b0c0e'),
      mesh: named('mesh', new T.MeshStandardMaterial({ color: 0x15171a, roughness: 0.7, metalness: 0.1 })),
      grain: named('grain', new T.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.66, metalness: 0 })),
      reflector: named('reflector', new T.MeshPhysicalMaterial({ color: 0xdfe3e8, metalness: 1, roughness: 0.12, envMapIntensity: 1.5 })),
      lens: named('lens', new T.MeshPhysicalMaterial({ color: 0xeef4f8, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.22, clearcoat: 1, depthWrite: false })),
      amberLens: named('amberLens', new T.MeshPhysicalMaterial({ color: 0xc8771c, roughness: 0.12, clearcoat: 1, metalness: 0.1 })),
      redLens: VM.cabin('#5d0a11'),
      rubber: VM.cabin('#121315'),
    };
  });
}

/** y of the skin (paint or glass) under (x, z), from above */
function topProbe(body: BodyGeo) {
  return memo('fiat:top|' + body.paint.uuid, () => {
    const mesh = new T.Mesh(body.paint, new T.MeshBasicMaterial({ side: T.DoubleSide }));
    const glass = new T.Mesh(body.glass, new T.MeshBasicMaterial({ side: T.DoubleSide }));
    const ray = new T.Raycaster();
    // (each probe is a ray against every triangle of the skin, and the spoiler asks once per vertex of
    // its extrusion – at only a handful of distinct points: remember them)
    const seen = new Map<string, number>();
    return (x: number, z: number) => {
      const key = `${x},${z}`;
      let y = seen.get(key);
      if (y === undefined) {
        ray.set(new T.Vector3(x, 3, z), new T.Vector3(0, -1, 0));
        const hit = ray.intersectObjects([mesh, glass], false)[0];
        y = hit ? hit.point.y : NaN;
        seen.set(key, y);
      }
      return y;
    };
  });
}

/** The nose of one side `s`: day lamp, headlamp, whisker, intake, fog lamp, bonnet shut line. */
function nose(k: Kit, body: BodyGeo, s: number) {
  const field = endField('fiat500', body.paint, 1);
  const { face, line, ellipse, rounded, seat } = onSurface(k, field, s);
  const m = fiatMats();
  // ---- the LED day lamp (an "O" ring) high on the corner of the clamshell, above its shut line
  const drl: XY = [DRL.x, DRL.y];
  face(ellipse(...drl, DRL.rx + 0.008, DRL.ry + 0.008, 40), m.gloss, 0.004, 0.012);
  line(ellipse(...drl, DRL.rx + 0.008, DRL.ry + 0.008, 40), m.chrome, 0.0058, 0.006, true);
  line(ellipse(...drl, DRL.rx - 0.016, DRL.ry - 0.014, 32), VM.lamp(), 0.0068, 0.011, true);
  face(ellipse(drl[0], drl[1], 0.022, 0.017, 20), m.reflector, 0.009, 0.01);
  line(ellipse(...drl, DRL.rx - 0.003, DRL.ry - 0.003, 36).slice(19, 36), m.amberLens, 0.0035, 0.01);
  // ---- the chrome whiskers: a moustache from day lamp to day lamp, dipping in the middle (no emblem)
  const reach = DRL.x - DRL.rx - 0.004;
  const mid = (x: number) => 0.781 + 0.012 * (x / reach) ** 1.8;
  const thick = (x: number) => 0.0105 - 0.0035 * (x / reach);
  const whisker: XY[] = [];
  for (let i = 0; i <= 16; i++) {
    const x = (reach * i) / 16;
    whisker.push([x, mid(x) + thick(x)]);
  }
  for (let i = 16; i >= 0; i--) {
    const x = (reach * i) / 16;
    whisker.push([x, mid(x) - thick(x)]);
  }
  face(whisker, m.chrome, 0.009, 0.012);
  // a dark shadow line under it, so the bright bar reads against light paint
  line(
    whisker.slice(17).map(([x, y]): XY => [x, y - 0.004]),
    m.gloss,
    0.0028,
    0.004,
  );
  // ---- the big round headlamp low on the nose: chrome bezel, dark housing, reflector, projector and clear lens
  seat(0.522, 0.605, 0.55, (l) => {
    l.geo(new T.TorusGeometry(0.093, 0.0075, 10, 64), m.chrome, 0, 0, 0.004);
    l.geo(
      new T.LatheGeometry(
        [
          [0.094, 0.002],
          [0.09, -0.004],
          [0.084, -0.022],
          [0.04, -0.036],
          [0.0, -0.038],
        ].map(([r, z]) => new T.Vector2(r, z)),
        48,
      ).rotateX(Math.PI / 2),
      m.gloss,
    );
    l.geo(
      new T.LatheGeometry(
        [
          [0.079, -0.012],
          [0.066, -0.021],
          [0.046, -0.028],
          [0.028, -0.031],
        ].map(([r, z]) => new T.Vector2(r, z)),
        48,
      ).rotateX(Math.PI / 2),
      VM.headUnit(),
    );
    l.geo(new T.TorusGeometry(0.046, 0.004, 8, 40), m.chrome, 0, 0, -0.015);
    l.geo(new T.SphereGeometry(0.03, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), VM.headUnit(), 0, 0, -0.022);
    l.geo(new T.CircleGeometry(0.03, 24), m.gloss, 0, 0, -0.024);
    l.rbox(0.13, 0.008, 0.006, 0.003, m.chrome, 0, -0.003, -0.006);
    l.geo(new T.SphereGeometry(0.0905, 40, 12, 0, Math.PI * 2, 0, 0.34).rotateX(Math.PI / 2).translate(0, 0, -0.079), m.lens);
  });
  // ---- the smiling lower intake: chrome-ringed, its ends sweeping up around the fog lamps
  const smile: XY[] = [];
  const W = 0.6;
  for (let i = 0; i <= 14; i++) {
    const x = (0.52 * i) / 14;
    smile.push([x, 0.372 + 0.03 * (x / W) ** 2.2]);
  }
  for (let i = 0; i <= 10; i++) {
    // the round outer end
    const a = Math.PI / 2 - (i / 10) * Math.PI;
    smile.push([0.52 + 0.075 * Math.cos(a), 0.334 + 0.058 * Math.sin(a)]);
  }
  for (let i = 14; i >= 0; i--) {
    const x = (0.52 * i) / 14;
    smile.push([x, 0.242 + 0.034 * (x / W) ** 2.4]);
  }
  face(smile, m.mesh, 0.002);
  line(smile, m.chrome, 0.0082, 0.009);
  // honeycomb mesh: rows of small cells inside the opening
  for (let j = 0; j < 5; j++) {
    const y = 0.262 + j * 0.022;
    const pts: XY[] = [];
    for (let i = 0; i <= 10; i++) {
      const x = (0.43 * i) / 10;
      pts.push([x, y + 0.03 * (x / W) ** 2.3 * (1 - j * 0.1)]);
    }
    line(pts, m.grain, 0.0042, 0.006);
  }
  seat(0.525, 0.33, 0.6, (l) => {
    l.geo(new T.TorusGeometry(0.037, 0.005, 8, 36), m.chrome, 0, 0, 0.002);
    l.geo(new T.CircleGeometry(0.036, 32), m.gloss, 0, 0, -0.004);
    l.geo(new T.CircleGeometry(0.025, 28), VM.headUnit(), 0, 0, -0.002);
    l.geo(new T.SphereGeometry(0.037, 24, 8, 0, Math.PI * 2, 0, 0.42).rotateX(Math.PI / 2).translate(0, 0, -0.033), m.lens);
  });
  // ---- the bumper's black lower lip
  line(
    [
      [0, 0.232],
      [0.3, 0.236],
      [0.52, 0.248],
      [0.64, 0.272],
    ],
    m.grain,
    0.012,
    0.004,
  );
  // ---- the clamshell bonnet's shut line: across the nose under the day lamps, up round the corner, back along the wing
  const top = topProbe(body);
  const shut: XYZ[] = [];
  for (let i = 0; i <= 16; i++) {
    const x = (0.66 * i) / 16;
    shut.push(field.at(x, SHUT.front + 0.006 * (x / 0.66) ** 2, 0.0012, s));
  }
  // round the corner on the nose's own surface, then run back along the wing where the sweep has ended
  for (const [x, y] of [
    [0.69, 0.721],
    [0.72, 0.729],
    [0.745, 0.739],
    [0.765, 0.749],
  ])
    shut.push(field.at(x, y, 0.0012, s));
  for (let i = 0; i <= 14; i++) {
    const z = mix(1.34, GLASS.cowl + 0.03, i / 14);
    const y = mix(0.755, body.beltAt(z) - 0.022, smoothstep((1.34 - z) / 0.3, 0, 1));
    shut.push([s * (body.sideX(z, y) + 0.0012), y, z]);
  }
  k.geo(new T.TubeGeometry(new T.CatmullRomCurve3(shut.map((p) => new T.Vector3(...p))), 120, 0.0034, 5), VM.cabin('#1a1c1f'));
  // washer jets on the bonnet
  const jz = GLASS.cowl + 0.08;
  k.sphere(0.008, m.grain, s * 0.2, top(0.2, jz) + 0.002, jz, 1.4, 0.6, 1.8, 10);
}

/** The tail of one side: rear lamp, tailgate trim, bumper insert, reflectors and the fog / reversing lamp. */
function tail(k: Kit, body: BodyGeo, s: number, paint: T.Material) {
  const field = endField('fiat500', body.paint, -1);
  const { face, line, rounded, strip } = onSurface(k, field, s);
  const m = fiatMats();
  // ---- the rear window sits in a body-colour frame (the tailgate's) with a black border
  const glassField = endField('fiat500-rear', [body.paint, body.glass], -1);
  const frame = onSurface(k, glassField, s);
  // the opening: a rounded trapezoid, its top under the spoiler
  const low = body.topAt(GLASS.rearLow),
    high = body.topAt(GLASS.rearTop);
  const y0 = low + 0.026,
    y1 = high - 0.062;
  const hole: XY[] = [];
  for (let i = 0; i <= 12; i++) {
    const a = -Math.PI / 2 + (i / 12) * Math.PI;
    hole.push([(a > 0 ? 0.36 : 0.39) + 0.075 * Math.cos(a) * (a > 0 ? 1 : 1.25), (a > 0 ? y1 - 0.075 : y0 + 0.056) + 0.075 * Math.sin(a) * (a > 0 ? 1 : 0.75)]);
  }
  const split = (y0 + y1) / 2;
  const window: XY[] = [[0, y0], ...hole.filter((p) => p[1] < split), ...hole.filter((p) => p[1] >= split), [0, y1]];
  // outer edge just past the glass: up the roof rail's inner edge, then over the roof's crown above the glass
  const edge: XY[] = [];
  for (let i = 0; i <= 14; i++) {
    const [x, y] = railEdge(body, mix(GLASS.rearLow, GLASS.rearTop, i / 14));
    edge.push([x + 0.014, i ? y : y - 0.03]);
  }
  const [xt, yt] = railEdge(body, GLASS.rearTop);
  edge.push([xt * 0.6, yt + 0.035], [0.2, high + 0.006]);
  frame.face([[0, low - 0.03], ...edge, [0, high + 0.012], [0, y1], ...[...window].reverse().slice(1, -1), [0, y0]], paint, 0.0035, 0.018);
  frame.line(window.slice(1, -1), m.gloss, 0.012, 0.0015);
  // ---- the tall rear lamp: red ring around a body-colour centre
  const outer = rounded(0.588, 0.618, 0.77, 0.945, 0.055, 7);
  face(outer, m.gloss, 0.003, 0.012);
  face(rounded(0.594, 0.624, 0.764, 0.939, 0.05, 7), VM.tailUnit(), 0.0075, 0.01);
  line(outer, m.rubber, 0.004, 0.004, true);
  const inner = rounded(0.628, 0.676, 0.732, 0.893, 0.03, 6);
  face(inner, paint, 0.012, 0.01);
  line(inner, m.chrome, 0.0035, 0.012, true);
  line(rounded(0.606, 0.636, 0.753, 0.926, 0.04, 7), VM.tail(), 0.0032, 0.011, true);
  face(rounded(0.632, 0.632, 0.73, 0.663, 0.012, 4), m.amberLens, 0.0095, 0.008);
  // ---- tailgate: chrome strip over the number plate, plate recess and its lamp
  face(strip(0.268, 0.778, 0.806, 0.012, 4), m.chrome, 0.006, 0.012);
  face(strip(0.272, 0.582, 0.722, 0.03, 5), m.grain, 0.002, 0.02);
  line(
    [
      [0.272, 0.72],
      [0.272, 0.585],
    ],
    m.seal,
    0.003,
    0.004,
  );
  face(rounded(0.05, 0.712, 0.1, 0.72, 0.003, 2), m.lens, 0.004, 0.01);
  // ---- tailgate shut line (the lamps stay on the body): from under the spoiler down the C-pillar beside the
  // window frame, in over the lamp, down beside it and across over the bumper
  const pillar: XY[] = [];
  for (let i = 0; i <= 10; i++) {
    const [x, y] = railEdge(body, mix(GLASS.rearTop + 0.02, GLASS.rearLow, i / 10));
    pillar.push([x + 0.03, y]);
  }
  frame.line(
    [...pillar, [0.6, 0.972], [0.577, 0.955], [0.574, 0.75], [0.566, 0.6], [0.52, 0.548], [0, 0.545]],
    VM.cabin('#24272b'),
    0.0026,
    0.0012,
  );
  // ---- the rear bumper's top edge under the lamps, round the corner to the arch
  const seam: XY[] = [];
  for (let i = 0; i <= 18; i++) {
    const x = (0.8 * i) / 18;
    seam.push([x, 0.6 - 0.012 * (x / 0.8) ** 3]);
  }
  line(seam, VM.cabin('#1a1c1f'), 0.0028, 0.0012);
  // ---- rear bumper: dark insert with reflectors, a fog lamp (driver's side) and a reversing lamp (the other)
  const insert: XY[] = [
    [0, 0.33],
    [0.44, 0.33],
    [0.58, 0.318],
    [0.7, 0.29],
    [0.74, 0.27],
    [0.73, 0.262],
    [0, 0.262],
  ];
  face(insert, m.grain, 0.004, 0.02);
  line(insert.slice(0, 5), m.seal, 0.004, 0.006);
  face(rounded(0.36, 0.262, 0.46, 0.3, 0.018, 4), s > 0 ? VM.tailUnit() : VM.reverseUnit(), 0.008, 0.01);
  face(rounded(0.6, 0.355, 0.7, 0.378, 0.011, 4), m.redLens, 0.005, 0.01);
  // ---- exhaust under the bumper (driver's side)
  if (s > 0) {
    const p = field.at(0.38, 0.22, 0, 1);
    k.rod([p[0], 0.196, p[2] + 0.18], [p[0], 0.19, p[2] - 0.012], 0.024, m.satin, 0.026, 18);
    k.rod([p[0], 0.19, p[2] - 0.011], [p[0], 0.19, p[2] - 0.014], 0.019, m.gloss, 0.019, 18);
  }
}

/** Window edge on the body side: base (belt) or top (under the roof rail) at station z. */
export function windowEdge(body: BodyGeo, z: number, top: boolean, s: number, out = 0.003): XYZ {
  const y = body.beltAt(z) + (top ? sideGlassTop(body, z) * fiatQuarter(z) : 0);
  return [s * (body.sideX(z, y) + out), y, z];
}
function tube(k: Kit, pts: XYZ[], r: number, mat: T.Material, radial = 6) {
  if (pts.length < 2) return;
  k.geo(new T.TubeGeometry(new T.CatmullRomCurve3(pts.map((p) => new T.Vector3(...p))), pts.length * 2, r, radial), mat);
}
/** Seals around one side window and the chrome belt strip below it. */
export function sideWindow(k: Kit, body: BodyGeo, s: number, start: number, end: number) {
  const m = fiatMats();
  for (const top of [false, true]) {
    const path = Array.from({ length: 29 }, (_, i) => windowEdge(body, mix(start, end, i / 28), top, s));
    tube(k, path, 0.0105, m.seal);
  }
  for (const z of [start, end]) tube(k, [windowEdge(body, z, true, s), windowEdge(body, z, false, s)], 0.01, m.seal);
  const chrome = Array.from({ length: 29 }, (_, i): XYZ => {
    const z = mix(start, end, i / 28);
    const y = body.beltAt(z) - 0.012;
    return [s * (body.sideX(z, y) + 0.006), y, z];
  });
  tube(k, chrome, 0.0068, m.chrome, 8);
}

/** Body-colour mirror on a short stalk at the front corner of the door window; its outer edge sets the width. */
export function wingMirror(k: Kit, s: number, paint: T.Material, body: BodyGeo) {
  const m = fiatMats();
  const z = 0.598,
    y = 1.002;
  const rx = 0.088,
    outer = FIAT.mirrors / 2;
  const cx = outer - rx;
  const base = body.sideX(z, body.beltAt(z) + 0.02);
  // sail plate at the window's corner and the arm
  k.rbox(0.03, 0.07, 0.1, 0.012, m.grain, s * (base + 0.004), body.beltAt(z) - 0.005, z + 0.01);
  k.rod([s * (base + 0.01), y - 0.035, z + 0.01], [s * (cx - 0.06), y - 0.02, z + 0.01], 0.022, m.grain, 0.018, 12);
  k.rbox(2 * rx, 0.118, 0.088, 0.04, paint, s * cx, y - 0.059, z + 0.012, 4);
  k.rbox(2 * rx - 0.004, 0.104, 0.01, 0.03, m.grain, s * cx, y - 0.052, z - 0.03, 3);
  k.geo(new T.PlaneGeometry(2 * rx - 0.016, 0.092).rotateY(Math.PI), m.chrome, s * cx, y, z - 0.0355);
  k.rbox(0.055, 0.01, 0.006, 0.003, m.amberLens, s * (cx + 0.012), y - 0.05, z + 0.03).rotation.y = s * 0.35;
}

/** Side trim of both sides (the driver's door window, handle and mirror ride on the door: `doorTrim`). */
export function sideTrim(k: Kit, body: BodyGeo, paint: T.Material) {
  const m = fiatMats();
  const [d0, d1] = FIAT.door;
  for (const s of [-1, 1] as const) {
    if (s < 0) {
      sideWindow(k, body, s, SIDE_GLASS[0][0], SIDE_GLASS[0][1]);
      doorDetails(k, body, s, paint);
    }
    sideWindow(k, body, s, SIDE_GLASS[1][0], SIDE_GLASS[1][1]);
    // B-pillar: a black applique between the two windows
    const a = windowEdge(body, -0.407, false, s, 0.006),
      c = windowEdge(body, -0.407, true, s, 0.006);
    const cover = k.rbox(0.012, Math.hypot(a[0] - c[0], a[1] - c[1]), 0.084, 0.004, m.gloss, (a[0] + c[0]) / 2, 0, -0.407);
    cover.position.y = (a[1] + c[1]) / 2;
    cover.rotation.z = s * Math.atan2(Math.abs(a[0] - c[0]), c[1] - a[1]);
    // door shut lines
    for (const z of [d0, d1]) k.geo(body.seam(z, [s], 0.2), VM.cabin('#2a2c30'));
    if (s < 0) wingMirror(k, s, paint, body);
    // rolled wheel arch lips
    for (const z of [ZF, ZR]) {
      const lip: XYZ[] = [];
      const R = FIAT.wheel.r + 0.044;
      for (let i = 0; i <= 34; i++) {
        const t = (Math.PI * i) / 34,
          y = Math.sin(t) * R + FIAT.wheel.r,
          dz = Math.cos(t) * R;
        const zz = z + dz;
        lip.push([s * (body.sideX(zz, y) - 0.0105), y, fiatSweep(body.sideX(zz, y), y, zz)]);
      }
      tube(k, lip, 0.011, paint);
    }
    // side repeater on the front wing (a dark lens; the live blinker is the rig's)
    const rz = REPEATER.z,
      ry = REPEATER.y;
    k.sphere(0.02, m.amberLens, s * (body.sideX(rz, ry) - 0.004), ry, rz, 0.35, 0.45, 1.25, 12);
    // fuel filler flap on the passenger's rear wing
    if (s < 0) {
      const ring: XYZ[] = Array.from({ length: 25 }, (_, i) => {
        const a = (2 * Math.PI * i) / 24;
        const z = -1.02 + 0.058 * Math.cos(a),
          y = 0.84 + 0.05 * Math.sin(a);
        return [-(body.sideX(z, y) + 0.0015), y, z];
      });
      tube(k, ring, 0.0022, VM.cabin('#2a2c30'), 4);
    }
    // windscreen and rear window seals along the A- and C-pillars
    for (const [from, to] of [[GLASS.header + 0.02, GLASS.cowl - 0.005]]) {
      const edge: XYZ[] = [];
      for (let i = 0; i <= 22; i++) {
        const [x, y, z] = railEdge(body, mix(from, to, i / 22));
        edge.push([s * (x + 0.002), y + 0.003, z]);
      }
      tube(k, edge, 0.0075, m.seal);
    }
  }
  // the seal across the base of the windscreen and the parked wipers
  const top = topProbe(body);
  const base: XYZ[] = [];
  for (let i = -12; i <= 12; i++) {
    const x = i * 0.05;
    base.push([x, top(x, GLASS.cowl - 0.012) + 0.003, GLASS.cowl - 0.012]);
  }
  tube(k, base, 0.008, m.seal);
  for (const s of [-1, 1]) {
    const blade: XYZ[] = [];
    for (let i = 0; i <= 10; i++) {
      const x = s * 0.07 + (i - 5) * 0.052 + (s < 0 ? 0.03 : -0.02),
        z = GLASS.cowl - 0.05 - 0.02 * (i / 10);
      blade.push([x, top(x, z) + 0.009, z]);
    }
    tube(k, blade, 0.0055, m.rubber);
    const pivot: XYZ = [s * 0.36 - 0.12, top(s * 0.36 - 0.12, GLASS.cowl + 0.035) + 0.008, GLASS.cowl + 0.035];
    k.rod(pivot, blade[5], 0.005, m.gloss, 0.004, 6);
    k.sphere(0.012, m.gloss, ...pivot, 1, 0.6, 1, 12);
  }
}

/** Door-side details that also exist on the moving driver's door (side `s`). */
export function doorDetails(k: Kit, body: BodyGeo, s: number, paint: T.Material) {
  const m = fiatMats();
  // pull handle near the rear of the door
  const hz = -0.22,
    hy = body.beltAt(hz) - 0.118;
  const x = body.sideX(hz, hy);
  k.rbox(0.006, 0.034, 0.122, 0.005, m.gloss, s * (x + 0.001), hy - 0.017, hz);
  k.rbox(0.026, 0.026, 0.14, 0.012, paint, s * (x + 0.012), hy - 0.013, hz + 0.004);
  k.rbox(0.012, 0.012, 0.03, 0.004, m.grain, s * (x + 0.01), hy - 0.006, hz - 0.075);
}

/** Roof spoiler with the third brake lamp, rear wiper and the short raked aerial. */
function roof(k: Kit, body: BodyGeo, paint: T.Material) {
  const m = fiatMats();
  const top = topProbe(body);
  const z0 = GLASS.rearTop + 0.04;
  // the spoiler: a body-colour lip that carries the roof on over the rear window
  // profile (along, up): flush with the roof at its root, thin trailing edge rolled under
  const L = 0.1;
  const shape = new T.Shape();
  shape.moveTo(0, 0.0015);
  shape.bezierCurveTo(0.035, 0.003, 0.07, 0.002, L - 0.008, -0.003);
  shape.quadraticCurveTo(L + 0.002, -0.006, L - 0.002, -0.014);
  shape.quadraticCurveTo(L - 0.006, -0.02, L - 0.02, -0.02);
  shape.bezierCurveTo(0.06, -0.021, 0.03, -0.024, 0, -0.03);
  shape.closePath();
  const half = 0.47;
  const g = new T.ExtrudeGeometry(shape, { depth: 2 * half, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.028, bevelSegments: 4, curveSegments: 8 });
  g.translate(0, 0, -half);
  // bend it to the roof: across on the crown, along on the roof's own slope, curving down a little more
  const slope = (top(0, z0 + 0.03) - top(0, z0 - 0.03)) / 0.06;
  const drop = (along: number) => along * slope + 0.6 * along * along;
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const along = p.getX(i),
      across = p.getZ(i);
    p.setXYZ(i, across, top(across, z0) + p.getY(i) - drop(along), z0 - along);
  }
  g.computeVertexNormals();
  k.geo(g, paint);
  // the third brake lamp set into the spoiler's rolled trailing edge, facing back
  const lamp = k.rbox(0.28, 0.008, 0.006, 0.003, VM.tail(), 0, top(0, z0) - drop(L) - 0.0135, z0 - L - 0.0005);
  lamp.rotation.x = -0.5;
  // rear wiper parked on the rear window
  const wz = fiatSweep(0, body.topAt(GLASS.rearLow), GLASS.rearLow) + 0.03;
  const hub: XYZ = [0, top(0, wz) + 0.006, wz - 0.01];
  k.sphere(0.016, m.gloss, ...hub, 1, 0.8, 1, 12);
  const arm: XYZ[] = [];
  for (let i = 0; i <= 8; i++) {
    const x = 0.04 + i * 0.045,
      z = wz + 0.015 + i * 0.004;
    arm.push([x, top(x, z) + 0.008, z]);
  }
  tube(k, arm, 0.005, m.rubber);
  // short aerial raked back at the rear of the roof
  const az = -1.25,
    ay = top(0, az);
  k.sphere(0.022, m.gloss, 0, ay, az, 1, 0.5, 1.6, 14);
  k.rod([0, ay + 0.008, az + 0.01], [0, FIAT.h - 0.006, az - 0.17], 0.0045, m.gloss, 0.0025, 6);
}

/** All exterior detail of the shell (the driver's door carries its own: `doorDetails`, `sideWindow`, mirror). */
export function coachwork(k: Kit, body: BodyGeo, paint: T.Material) {
  for (const s of [-1, 1]) {
    nose(k, body, s);
    tail(k, body, s, paint);
  }
  sideTrim(k, body, paint);
  roof(k, body, paint);
  const fz = endField('fiat500', body.paint, 1).z(0, 0.452);
  plate(k, '16-500-16', 0.452, fz + 0.006, 'front', 0.46, 0.105);
  const rz = endField('fiat500', body.paint, -1).z(0, 0.648);
  plate(k, '16-500-16', 0.648, rz - 0.008, 'rear', 0.46, 0.105);
}
