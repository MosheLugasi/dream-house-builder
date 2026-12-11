// Turn a downloaded vehicle GLB (Innerscene CC0 models and their re-exports) into the two files the game loads:
// `<name>.glb` (full) and `<name>-lo.glb` (far level of detail / slow connections).
//
//   node process-vehicle.mjs <config.json> <name> <srcDir> <outDir>
//
// What it does (see `vehicles.json` for the per-model settings):
//  - turns the model so the front faces +Z and +Y is up, scales it, centres the footprint on the origin,
//    puts the wheels on the ground (y = 0);
//  - splits every mesh into connected pieces and sorts each piece by its node / material name and its
//    position into one of the game's material classes (Paint, glass, Headlight, Taillight, rubber, ...)
//    and a vehicle part for the damage code (body, hood, bumper-front, bumper-rear, glass, light-front,
//    light-rear, interior, trim; `userData.vehiclePart`);
//  - finds the wheels (pieces inside a tyre's cylinder): one front and one rear wheel template, centred on
//    the axle, outer face +X (the game mirrors it for the other side); wheel centres, tyre radius, number
//    plates and the driver's seat go into the `vehicle` node's extras;
//  - joins the pieces per (class, part), drops textures / UVs (the game assigns its own materials), welds,
//    simplifies (full: lightly; -lo: hard, no cabin, no small parts), quantizes and meshopt-compresses.
import fs from 'node:fs';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { compactPrimitive, dequantize, meshopt, prune, quantize, simplify, weld } from '@gltf-transform/functions';

const [, , cfgFile, name, srcDir, outDir] = process.argv;
const all = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const cfg = all[name];
if (!cfg) throw new Error(`no config ${name}`);
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const src = await io.read(path.join(srcDir, cfg.src));
await src.transform(dequantize());

/* ------------------------------------------------------------------ orientation */

// basis: which source axis becomes game +Z (forward) and +Y (up); X follows (right-handed, +X = driver / left)
const axis = (s) => {
  const v = [0, 0, 0];
  v['xyz'.indexOf(s[1])] = s[0] === '-' ? -1 : 1;
  return v;
};
const F = axis(cfg.forward ?? '+z');
const U = axis(cfg.up ?? '+y');
const X = [U[1] * F[2] - U[2] * F[1], U[2] * F[0] - U[0] * F[2], U[0] * F[1] - U[1] * F[0]];
const S = cfg.scale ?? 1;
const MX = cfg.mirrorX ? -1 : 1;
const toGame = (p) => [MX * S * (X[0] * p[0] + X[1] * p[1] + X[2] * p[2]), S * (U[0] * p[0] + U[1] * p[1] + U[2] * p[2]), S * (F[0] * p[0] + F[1] * p[1] + F[2] * p[2])];
const dirGame = (n) => {
  const v = [MX * (X[0] * n[0] + X[1] * n[1] + X[2] * n[2]), U[0] * n[0] + U[1] * n[1] + U[2] * n[2], F[0] * n[0] + F[1] * n[1] + F[2] * n[2]];
  const l = Math.hypot(...v) || 1;
  return v.map((c) => c / l);
};
const applyM = (m, p) => [0, 1, 2].map((i) => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]);
const applyN = (m, n) => [0, 1, 2].map((i) => m[i] * n[0] + m[4 + i] * n[1] + m[8 + i] * n[2]);

/* ------------------------------------------------------------------ pieces */

