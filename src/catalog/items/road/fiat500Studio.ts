// Close-range Fiat 500 parts that only live in the GLB (built by tools/assets/road/fiat500.mjs, never at runtime):
// the moulded dash with its body-colour fascia, the round binnacle hood, the centre stack (screen over two round
// vents, climate knobs, the high dash-mounted gear lever), column and stalks, pedals, two-tone retro seats with
// integrated headrests, the rear bench, door cards with round speakers and chrome releases, belts, visors and the
// leather three-spoke steering wheel. Original geometry in metres, car coordinates (driver on +X, front +Z).
import * as T from 'three';
import { Kit } from '../../kit';
import type { BodyGeo } from '../_vehicleBody';
import type { FiatStudio } from './fiat500';
import { COCKPIT, FIAT } from './fiat500Shape';

type XYZ = [number, number, number];
const TAU = Math.PI * 2;

function surface(name: string, color: T.ColorRepresentation, roughness: number, metalness = 0, extra: T.MeshPhysicalMaterialParameters = {}) {
  const m = new T.MeshPhysicalMaterial({ color, roughness, metalness, ...extra });
  m.userData.roadFinish = name;
  return m;
}
let cache: ReturnType<typeof makeMats> | undefined;
function makeMats() {
  return {
    seat: surface('upholstery', '#e7dcc7', 0.62),
    hide: surface('hide', '#2a2a2d', 0.55),
    soft: surface('softTouch', '#1e1f22', 0.78),
    softTwo: surface('softTouch', '#1e1f22', 0.78, 0, { side: T.DoubleSide }),
    shell: surface('panel', '#2c2d31', 0.6),
    piano: surface('piano', '#07090c', 0.16, 0.25, { clearcoat: 1 }),
    bright: surface('bright', '#d6dbe1', 0.13, 0.95),
    satin: surface('satin', '#b8bec6', 0.28, 0.8),
    vent: surface('vent', '#0a0b0d', 0.7),
    thread: surface('thread', '#bdb6a8', 0.6),
    carpet: surface('carpet', '#19191b', 0.96),
    belt: surface('belt', '#1b1c1f', 0.7, 0, { side: T.DoubleSide }),
    rubber: surface('pedal', '#101113', 0.85),
    ivory: surface('ivory', '#ece4d4', 0.35, 0, { clearcoat: 0.6 }),
    visor: surface('visor', '#cfc9be', 0.85),
  };
}
const mats = () => (cache ??= makeMats());

/* ------------------------------------------------------------------ small helpers */

function disk(k: Kit, r: number, depth: number, mat: T.Material, x = 0, y = 0, z = 0, seg = 36) {
  // a short cylinder along Z whose front face (toward -Z) is at z
  return k.geo(new T.CylinderGeometry(r, r, depth, seg).rotateX(Math.PI / 2), mat, x, y, z + depth / 2);
}
function ring(k: Kit, r: number, t: number, mat: T.Material, x = 0, y = 0, z = 0, arc = TAU, start = 0) {
  return k.geo(new T.TorusGeometry(r, t, 8, Math.max(10, Math.round((56 * arc) / TAU)), arc).rotateZ(start), mat, x, y, z);
}
function tube(k: Kit, pts: XYZ[], r: number, mat: T.Material, seg = 0, radial = 8) {
  return k.tube(pts, r, mat, { seg: seg || pts.length * 8, radial });
}
/** Flat strip through points (a belt or a stitched seam), `width` across the given side vector. */
function ribbon(k: Kit, pts: XYZ[], width: number, across: XYZ, mat: T.Material) {
  const curve = new T.CatmullRomCurve3(pts.map((p) => new T.Vector3(...p)));
  const n = pts.length * 10;
  const side = new T.Vector3(...across).normalize().multiplyScalar(width / 2);
  const pos: number[] = [],
    idx: number[] = [],
    uv: number[] = [];
  for (let i = 0; i <= n; i++) {
    const p = curve.getPoint(i / n);
    pos.push(p.x - side.x, p.y - side.y, p.z - side.z, p.x + side.x, p.y + side.y, p.z + side.z);
    uv.push(0, i / n, 1, i / n);
    if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return k.geo(g, mat);
}
/** A section shape in (z, y) extruded across x from x0 to x1 with rounded ends. */
function moulding(section: Array<[number, number]>, x0: number, x1: number, bevel = 0.02, curve = 8, size = bevel * 0.8) {
  const shape = new T.Shape(section.map(([z, y]) => new T.Vector2(z, y)));
  const depth = Math.max(0.001, x1 - x0 - 2 * bevel);
  const g = new T.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    // the bevel rounds the ends without growing the section: it starts `size` inside the outline
    bevelSize: size,
    bevelOffset: -size,
    bevelThickness: bevel,
    bevelSegments: 4,
    curveSegments: curve,
  });
  // shape (x, y) = car (z, y), extrusion = car x (a rotation, not a mirror: the winding stays outward)
  g.rotateY(-Math.PI / 2).translate(x1 - bevel, 0, 0);
  return g;
}
/** Smooth closed outline in (z, y) from corner points with per-corner radii. */
function roundedSection(points: Array<[number, number, number]>, seg = 5): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const [px, py] = points[(i + n - 1) % n],
      [x, y, r] = points[i],
      [nx, ny] = points[(i + 1) % n];
    const a = new T.Vector2(px - x, py - y),
      b = new T.Vector2(nx - x, ny - y);
    const la = a.length(),
      lb = b.length();
    const rr = Math.min(r, la * 0.45, lb * 0.45);
    if (rr <= 0) {
      out.push([x, y]);
      continue;
    }
    a.normalize();
    b.normalize();
    const p0 = new T.Vector2(x + a.x * rr, y + a.y * rr),
      p1 = new T.Vector2(x + b.x * rr, y + b.y * rr),
      c = new T.Vector2(x, y);
    for (let j = 0; j <= seg; j++) {
      const t = j / seg;
      // quadratic Bezier through the corner
      out.push([(1 - t) ** 2 * p0.x + 2 * (1 - t) * t * c.x + t * t * p1.x, (1 - t) ** 2 * p0.y + 2 * (1 - t) * t * c.y + t * t * p1.y]);
    }
  }
  return out;
}

