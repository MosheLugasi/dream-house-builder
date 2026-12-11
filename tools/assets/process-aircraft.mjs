// Turn a downloaded aircraft GLB (Innerscene CC0 models) into the two files the game loads:
// `<name>.glb` (full) and `<name>-lo.glb` (far level of detail / slow connections).
//
//   node process-aircraft.mjs <config.json> <name> <srcDir> <outDir>
//
// What it does (see `aircraft.json` for the per-model settings):
//  - turns the model so the nose faces +Z and +Y is up, centres the footprint on the origin, puts the
//    wheels / skids / floats on the ground (y = 0);
//  - sorts every mesh by its node name into a moving part (propeller, main / tail rotor, ailerons left /
//    right, flaps left / right, elevator, rudder, retracting gear) or the static body, and by its material
//    name into one of the game's material classes (Paint, Paint2, Glass, Metal, Rubber, Blade, ...);
//  - finds each moving part's pivot and axis: hinge lines along the front edge of the control surfaces
//    (oriented so that a positive angle moves the trailing edge down / to the right), propeller and rotor
//    hubs; stores them in the part node's extras (`pivot`, `axis`, `radius`) with the vertices relative
//    to the pivot (the node sits at the pivot);
//  - the nav lights (wing tips, tail), beacon, landing light and the pilot's seat go into the root extras;
//  - drops textures / UVs (the game assigns its own materials), welds, simplifies (full: lightly; -lo:
//    hard, no cabin, no small parts), quantizes and meshopt-compresses.
import fs from 'node:fs';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { dequantize, meshopt, prune, quantize, simplify, weld } from '@gltf-transform/functions';

const [, , cfgFile, name, srcDir, outDir] = process.argv;
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'))[name];
if (!cfg) throw new Error(`no config ${name}`);
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const src = await io.read(path.join(srcDir, cfg.src));
await src.transform(dequantize());

/* ------------------------------------------------------------------ orientation */

const axisOf = (s) => {
  const v = [0, 0, 0];
  v['xyz'.indexOf(s[1])] = s[0] === '-' ? -1 : 1;
  return v;
};
const F = axisOf(cfg.forward ?? '+x');
const U = axisOf(cfg.up ?? '+y');
// game +X = the aircraft's left = up × forward
const X = [U[1] * F[2] - U[2] * F[1], U[2] * F[0] - U[0] * F[2], U[0] * F[1] - U[1] * F[0]];
const S = cfg.scale ?? 1;
const toGame = (p) => [S * (X[0] * p[0] + X[1] * p[1] + X[2] * p[2]), S * (U[0] * p[0] + U[1] * p[1] + U[2] * p[2]), S * (F[0] * p[0] + F[1] * p[1] + F[2] * p[2])];
const dirGame = (n) => {
  const v = [X[0] * n[0] + X[1] * n[1] + X[2] * n[2], U[0] * n[0] + U[1] * n[1] + U[2] * n[2], F[0] * n[0] + F[1] * n[1] + F[2] * n[2]];
  const l = Math.hypot(...v) || 1;
  return v.map((c) => c / l);
};
const applyM = (m, p) => [0, 1, 2].map((i) => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]);
const applyN = (m, n) => [0, 1, 2].map((i) => m[i] * n[0] + m[4 + i] * n[1] + m[8 + i] * n[2]);

/* ------------------------------------------------------------------ classes */

const CLASSES = [
  [/windscreen, dark/i, 'GlassDark'],
  [/alpha-blended|glazing|windows/i, 'Glass'],
  [/accent/i, 'Paint2'],
  [/blade tips/i, 'Tip'],
  [/rotor blades|propeller blades/i, 'Blade'],
  [/paint|control surfaces/i, 'Paint'],
  [/tyres|black/i, 'Rubber'],
  [/exhausts|intakes|dark metal/i, 'DarkMetal'],
  [/floats/i, 'Float'],
  [/struts|gear legs|metal/i, 'Metal'],
  [/stretcher|mattress/i, 'Stretcher'],
  [/seats|leather/i, 'Seat'],
  [/panels|trim/i, 'Trim'],
];
const classOf = (mat) => (CLASSES.find(([re]) => re.test(mat)) ?? [null, 'Trim'])[1];