/** connected pieces of every mesh, in game coordinates */
const pieces = [];
const scene = src.getRoot().listScenes()[0];
const nodes = [];
scene.traverse((n) => n.getMesh() && nodes.push(n));
for (const node of nodes) {
  const wm = node.getWorldMatrix();
  // normals: inverse transpose of the upper 3x3 (all source matrices here are rotation + uniform scale + mirror-free)
  const det = Math.sign(wm[0] * (wm[5] * wm[10] - wm[6] * wm[9]) - wm[4] * (wm[1] * wm[10] - wm[2] * wm[9]) + wm[8] * (wm[1] * wm[6] - wm[2] * wm[5])) || 1;
  for (const prim of node.getMesh().listPrimitives()) {
    if (prim.getMode() !== 4) continue;
    const pa = prim.getAttribute('POSITION');
    const na = prim.getAttribute('NORMAL');
    const ia = prim.getIndices();
    const nv = pa.getCount();
    const pos = new Float32Array(nv * 3);
    const nor = new Float32Array(nv * 3);
    const t = [0, 0, 0];
    for (let i = 0; i < nv; i++) {
      pa.getElement(i, t);
      const g = toGame(applyM(wm, t));
      pos.set(g, i * 3);
      if (na) {
        na.getElement(i, t);
        nor.set(dirGame(applyN(wm, t)), i * 3);
      }
    }
    let idx = ia ? Array.from(ia.getArray()) : Array.from({ length: nv }, (_, i) => i);
    // a mirroring source transform flips the winding
    const flip = det < 0 !== (S < 0) !== (MX < 0);
    if (flip) for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    // weld by position for the connectivity (hard edges keep their split vertices in the output)
    const key = new Map();
    const rep = new Int32Array(nv);
    for (let i = 0; i < nv; i++) {
      const k = `${Math.round(pos[i * 3] * 2e4)},${Math.round(pos[i * 3 + 1] * 2e4)},${Math.round(pos[i * 3 + 2] * 2e4)}`;
      let r = key.get(k);
      if (r === undefined) key.set(k, (r = i));
      rep[i] = r;
    }
    const parent = new Int32Array(nv).map((_, i) => i);
    const find = (a) => {
      while (parent[a] !== a) a = parent[a] = parent[parent[a]];
      return a;
    };
    for (let i = 0; i < idx.length; i += 3) {
      const a = find(rep[idx[i]]);
      for (const j of [1, 2]) {
        const b = find(rep[idx[i + j]]);
        if (a !== b) parent[b] = a;
      }
    }
    const byRoot = new Map();
    for (let i = 0; i < idx.length; i += 3) {
      const r = find(rep[idx[i]]);
      if (!byRoot.has(r)) byRoot.set(r, []);
      byRoot.get(r).push(i);
    }
    const mat = (prim.getMaterial()?.getName() ?? '').replace(/\.\d+$/, '');
    for (const tris of byRoot.values()) {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (const ti of tris)
        for (let j = 0; j < 3; j++) {
          const v = idx[ti + j];
          for (let c = 0; c < 3; c++) {
            min[c] = Math.min(min[c], pos[v * 3 + c]);
            max[c] = Math.max(max[c], pos[v * 3 + c]);
          }
        }
      pieces.push({ node: node.getName(), mat, pos, nor, hasNormals: !!na, idx, tris, min, max });
    }
  }
}

/* ------------------------------------------------------------------ placement */

{
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of pieces)
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], p.min[c]);
      max[c] = Math.max(max[c], p.max[c]);
    }
  const shift = [-(min[0] + max[0]) / 2, -min[1], -(min[2] + max[2]) / 2];
  const moved = new Set();
  for (const p of pieces) {
    if (!moved.has(p.pos)) {
      moved.add(p.pos);
      for (let i = 0; i < p.pos.length; i += 3) for (let c = 0; c < 3; c++) p.pos[i + c] += shift[c];
    }
    for (let c = 0; c < 3; c++) {
      p.min[c] += shift[c];
      p.max[c] += shift[c];
    }
  }
}
const ctr = (p) => p.min.map((v, i) => (v + p.max[i]) / 2);
const ext = (p) => Math.hypot(...p.max.map((v, i) => v - p.min[i]));
const ntris = (list) => list.reduce((a, p) => a + p.tris.length, 0);

/* ------------------------------------------------------------------ classes */