type Section = [x: number, y: number, z: number, a: number, b: number, bolster: number];
/**
 * Padded loft: rounded (superellipse) sections stacked along `axis`. 'y' sections lie in x-z (a seat back, its face
 * toward +z), 'z' sections in x-y (a cushion, its face up). `bolster` raises the face near both sides.
 */
function pad(k: Kit, sections: Section[], mat: T.Material, axis: 'y' | 'z', n = 36, rows = 3) {
  const tracks = [0, 1, 2, 3, 4, 5].map((i) => new T.SplineCurve(sections.map((s, j) => new T.Vector2(j, s[i]))));
  const count = (sections.length - 1) * rows;
  const pos: number[] = [],
    idx: number[] = [],
    uv: number[] = [];
  for (let j = 0; j <= count; j++) {
    const [x, y, z, a, b, bolster] = tracks.map((c) => c.getPoint(j / count).y);
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * TAU,
        c = Math.cos(t),
        s = Math.sin(t);
      const u = Math.sign(c) * Math.abs(c) ** 0.5,
        v = Math.sign(s) * Math.abs(s) ** 0.5;
      const rise = bolster * Math.max(0, v) * Math.exp(-(((Math.abs(u) - 0.8) / 0.17) ** 2));
      if (axis === 'y') pos.push(x + a * u, y, z + b * v + rise);
      else pos.push(x + a * u, y + b * v + rise, z);
      uv.push(i / n, j / count);
      if (i && j) {
        const p = j * (n + 1) + i;
        if (axis === 'y') idx.push(p - n - 2, p - 1, p, p - n - 2, p, p - n - 1);
        else idx.push(p - n - 2, p, p - 1, p - n - 2, p - n - 1, p);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return k.geo(g, mat);
}

/**
 * The lowest upper skin (glass, or paint above the belt) over a 1 cm (x, z) grid: the dash is pressed under it so
 * nothing pokes through the windscreen or the A-pillars.
 */
function ceiling(body: BodyGeo) {
  const X0 = -0.86,
    Z0 = -1.8,
    S = 0.01,
    NX = 173,
    NZ = 361;
  const grid = new Float32Array(NX * NZ).fill(Infinity);
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3();
  for (const [geo, minY] of [
    [body.glass, 0],
    [body.paint, 0.9],
  ] as const) {
    const p = geo.getAttribute('position'),
      index = geo.index;
    const tris = index ? index.count : p.count;
    for (let i = 0; i < tris; i += 3) {
      const ia = index ? index.getX(i) : i,
        ib = index ? index.getX(i + 1) : i + 1,
        ic = index ? index.getX(i + 2) : i + 2;
      a.fromBufferAttribute(p, ia);
      b.fromBufferAttribute(p, ib);
      c.fromBufferAttribute(p, ic);
      if (Math.min(a.y, b.y, c.y) < minY) continue;
      const det = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
      if (Math.abs(det) < 1e-12) continue;
      const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x, c.x) - X0) / S)),
        i1 = Math.min(NX - 1, Math.ceil((Math.max(a.x, b.x, c.x) - X0) / S));
      const j0 = Math.max(0, Math.floor((Math.min(a.z, b.z, c.z) - Z0) / S)),
        j1 = Math.min(NZ - 1, Math.ceil((Math.max(a.z, b.z, c.z) - Z0) / S));
      for (let ix = i0; ix <= i1; ix++)
        for (let jz = j0; jz <= j1; jz++) {
          const x = X0 + ix * S,
            z = Z0 + jz * S;
          const l1 = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / det,
            l2 = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / det,
            l3 = 1 - l1 - l2;
          if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
          const y = l1 * a.y + l2 * b.y + l3 * c.y;
          const cell = jz * NX + ix;
          if (y < grid[cell]) grid[cell] = y;
        }
    }
  }
  return (x: number, z: number) => {
    const ix = Math.round((x - X0) / S),
      jz = Math.round((z - Z0) / S);
    if (ix < 0 || jz < 0 || ix >= NX || jz >= NZ) return Infinity;
    // the lowest of the neighbourhood: a vertex near a pillar edge never slips past it
    let y = Infinity;
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++) {
        const i = ix + di,
          j = jz + dj;
        if (i >= 0 && j >= 0 && i < NX && j < NZ) y = Math.min(y, grid[j * NX + i]);
      }
    return y;
  };
}
function pressUnder(geo: T.BufferGeometry, ceil: (x: number, z: number) => number, margin: number) {
  const p = geo.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const cap = ceil(p.getX(i), p.getZ(i)) - margin;
    if (p.getY(i) > cap) p.setY(i, cap);
  }
  geo.computeVertexNormals();
  return geo;
}

