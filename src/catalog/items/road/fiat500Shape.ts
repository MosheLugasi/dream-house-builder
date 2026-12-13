// Fiat 500 (type 312, 2015 facelift) body: real dimensions, the lofted section curves and a surface field of
// the rounded nose and tail that the lamps, grilles and trims follow. Metres; +Z forward, +X the driver's side
// (left), +Y up, origin on the ground under the middle of the body.
import * as T from 'three';
import { Kit } from '../../kit';
import type { BodyGeo, BodySpec, Key } from '../_vehicleBody';
import { memo } from '../_vehicleParts';

/**
 * Fiat 500 1.2 8V 69 hp (2015+ facelift), three-door hatchback. Fiat Chrysler technical data / auto-data.net
 * (312 facelift 2015): length 3571, width 1627 (1866 over the mirrors), height 1488, wheelbase 2300,
 * track 1413 front / 1407 rear (mm). Overhangs 704 front / 567 rear are measured from side views (the two add
 * up to length − wheelbase). Tyres 185/55 R15 (Lounge alloys; 175/65 R14 on the Pop has the same 0.292 m radius).
 */
export const FIAT = {
  id: 'car-fiat500-2016',
  d: 3.571,
  w: 1.627,
  h: 1.488,
  mirrors: 1.866,
  wheelbase: 2.3,
  trackF: 1.413,
  trackR: 1.407,
  overhangF: 0.704,
  /** 185/55 R15: 15 × 25.4 / 2 + 0.55 × 185 mm */
  wheel: { r: 0.292, w: 0.185, rimR: 0.197 },
  /** driver's hip (x, z) and seat height: the 500 sits its driver high and upright */
  driverX: 0.345,
  hipZ: -0.255,
  seatY: 0.565,
  /** driver's door: rear and front (hinge) stations */
  door: [-0.4, 0.705] as [number, number],
};
/**
 * Driver's controls: the wheel hub and its rake, and the round binnacle. The wheel's rim passes just over the
 * binnacle from the driver's eye, so the whole dial reads through the wheel's upper opening.
 */
export const COCKPIT = {
  wheelY: FIAT.seatY + 0.35,
  wheelZ: FIAT.hipZ + 0.505,
  wheelTilt: 0.43,
  dialY: 0.96,
  dialZ: FIAT.hipZ + 0.632,
  dialTilt: 0.2,
};
export const F = FIAT.d / 2 - 0.012;
export const ZF = FIAT.d / 2 - FIAT.overhangF;
export const ZR = ZF - FIAT.wheelbase;
export const HALF = FIAT.w / 2;

const smooth = T.MathUtils.smoothstep;
export type XY = [number, number];
export type XYZ = [number, number, number];

/** Length of the swept nose and tail (they end just ahead of / behind the wheel arches). */
const NOSE = 0.42,
  TAIL = 0.3;
/**
 * The rounded ends: every vertex in the last few decimetres is pulled back by a corner term (plan view: the nose
 * is a round arc, the tail broad with round corners) and a depth term by height (the face rolls into the bonnet
 * above the lamps and tucks under the bumper; the tailgate leans in above the bumper).
 */
export function fiatSweep(x: number, y: number, z: number): number {
  const front = z > 0;
  const t = Math.max(0, (Math.abs(z) - F + (front ? NOSE : TAIL)) / (front ? NOSE : TAIL));
  if (!t) return z;
  const u = Math.min(1, Math.abs(x) / 0.8);
  const corner = front ? 0.14 * u * u + 0.05 * u ** 6 : 0.05 * u * u + 0.07 * u ** 6;
  // front: the face stays full down from the clamshell's round leading edge, then tucks under the bumper
  const depth = front
    ? (0.14 * smooth(y, 0.6, 0.9) ** 1.6 + 0.07 * (1 - smooth(y, 0.17, 0.37))) * (1 - 0.45 * u * u)
    : tailDepth(y);
  return z - Math.sign(z) * (corner + depth) * t ** 1.38;
}
/**
 * Side view of the tail: the tailgate rolls forward on a 1.75 m radius above the bumper (on into the forward-leaning
 * rear window), the bumper is fullest at 0.47 m and rounds under on a 0.45 m radius.
 */
