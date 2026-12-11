// Builds public/assets/people/humans.bin: realistic human bodies for the game's characters from the MakeHuman
// base mesh "hm08" and its targets (CC0, github.com/makehumancommunity/mpfb2 + makehuman: data folders).
//
// For each body type (girl, boy, woman, man) × build (regular, slim, heavy, athletic) the MakeHuman macro
// targets are mixed in, the mesh is re-posed from MakeHuman's A pose into the game rig's rest pose (arms and
// legs hanging straight down, palms towards the thighs) with dual-quaternion skinning, scaled to the body
// type's stature and stored compactly (the regular build as int16 positions, the others as int8 deltas).
// The MakeHuman default skeleton's skin weights are folded onto the game's 30-bone rig.
// Meshes: body (with UVs), eyes (MakeHuman high-poly eye proxy), eyelashes, the "skirt" and "hair"
// helper shells (the runtime cuts clothes and hair out of them), three levels of detail each.
//
// Faces: MakeHuman's face modifiers (CC0 targets, as re-packed in the npm package "ara3d-data") give the men a
// stronger jaw, brow ridge, nose and neck, the women a softer jaw, finer nose and fuller lips, the children rounder
// faces, and every face shape its own features on top of its ethnic mix.
//
// usage: node tools/people/build-humans.mjs <mpfb2 src/mpfb/data> <makehuman makehuman/data> <out dir> [ara3d-data assets/targets.pack]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import { PART_GROUPS, applyTargets, fitProxy, groupVerts, macroTargets, packTargets, poolOfBase as poolOfBaseIndex, readMhclo, readObj } from './mh.mjs';

const [, , MPFB, MHDATA, OUT, PACK] = process.argv;
if (!MPFB || !MHDATA || !OUT) {
  console.error('usage: node build-humans.mjs <mpfb data> <makehuman data> <out dir> [targets.pack]');
  process.exit(1);
}
const packTarget = PACK ? packTargets(PACK) : null;
if (!packTarget) console.warn('no targets.pack given: the faces are built without the face modifiers');
await MeshoptSimplifier.ready;

// ---- the game rig (src/render3d/character/builder.ts `B`) ----------------------------------------------------
const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'lid', 'hairA', 'hairB', 'clavL', 'clavR', 'armL', 'armR', 'elbowL', 'elbowR', 'foreL', 'foreR', 'handL', 'handR', 'fingL', 'fingR', 'thighL', 'thighR', 'kneeL', 'kneeR', 'shinL', 'shinR', 'footL', 'footR', 'toeL', 'toeR'];
const B = Object.fromEntries(BONES.map((n, i) => [n, i]));
const PARENT = {
  hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', lid: 'head', hairA: 'head', hairB: 'hairA',
  clavL: 'chest', clavR: 'chest', armL: 'clavL', armR: 'clavR', elbowL: 'armL', elbowR: 'armR', foreL: 'armL', foreR: 'armR',
  handL: 'foreL', handR: 'foreR', fingL: 'handL', fingR: 'handR', thighL: 'hips', thighR: 'hips', kneeL: 'thighL', kneeR: 'thighR',
  shinL: 'thighL', shinR: 'thighR', footL: 'shinL', footR: 'shinR', toeL: 'footL', toeR: 'footR',
};

/** MakeHuman default-rig bone → game bones (with shares). */
function mapBone(name) {
  const m = /\.(L|R)$/.exec(name);
  const s = m ? m[1] : '';
  const base = name.replace(/\.(L|R)$/, '');
  const side = (b) => b + s;
  if (base === 'root' || base === 'spine05' || base === 'pelvis') return [['hips', 1]];
  if (base === 'spine04' || base === 'spine03') return [['spine', 1]];
  if (base === 'spine02' || base === 'spine01' || base === 'breast') return [['chest', 1]];
  if (base === 'neck01' || base === 'neck02' || base === 'neck03') return [['neck', 1]];
  if (base === 'orbicularis03') return [['lid', 1]];
  if (base === 'clavicle') return [[side('clav'), 1]];
  if (base === 'shoulder01') return [[side('clav'), 0.55], [side('arm'), 0.45]];
  if (base === 'upperarm01' || base === 'upperarm02') return [[side('arm'), 1]];
  if (base === 'lowerarm01' || base === 'lowerarm02') return [[side('fore'), 1]];
  if (base === 'wrist' || base.startsWith('metacarpal') || base === 'finger1-1') return [[side('hand'), 1]];
  if (base.startsWith('finger')) return [[side('fing'), 1]];
  if (base === 'upperleg01' || base === 'upperleg02') return [[side('thigh'), 1]];
  if (base === 'lowerleg01' || base === 'lowerleg02') return [[side('shin'), 1]];
  if (base === 'foot') return [[side('foot'), 1]];
  if (base.startsWith('toe')) return [[side('toe'), 1]];
  // the head, the jaw, the face muscles, the eyes, the lower eyelids, the tongue
  return [['head', 1]];
}