/* ------------------------------------------------------------------ dashboard */

/** The fascia leans back with the screen (rig: 0.18 rad); z of its face at height y. */
const FASCIA = { z: 0.505, y: 0.905, tilt: 0.18, top: 0.965, bottom: 0.8 };
const faceZ = (y: number) => FASCIA.z + (y - FASCIA.y) * Math.tan(FASCIA.tilt);

/** A fitting built facing -Z in its own frame, laid on the leaning fascia at (x, y), `lift` proud of it. */
function onFascia(k: Kit, build: (f: Kit) => void, x: number, y: number, lift = 0) {
  const f = new Kit();
  build(f);
  const g = k.add(f.g, x, y, faceZ(y) - lift);
  g.rotation.x = FASCIA.tilt;
  return g;
}

function roundVent(f: Kit, r: number) {
  const m = mats();
  disk(f, r + 0.007, 0.012, m.soft, 0, 0, 0);
  disk(f, r, 0.02, m.vent, 0, 0, 0.004);
  ring(f, r + 0.002, 0.0042, m.bright, 0, 0, -0.001);
  // louvres and the round centre knob that aims them
  for (let i = -2; i <= 2; i++) {
    const w = 2 * Math.sqrt(Math.max(0, (r * 0.92) ** 2 - (i * r * 0.36) ** 2));
    f.box(w, 0.0035, 0.012, m.soft, 0, i * r * 0.36 - 0.00175, 0.012).rotation.x = 0.25;
  }
  disk(f, r * 0.26, 0.012, m.satin, 0, 0, 0.005, 20);
}