function tailDepth(y: number): number {
  const arc = (r: number, d: number) => r - Math.sqrt(Math.max(0, r * r - d * d));
  return (y > 0.5 ? arc(1.75, y - 0.5) : 0) + (y < 0.47 ? arc(0.45, 0.47 - y) : 0) - 0.006 * Math.exp(-(((y - 0.47) / 0.07) ** 2));
}

/** A soft dome over the middle of the short bonnet. */
export function fiatBonnet(x: number, z: number): number {
  const along = smooth(z, 0.93, 1.12) * (1 - smooth(z, 1.6, 1.74));
  return along * 0.016 * Math.exp(-((x / 0.42) ** 2));
}

/** Fraction of the rear quarter window that is glass: its rear edge runs parallel to the broad C-pillar. */
export function fiatQuarter(z: number): number {
  const end = SIDE_GLASS[1][1],
    span = 0.3;
  return 0.12 + 0.88 * (1 - (1 - T.MathUtils.clamp((z - end) / span, 0, 1)) ** 1.35);
}

const b = -F,
  f = F;
/**
 * Centre line: the roof is one arch from the windscreen header (highest over the front seats) down to the spoiler,
 * the rear window leans forward about 35° and the tail rolls under; the windscreen is raked about 60° and runs on
 * into a short bonnet that falls away to the round nose. Stations in the swept ends are placed so that the swept
 * skin lands on that outline (the sweep pulls them in).
 */
export const TOP: Key[] = [
  [b, 0.955],
  [-1.755, 0.974],
  [-1.734, 0.995],
  [-1.7105, 1.035],
  [-1.6785, 1.08],
  [-1.615, 1.155],
  [-1.54, 1.228],
  [-1.47, 1.3],
  [-1.42, 1.37],
  [-1.3, 1.413],
  [-1.15, 1.444],
  [-0.95, 1.468],
  [-0.7, 1.484],
  [-0.45, FIAT.h],
  [-0.2, 1.475],
  [0, 1.457],
  [0.18, 1.43],
  [0.45, 1.2725],
  [0.7, 1.1267],
  [0.96, 0.975],
  [1.1, 0.962],
  [1.25, 0.94],
  [1.35, 0.918],
  [1.475, 0.89],
  [1.603, 0.86],
  [1.692, 0.83],
  [1.743, 0.8],
  [1.766, 0.765],
  [f, 0.725],
];
export const BELT: Key[] = [
  [b, 0.925],
  [-1.68, 0.966],
  [-1.45, 0.995],
  [-1.1, 1.003],
  [-0.4, 0.984],
  [0.4, 0.965],
  [0.66, 0.957],
  [0.96, 0.9],
  [1.15, 0.855],
  [1.45, 0.79],
  [1.65, 0.73],
  [f, 0.66],
];
/** the LED day lamp ring high on each corner of the clamshell, and the side repeater on the wing */
export const DRL = { x: 0.556, y: 0.777, rx: 0.058, ry: 0.049 };
export const REPEATER = { z: 0.84, y: 0.715 };
/** the clamshell bonnet's front edge across the nose (between the day lamps and the headlamps) and along the wings */
export const SHUT = { front: 0.712, side: 0.8 };
/** windscreen base / roof header and rear window top / bottom (stations) */
export const GLASS = { cowl: 0.96, header: 0.18, rearTop: -1.42, rearLow: -1.734 };
/** greenhouse section: side-glass lean (m per m), roof-rail radius and roof crown */
export const RAIL = { tumble: 0.4, r: 0.085, crown: 0.045 };
/**
 * Body side inset from the full half width by height (0 sill, 1 belt): a barrel section, fullest just above the
 * wheel centres, tucking under to the sill and rolling in over a round shoulder to the window line.
 */
export function fiatSideInset(u: number): number {
  const um = 0.52;
  if (u > um) {
    const q = (u - um) / (1 - um);
    return 0.056 * q * q + 0.022 * q ** 4;
  }
  return 0.062 * ((um - u) / um) ** 2.4;
}
/** side glass: door window (front, B-pillar) and the rear quarter window */
export const SIDE_GLASS: Array<[number, number]> = [
  [0.66, -0.362],
  [-0.452, -1.2],
];