// default material classes by source material name (first match wins); the config's `rules` come first
const MATERIALS = [
  [/glass|glazing/i, 'glass'],
  [/clear ?(optical )?lens|clearlens/i, 'clearlens'],
  [/blue (optical )?warning|blue.*lens/i, 'beaconB'],
  [/red ?(optical )?lens|redlens|ruby/i, 'redlens'],
  [/amber/i, 'amber'],
  [/tyre|tire|rubber/i, 'rubber'],
  [/chrome|polished/i, 'chrome'],
  [/brass/i, 'brass'],
  [/alumin|steel|metal/i, 'steel'],
  [/leather|vinyl|seat|fabric|carpet|interior/i, 'interior'],
  [/softtop|soft top/i, 'softtop'],
  [/black|iron|plastic/i, 'plastic'],
  [/paint/i, 'Paint'],
  [/white/i, 'white'],
];
const rules = (cfg.rules ?? []).map((r) => ({ ...r, node: r.node && new RegExp(r.node, 'i'), mat: r.mat && new RegExp(r.mat, 'i') }));
const test = (r, p) => {
  const [x, y, z] = ctr(p);
  if (r.node && !r.node.test(p.node)) return false;
  if (r.mat && !r.mat.test(p.mat)) return false;
  if (r.yAbove !== undefined && !(y > r.yAbove)) return false;
  if (r.yBelow !== undefined && !(y < r.yBelow)) return false;
  if (r.zAbove !== undefined && !(z > r.zAbove)) return false;
  if (r.zBelow !== undefined && !(z < r.zBelow)) return false;
  if (r.absXAbove !== undefined && !(Math.abs(x) > r.absXAbove)) return false;
  if (r.absXBelow !== undefined && !(Math.abs(x) < r.absXBelow)) return false;
  return true;
};
const drop = cfg.drop ? new RegExp(cfg.drop, 'i') : null;
for (const p of pieces) {
  p.cls = null;
  if (drop && drop.test(p.node)) {
    p.cls = 'drop';
    continue;
  }
  // motorcycles: rules with `steer` (and no class) only mark what turns with the handlebar
  for (const r of rules) if (r.steer && !r.cls && test(r, p)) p.steer = true;
  for (const r of rules) if (r.cls && test(r, p)) {
    p.cls = r.cls;
    if (r.part) p.part = r.part;
    break;
  }
  if (!p.cls) p.cls = MATERIALS.find(([re]) => re.test(p.mat))?.[1] ?? 'plastic';
  // lenses: clear ones are head lamps in front and reversing lamps at the back, red ones tail lamps
  if (p.cls === 'clearlens') p.cls = ctr(p)[2] > 0 ? 'Headlight' : 'Reverse';
  if (p.cls === 'redlens') p.cls = ctr(p)[2] > 0 ? 'marker' : 'Taillight';
}

/* ------------------------------------------------------------------ wheels */

const WHEELISH = /tyre|tire|tread|rim\b|rim |wheel|lug|valve|hub|rotor|spoke|center.?cap|centre.?cap|bead|barrel|sidewall|carcass|nut/i;
const NEVER_WHEEL = /caliper|fender|arch|wheelhouse|wheel ?well|liner|mud ?flap|splash|steering|bay/i;
// nodes that hold wheel pieces although their name says otherwise (e.g. "Wheels, brake discs and calipers")
const wheelNode = cfg.wheelNode ? new RegExp(cfg.wheelNode, 'i') : null;
let wheels = cfg.wheels;
if (!wheels) {
  // tyres: rubber pieces, clustered by side and by axle
  const tyres = pieces.filter((p) => p.cls === 'rubber' && ext(p) > 0.3 && Math.abs(ctr(p)[0]) > 0.3 && ctr(p)[1] < 1.2);
  const groups = [];
  for (const p of tyres) {
    const c = ctr(p);
    let g = groups.find((g) => Math.sign(g.c[0]) === Math.sign(c[0]) && Math.abs(g.c[2] - c[2]) < 0.45 && Math.abs(g.c[0] - c[0]) < 0.45);
    if (!g) groups.push((g = { c, min: [...p.min], max: [...p.max] }));
    for (let i = 0; i < 3; i++) {
      g.min[i] = Math.min(g.min[i], p.min[i]);
      g.max[i] = Math.max(g.max[i], p.max[i]);
    }
    g.c = g.min.map((v, i) => (v + g.max[i]) / 2);
  }
  wheels = groups.map((g) => ({ x: g.c[0], y: g.c[1], z: g.c[2], r: (g.max[1] - g.min[1]) / 2, hw: (g.max[0] - g.min[0]) / 2 }));
}
wheels.sort((a, b) => b.z - a.z || b.x - a.x);
for (const w of wheels) w.name = `${w.z > 0 ? 'F' : 'R'}${w.x >= 0 ? 'L' : 'R'}`;
const wheelOf = (p) => {
  if ((NEVER_WHEEL.test(p.node) && !wheelNode?.test(p.node)) || p.cls === 'drop' || p.part || p.cls === 'seat' || p.cls === 'interior' || p.cls === 'glass') return null;
  const named = WHEELISH.test(p.node) || WHEELISH.test(p.mat) || p.cls === 'rubber';
  const c = ctr(p);
  for (const w of wheels) {
    const dx = Math.max(Math.abs(p.min[0] - w.x), Math.abs(p.max[0] - w.x));
    const dy = Math.max(Math.abs(p.min[1] - w.y), Math.abs(p.max[1] - w.y));
    const dz = Math.max(Math.abs(p.min[2] - w.z), Math.abs(p.max[2] - w.z));
    const radial = Math.hypot(c[1] - w.y, c[2] - w.z);
    const slack = named ? 1.12 : 1.0;
    if (dx <= w.hw * (named ? 1.6 : 1.15) + 0.02 && dy <= w.r * slack && dz <= w.r * slack && radial < w.r * (named ? 1.05 : 0.8)) return w;
  }
  return null;
};
for (const p of pieces) p.wheel = p.cls === 'drop' ? null : wheelOf(p);
console.log(`${name}: ${pieces.length} pieces, ${ntris(pieces)} tris; wheels`, wheels.map((w) => `${w.name} ${[w.x, w.y, w.z, w.r].map((v) => v.toFixed(3)).join(',')}`).join(' | '));