function dashboard(k: Kit, body: BodyGeo, fascia: T.Material) {
  const m = mats();
  const ceil = ceiling(body);
  const { driverX: dx } = FIAT;
  // main moulding: soft-touch top running into the windscreen base, the face behind the fascia, the knee roll
  const main = roundedSection([
    [0.94, 0.52, 0],
    [0.95, 0.925, 0.02],
    [0.78, 0.99, 0.08],
    [0.6, 1.012, 0.06],
    [faceZ(FASCIA.top) + 0.02, 1.0, 0.035],
    [faceZ(FASCIA.top) + 0.012, FASCIA.top - 0.01, 0.01],
    [faceZ(FASCIA.bottom) + 0.012, FASCIA.bottom + 0.01, 0.01],
    [faceZ(FASCIA.bottom) + 0.018, FASCIA.bottom - 0.03, 0.03],
    [0.6, 0.63, 0.08],
    [0.7, 0.53, 0.05],
  ]);
  k.geo(pressUnder(moulding(main, -0.69, 0.69, 0.035), ceil, 0.012), m.soft);
  // the body-colour fascia across the whole dash (smooth solid finish, rounded ends, thin shadow gap above and below)
  const band = roundedSection([
    [faceZ(FASCIA.top) + 0.014, FASCIA.top, 0.004],
    [faceZ(FASCIA.top), FASCIA.top - 0.002, 0.006],
    [faceZ(FASCIA.bottom), FASCIA.bottom + 0.002, 0.006],
    [faceZ(FASCIA.bottom) + 0.014, FASCIA.bottom, 0.004],
  ]);
  k.geo(moulding(band, -0.655, 0.655, 0.03, 4, 0.006), fascia);
  // the glovebox lid outlined in the fascia, with its latch
  const lid = roundedSection(
    [
      [-0.575, 0.818, 0.025],
      [-0.2, 0.818, 0.025],
      [-0.2, 0.948, 0.025],
      [-0.575, 0.948, 0.025],
    ],
    4,
  );
  tube(
    k,
    [...lid, lid[0]].map(([x, y]): XYZ => [x, y, faceZ(y) - 0.0015]),
    0.0016,
    m.vent,
    lid.length * 3,
    4,
  );
  onFascia(k, (f) => f.rbox(0.075, 0.012, 0.01, 0.005, m.satin, 0, -0.006, -0.004), -0.39, 0.932, 0.001);
  // round outer vents at both ends of the fascia
  for (const s of [-1, 1]) onFascia(k, (f) => roundVent(f, 0.034), s * 0.585, 0.88, 0.002);

  // centre stack panel (piano black) with the screen bezel, two round vents and soft keys
  onFascia(
    k,
    (f) => {
      // panel embedded in the fascia 8 mm proud; the screen's bezel stops 1.5 mm behind the rig's screen
      f.rbox(0.235, 0.205, 0.012, 0.022, m.piano, 0, -0.157, -0.002);
      f.rbox(0.152, 0.094, 0.006, 0.01, m.piano, 0, -0.047, -0.0115);
      // soft keys either side under the screen
      for (const s of [-1, 1]) for (let i = 0; i < 2; i++) f.rbox(0.02, 0.011, 0.004, 0.003, m.satin, s * (0.035 + i * 0.026), -0.067, -0.009);
    },
    0,
    FASCIA.y,
  );
  for (const s of [-1, 1]) onFascia(k, (f) => roundVent(f, 0.031), s * 0.054, 0.805, 0.009);
  // hazard switch between the vents
  onFascia(
    k,
    (f) => {
      f.rbox(0.022, 0.022, 0.008, 0.005, m.piano, 0, -0.011, -0.004);
      f.geo(new T.ConeGeometry(0.0065, 0.002, 3).rotateX(Math.PI / 2), m.thread, 0, 0, -0.009);
    },
    0,
    0.805,
    0.008,
  );

  // binnacle: a round hood standing on the dash top over the column, chrome-ringed, open toward the driver
  const hood = new Kit();
  const hoodProfile: Array<[number, number]> = [
    [0.084, -0.01],
    [0.084, 0.012],
    [0.091, 0.022],
    [0.101, 0.02],
    [0.107, 0.004],
    [0.108, -0.06],
    [0.104, -0.14],
  ];
  hood.geo(new T.LatheGeometry(hoodProfile.map(([r, a]) => new T.Vector2(r, a)), 56).rotateX(-Math.PI / 2), m.softTwo);
  // the visor over the top half
  hood.geo(
    new T.CylinderGeometry(0.112, 0.112, 0.05, 40, 1, true, -Math.PI * 0.42, Math.PI * 0.84).rotateX(Math.PI / 2).rotateZ(Math.PI / 2),
    m.softTwo,
    0,
    0.002,
    -0.012,
  );
  hood.geo(new T.CircleGeometry(0.09, 48).rotateY(Math.PI), m.piano, 0, 0, 0.004);
  ring(hood, 0.081, 0.0032, m.bright, 0, 0, -0.004);
  const binnacle = k.add(hood.g, dx, COCKPIT.dialY, COCKPIT.dialZ);
  binnacle.rotation.x = COCKPIT.dialTilt;
  // the hood's base blends into the dash top
  k.rbox(0.2, 0.1, 0.14, 0.03, m.soft, dx, COCKPIT.dialY - 0.115, 0.45);

  // steering column shroud and stalks (from the wheel pivot along its raked axis)
  const tilt = COCKPIT.wheelTilt;
  const axis = new T.Vector3(0, -Math.sin(tilt), Math.cos(tilt));
  const hub = new T.Vector3(dx, COCKPIT.wheelY, COCKPIT.wheelZ);
  const along = (t: number, up = 0, side = 0): XYZ => {
    const p = hub.clone().addScaledVector(axis, t);
    return [p.x + side, p.y + up * Math.cos(tilt), p.z + up * Math.sin(tilt)];
  };
  k.rod(along(0.07), along(0.3), 0.047, m.soft, 0.06, 24);
  for (const s of [-1, 1]) {
    const root = along(0.09, 0.015, s * 0.045);
    const tip = along(0.075, 0.03, s * 0.13);
    k.rod(root, tip, 0.009, m.soft, 0.0075, 10);
    k.sphere(0.0105, m.soft, ...tip, 1.5, 1, 1, 10);
  }
  // ignition barrel on the column's right
  k.rod(along(0.17, 0.0, -0.05), along(0.15, 0.01, -0.065), 0.012, m.satin, 0.012, 16);

  // lower centre console: the plinth that carries the gear lever high on the stack, climate knobs above it
  const plinth = roundedSection([
    [faceZ(0.755) + 0.004, 0.755, 0.01],
    [0.455, 0.7, 0.03],
    [0.395, 0.64, 0.03],
    [0.4, 0.56, 0.05],
    [0.5, 0.45, 0.06],
    [0.7, 0.4, 0],
    [0.72, 0.755, 0],
  ]);
  k.geo(moulding(plinth, -0.125, 0.125, 0.025), m.soft);
  // climate: three round knobs on the console's upper face, window switches either side of the hazard row
  const upper = new T.Vector3(0, 0.728, 0.468);
  for (let i = -1; i <= 1; i++) {
    const g = new Kit();
    disk(g, 0.023, 0.016, m.piano, 0, 0, -0.004);
    ring(g, 0.023, 0.0022, m.bright, 0, 0, -0.004);
    for (let j = 0; j < 12; j++) g.box(0.002, 0.004, 0.017, m.satin, 0.0235 * Math.cos((j * TAU) / 12), 0.0235 * Math.sin((j * TAU) / 12) - 0.002, 0.004);
    g.box(0.003, 0.011, 0.002, m.ivory, 0, 0.005, -0.005);
    const o = k.add(g.g, upper.x + i * 0.062, upper.y, upper.z);
    o.rotation.x = 1.1;
  }
  for (const s of [-1, 1]) {
    const g = new Kit();
    g.rbox(0.03, 0.017, 0.012, 0.004, m.piano, 0, -0.0085, 0);
    g.box(0.016, 0.002, 0.001, m.thread, 0, 0, -0.007);
    const o = k.add(g.g, s * 0.075, 0.676, 0.428);
    o.rotation.x = 0.78;
  }
  // gear lever: leather gaiter, satin shaft, round knob with a bright waist ring
  const base: XYZ = [0, 0.632, 0.4],
    knob: XYZ = [0, 0.712, 0.3];
  k.geo(new T.LatheGeometry([new T.Vector2(0.048, 0), new T.Vector2(0.044, 0.012), new T.Vector2(0.03, 0.03), new T.Vector2(0.017, 0.05), new T.Vector2(0.013, 0.062)], 24), m.hide, ...base).rotation.x = -0.9;
  k.rbox(0.11, 0.012, 0.11, 0.02, m.piano, base[0], base[1] - 0.012, base[2] + 0.01).rotation.x = -0.9;
  k.rod([0, 0.665, 0.355], [knob[0], knob[1] - 0.018, knob[2] + 0.02], 0.0075, m.satin, 0.0065, 12);
  k.sphere(0.027, m.hide, knob[0], knob[1], knob[2], 1, 0.92, 1, 20);
  ring(k, 0.0262, 0.0022, m.bright, knob[0], knob[1] - 0.006, knob[2]).rotation.x = Math.PI / 2 - 0.5;

  // pedals hanging from the bulkhead: clutch, brake, accelerator
  for (const [x, w, h] of [
    [dx + 0.13, 0.062, 0.058],
    [dx - 0.005, 0.072, 0.062],
    [dx - 0.135, 0.045, 0.095],
  ] as const) {
    const top: XYZ = [x, 0.5, 0.7],
      foot: XYZ = [x, 0.31, 0.6];
    k.rod(top, foot, 0.009, m.rubber, 0.008, 8);
    const p = k.rbox(w, h, 0.014, 0.006, m.rubber, x, foot[1] - h / 2, foot[2] - 0.005);
    p.rotation.x = -0.35;
    for (let j = 0; j < 3; j++) k.box(w * 0.8, 0.003, 0.004, m.satin, x, foot[1] - h * 0.28 + j * h * 0.22, foot[2] - 0.016).rotation.x = -0.35;
  }
  // footwell: carpet over the floor, toe board up the bulkhead and the tunnel
  k.rbox(1.38, 0.03, 2.25, 0.012, m.carpet, 0, 0.2, -0.32);
  k.rbox(1.3, 0.03, 0.3, 0.012, m.carpet, 0, 0.3, 0.74).rotation.x = -0.75;
  // carpeted bulkhead under the dash, so the footwells read dark up to the moulding
  k.rbox(1.34, 0.3, 0.03, 0.012, m.carpet, 0, 0.38, 0.86);
}