// ---- body types and builds -------------------------------------------------------------------------------------
const yearsToAge = (y) => (y < 25 ? (y - 1) / 48 : 0.5 + (y - 25) / 130);
const BODIES = {
  girl: { gender: 0.0, age: yearsToAge(9), H: 1.4, sole: 0.022, child: true, proportions: 0.5 },
  boy: { gender: 1.0, age: yearsToAge(9.3), H: 1.42, sole: 0.022, child: true, proportions: 0.5 },
  woman: { gender: 0.0, age: yearsToAge(31), H: 1.66, sole: 0.024, child: false, proportions: 0.8 },
  man: { gender: 1.0, age: yearsToAge(34), H: 1.78, sole: 0.026, child: false, proportions: 0.8 },
};
const BUILDS = {
  regular: { muscle: 0.5, weight: 0.5 },
  slim: { muscle: 0.42, weight: 0.12 },
  heavy: { muscle: 0.5, weight: 0.9 },
  athletic: { muscle: 0.95, weight: 0.42 },
};
const BUILD_NAMES = Object.keys(BUILDS);
/** both sides of a left / right face modifier ('eyes/%-eye-scale-incr' → l- and r-) */
const both = (name, w) => ({ [name.replace('%', 'l')]: w, [name.replace('%', 'r')]: w });
/** face modifiers of each body type (MakeHuman target name → weight 0..1) */
const BODY_FACE = {
  man: {
    'chin/chin-width-incr': 0.45,
    'chin/chin-bones-incr': 0.4,
    'chin/chin-prominent-incr': 0.3,
    'chin/chin-height-incr': 0.15,
    'eyebrows/eyebrows-trans-forward': 0.45,
    'eyebrows/eyebrows-trans-down': 0.25,
    'forehead/forehead-nubian-decr': 0.25,
    'nose/nose-scale-horiz-incr': 0.35,
    'nose/nose-volume-incr': 0.25,
    'nose/nose-scale-vert-incr': 0.15,
    'nose/nose-point-width-incr': 0.2,
    'neck/neck-scale-horiz-incr': 0.4,
    'neck/neck-scale-depth-incr': 0.2,
    'mouth/mouth-upperlip-volume-decr': 0.35,
    'mouth/mouth-lowerlip-volume-decr': 0.15,
    'mouth/mouth-scale-horiz-incr': 0.1,
    'head/head-square': 0.35,
    ...both('cheek/%-cheek-volume-decr', 0.25),
    ...both('eyes/%-eye-scale-decr', 0.15),
    ...both('eyes/%-eye-height2-decr', 0.15),
  },
  woman: {
    'chin/chin-width-decr': 0.35,
    'chin/chin-bones-decr': 0.35,
    'chin/chin-prominent-decr': 0.1,
    'eyebrows/eyebrows-trans-up': 0.2,
    'eyebrows/eyebrows-angle-up': 0.2,
    'nose/nose-scale-horiz-decr': 0.3,
    'nose/nose-point-width-decr': 0.35,
    'nose/nose-scale-vert-decr': 0.1,
    'nose/nose-volume-decr': 0.15,
    'mouth/mouth-upperlip-volume-incr': 0.35,
    'mouth/mouth-lowerlip-volume-incr': 0.3,
    'mouth/mouth-cupidsbow-incr': 0.35,
    'neck/neck-scale-horiz-decr': 0.25,
    'head/head-oval': 0.3,
    'head/head-age-incr': 0.25,
    'head/head-fat-decr': 0.35,
    ...both('cheek/%-cheek-bones-incr', 0.3),
    ...both('cheek/%-cheek-volume-decr', 0.3),
    ...both('eyes/%-eye-scale-incr', 0.15),
    ...both('eyes/%-eye-height2-incr', 0.45),
  },
  boy: {
    'chin/chin-width-incr': 0.15,
    'eyebrows/eyebrows-trans-forward': 0.15,
    'nose/nose-scale-horiz-incr': 0.1,
    'neck/neck-scale-horiz-incr': 0.1,
    'mouth/mouth-upperlip-volume-decr': 0.15,
    'head/head-round': 0.2,
    ...both('cheek/%-cheek-volume-incr', 0.2),
    ...both('eyes/%-eye-height2-incr', 0.2),
  },
  girl: {
    'chin/chin-width-decr': 0.2,
    'nose/nose-point-width-decr': 0.25,
    'nose/nose-scale-horiz-decr': 0.1,
    'mouth/mouth-upperlip-volume-incr': 0.3,
    'mouth/mouth-lowerlip-volume-incr': 0.25,
    'eyebrows/eyebrows-trans-up': 0.1,
    'head/head-oval': 0.2,
    ...both('cheek/%-cheek-volume-incr', 0.2),
    ...both('eyes/%-eye-scale-incr', 0.1),
    ...both('eyes/%-eye-height2-incr', 0.35),
  },
};
/** face shapes: an ethnic mix (the first is the even mix) and the individual's own features */
const FACES = [
  { eth: { african: 1, asian: 1, caucasian: 1 }, mods: {} },
  {
    eth: { african: 0.72, asian: 0.08, caucasian: 0.2 },
    mods: { 'head/head-round': 0.3, 'nose/nose-flaring-incr': 0.2, 'mouth/mouth-scale-horiz-incr': 0.2, 'chin/chin-height-decr': 0.2, ...both('eyes/%-eye-trans-out', 0.15) },
  },
  {
    eth: { african: 0.08, asian: 0.72, caucasian: 0.2 },
    mods: { 'head/head-oval': 0.35, 'nose/nose-point-up': 0.25, 'chin/chin-prominent-decr': 0.2, 'mouth/mouth-scale-horiz-decr': 0.15, ...both('cheek/%-cheek-bones-incr', 0.25) },
  },
  {
    eth: { african: 0.1, asian: 0.1, caucasian: 0.8 },
    mods: { 'head/head-rectangular': 0.35, 'nose/nose-hump-incr': 0.4, 'nose/nose-scale-vert-incr': 0.25, 'chin/chin-prominent-incr': 0.25, 'mouth/mouth-upperlip-volume-decr': 0.15, ...both('eyes/%-eye-height2-decr', 0.15) },
  },
  {
    eth: { african: 0.3, asian: 0.2, caucasian: 0.5 },
    mods: { 'head/head-triangular': 0.35, 'nose/nose-greek-incr': 0.3, 'nose/nose-point-down': 0.25, 'chin/chin-cleft-incr': 0.4, 'mouth/mouth-lowerlip-volume-incr': 0.25, ...both('eyes/%-eye-scale-incr', 0.1), ...both('eyes/%-eye-corner2-up', 0.25) },
  },
  {
    eth: { african: 0.15, asian: 0.15, caucasian: 0.7 },
    mods: { 'head/head-square': 0.3, 'nose/nose-curve-concave': 0.3, 'nose/nose-point-up': 0.2, 'chin/chin-width-incr': 0.2, 'eyebrows/eyebrows-angle-down': 0.3, ...both('eyes/%-eye-bag-incr', 0.3), ...both('cheek/%-cheek-volume-incr', 0.2) },
  },
];