/** Inner edge of the roof rail at station z on the +X side (where the windscreen, roof or rear window begins), swept. */
export function railEdge(body: BodyGeo, z: number): XYZ {
  const yb = body.beltAt(z),
    yt = body.topAt(z),
    hG = yt - yb;
  const c = Math.min(RAIL.crown, hG * 0.3),
    rr = Math.min(RAIL.r, hG * 0.45);
  const x = Math.max(0.01, body.sideX(z, yb) - RAIL.tumble * (hG - c - rr) - rr),
    y = yt - c;
  return [x, y, fiatSweep(x, y, z)];
}
/** Height of the side glass's top edge above the belt at station z (under the roof rail). */
export function sideGlassTop(body: BodyGeo, z: number): number {
  const h = body.topAt(z) - body.beltAt(z);
  return h - Math.min(RAIL.crown, h * 0.3) - Math.min(RAIL.r, h * 0.45);
}

export function fiatSpec(): BodySpec {
  const { r } = FIAT.wheel;
  return {
    door: FIAT.door,
    quarter: fiatQuarter,
    sweep: fiatSweep,
    bonnet: fiatBonnet,
    extraStations: [...FIAT.door, -1.765, -1.745, -1.722, -1.695, -1.65, -1.58, -1.5, 1.4, 1.44, 1.53, 1.58, 1.65, 1.72, 1.755, 0.55, 0.8],
    halfW: HALF,
    zRear: b,
    zFront: f,
    front: { rz: 0.35, rx: 0.235 },
    rear: { rz: 0.215, rx: 0.13 },
    width: [
      [b, 0.976],
      [ZR, 1],
      [-0.5, 0.989],
      [0.3, 0.989],
      [ZF, 1],
      [1.5, 0.995],
      [f, 0.93],
    ],
    under: [
      [b, 0.255],
      [-1.55, 0.205],
      [ZR, 0.168],
      [0, 0.14],
      [ZF, 0.162],
      [1.5, 0.2],
      [f, 0.23],
    ],
    belt: BELT,
    top: TOP,
    tumble: RAIL.tumble,
    railR: RAIL.r,
    crown: RAIL.crown,
    sideInset: fiatSideInset,
    sideRows: [0, 0.06, 0.13, 0.21, 0.3, 0.4, 0.5, 0.6, 0.68, 0.75, 0.81, 0.86, 0.905, 0.94, 0.97, 1],
    wells: [ZF, ZR].map((z) => ({ z, r: r + 0.034, yc: r })),
    wellDepth: 0.3,
    liner: [-1.6, 0.95],
    glassSide: SIDE_GLASS,
    glassTop: [
      [GLASS.cowl, GLASS.header],
      [GLASS.rearTop, GLASS.rearLow],
    ],
  };
}

/**
 * Height field of one end of the painted skin as seen along the car's axis (front: the largest z at each (x, y),
 * rear: the smallest). Lamps, grilles and trims are laid on it, so they follow the real swept surface.
 */
export interface EndField {
  end: 1 | -1;
  /** z of the skin at (x, y), NaN outside */
  z(x: number, y: number): number;
  /** outward unit normal */
  normal(x: number, y: number): T.Vector3;
  /** point on the skin pushed `h` out along the normal, mirrored to side `s` */
  at(x: number, y: number, h: number, s?: number): XYZ;
}
const X0 = -0.86,
  Y0 = 0.08,
  STEP = 0.0045,
  NX = Math.ceil(1.72 / STEP) + 1,
  NY = Math.ceil(1.42 / STEP) + 1;