/* ------------------------------------------------------------------ seats */

function frontSeat(k: Kit, x: number) {
  const m = mats();
  const { hipZ: z, seatY: y } = FIAT;
  // cushion (two-tone: dark bolsters and frame, a seat-colour centre panel)
  pad(
    k,
    [
      [x, y - 0.075, z - 0.1, 0.01, 0.01, 0],
      [x, y - 0.06, z - 0.085, 0.235, 0.055, 0.02],
      [x, y - 0.055, z + 0.05, 0.245, 0.06, 0.03],
      [x, y - 0.045, z + 0.25, 0.245, 0.062, 0.03],
      [x, y - 0.06, z + 0.36, 0.24, 0.052, 0.015],
      [x, y - 0.075, z + 0.38, 0.01, 0.01, 0],
    ],
    m.hide,
    'z',
  );
  pad(
    k,
    [
      [x, y - 0.07, z - 0.07, 0.01, 0.01, 0],
      [x, y - 0.055, z - 0.06, 0.15, 0.055, 0],
      [x, y - 0.047, z + 0.08, 0.158, 0.061, 0],
      [x, y - 0.04, z + 0.26, 0.158, 0.063, 0],
      [x, y - 0.058, z + 0.345, 0.15, 0.052, 0],
      [x, y - 0.07, z + 0.36, 0.01, 0.01, 0],
    ],
    m.seat,
    'z',
  );
  // base, runners and the reclining knob
  k.rbox(0.42, 0.12, 0.4, 0.03, m.shell, x, y - 0.22, z + 0.13);
  k.rbox(0.34, 0.11, 0.34, 0.02, m.shell, x, 0.235, z + 0.13);
  for (const s of [-1, 1]) k.rbox(0.03, 0.025, 0.62, 0.008, m.satin, x + s * 0.16, 0.215, z + 0.15);
  k.rbox(0.09, 0.016, 0.03, 0.008, m.shell, x, y - 0.165, z + 0.36);
  const side = x > 0 ? 1 : -1;
  k.geo(new T.CylinderGeometry(0.036, 0.036, 0.024, 28).rotateZ(Math.PI / 2), m.shell, x + side * 0.248, y - 0.04, z - 0.09);
  ring(k, 0.03, 0.0025, m.bright, x + side * 0.261, y - 0.04, z - 0.09).rotation.y = Math.PI / 2;
  // back with the integrated headrest: wide shoulders, a narrow neck, a rounded head pad
  const lean = 0.2;
  const back = (h: number) => z - 0.178 - h * Math.tan(lean);
  const shape: Array<[h: number, a: number, b: number]> = [
    [-0.08, 0.01, 0.01],
    [-0.07, 0.226, 0.056],
    [0.01, 0.228, 0.058],
    [0.16, 0.24, 0.066],
    [0.38, 0.238, 0.062],
    [0.5, 0.222, 0.058],
    [0.555, 0.17, 0.052],
    [0.585, 0.135, 0.05],
    [0.64, 0.143, 0.056],
    [0.7, 0.136, 0.054],
    [0.73, 0.1, 0.044],
    [0.742, 0.01, 0.01],
  ];
  pad(
    k,
    shape.map(([h, a, b]): Section => [x, y + h, back(h), a, b, h > 0.05 && h < 0.5 ? 0.034 : 0]),
    m.hide,
    'y',
  );
  // seat-colour centre panel on the back and the head pad, proud of the dark frame
  pad(
    k,
    [
      [0.05, 0.01, 0.01],
      [0.06, 0.15, 0.06],
      [0.2, 0.158, 0.066],
      [0.4, 0.155, 0.062],
      [0.47, 0.145, 0.058],
      [0.48, 0.01, 0.01],
    ].map(([h, a, b]): Section => [x, y + h, back(h) + 0.006, a, b, 0]),
    m.seat,
    'y',
  );
  pad(
    k,
    [
      [0.6, 0.01, 0.01],
      [0.607, 0.1, 0.05],
      [0.645, 0.112, 0.056],
      [0.69, 0.106, 0.054],
      [0.705, 0.01, 0.01],
    ].map(([h, a, b]): Section => [x, y + h, back(h) + 0.006, a, b, 0]),
    m.seat,
    'y',
  );
  // stitched seams across the centre panels
  for (const h of [0.17, 0.31]) seam(k, x, y + h, back(h) + 0.006, 0.157, 0.064, 'y');
  seam(k, x, z + 0.16, y - 0.045, 0.158, 0.063, 'z');
}