/** face modifier targets (summed weights of the body type's and the face's) */
function faceTargets(bodyName, faceIdx) {
  if (!packTarget) return [];
  const w = { ...BODY_FACE[bodyName] };
  for (const [n, x] of Object.entries(FACES[faceIdx].mods)) w[n] = (w[n] ?? 0) + x;
  return Object.entries(w).map(([n, x]) => [packTarget(n), x]);
}

// ---- source data ------------------------------------------------------------------------------------------------
const obj = readObj(join(MPFB, '3dobjs', 'base.obj'));
const groups = groupVerts(obj);
const NBASE = obj.v.length / 3;
const weightsJson = JSON.parse((await import('node:fs')).readFileSync(join(MPFB, 'rigs', 'standard', 'weights.default.json'), 'utf8')).weights;
const eyeClo = readMhclo(join(MHDATA, 'eyes', 'high-poly', 'high-poly.mhclo'));
const eyeObj = readObj(join(MHDATA, 'eyes', 'high-poly', eyeClo.obj));

const jointCenter = (pos, name) => {
  const vs = groups.get(name);
  if (!vs) throw new Error('no joint ' + name);
  const c = new THREE.Vector3();
  for (const i of vs) c.x += pos[i * 3], (c.y += pos[i * 3 + 1]), (c.z += pos[i * 3 + 2]);
  return c.multiplyScalar(1 / vs.length);
};
const meanJ = (pos, names) => names.map((n) => jointCenter(pos, n)).reduce((a, b) => a.add(b), new THREE.Vector3()).multiplyScalar(1 / names.length);

// ---- the vertex pool: base mesh vertices used by any part + the eye proxy's vertices ------------------------------
const { map: poolOfBase, list: poolBase } = poolOfBaseIndex(obj, groups);
const NEYE = eyeClo.refs.length;
const NPOOL = poolBase.length + NEYE;
const EYE0 = poolBase.length;
console.log('pool', NPOOL, 'base', poolBase.length, 'eye', NEYE);

// skin weights per pool vertex (4 strongest game bones)
const skinIdx = new Uint8Array(NPOOL * 4);
const skinW = new Uint8Array(NPOOL * 4);
const wFull = []; // per pool vertex: Map bone → weight (for re-posing and measuring)
{
  const per = Array.from({ length: NBASE }, () => null);
  for (const [bone, list] of Object.entries(weightsJson)) {
    const targets = mapBone(bone);
    for (const [v, w] of list) {
      if (poolOfBase[v] < 0) continue;
      let m = per[v];
      if (!m) per[v] = m = new Map();
      for (const [b, k] of targets) m.set(B[b], (m.get(B[b]) ?? 0) + w * k);
    }
  }
  for (let p = 0; p < NPOOL; p++) {
    let m = p < EYE0 ? per[poolBase[p]] : new Map([[B.head, 1]]);
    if (!m || m.size === 0) m = new Map([[B.head, 1]]);
    let list = [...m].filter(([, w]) => w > 1e-4).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = list.reduce((s, [, w]) => s + w, 0) || 1;
    list = list.map(([b, w]) => [b, w / sum]);
    wFull.push(list);
    // quantise to bytes that sum to 255 (rounding errors go to the strongest influence)
    const q = list.map(([, w]) => Math.round(w * 255));
    q[0] += 255 - q.reduce((s, x) => s + x, 0);
    list.forEach(([b], k) => {
      skinIdx[p * 4 + k] = b;
      skinW[p * 4 + k] = q[k];
    });
  }
}
const dominant = (p) => wFull[p][0][0];
const weightOf = (p, b) => wFull[p].find((e) => e[0] === b)?.[1] ?? 0;