/* ------------------------------------------------------------------ parts (damage code) */

const zf = Math.max(...wheels.map((w) => w.z));
const zr = Math.min(...wheels.map((w) => w.z));
const rad = Math.max(...wheels.map((w) => w.r));
const PART_OF_CLASS = { glass: 'glass', Headlight: 'light-front', amber: null, Taillight: 'light-rear', Reverse: 'light-rear', interior: 'interior', seat: 'interior' };
for (const p of pieces) {
  if (p.wheel || p.cls === 'drop') continue;
  const c = ctr(p);
  if (!p.part) {
    if (PART_OF_CLASS[p.cls]) p.part = PART_OF_CLASS[p.cls];
    else if (p.cls === 'amber') p.part = c[2] > 0 ? 'light-front' : 'light-rear';
    else if (/bumper|splitter|valance|bull ?bar/i.test(p.node) && c[2] > 0) p.part = 'bumper-front';
    else if (/bumper|diffuser|tow/i.test(p.node) && c[2] < 0) p.part = 'bumper-rear';
    else if (/hood|bonnet/i.test(p.node)) p.part = 'hood';
    else if (p.max[1] < rad * 2.6 && p.min[2] > zf + rad * 0.95) p.part = 'bumper-front';
    else if (p.max[1] < rad * 2.6 && p.max[2] < zr - rad * 0.95) p.part = 'bumper-rear';
    else p.part = ['Paint', 'Paint2', 'Paint3'].includes(p.cls) ? 'body' : 'trim';
  }
}

/* ------------------------------------------------------------------ plates, seat */

const plates = [];
for (const p of pieces) {
  if (!/licen[cs]e plate|registration plate|number plate/i.test(p.node) || /shadow|screw|inset|recess|light|lamp|bracket/i.test(p.node)) continue;
  const c = ctr(p);
  plates.push({ dir: c[2] > 0 ? 'front' : 'rear', y: +c[1].toFixed(3), z: +(c[2] > 0 ? p.max[2] : p.min[2]).toFixed(3), w: +(p.max[0] - p.min[0]).toFixed(3), h: +(p.max[1] - p.min[1]).toFixed(3) });
  p.cls = 'drop';
}

// seat cushions (top surface centre) and the steering wheel, for the rider's pose
const seats = [];
for (const p of pieces) {
  if (p.cls === 'drop' || !/cushion|seat base|seat pan|bench seat|saddle/i.test(p.node) || ext(p) < 0.2) continue;
  const c = ctr(p);
  seats.push([+c[0].toFixed(3), +p.max[1].toFixed(3), +c[2].toFixed(3)]);
}
seats.sort((a, b) => b[2] - a[2] || b[0] - a[0]);
let steering = null;
{
  const st = pieces.filter((p) => /steering (wheel )?rim|steering wheel/i.test(p.node));
  if (st.length) {
    const min = [0, 1, 2].map((i) => Math.min(...st.map((p) => p.min[i])));
    const max = [0, 1, 2].map((i) => Math.max(...st.map((p) => p.max[i])));
    steering = { at: min.map((v, i) => +((v + max[i]) / 2).toFixed(3)), r: +(Math.max(max[1] - min[1], max[0] - min[0]) / 2).toFixed(3) };
  }
}
console.log('  seats', JSON.stringify(seats.slice(0, 6)), 'steering', JSON.stringify(steering));