/** A stitch line across the face of a `pad` section (centre, half width a, half depth b). */
/** `along`: the y of a back seam or the z of a cushion seam; `c` the section centre across the face */
function seam(k: Kit, x: number, y: number, c: number, a: number, b: number, axis: 'y' | 'z') {
  const pts: XYZ[] = [];
  for (let i = 0; i <= 14; i++) {
    const u = -0.86 + (1.72 * i) / 14;
    const d = c + b * (1 - u ** 4) ** 0.25 + 0.0012;
    pts.push(axis === 'y' ? [x + a * u, y, d] : [x + a * u, d, y]);
  }
  tube(k, pts, 0.0013, mats().thread, 40, 4);
}

function rearBench(k: Kit) {
  const m = mats();
  const y = 0.5,
    z = -1.0;
  for (const s of [-1, 1]) {
    const x = s * 0.255;
    pad(
      k,
      [
        [x, y - 0.06, z - 0.18, 0.01, 0.01, 0],
        [x, y - 0.05, z - 0.17, 0.215, 0.06, 0.012],
        [x, y - 0.04, z + 0.05, 0.225, 0.065, 0.015],
        [x, y - 0.05, z + 0.2, 0.22, 0.055, 0.01],
        [x, y - 0.065, z + 0.215, 0.01, 0.01, 0],
      ],
      m.hide,
      'z',
    );
    pad(
      k,
      [
        [x, y - 0.055, z - 0.15, 0.01, 0.01, 0],
        [x, y - 0.045, z - 0.14, 0.14, 0.06, 0],
        [x, y - 0.035, z + 0.05, 0.146, 0.066, 0],
        [x, y - 0.047, z + 0.185, 0.14, 0.056, 0],
        [x, y - 0.06, z + 0.2, 0.01, 0.01, 0],
      ],
      m.seat,
      'z',
    );
    const back = (h: number) => z - 0.245 - h * Math.tan(0.3);
    pad(
      k,
      [
        [0, 0.01, 0.01],
        [0.01, 0.215, 0.055],
        [0.2, 0.225, 0.06],
        [0.42, 0.21, 0.055],
        [0.47, 0.17, 0.045],
        [0.48, 0.01, 0.01],
      ].map(([h, a, b]): Section => [x, y + h, back(h), a, b, h > 0.05 && h < 0.4 ? 0.02 : 0]),
      m.hide,
      'y',
    );
    pad(
      k,
      [
        [0.06, 0.01, 0.01],
        [0.07, 0.135, 0.056],
        [0.25, 0.142, 0.06],
        [0.4, 0.13, 0.054],
        [0.41, 0.01, 0.01],
      ].map(([h, a, b]): Section => [x, y + h, back(h) + 0.005, a, b, 0]),
      m.seat,
      'y',
    );
    // small separate head restraint on two posts
    const hy = y + 0.56,
      hz = back(0.56);
    for (const p of [-1, 1]) k.rod([x + p * 0.05, y + 0.46, back(0.46)], [x + p * 0.05, hy, hz], 0.0055, m.satin, 0.0055, 8);
    pad(
      k,
      [
        [x, hy - 0.035, hz, 0.01, 0.01, 0],
        [x, hy - 0.03, hz, 0.12, 0.04, 0],
        [x, hy + 0.04, hz - 0.006, 0.125, 0.045, 0],
        [x, hy + 0.08, hz - 0.012, 0.11, 0.04, 0],
        [x, hy + 0.088, hz - 0.013, 0.01, 0.01, 0],
      ],
      m.hide,
      'y',
      28,
      2,
    );
  }
  k.rbox(1.02, 0.2, 0.42, 0.04, m.shell, 0, 0.24, z + 0.02);
  // boot floor and the parcel shelf
  k.rbox(1.15, 0.025, 0.36, 0.01, m.carpet, 0, 0.42, -1.48);
  k.rbox(1.18, 0.022, 0.22, 0.01, m.shell, 0, 0.928, -1.53);
}

/* ------------------------------------------------------------------ trim */