// ---- posing helpers -----------------------------------------------------------------------------------------------
const DOWN = new THREE.Vector3(0, -1, 0);
const qFromTo = (a, b) => new THREE.Quaternion().setFromUnitVectors(a.clone().normalize(), b.clone().normalize());
function qBasis(f, t, f2, t2) {
  // rotation taking the orthonormal frame (f, t⊥, f×t) to (f2, t2⊥, f2×t2)
  const fn = f.clone().normalize();
  const tn = t.clone().addScaledVector(fn, -t.dot(fn)).normalize();
  const m1 = new THREE.Matrix4().makeBasis(fn, tn, fn.clone().cross(tn));
  const fn2 = f2.clone().normalize();
  const tn2 = t2.clone().addScaledVector(fn2, -t2.dot(fn2)).normalize();
  const m2 = new THREE.Matrix4().makeBasis(fn2, tn2, fn2.clone().cross(tn2));
  return new THREE.Quaternion().setFromRotationMatrix(m2.multiply(m1.transpose()));
}
function twistAbout(q, axis) {
  const v = new THREE.Vector3(q.x, q.y, q.z);
  const p = axis.clone().multiplyScalar(v.dot(axis));
  const t = new THREE.Quaternion(p.x, p.y, p.z, q.w).normalize();
  return 2 * Math.atan2(new THREE.Vector3(t.x, t.y, t.z).dot(axis), t.w);
}

/** Joints of the game rig (original pose) for MakeHuman positions. */
function rigJoints(pos) {
  const J = {};
  J.hipsC = jointCenter(pos, 'joint-l-upper-leg').add(jointCenter(pos, 'joint-r-upper-leg')).multiplyScalar(0.5);
  J.spine = jointCenter(pos, 'joint-spine-4');
  J.chest = jointCenter(pos, 'joint-spine-2');
  J.neck = jointCenter(pos, 'joint-neck');
  J.head = jointCenter(pos, 'joint-head');
  J.eyeL = jointCenter(pos, 'joint-l-eye');
  J.eyeR = jointCenter(pos, 'joint-r-eye');
  for (const [s, m] of [['L', 'l'], ['R', 'r']]) {
    J['clav' + s] = jointCenter(pos, `joint-${m}-clavicle`);
    J['arm' + s] = jointCenter(pos, `joint-${m}-shoulder`);
    J['elbow' + s] = jointCenter(pos, `joint-${m}-elbow`);
    J['hand' + s] = jointCenter(pos, `joint-${m}-hand`);
    J['fing' + s] = meanJ(pos, [2, 3, 4, 5].map((k) => `joint-${m}-finger-${k}-1`));
    J['thumb' + s] = jointCenter(pos, `joint-${m}-finger-1-2`);
    J['thigh' + s] = jointCenter(pos, `joint-${m}-upper-leg`);
    J['knee' + s] = jointCenter(pos, `joint-${m}-knee`);
    J['foot' + s] = jointCenter(pos, `joint-${m}-ankle`);
    J['toe' + s] = meanJ(pos, [2, 3, 4].map((k) => `joint-${m}-toe-${k}-1`));
  }
  return J;
}

/**
 * World rotation of every game bone that takes the A pose into the rest pose, the pivots (original) and the
 * new pivots. Arms and legs end up hanging straight down; palms face the thighs, thumbs forward.
 */
function reposeTransforms(J) {
  const R = BONES.map(() => new THREE.Quaternion());
  const piv = BONES.map(() => new THREE.Vector3());
  const set = (b, p) => piv[B[b]].copy(p);
  set('hips', J.hipsC);
  set('spine', J.spine);
  set('chest', J.chest);
  set('neck', J.neck);
  set('head', J.head);
  set('lid', J.eyeL.clone().add(J.eyeR).multiplyScalar(0.5));
  set('hairA', J.head);
  set('hairB', J.head);
  for (const s of ['L', 'R']) {
    set('clav' + s, J['clav' + s]);
    set('arm' + s, J['arm' + s]);
    set('elbow' + s, J['elbow' + s]);
    set('fore' + s, J['elbow' + s]);
    set('hand' + s, J['hand' + s]);
    set('fing' + s, J['fing' + s]);
    set('thigh' + s, J['thigh' + s]);
    set('knee' + s, J['knee' + s]);
    set('shin' + s, J['knee' + s]);
    set('foot' + s, J['foot' + s]);
    set('toe' + s, J['toe' + s]);
    const rArm = qFromTo(J['elbow' + s].clone().sub(J['arm' + s]), DOWN);
    const rFore0 = qFromTo(J['hand' + s].clone().sub(J['elbow' + s]), DOWN);
    const f = J['fing' + s].clone().sub(J['hand' + s]);
    const t = J['thumb' + s].clone().sub(J['hand' + s]);
    const rHand = qBasis(f, t, DOWN, new THREE.Vector3(0, 0, 1));
    const rel = rHand.clone().multiply(rFore0.clone().invert());
    const tw = twistAbout(rel, DOWN);
    const rFore = new THREE.Quaternion().setFromAxisAngle(DOWN, tw * 0.6).multiply(rFore0);
    R[B['arm' + s]].copy(rArm);
    R[B['elbow' + s]].copy(rArm).slerp(rFore, 0.5);
    R[B['fore' + s]].copy(rFore);
    R[B['hand' + s]].copy(rHand);
    R[B['fing' + s]].copy(rHand);
    R[B['thigh' + s]].copy(qFromTo(J['knee' + s].clone().sub(J['thigh' + s]), DOWN));
    const rShin = qFromTo(J['foot' + s].clone().sub(J['knee' + s]), DOWN);
    R[B['knee' + s]].copy(R[B['thigh' + s]]).slerp(rShin, 0.5);
    R[B['shin' + s]].copy(rShin);
    // feet: keep them flat, pointing straight ahead
    const fd = J['toe' + s].clone().sub(J['foot' + s]);
    const yaw = Math.atan2(fd.x, fd.z);
    R[B['foot' + s]].setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw);
    R[B['toe' + s]].copy(R[B['foot' + s]]);
  }
  // new pivots down the hierarchy
  const piv2 = BONES.map(() => new THREE.Vector3());
  for (const name of BONES) {
    const b = B[name];
    const p = PARENT[name];
    if (!p) piv2[b].copy(piv[b]);
    else {
      const pb = B[p];
      piv2[b].copy(piv[b]).sub(piv[pb]).applyQuaternion(R[pb]).add(piv2[pb]);
    }
  }
  return { R, piv, piv2 };
}