/* ------------------------------------------------------------------ output */

const LOD = {
  hi: { ratio: cfg.hiRatio ?? 0.6, error: cfg.hiError ?? 0.0006, minSize: 0.012, interior: true },
  lo: { ratio: cfg.loRatio ?? 0.12, error: cfg.loError ?? 0.035, minSize: cfg.loMinSize ?? 0.07, interior: !!cfg.loInterior },
};
const tplFront = wheels.find((w) => w.name === 'FL');
const tplRear = cfg.rearWheel ? wheels.find((w) => w.name === 'RL') : null;

/** a primitive from a list of pieces; `origin` = point that becomes (0,0,0) */
function primitiveOf(doc, list, origin = [0, 0, 0]) {
  const P = [];
  const N = [];
  for (const p of list)
    for (const ti of p.tris)
      for (let j = 0; j < 3; j++) {
        const v = p.idx[ti + j];
        P.push(p.pos[v * 3] - origin[0], p.pos[v * 3 + 1] - origin[1], p.pos[v * 3 + 2] - origin[2]);
        N.push(p.nor[v * 3], p.nor[v * 3 + 1], p.nor[v * 3 + 2]);
      }
  // pieces without source normals: flat face normals
  for (let i = 0; i < N.length; i += 9) {
    if (N[i] || N[i + 1] || N[i + 2]) continue;
    const a = P.slice(i, i + 3);
    const b = P.slice(i + 3, i + 6);
    const c = P.slice(i + 6, i + 9);
    const u = b.map((v, k) => v - a[k]);
    const w = c.map((v, k) => v - a[k]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...n) || 1;
    for (let k = 0; k < 3; k++) N.splice(i + k * 3, 3, n[0] / l, n[1] / l, n[2] / l);
  }
  const buf = doc.getRoot().listBuffers()[0];
  const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array(P)).setBuffer(buf);
  const nor = doc.createAccessor().setType('VEC3').setArray(new Float32Array(N)).setBuffer(buf);
  const idx = doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(P.length / 3).map((_, i) => i)).setBuffer(buf);
  return doc.createPrimitive().setAttribute('POSITION', pos).setAttribute('NORMAL', nor).setIndices(idx);
}

/** wheels (they are drawn four times): simplified harder, to about `ratio` of their triangles */
function wheelPass(ratio, error) {
  return (doc) => {
    for (const node of doc.getRoot().listNodes()) {
      if (!/^wheel/.test(node.getName()) || !node.getMesh()) continue;
      for (const prim of node.getMesh().listPrimitives()) {
        const idx = prim.getIndices();
        const pos = prim.getAttribute('POSITION');
        if (!idx || !pos || idx.getCount() <= 3 * 24) continue;
        const indices = new Uint32Array(idx.getArray());
        const target = Math.max(3 * 24, Math.floor((indices.length * ratio) / 3) * 3);
        const [out] = MeshoptSimplifier.simplify(indices, new Float32Array(pos.getArray()), 3, target, error, ['Prune']);
        if (out.length >= 3) {
          idx.setArray(out);
          compactPrimitive(prim);
        }
      }
    }
  };
}

/** far LOD pass: permissive simplification with pruning of small disconnected components */
function farPass(L) {
  return (doc) => {
    for (const mesh of doc.getRoot().listMeshes())
      for (const prim of mesh.listPrimitives()) {
        const idx = prim.getIndices();
        const pos = prim.getAttribute('POSITION');
        if (!idx || !pos) continue;
        const indices = new Uint32Array(idx.getArray());
        if (indices.length <= 3 * 24) continue;
        const target = Math.max(3 * 24, Math.floor((indices.length * (cfg.farRatio ?? 0.5)) / 3) * 3);
        const [out] = MeshoptSimplifier.simplify(indices, new Float32Array(pos.getArray()), 3, target, L.error, ['Prune', 'Permissive']);
        if (out.length >= 3) {
          idx.setArray(out);
          compactPrimitive(prim);
        }
      }
  };
}