/** Door card on side s (driver +1 on the door leaf, passenger -1 in the shell): z0..z1 along the door. */
export function doorTrim(k: Kit, s: number, z0: number, z1: number, front: boolean) {
  const m = mats();
  const x = s * 0.688,
    zc = (z0 + z1) / 2,
    len = z1 - z0;
  // moulded card, the sill under the window and a seat-colour insert
  const card = moulding(
    roundedSection([
      [z0, 0.22, 0.03],
      [z1, 0.22, 0.03],
      [z1 - 0.01, 0.94, 0.04],
      [z0 + 0.03, 0.94, 0.04],
    ]),
    -0.018,
    0.018,
    0.008,
    8,
    0.007,
  );
  // moulding() lays the section in (z, y) and extrudes along x around 0: move it to the door
  k.geo(card, m.soft, x + s * 0.012, 0, 0);
  k.rbox(0.05, 0.035, len - 0.04, 0.016, m.soft, x - s * 0.01, 0.915, zc);
  k.rbox(0.012, 0.11, len * 0.5, 0.02, m.seat, x - s * 0.012, 0.68, zc - len * 0.1);
  for (const y of [0.68, 0.79]) k.box(0.002, 0.002, len * 0.48, m.thread, x - s * 0.0185, y + 0.006, zc - len * 0.1);
  // pull handle and armrest, the chrome release lever in its round recess
  k.rbox(0.06, 0.03, len * 0.4, 0.014, m.hide, x - s * 0.025, 0.6, zc - len * 0.08);
  tube(
    k,
    [
      [x - s * 0.02, 0.63, zc - len * 0.25],
      [x - s * 0.05, 0.66, zc - len * 0.12],
      [x - s * 0.05, 0.67, zc + len * 0.05],
      [x - s * 0.02, 0.7, zc + len * 0.14],
    ],
    0.012,
    m.hide,
    32,
    10,
  );
  const lz = z1 - (front ? 0.2 : 0.14);
  k.geo(new T.CylinderGeometry(0.032, 0.032, 0.012, 28).rotateZ(Math.PI / 2), m.vent, x - s * 0.012, 0.8, lz);
  k.rbox(0.014, 0.016, 0.07, 0.007, m.bright, x - s * 0.022, 0.792, lz - 0.01);
  ring(k, 0.033, 0.0025, m.bright, x - s * 0.018, 0.8, lz).rotation.y = Math.PI / 2;
  // round speaker low at the front of the card, and the map pocket
  if (front) {
    const sz = z1 - 0.16;
    k.geo(new T.CylinderGeometry(0.075, 0.075, 0.014, 40).rotateZ(Math.PI / 2), m.vent, x - s * 0.01, 0.4, sz);
    ring(k, 0.077, 0.004, m.satin, x - s * 0.016, 0.4, sz).rotation.y = Math.PI / 2;
    k.geo(new T.CylinderGeometry(0.018, 0.018, 0.006, 20).rotateZ(Math.PI / 2), m.satin, x - s * 0.018, 0.4, sz);
    k.rbox(0.05, 0.12, len * 0.45, 0.02, m.soft, x - s * 0.02, 0.26, zc - len * 0.17);
  }
}

function cabinTrim(k: Kit, body: BodyGeo) {
  const m = mats();
  const ceil = ceiling(body);
  // x (side s) a gap inside the body side at (y, z), never further out than `x`
  const inside = (x: number, y: number, z: number, gap: number) => Math.sign(x) * Math.min(Math.abs(x), body.sideX(z, y) - gap);
  // passenger door card (the driver's rides on the door leaf)
  doorTrim(k, -1, FIAT.door[0] + 0.04, FIAT.door[1] - 0.1, true);
  // rear side trims over the arches, with a small speaker
  for (const s of [-1, 1]) {
    k.rbox(0.05, 0.5, 0.86, 0.03, m.soft, s * 0.69, 0.44, -0.89);
    k.geo(new T.CylinderGeometry(0.05, 0.05, 0.01, 32).rotateZ(Math.PI / 2), m.vent, s * 0.662, 0.79, -0.98);
    ring(k, 0.051, 0.003, m.satin, s * 0.657, 0.79, -0.98).rotation.y = Math.PI / 2;
    // belts from the B-pillar: upper anchor, webbing down to the floor beside the seat, the buckle on the tunnel
    const top: XYZ = [inside(s, 1.2, -0.46, 0.038), 1.2, -0.46];
    k.rbox(0.03, 0.06, 0.045, 0.012, m.soft, ...top);
    k.rbox(0.012, 0.022, 0.038, 0.004, m.satin, top[0] - s * 0.013, 1.215, -0.46);
    ribbon(
      k,
      [
        [top[0] - s * 0.018, 1.225, -0.46],
        [inside(s * 0.655, 0.9, -0.5, 0.06), 0.9, -0.5],
        [s * 0.665, 0.55, -0.52],
        [s * 0.665, 0.32, -0.42],
      ],
      0.046,
      [0, 0, 1],
      m.belt,
    );
    k.rbox(0.03, 0.1, 0.03, 0.01, m.shell, s * 0.085, 0.43, -0.33).rotation.x = 0.3;
    // sun visors folded against the headliner, a vanity mirror on the passenger's
    // (under the headliner, following the roof's crown)
    const vz = 0.085,
      yIn = ceil(s * 0.17, vz) - 0.034,
      yOut = ceil(s * 0.42, vz) - 0.034,
      lean = (yOut - yIn) / 0.25;
    const v = k.rbox(0.32, 0.02, 0.15, 0.01, m.visor, s * 0.315, yIn + lean * 0.145 - 0.01, vz);
    v.rotation.set(-0.1, 0, s * Math.atan(lean), 'ZXY');
    k.rod([s * 0.47, yIn + lean * 0.3 + 0.012, vz + 0.06], [s * 0.15, yIn + 0.012, vz + 0.06], 0.006, m.visor, 0.006, 8);
  }
  // handbrake between the seats, cup holders ahead of it
  k.rbox(0.2, 0.1, 0.95, 0.04, m.soft, 0, 0.23, -0.075);
  k.rod([0, 0.34, -0.05], [0, 0.42, 0.18], 0.017, m.hide, 0.014, 14);
  k.sphere(0.017, m.piano, 0, 0.425, 0.19, 1, 1, 1.3, 12);
  for (const z of [0.22, 0.3]) k.geo(new T.CylinderGeometry(0.035, 0.03, 0.05, 24, 1, true), m.piano, 0, 0.31, z);
  // dome light and grab handle over the passenger door
  const dome = ceil(0, -0.05) - 0.03;
  k.rbox(0.12, 0.012, 0.07, 0.006, m.visor, 0, dome, -0.05);
  k.rbox(0.07, 0.004, 0.035, 0.003, m.ivory, 0, dome - 0.004, -0.05);
  // (on the roof rail over the door glass)
  tube(
    k,
    [
      [inside(-1, 1.33, -0.22, 0.035), 1.345, -0.22],
      [inside(-1, 1.33, -0.17, 0.065), 1.32, -0.17],
      [inside(-1, 1.33, -0.02, 0.065), 1.32, -0.02],
      [inside(-1, 1.33, 0.03, 0.035), 1.345, 0.03],
    ],
    0.011,
    m.soft,
    24,
    8,
  );
}