/** Dual-quaternion skinning of the pool into the rest pose. */
function repose(pos, tf) {
  const n = pos.length / 3;
  const out = new Float64Array(pos.length);
  const dq = tf.R.map((q, b) => {
    const t = tf.piv2[b].clone().sub(tf.piv[b].clone().applyQuaternion(q));
    // dual part = 0.5 * (t, 0) * q
    const d = new THREE.Quaternion(t.x, t.y, t.z, 0).multiply(q);
    return [q.x, q.y, q.z, q.w, d.x * 0.5, d.y * 0.5, d.z * 0.5, d.w * 0.5];
  });
  const acc = new Float64Array(8);
  for (let p = 0; p < n; p++) {
    acc.fill(0);
    const ws = wFull[p];
    const q0 = dq[ws[0][0]];
    for (const [b, w] of ws) {
      const d = dq[b];
      const sgn = d[0] * q0[0] + d[1] * q0[1] + d[2] * q0[2] + d[3] * q0[3] < 0 ? -w : w;
      for (let k = 0; k < 8; k++) acc[k] += d[k] * sgn;
    }
    const len = Math.hypot(acc[0], acc[1], acc[2], acc[3]);
    const [rx, ry, rz, rw] = [acc[0] / len, acc[1] / len, acc[2] / len, acc[3] / len];
    const [dx, dy, dz, dw] = [acc[4] / len, acc[5] / len, acc[6] / len, acc[7] / len];
    const x = pos[p * 3];
    const y = pos[p * 3 + 1];
    const z = pos[p * 3 + 2];
    // rotate
    const ix = rw * x + ry * z - rz * y;
    const iy = rw * y + rz * x - rx * z;
    const iz = rw * z + rx * y - ry * x;
    const iw = -rx * x - ry * y - rz * z;
    const vx = ix * rw + iw * -rx + iy * -rz - iz * -ry;
    const vy = iy * rw + iw * -ry + iz * -rx - ix * -rz;
    const vz = iz * rw + iw * -rz + ix * -ry - iy * -rx;
    // translate: 2 (w_r d - w_d r + r × d)
    const tx = 2 * (rw * dx - dw * rx + (ry * dz - rz * dy));
    const ty = 2 * (rw * dy - dw * ry + (rz * dx - rx * dz));
    const tz = 2 * (rw * dz - dw * rz + (rx * dy - ry * dx));
    out[p * 3] = vx + tx;
    out[p * 3 + 1] = vy + ty;
    out[p * 3 + 2] = vz + tz;
  }
  return out;
}

/** Pool positions for macro settings + face modifiers (the original A pose). */
function poolPositions(macro, face = []) {
  const pos = applyTargets(obj.v, [...macroTargets(MPFB, macro), ...face]);
  const eyes = fitProxy(eyeClo, pos);
  const out = new Float64Array(NPOOL * 3);
  poolBase.forEach((v, p) => out.set([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]], p * 3));
  out.set(eyes, EYE0 * 3);
  return { pool: out, full: pos };
}

// body vertices with their dominant bone (for measuring)
const bodyPool = groups.get('body').map((v) => poolOfBase[v]);