export function endField(key: string, geos: T.BufferGeometry | T.BufferGeometry[], end: 1 | -1): EndField {
  return memo('fiat:field|' + key + end, () => {
    const grid = new Float32Array(NX * NY).fill(-Infinity);
    const v = [new T.Vector3(), new T.Vector3(), new T.Vector3()];
    for (const geo of Array.isArray(geos) ? geos : [geos]) {
    const pos = geo.getAttribute('position');
    const index = geo.index!;
    for (let i = 0; i < index.count; i += 3) {
      for (let j = 0; j < 3; j++) v[j].fromBufferAttribute(pos, index.getX(i + j));
      if (v.some((p) => p.z * end < 1.05)) continue;
      const [a, b2, c] = v;
      const det = (b2.y - c.y) * (a.x - c.x) + (c.x - b2.x) * (a.y - c.y);
      if (Math.abs(det) < 1e-12) continue;
      const i0 = Math.max(0, Math.floor((Math.min(a.x, b2.x, c.x) - X0) / STEP));
      const i1 = Math.min(NX - 1, Math.ceil((Math.max(a.x, b2.x, c.x) - X0) / STEP));
      const j0 = Math.max(0, Math.floor((Math.min(a.y, b2.y, c.y) - Y0) / STEP));
      const j1 = Math.min(NY - 1, Math.ceil((Math.max(a.y, b2.y, c.y) - Y0) / STEP));
      for (let jj = j0; jj <= j1; jj++)
        for (let ii = i0; ii <= i1; ii++) {
          const x = X0 + ii * STEP,
            y = Y0 + jj * STEP;
          const l1 = ((b2.y - c.y) * (x - c.x) + (c.x - b2.x) * (y - c.y)) / det;
          const l2 = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / det;
          const l3 = 1 - l1 - l2;
          if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
          const s = end * (l1 * a.z + l2 * b2.z + l3 * c.z);
          const k = jj * NX + ii;
          if (s > grid[k]) grid[k] = s;
        }
    }
    }
    const cell = (ii: number, jj: number) => (ii < 0 || jj < 0 || ii >= NX || jj >= NY ? -Infinity : grid[jj * NX + ii]);
    const raw = (x: number, y: number): number => {
      const fx = (Math.abs(x) - X0) / STEP,
        fy = (y - Y0) / STEP;
      const ii = Math.floor(fx),
        jj = Math.floor(fy),
        tx = fx - ii,
        ty = fy - jj;
      const c = [cell(ii, jj), cell(ii + 1, jj), cell(ii, jj + 1), cell(ii + 1, jj + 1)];
      const w = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
      let sum = 0,
        weight = 0;
      c.forEach((value, n) => {
        if (value > -Infinity) {
          sum += value * w[n];
          weight += w[n];
        }
      });
      return weight > 1e-6 ? end * (sum / weight) : NaN;
    };
    // just past the edge of the skin (a trim's outline), use the nearest row that has one
    const z = (x: number, y: number): number => {
      for (let n = 0; n < 10; n++) {
        for (const dy of n ? [n * STEP, -n * STEP] : [0]) {
          const v = raw(x, y + dy);
          if (!Number.isNaN(v)) return v;
        }
      }
      return NaN;
    };
    const normal = (x: number, y: number): T.Vector3 => {
      const h = 0.007;
      const dx = (z(x + h, y) - z(x - h, y)) / (2 * h),
        dy = (z(x, y + h) - z(x, y - h)) / (2 * h);
      const n = new T.Vector3(-dx, -dy, 1).multiplyScalar(end);
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) n.set(0, 0, end);
      // the field is steep where the skin turns away: keep the normal from tipping past the side
      return n.normalize();
    };
    const at = (x: number, y: number, h: number, s = 1): XYZ => {
      const n = normal(x, y);
      return [s * (x + n.x * h), y + n.y * h, z(x, y) + n.z * h];
    };
    return { end, z, normal, at };
  });
}