/* ------------------------------------------------------------------ steering wheel */

/** The leather three-spoke wheel with its padded hub, authored at the rig's wheel pivot (plane xy, driver at -z). */
export function fiatHandwheel(k: Kit) {
  const m = mats();
  const R = 0.183;
  // rim: slightly oval section, thumb swells at quarter-to-three, stitching on the inside
  k.geo(new T.TorusGeometry(R, 0.0165, 14, 96).scale(1, 1, 1.18), m.hide);
  for (const s of [-1, 1]) k.geo(new T.TorusGeometry(R - 0.002, 0.0185, 12, 20, 0.5).rotateZ(s > 0 ? 0.06 : Math.PI - 0.56).scale(1, 1, 1.15), m.hide);
  k.geo(new T.TorusGeometry(R - 0.0155, 0.0012, 4, 96), m.thread, 0, 0, -0.006);
  // side spokes: dark, with button pads
  for (const s of [-1, 1]) {
    const spoke = new T.Shape();
    spoke.moveTo(0, -0.022);
    spoke.lineTo(0, 0.026);
    spoke.bezierCurveTo(0.05, 0.03, 0.09, 0.018, 0.118, 0.014);
    spoke.lineTo(0.118, -0.03);
    spoke.bezierCurveTo(0.085, -0.036, 0.04, -0.04, 0, -0.022);
    const g = new T.ExtrudeGeometry(spoke, { depth: 0.024, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 3, curveSegments: 10 });
    g.translate(0, 0, -0.012);
    if (s < 0) g.scale(-1, 1, 1);
    const mesh = k.geo(g, m.soft, s * 0.052, -0.012, 0.004);
    mesh.rotation.z = s * -0.12;
    for (let i = 0; i < 3; i++) k.rbox(0.017, 0.012, 0.006, 0.003, m.piano, s * (0.085 + i * 0.019), -0.006, -0.012);
    k.rbox(0.012, 0.002, 0.001, 0.0005, m.thread, s * 0.104, -0.0005, -0.0155);
  }
  // lower spoke pair with the bright insert between them
  for (const s of [-1, 1]) k.rod([s * 0.03, -0.06, 0.004], [s * 0.026, -0.172, 0.002], 0.011, m.soft, 0.009, 12);
  k.rbox(0.03, 0.1, 0.01, 0.005, m.bright, 0, -0.165, -0.004);
  // padded hub (airbag): a soft rounded block, plain centre
  const hubShape = new T.Shape();
  hubShape.moveTo(-0.06, -0.052);
  hubShape.bezierCurveTo(-0.075, -0.05, -0.078, 0.024, -0.068, 0.034);
  hubShape.bezierCurveTo(-0.04, 0.05, 0.04, 0.05, 0.068, 0.034);
  hubShape.bezierCurveTo(0.078, 0.024, 0.075, -0.05, 0.06, -0.052);
  hubShape.bezierCurveTo(0.03, -0.06, -0.03, -0.06, -0.06, -0.052);
  const hub = new T.ExtrudeGeometry(hubShape, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.014, bevelSize: 0.012, bevelSegments: 5, curveSegments: 16 });
  hub.translate(0, 0, -0.045);
  k.geo(hub, m.soft, 0, -0.008, 0);
  k.geo(new T.CircleGeometry(0.022, 32).rotateY(Math.PI), m.piano, 0, 0.0, -0.06);
  ring(k, 0.022, 0.0016, m.satin, 0, 0, -0.0595);
  // shroud behind the hub toward the column
  k.geo(new T.CylinderGeometry(0.05, 0.062, 0.05, 28).rotateX(Math.PI / 2), m.soft, 0, -0.01, 0.035);
}

/* ------------------------------------------------------------------ studio */

export const fiatStudio: FiatStudio = {
  shell(k, body, _paint, fascia) {
    dashboard(k, body, fascia);
    for (const s of [-1, 1]) frontSeat(k, s * FIAT.driverX);
    rearBench(k);
    cabinTrim(k, body);
  },
  door(k) {
    doorTrim(k, 1, FIAT.door[0] + 0.04, FIAT.door[1] - 0.1, true);
  },
};