/** Build one variant: rest-pose pool in meters (feet at the sole height, hips at z = 0) + rig + measurements. */
function variant(bodyName, buildName, faceIdx, norm) {
  const body = BODIES[bodyName];
  const build = BUILDS[buildName];
  const kid = body.child;
  const macro = {
    gender: body.gender,
    age: body.age,
    muscle: kid && buildName === 'athletic' ? 0.78 : build.muscle,
    weight: kid && buildName === 'heavy' ? 0.82 : build.weight,
    height: 0.5,
    proportions: body.proportions,
    ...FACES[faceIdx].eth,
  };
  const { pool, full } = poolPositions(macro, faceTargets(bodyName, faceIdx));
  const J = rigJoints(full);
  const tf = reposeTransforms(J);
  const rest = repose(pool, tf);
  // normalise: soles at y = sole, the hip joints at z = 0, stature = H
  if (!norm) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of bodyPool) {
      minY = Math.min(minY, rest[p * 3 + 1]);
      maxY = Math.max(maxY, rest[p * 3 + 1]);
    }
    const scale = (body.H - body.sole) / (maxY - minY);
    const hz = tf.piv2[B.hips].z;
    norm = { scale, minY, hz };
  }
  const { scale, minY, hz } = norm;
  const P = new Float32Array(NPOOL * 3);
  for (let p = 0; p < NPOOL; p++) {
    P[p * 3] = rest[p * 3] * scale;
    P[p * 3 + 1] = (rest[p * 3 + 1] - minY) * scale + body.sole;
    P[p * 3 + 2] = (rest[p * 3 + 2] - hz) * scale;
  }
  const joints = new Float32Array(BONES.length * 3);
  tf.piv2.forEach((v, b) => {
    joints[b * 3] = v.x * scale;
    joints[b * 3 + 1] = (v.y - minY) * scale + body.sole;
    joints[b * 3 + 2] = (v.z - hz) * scale;
  });
  // the trunk chain sits on the mid line
  for (const n of ['hips', 'spine', 'chest', 'neck', 'head', 'lid', 'hairA', 'hairB']) joints[B[n] * 3] = 0;
  // arms / legs exactly vertical below their root joint (rounding of the re-pose)
  for (const s of ['L', 'R']) {
    for (const [root, kids] of [['arm' + s, ['elbow' + s, 'fore' + s, 'hand' + s]], ['thigh' + s, ['knee' + s, 'shin' + s, 'foot' + s]]]) {
      for (const k of kids) {
        joints[B[k] * 3] = joints[B[root] * 3];
        joints[B[k] * 3 + 2] = joints[B[root] * 3 + 2];
      }
    }
  }
  return { P, joints, norm };
}

// ---- measurements for the animator (`Spec`) -----------------------------------------------------------------------
function measure(bodyName, P, joints) {
  const body = BODIES[bodyName];
  const j = (n) => ({ x: joints[B[n] * 3], y: joints[B[n] * 3 + 1], z: joints[B[n] * 3 + 2] });
  const bodyV = bodyPool;
  let H = 0;
  for (const p of bodyV) H = Math.max(H, P[p * 3 + 1]);
  const head = j('head');
  // chin: lowest point of the face on the mid line
  let chinY = Infinity;
  for (const p of bodyV) {
    if (Math.abs(P[p * 3]) < 0.012 && weightOf(p, B.head) > 0.6 && P[p * 3 + 2] > head.z + 0.03) chinY = Math.min(chinY, P[p * 3 + 1]);
  }
  const ofBones = (bones) => bodyV.filter((p) => bones.includes(dominant(p)));
  const handV = ofBones([B.handL, B.fingL]);
  let handLow = Infinity;
  for (const p of handV) handLow = Math.min(handLow, P[p * 3 + 1]);
  const footV = ofBones([B.footL, B.toeL]).filter((p) => P[p * 3 + 1] < j('footL').y + 0.02);
  let fz0 = Infinity;
  let fz1 = -Infinity;
  let fx0 = Infinity;
  let fx1 = -Infinity;
  for (const p of footV) {
    fz0 = Math.min(fz0, P[p * 3 + 2]);
    fz1 = Math.max(fz1, P[p * 3 + 2]);
    fx0 = Math.min(fx0, P[p * 3]);
    fx1 = Math.max(fx1, P[p * 3]);
  }
  /** mean distance of a limb's vertices from its vertical axis around a height */
  const radius = (bones, axis, y, band = 0.025) => {
    let s = 0;
    let n = 0;
    for (const p of ofBones(bones)) {
      if (Math.abs(P[p * 3 + 1] - y) > band) continue;
      s += Math.hypot(P[p * 3] - axis.x, P[p * 3 + 2] - axis.z);
      n++;
    }
    return n ? s / n : 0.03;
  };
  const hip = j('thighL');
  const knee = j('kneeL');
  const ankle = j('footL');
  const sh = j('armL');
  const el = j('elbowL');
  const wr = j('handL');
  const trunkBones = [B.hips, B.spine, B.chest, B.clavL, B.clavR, B.neck];
  const trunkV = ofBones(trunkBones);
  // torso cross sections at the procedural spec's relative heights
  const REL = [-0.095, -0.05, 0, 0.07, 0.145, 0.255, 0.355, 0.44, 0.525, 0.552, 0.572];
  const span = (j('neck').y - hip.y) / 0.56;
  const torso = REL.map((r) => {
    const y = hip.y + r * span;
    let w = 0;
    let f = 0;
    let b = 0;
    let n = 0;
    const band = 0.018 * (body.H / 1.78);
    for (const p of r < 0.02 ? bodyV.filter((p) => dominant(p) === B.hips || dominant(p) === B.thighL || dominant(p) === B.thighR) : trunkV) {
      if (Math.abs(P[p * 3 + 1] - y) > band) continue;
      if (Math.abs(P[p * 3]) > sh.x * 1.05) continue;
      w = Math.max(w, Math.abs(P[p * 3]));
      f = Math.max(f, P[p * 3 + 2]);
      b = Math.max(b, -P[p * 3 + 2]);
      n++;
    }
    return [y, w || 0.1, f || 0.08, b || 0.08, 2.3];
  });
  const k = body.H / 1.78;
  return {
    H,
    child: body.child,
    female: body.gender < 0.5,
    sole: body.sole,
    ankleY: ankle.y,
    kneeY: knee.y,
    hipY: hip.y,
    hipX: hip.x,
    spineY: j('spine').y,
    chestY: j('chest').y,
    neckY: j('neck').y,
    headY: head.y,
    chinY,
    headH: H - chinY,
    shoulderY: sh.y,
    shoulderX: sh.x,
    upperArm: sh.y - el.y,
    foreArm: el.y - wr.y,
    hand: wr.y - handLow,
    footLen: fz1 - fz0,
    footW: fx1 - fx0,
    heelZ: fz0,
    r: {
      thighTop: radius([B.thighL], hip, hip.y - 0.07 * k),
      thighMid: radius([B.thighL], hip, (hip.y + knee.y) / 2),
      knee: radius([B.thighL, B.shinL], knee, knee.y),
      calf: radius([B.shinL], knee, knee.y - 0.1 * k),
      ankle: radius([B.shinL, B.footL], ankle, ankle.y + 0.05 * k),
      delt: radius([B.armL, B.clavL], sh, sh.y - 0.03 * k),
      bicep: radius([B.armL], sh, (sh.y + el.y) / 2),
      elbow: radius([B.armL, B.foreL], el, el.y),
      fore: radius([B.foreL], el, el.y - 0.07 * k),
      wrist: radius([B.foreL, B.handL], wr, wr.y + 0.02 * k),
      neck: radius([B.neck], { x: 0, z: j('neck').z }, (j('neck').y + j('head').y) / 2),
    },
    torso,
    eyeY: j('lid').y,
    eyeZ: j('lid').z,
  };
}