/** Faces, lines and rings laid on an end field (one side `s` of the car). */
export function onSurface(k: Kit, field: EndField, s: number) {
  const at = (x: number, y: number, h: number) => field.at(x, y, h, s);
  const flip = field.end * s < 0;
  /** a flat-shaded polygon in (x, y) draped over the skin, `h` proud of it */
  function face(poly: XY[], mat: T.Material, h: number, grain = 0.024) {
    const xs = [...new Set(poly.map((p) => p[0]))].sort((a, c) => a - c);
    const pos: number[] = [],
      idx: number[] = [];
    for (let i = 1; i < xs.length; i++) {
      const a = xs[i - 1],
        c = xs[i],
        mid = (a + c) / 2;
      if (c - a < 1e-5) continue;
      const edges = poly
        .flatMap(([x, y], j) => {
          const [u, w] = poly[(j + 1) % poly.length];
          return x < mid !== u < mid ? [(q: number) => T.MathUtils.lerp(y, w, (q - x) / (u - x))] : [];
        })
        .sort((l, r) => l(mid) - r(mid));
      for (let n = 0; n + 1 < edges.length; n += 2) {
        const count = Math.max(1, Math.ceil((c - a) / grain));
        const steps = Math.max(1, Math.ceil(Math.max(edges[n + 1](a) - edges[n](a), edges[n + 1](c) - edges[n](c)) / (grain * 1.3)));
        for (let step = 0; step < steps; step++) {
          const start = pos.length / 3;
          for (let j = 0; j <= count; j++) {
            const x = T.MathUtils.lerp(a, c, j / count);
            const lo = edges[n](x),
              hi = edges[n + 1](x);
            pos.push(...at(x, T.MathUtils.lerp(lo, hi, step / steps), h), ...at(x, T.MathUtils.lerp(lo, hi, (step + 1) / steps), h));
            if (j) {
              const q = start + j * 2;
              if (!flip) idx.push(q - 2, q, q - 1, q - 1, q, q + 1);
              else idx.push(q - 2, q - 1, q, q - 1, q + 1, q);
            }
          }
        }
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return k.geo(g, mat);
  }
  /** a round bar through (x, y) points on the skin */
  function line(points: XY[], mat: T.Material, r: number, h: number, closed = false) {
    const pts = closed ? [...points, points[0]] : points;
    const path: T.Vector3[] = [];
    for (let j = 0; j < pts.length; j++) {
      if (j === 0) {
        path.push(new T.Vector3(...at(...pts[0], h)));
        continue;
      }
      const [x, y] = pts[j - 1],
        [u, w] = pts[j];
      const steps = Math.max(1, Math.ceil(Math.hypot(u - x, w - y) / 0.03));
      for (let n = 1; n <= steps; n++) path.push(new T.Vector3(...at(T.MathUtils.lerp(x, u, n / steps), T.MathUtils.lerp(y, w, n / steps), h)));
    }
    const curve = new T.CatmullRomCurve3(path, closed, 'centripetal');
    return k.geo(new T.TubeGeometry(curve, Math.max(4, path.length * 2), r, 6, closed), mat);
  }
  /** an ellipse polygon */
  function ellipse(x: number, y: number, rx: number, ry = rx, n = 32): XY[] {
    return Array.from({ length: n }, (_, i): XY => [x + rx * Math.cos((2 * Math.PI * i) / n), y + ry * Math.sin((2 * Math.PI * i) / n)]);
  }
  /** a rounded rectangle polygon (corner radius r) */
  function rounded(x0: number, y0: number, x1: number, y1: number, r: number, n = 6): XY[] {
    const out: XY[] = [];
    const corners: Array<[number, number, number]> = [
      [x1 - r, y0 + r, -Math.PI / 2],
      [x1 - r, y1 - r, 0],
      [x0 + r, y1 - r, Math.PI / 2],
      [x0 + r, y0 + r, Math.PI],
    ];
    for (const [cx, cy, a0] of corners)
      for (let i = 0; i <= n; i++) {
        const a = a0 + (i / n) * (Math.PI / 2);
        out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
    return out;
  }
  /** a rounded strip that starts square on the centre line (mirrored on the other side it is one piece) */
  function strip(x1: number, y0: number, y1: number, r: number, n = 5): XY[] {
    const out: XY[] = [[0, y0]];
    for (let i = 0; i <= n; i++) {
      const a = -Math.PI / 2 + (i / n) * (Math.PI / 2);
      out.push([x1 - r + r * Math.cos(a), y0 + r + r * Math.sin(a)]);
    }
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * (Math.PI / 2);
      out.push([x1 - r + r * Math.cos(a), y1 - r + r * Math.sin(a)]);
    }
    out.push([0, y1]);
    return out;
  }
  /**
   * A round assembly (lamp, fog lamp) built in a local frame whose +Z is the lamp's axis, seated on the skin at
   * (x, y). `lean` blends the axis from the skin normal (0) towards the car's own axis (1): lamps look ahead.
   */
  function seat(x: number, y: number, lean: number, build: (local: Kit) => void) {
    const local = new Kit();
    build(local);
    const n = field.normal(x, y).clone();
    n.lerp(new T.Vector3(0, 0, field.end), lean).normalize();
    if (s < 0) n.x = -n.x;
    const p = field.at(x, y, 0, s);
    local.g.position.set(...p);
    local.g.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), n);
    k.g.add(local.g);
    return local.g;
  }
  return { at, face, line, ellipse, rounded, strip, seat };
}