const ROLES = [
  [/propeller/i, 'prop'],
  [/main rotor/i, 'rotor'],
  [/tail rotor/i, 'tailRotor'],
  [/aileron/i, 'aileron'],
  [/flaps/i, 'flap'],
  [/elevator/i, 'elevator'],
  [/rudder/i, 'rudder'],
  [/landing gear/i, 'gear'],
  [/interior|stretcher/i, 'interior'],
];
const roleOf = (node) => {
  const r = (ROLES.find(([re]) => re.test(node)) ?? [null, 'body'])[1];
  if (r === 'gear' && !cfg.retract) return 'body';
  return r;
};

/* ------------------------------------------------------------------ triangles */

/** every triangle: 9 positions, 9 normals (game coordinates), class, role */
const tris = [];
const scene = src.getRoot().listScenes()[0];
const nodes = [];
scene.traverse((n) => n.getMesh() && nodes.push(n));
const drop = cfg.drop ? new RegExp(cfg.drop, 'i') : null;
for (const node of nodes) {
  const wm = node.getWorldMatrix();
  const nodeName = node.getName();
  for (const prim of node.getMesh().listPrimitives()) {
    if (prim.getMode() !== 4) continue;
    const mat = prim.getMaterial()?.getName() ?? '';
    if (drop && drop.test(`${nodeName}|${mat}`)) continue;
    const pa = prim.getAttribute('POSITION');
    const na = prim.getAttribute('NORMAL');
    const ia = prim.getIndices();
    const nv = pa.getCount();
    const pos = [];
    const nor = [];
    const t = [0, 0, 0];
    for (let i = 0; i < nv; i++) {
      pa.getElement(i, t);
      pos.push(toGame(applyM(wm, t)));
      if (na) {
        na.getElement(i, t);
        nor.push(dirGame(applyN(wm, t)));
      } else nor.push([0, 0, 0]);
    }
    const idx = ia ? Array.from(ia.getArray()) : Array.from({ length: nv }, (_, i) => i);
    let cls = classOf(mat);
    for (const r of cfg.rules ?? []) if ((!r.node || new RegExp(r.node, 'i').test(nodeName)) && (!r.mat || new RegExp(r.mat, 'i').test(mat))) cls = r.cls;
    const role = roleOf(nodeName);
    for (let i = 0; i < idx.length; i += 3) {
      const v = [idx[i], idx[i + 1], idx[i + 2]];
      // mirroring basis (none of the configs) would flip the winding: X = U × F keeps it right-handed
      tris.push({ p: v.map((k) => [...pos[k]]), n: v.map((k) => nor[k]), cls, role, node: nodeName });
    }
  }
}

/* ------------------------------------------------------------------ placement */

{
  // (centred on everything but the rotor blades: a two-blade rotor stopped at an angle is lopsided)
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const t of tris)
    if (t.role !== 'rotor')
      for (const p of t.p)
      for (let c = 0; c < 3; c++) {
        min[c] = Math.min(min[c], p[c]);
        max[c] = Math.max(max[c], p[c]);
      }
  const off = [-(min[0] + max[0]) / 2, -min[1], -(min[2] + max[2]) / 2];
  for (const t of tris) for (const p of t.p) for (let c = 0; c < 3; c++) p[c] += off[c];
}

// split the ailerons and flaps by side (+X = left)
for (const t of tris) {
  if (t.role !== 'aileron' && t.role !== 'flap') continue;
  const cx = (t.p[0][0] + t.p[1][0] + t.p[2][0]) / 3;
  t.role += cx > 0 ? 'L' : 'R';
}

const verts = (list) => list.flatMap((t) => t.p);
function bounds(ps) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of ps)
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], p[c]);
      max[c] = Math.max(max[c], p[c]);
    }
  return { min, max, ctr: [0, 1, 2].map((c) => (min[c] + max[c]) / 2), size: [0, 1, 2].map((c) => max[c] - min[c]) };
}

/** hinge along the front edge (max z) of a control surface; `along` = 0 (span, x) or 1 (height, y) */
function hinge(ps, along) {
  const b = bounds(ps);
  const lo = b.min[along];
  const hi = b.max[along];
  const band = (hi - lo) * 0.15;
  const front = (sel) => {
    let best = null;
    for (const p of ps) if (sel(p[along]) && (!best || p[2] > best[2])) best = p;
    return best;
  };
  const a = front((v) => v <= lo + band);
  const c = front((v) => v >= hi - band);
  let ax = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const l = Math.hypot(...ax) || 1;
  ax = ax.map((v) => v / l);
  // positive angle = trailing edge down (span axis pointing right, −X) / to the right (height axis up)
  if ((along === 0 && ax[0] > 0) || (along === 1 && ax[1] < 0)) ax = ax.map((v) => -v);
  return { pivot: [0, 1, 2].map((k) => (a[k] + c[k]) / 2), axis: ax };
}