// ---- parts: vertices (pool index + uv) and triangles ---------------------------------------------------------------
function makePart(groupNames, uvBox) {
  const key = new Map();
  const vPool = [];
  const uv = [];
  const tris = [];
  const fs = obj.faces.filter((f) => groupNames.includes(f.group));
  let box = uvBox;
  if (box === 'auto') {
    box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const f of fs) {
      for (const t of f.t) {
        box[0] = Math.min(box[0], obj.vt[t * 2]);
        box[1] = Math.min(box[1], obj.vt[t * 2 + 1]);
        box[2] = Math.max(box[2], obj.vt[t * 2]);
        box[3] = Math.max(box[3], obj.vt[t * 2 + 1]);
      }
    }
  }
  const vert = (v, t) => {
    const k = v * 65536 + t;
    let i = key.get(k);
    if (i === undefined) {
      i = vPool.length;
      key.set(k, i);
      vPool.push(poolOfBase[v]);
      let u = obj.vt[t * 2];
      let w = obj.vt[t * 2 + 1];
      if (box) {
        u = (u - box[0]) / (box[2] - box[0]);
        w = (w - box[1]) / (box[3] - box[1]);
      }
      uv.push(u, w);
    }
    return i;
  };
  for (const f of fs) {
    const ids = f.v.map((v, k) => vert(v, f.t[k]));
    if (ids.length === 3) tris.push(ids[0], ids[1], ids[2]);
    else tris.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }
  return { vPool: Uint16Array.from(vPool), uv: Float32Array.from(uv), tris: Uint32Array.from(tris) };
}

function eyePart() {
  const key = new Map();
  const vPool = [];
  const uv = [];
  const tris = [];
  const vert = (v, t) => {
    const k = v * 65536 + t;
    let i = key.get(k);
    if (i === undefined) {
      i = vPool.length;
      key.set(k, i);
      vPool.push(EYE0 + v);
      uv.push(eyeObj.vt[t * 2], eyeObj.vt[t * 2 + 1]);
    }
    return i;
  };
  for (const f of eyeObj.faces) {
    const ids = f.v.map((v, k) => vert(v, f.t[k]));
    if (ids.length === 3) tris.push(ids[0], ids[1], ids[2]);
    else tris.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }
  return { vPool: Uint16Array.from(vPool), uv: Float32Array.from(uv), tris: Uint32Array.from(tris) };
}

const parts = {
  body: makePart(PART_GROUPS.body, null),
  eyes: eyePart(),
  lashes: makePart(PART_GROUPS.lashes, 'auto'),
  skirt: makePart(PART_GROUPS.skirt, 'auto'),
  hair: makePart(PART_GROUPS.hair, 'auto'),
};