async function build(level) {
  const L = LOD[level];
  const doc = new Document();
  doc.createBuffer();
  const mats = new Map();
  const matOf = (cls) => {
    if (!mats.has(cls)) mats.set(cls, doc.createMaterial(cls));
    return mats.get(cls);
  };
  const keep = (p) => p.cls !== 'drop' && ext(p) >= L.minSize && (L.interior || p.part !== 'interior');
  const root = doc.createNode('vehicle');
  const body = doc.createNode('body');
  root.addChild(body);
  // motorcycles: the pieces that turn with the handlebar (rules with `steer`) go into their own node
  const steer = pieces.some((p) => p.steer) ? doc.createNode('steer') : null;
  if (steer) root.addChild(steer);
  const groups = new Map();
  for (const p of pieces) {
    if (p.wheel || !keep(p)) continue;
    const part = level === 'lo' ? (p.part === 'light-front' || p.part === 'light-rear' || p.part === 'glass' ? p.part : 'body') : p.part;
    const k = `${p.cls}|${part}|${p.steer ? 1 : 0}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  for (const [k, list] of groups) {
    const [cls, part, st] = k.split('|');
    const mesh = doc.createMesh(k).addPrimitive(primitiveOf(doc, list).setMaterial(matOf(cls)));
    (st === '1' ? steer : body).addChild(doc.createNode(`${cls}|${part}`).setMesh(mesh).setExtras({ vehiclePart: level === 'lo' && part === 'body' ? (cls.startsWith('Paint') ? 'body' : 'trim') : part }));
  }
  for (const [nodeName, w] of [
    ['wheel', tplFront],
    ['wheelRear', tplRear],
  ]) {
    if (!w) continue;
    const wn = doc.createNode(nodeName);
    root.addChild(wn);
    const byCls = new Map();
    for (const p of pieces) {
      if (p.wheel !== w || !keep(p)) continue;
      if (!byCls.has(p.cls)) byCls.set(p.cls, []);
      byCls.get(p.cls).push(p);
    }
    for (const [cls, list] of byCls) wn.addChild(doc.createNode(`${nodeName}|${cls}`).setMesh(doc.createMesh(cls).addPrimitive(primitiveOf(doc, list, [w.x, w.y, w.z]).setMaterial(matOf(cls)))).setExtras({ vehiclePart: 'wheel' }));
  }
  const r3 = (v) => Math.round(v * 1000) / 1000;
  root.setExtras({
    radius: r3(tplFront.r),
    radiusRear: r3((tplRear ?? tplFront).r),
    wheels: wheels.map((w) => ({ name: w.name, at: [r3(w.x), r3(w.y), r3(w.z)], r: r3(w.r) })),
    plates,
    seats,
    steering,
    ...(cfg.extras ?? {}),
  });
  doc.createScene().addChild(root);
  await doc.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: L.ratio, error: L.error, lockBorder: false }),
    ...(level === 'hi' ? [wheelPass(cfg.wheelRatio ?? 0.3, 0.004)] : []),
    // far level: also collapse across normal seams and drop tiny loose bits (grilles, slats, bolts)
    ...(level === 'lo' ? [farPass(L)] : []),
    prune(),
    quantize({ quantizePosition: 14, quantizeNormal: 10 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  let tris = 0;
  for (const m of doc.getRoot().listMeshes()) for (const pr of m.listPrimitives()) tris += pr.getIndices().getCount() / 3;
  const file = path.join(outDir, `${cfg.out ?? name}${level === 'lo' ? '-lo' : ''}.glb`);
  await io.write(file, doc);
  console.log(`  ${level}: ${tris} tris, ${doc.getRoot().listMeshes().length} meshes, ${(fs.statSync(file).size / 1024).toFixed(0)} KB -> ${path.basename(file)}`);
}

// a short report of what went where
const report = new Map();
for (const p of pieces) {
  const k = p.wheel ? `wheel ${p.wheel.name}:${p.cls}` : `${p.cls}|${p.part ?? '-'}`;
  report.set(k, (report.get(k) ?? 0) + p.tris.length);
}
console.log('  ' + [...report].sort().map(([k, v]) => `${k}=${v}`).join('  '));
console.log('  plates', JSON.stringify(plates));
if (process.env.LIST) for (const p of pieces) if (new RegExp(process.env.LIST, 'i').test(`${p.cls}|${p.part}|${p.node}|${p.mat}`)) console.log('   ', p.cls, p.part, p.wheel?.name ?? '', JSON.stringify(p.node), p.mat, ctr(p).map((v) => v.toFixed(2)).join(','), p.tris.length, process.env.BOX ? `${p.min.map((v) => v.toFixed(3))} | ${p.max.map((v) => v.toFixed(3))}` : '');
await build('hi');
await build('lo');