const r3 = (v) => Math.round(v * 1000) / 1000;
const parts = {};
const byRole = new Map();
for (const t of tris) {
  if (!byRole.has(t.role)) byRole.set(t.role, []);
  byRole.get(t.role).push(t);
}
for (const [role, list] of byRole) {
  if (role === 'body' || role === 'interior') continue;
  const ps = verts(list);
  const b = bounds(ps);
  let info;
  if (role === 'prop' || role === 'rotor' || role === 'tailRotor') {
    const hub = list.filter((t) => t.cls === 'Paint2' || t.cls === 'Metal');
    const hb = bounds(verts(hub.length ? hub : list));
    const pivot = [...hb.ctr];
    const axis = role === 'prop' ? [0, 0, 1] : role === 'rotor' ? [0, 1, 0] : [1, 0, 0];
    if (role === 'rotor') pivot[1] = bounds(verts(list.filter((t) => t.cls === 'Blade' || t.cls === 'Tip'))).ctr[1];
    if (role === 'tailRotor') pivot[0] = bounds(verts(list.filter((t) => t.cls === 'Blade'))).ctr[0];
    let radius = 0;
    for (const p of ps) {
      const d = [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]];
      const along = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
      radius = Math.max(radius, Math.sqrt(Math.max(0, d[0] ** 2 + d[1] ** 2 + d[2] ** 2 - along * along)));
    }
    info = { pivot, axis, radius };
  } else if (role === 'rudder') info = hinge(ps, 1);
  else if (role === 'gear') info = { pivot: [b.ctr[0], b.max[1], b.ctr[2]], axis: [0, 1, 0], radius: b.size[1] };
  else info = hinge(ps, 0);
  parts[role] = { pivot: info.pivot.map(r3), axis: info.axis.map(r3), radius: r3(info.radius ?? 0) };
}

/* ------------------------------------------------------------------ lights, seat */

const all = bounds(verts(tris));
const body = bounds(verts(tris.filter((t) => t.role !== 'rotor')));
const bodyPaint = verts(tris.filter((t) => (t.role === 'body' || t.role.startsWith('aileron')) && (t.cls === 'Paint' || t.cls === 'Paint2')));
/** the middle of the points (within 4 cm) furthest along `f` */
const extreme = (ps, f) => {
  const top = Math.max(...ps.map(f));
  const near = ps.filter((p) => f(p) > top - 0.04);
  return [0, 1, 2].map((c) => near.reduce((a, p) => a + p[c], 0) / near.length);
};
const lights = {};
{
  const helicopter = !!parts.rotor;
  const wing = helicopter ? bodyPaint : verts(tris.filter((t) => /wing|winglet/i.test(t.node) && t.cls.startsWith('Paint')));
  const left = extreme(wing, (p) => p[0]);
  const right = extreme(wing, (p) => -p[0]);
  const tail = extreme(bodyPaint, (p) => -p[2]);
  // the beacon: top of the fin (aeroplanes) / of the cabin roof behind the rotor mast (helicopters)
  let beacon;
  if (helicopter) {
    const roof = bodyPaint.filter((p) => Math.abs(p[0]) < 0.3 && p[2] < parts.rotor.pivot[2] - 0.6 && p[2] > parts.rotor.pivot[2] - 2.5);
    beacon = roof.length ? extreme(roof, (p) => p[1]) : extreme(bodyPaint, (p) => p[1]);
  } else beacon = extreme(verts(tris.filter((t) => /fin|rudder/i.test(t.node))), (p) => p[1]);
  const nose = extreme(bodyPaint, (p) => p[2]);
  lights.left = left.map(r3);
  lights.right = right.map(r3);
  lights.tail = tail.map(r3);
  lights.beacon = beacon.map(r3);
  lights.nose = nose.map(r3);
}
let seat = null;
{
  const seats = tris.filter((t) => t.cls === 'Seat');
  if (seats.length) {
    // the left front seat: cushion height and middle of the front-most left seat
    const ps = verts(seats).filter((p) => p[0] > 0.05);
    const front = Math.max(...ps.map((p) => p[2]));
    const near = ps.filter((p) => p[2] > front - 0.6);
    const b = bounds(near);
    seat = [r3(b.ctr[0]), r3(b.min[1]), r3(b.ctr[2])];
  }
}

/* ------------------------------------------------------------------ writing */

const LOD = {
  hi: { ratio: cfg.hiRatio ?? 1, error: cfg.hiError ?? 0.0008, interior: true, minSize: 0 },
  lo: { ratio: cfg.loRatio ?? 0.3, error: 0.01, interior: false, minSize: 0.12 },
};