// ---- variants ---------------------------------------------------------------------------------------------------------
const out = { bodies: {}, builds: BUILD_NAMES, faces: FACES.length, bones: BONES, parents: BONES.map((n) => (PARENT[n] ? B[PARENT[n]] : -1)) };
const blobs = [];
const addBlob = (name, arr) => {
  blobs.push({ name, arr });
  return name;
};
const Q = 1e-4; // position unit (0.1 mm)
let refPositions = null;
for (const bodyName of Object.keys(BODIES)) {
  const entry = { builds: {}, faces: [] };
  let regular = null;
  for (const buildName of BUILD_NAMES) {
    const v = variant(bodyName, buildName, 0, null);
    const spec = measure(bodyName, v.P, v.joints);
    if (buildName === 'regular') {
      regular = v;
      const q = new Int16Array(NPOOL * 3);
      for (let i = 0; i < q.length; i++) q[i] = Math.round(v.P[i] / Q);
      entry.pos = addBlob(`${bodyName}.pos`, q);
      if (bodyName === 'woman') refPositions = v.P;
    }
    const b = { joints: Array.from(v.joints, (x) => +x.toFixed(5)), spec };
    if (buildName !== 'regular') {
      // int8 deltas from the regular build
      let mx = 0;
      for (let i = 0; i < v.P.length; i++) mx = Math.max(mx, Math.abs(v.P[i] - regular.P[i]));
      const step = Math.max(mx / 127, 1e-5);
      const d = new Int8Array(NPOOL * 3);
      for (let i = 0; i < d.length; i++) d[i] = Math.round((v.P[i] - regular.P[i]) / step);
      b.delta = addBlob(`${bodyName}.${buildName}`, d);
      b.step = step;
    }
    entry.builds[buildName] = b;
    console.log(bodyName, buildName, 'H', spec.H.toFixed(3), 'hipY', spec.hipY.toFixed(3), 'shoulderX', spec.shoulderX.toFixed(3), 'arm', spec.upperArm.toFixed(3), spec.foreArm.toFixed(3), 'hand', spec.hand.toFixed(3), 'foot', spec.footLen.toFixed(3));
  }
  // face shapes: head-region deltas over the regular build (normalised like it), around the head joint (a face
  // shape whose ethnic mix is shorter or taller must not move the head on the neck)
  for (let f = 1; f < FACES.length; f++) {
    const v = variant(bodyName, 'regular', f, regular.norm);
    let mx = 0;
    const dd = new Float32Array(NPOOL * 3);
    const shift = [0, 1, 2].map((c) => v.joints[B.head * 3 + c] - regular.joints[B.head * 3 + c]);
    for (let p = 0; p < NPOOL; p++) {
      const w = Math.min(1, weightOf(p, B.head) + weightOf(p, B.lid) + 0.35 * weightOf(p, B.neck));
      for (let c = 0; c < 3; c++) {
        dd[p * 3 + c] = (v.P[p * 3 + c] - regular.P[p * 3 + c] - shift[c]) * w;
        mx = Math.max(mx, Math.abs(dd[p * 3 + c]));
      }
    }
    const step = Math.max(mx / 127, 1e-5);
    const d = new Int8Array(NPOOL * 3);
    for (let i = 0; i < d.length; i++) d[i] = Math.round(dd[i] / step);
    entry.faces.push({ delta: addBlob(`${bodyName}.face${f}`, d), step });
  }
  out.bodies[bodyName] = entry;
}
out.posUnit = Q;
out.pool = NPOOL;
addBlob('skinIndex', skinIdx);
addBlob('skinWeight', skinW);

// ---- levels of detail (simplified index lists over the same vertices) ------------------------------------------------
function lods(part, ratios, uvWeight = 0.5) {
  const n = part.vPool.length;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) pos.set(refPositions.subarray(part.vPool[i] * 3, part.vPool[i] * 3 + 3), i * 3);
  const attrs = Float32Array.from(part.uv);
  const res = [part.tris];
  for (const r of ratios) {
    const target = Math.floor((part.tris.length * r) / 3) * 3;
    const [idx, err] = MeshoptSimplifier.simplifyWithAttributes(part.tris, pos, 3, attrs, 2, [uvWeight, uvWeight], null, target, 0.05, []);
    console.log('  lod', r, part.tris.length / 3, '→', idx.length / 3, 'tris, error', err.toFixed(4));
    res.push(idx);
  }
  return res;
}
out.parts = {};
for (const [name, part] of Object.entries(parts)) {
  console.log('part', name, part.vPool.length, 'verts', part.tris.length / 3, 'tris');
  // body: two levels of detail + a smoother one (index 3) that the clothes are cut from
  const ratios = name === 'body' ? [0.16, 0.045, 0.32] : name === 'eyes' ? [0.25] : name === 'lashes' ? [] : [0.45, 0.16];
  const ls = lods(part, ratios);
  out.parts[name] = {
    verts: part.vPool.length,
    pool: addBlob(`${name}.pool`, part.vPool),
    uv: addBlob(`${name}.uv`, Uint16Array.from(part.uv, (x) => Math.round(Math.min(1, Math.max(0, x)) * 65535))),
    lods: ls.map((l, i) => addBlob(`${name}.lod${i}`, Uint16Array.from(l))),
  };
}

// ---- write: "DHBH" magic, header length, JSON header, 4-byte aligned blobs; gzip ------------------------------------
const TYPES = new Map([[Int16Array, 'i16'], [Int8Array, 'i8'], [Uint8Array, 'u8'], [Uint16Array, 'u16'], [Float32Array, 'f32'], [Uint32Array, 'u32']]);
let offset = 0;
out.blobs = {};
for (const b of blobs) {
  offset = (offset + 3) & ~3;
  out.blobs[b.name] = [offset, b.arr.length, TYPES.get(b.arr.constructor)];
  b.offset = offset;
  offset += b.arr.byteLength;
}
const header = Buffer.from(JSON.stringify(out));
const headLen = (8 + header.length + 3) & ~3;
const buf = Buffer.alloc(headLen + offset);
buf.write('DHBH', 0, 'latin1');
buf.writeUInt32LE(header.length, 4);
header.copy(buf, 8);
for (const b of blobs) Buffer.from(b.arr.buffer, b.arr.byteOffset, b.arr.byteLength).copy(buf, headLen + b.offset);
mkdirSync(OUT, { recursive: true });
const gz = gzipSync(buf, { level: 9 });
writeFileSync(join(OUT, 'humans.bin'), gz);
console.log('wrote', join(OUT, 'humans.bin'), (buf.length / 1024).toFixed(0), 'KiB raw,', (gz.length / 1024).toFixed(0), 'KiB gzip');