function primitiveOf(doc, list, origin = [0, 0, 0]) {
  const P = [];
  const N = [];
  for (const t of list)
    for (let j = 0; j < 3; j++) {
      P.push(t.p[j][0] - origin[0], t.p[j][1] - origin[1], t.p[j][2] - origin[2]);
      let n = t.n[j];
      if (!n[0] && !n[1] && !n[2]) {
        const [a, b, c] = t.p;
        const u = b.map((v, k) => v - a[k]);
        const w = c.map((v, k) => v - a[k]);
        n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        const l = Math.hypot(...n) || 1;
        n = n.map((v) => v / l);
      }
      N.push(...n);
    }
  const buf = doc.getRoot().listBuffers()[0];
  const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array(P)).setBuffer(buf);
  const nor = doc.createAccessor().setType('VEC3').setArray(new Float32Array(N)).setBuffer(buf);
  const idx = doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(P.length / 3).map((_, i) => i)).setBuffer(buf);
  return doc.createPrimitive().setAttribute('POSITION', pos).setAttribute('NORMAL', nor).setIndices(idx);
}

// (no 'wheel': the game's wheels are WheelParts with spin nodes; an aircraft's gear is the rig's)
const PART_TAG = { Glass: 'glass', GlassDark: 'glass', Seat: 'interior', Trim: 'interior', Stretcher: 'interior' };

async function build(level) {
  const L = LOD[level];
  const doc = new Document();
  doc.createBuffer();
  const mats = new Map();
  const matOf = (cls) => {
    if (!mats.has(cls)) mats.set(cls, doc.createMaterial(cls));
    return mats.get(cls);
  };
  const root = doc.createNode('aircraft');
  const groups = new Map();
  for (const t of tris) {
    if (!L.interior && t.role === 'interior') continue;
    const role = t.role === 'interior' ? 'body' : t.role;
    const k = `${role}|${t.cls}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const roleNodes = new Map();
  const roleNode = (role) => {
    let n = roleNodes.get(role);
    if (!n) {
      n = doc.createNode(role);
      const info = parts[role];
      if (info) n.setTranslation(info.pivot).setExtras(info);
      root.addChild(n);
      roleNodes.set(role, n);
    }
    return n;
  };
  for (const [k, list] of groups) {
    const [role, cls] = k.split('|');
    // far level: drop the small loose bits of the body
    if (L.minSize && role === 'body') {
      const b = bounds(verts(list));
      if (Math.max(...b.size) < L.minSize) continue;
    }
    const origin = parts[role]?.pivot ?? [0, 0, 0];
    const mesh = doc.createMesh(k).addPrimitive(primitiveOf(doc, list, origin).setMaterial(matOf(cls)));
    const tag = role === 'body' ? (PART_TAG[cls] ?? (/Paint/.test(cls) ? 'body' : 'trim')) : 'trim';
    roleNode(role).addChild(doc.createNode(k).setMesh(mesh).setExtras({ vehiclePart: tag }));
  }
  root.setExtras({ size: body.size.map(r3), extent: all.size.map(r3), lights, seat, parts: Object.keys(parts) });
  doc.createScene().addChild(root);
  await doc.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: L.ratio, error: L.error, lockBorder: false }),
    prune(),
    quantize({ quantizePosition: 14, quantizeNormal: 10 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  let n = 0;
  for (const m of doc.getRoot().listMeshes()) for (const pr of m.listPrimitives()) n += pr.getIndices().getCount() / 3;
  const file = path.join(outDir, `${cfg.out ?? name}${level === 'lo' ? '-lo' : ''}.glb`);
  await io.write(file, doc);
  console.log(`  ${level}: ${n} tris, ${doc.getRoot().listMeshes().length} meshes, ${(fs.statSync(file).size / 1024).toFixed(0)} KB -> ${path.basename(file)}`);
}

console.log(name, 'size', body.size.map((v) => v.toFixed(2)).join(' x '), 'with rotor', all.size.map((v) => v.toFixed(2)).join(' x '), 'seat', JSON.stringify(seat));
console.log('  parts', JSON.stringify(parts));
console.log('  lights', JSON.stringify(lights));
const report = new Map();
for (const t of tris) report.set(`${t.role}:${t.cls}`, (report.get(`${t.role}:${t.cls}`) ?? 0) + 1);
console.log('  ' + [...report].sort().map(([k, v]) => `${k}=${v}`).join('  '));
await build('hi');
await build('lo');
