// MakeHuman data access for build-humans.mjs: the base mesh, targets, the macro modifiers, proxies (mhclo).
// Only reads the CC0 assets (base mesh "hm08", targets, rig weights, proxies); no MakeHuman code is used.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

/** Wavefront OBJ: positions, uvs, faces (vertex + uv indices, 0-based) with their group. */
export function readObj(file) {
  const v = [];
  const vt = [];
  const faces = [];
  let group = '';
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.startsWith('v ')) {
      const p = line.split(/\s+/);
      v.push(+p[1], +p[2], +p[3]);
    } else if (line.startsWith('vt ')) {
      const p = line.split(/\s+/);
      vt.push(+p[1], +p[2]);
    } else if (line.startsWith('g ')) group = line.slice(2).trim();
    else if (line.startsWith('f ')) {
      const p = line.trim().split(/\s+/).slice(1);
      faces.push({ group, v: p.map((s) => +s.split('/')[0] - 1), t: p.map((s) => +(s.split('/')[1] || 0) - 1) });
    }
  }
  return { v: Float64Array.from(v), vt: Float64Array.from(vt), faces };
}

/** Vertex indices of every group. */
export function groupVerts(obj) {
  const g = new Map();
  for (const f of obj.faces) {
    let s = g.get(f.group);
    if (!s) g.set(f.group, (s = new Set()));
    for (const i of f.v) s.add(i);
  }
  return new Map([...g].map(([k, s]) => [k, [...s].sort((a, b) => a - b)]));
}

const targetCache = new Map();
/** A target: sparse list of [index, dx, dy, dz]. */
export function readTarget(file) {
  let t = targetCache.get(file);
  if (t) return t;
  const raw = file.endsWith('.gz') ? gunzipSync(readFileSync(file)).toString('utf8') : readFileSync(file, 'utf8');
  const idx = [];
  const d = [];
  for (const line of raw.split('\n')) {
    if (!line || line[0] === '#') continue;
    const p = line.trim().split(/\s+/);
    if (p.length < 4) continue;
    idx.push(+p[0]);
    d.push(+p[1], +p[2], +p[3]);
  }
  t = { idx: Int32Array.from(idx), d: Float64Array.from(d) };
  targetCache.set(file, t);
  return t;
}

// ---- ara3d-data ".pack": gzip("MHP1", u32 header length, JSON header, typed arrays) ------------------------------------
const PACK_TYPES = { Uint32Array, Float32Array, Uint8Array, Uint16Array, Int16Array, Int32Array };
export function readPack(file) {
  const d = gunzipSync(readFileSync(file));
  if (d.toString('latin1', 0, 4) !== 'MHP1') throw new Error('not a pack: ' + file);
  const n = d.readUInt32LE(4);
  const h = JSON.parse(d.toString('utf8', 8, 8 + n));
  const arrays = {};
  for (const a of h.arrays) {
    const C = PACK_TYPES[a.type];
    const start = d.byteOffset + 8 + n + a.offset;
    arrays[a.name] = new C(d.buffer.slice(start, start + a.length * C.BYTES_PER_ELEMENT));
  }
  return { meta: h.meta, ...arrays };
}

/**
 * The MakeHuman targets of ara3d-data's `targets.pack` (CC0), by name ('nose/nose-scale-horiz-incr'): per target
 * `[offset, count, scale]` into index / x,y,z arrays, both delta-coded within the target (the vertex indices as
 * increments, the offsets as int16 increments split in low / high bytes, times the scale).
 */
export function packTargets(file) {
  const p = readPack(file);
  const cache = new Map();
  return (name) => {
    let t = cache.get(name);
    if (t) return t;
    const e = p.meta.targets[name];
    if (!e) throw new Error('no target ' + name);
    const [o, c, sc] = e;
    const idx = new Int32Array(c);
    const d = new Float64Array(c * 3);
    let acc = 0;
    const prev = [0, 0, 0];
    for (let k = 0; k < c; k++) {
      acc += p.idx[o + k];
      idx[k] = acc;
      for (let a = 0; a < 3; a++) {
        const ax = 'xyz'[a];
        let v = (p[ax + 'hi'][o + k] << 8) | p[ax + 'lo'][o + k];
        if (v > 32767) v -= 65536;
        prev[a] += v;
        d[k * 3 + a] = prev[a] * sc;
      }
    }
    t = { idx, d };
    cache.set(name, t);
    return t;
  };
}

// ---- macro modifiers (gender, age, muscle, weight, height, proportions, ethnicity) ----------------------------

/** Weights of the two neighbouring categories of a piecewise-linear macro variable. */
function piece(v, parts) {
  const out = {};
  for (const [lo, hi, a, b] of parts) {
    if (v >= lo && v <= hi) {
      const t = (v - lo) / (hi - lo);
      if (a) out[a] = (out[a] ?? 0) + 1 - t;
      if (b) out[b] = (out[b] ?? 0) + t;
      return out;
    }
  }
  return out;
}

/**
 * Target files and their weights for a set of macro values (all 0..1, MakeHuman's conventions:
 * gender 0 = female, age 0.1875 = 10 years, 0.5 = 25 years, 1 = 90 years; ethnic weights are normalised).
 */
export function macroTargets(dir, m) {
  const gender = { female: 1 - m.gender, male: m.gender };
  const age = piece(m.age, [
    [0, 0.1875, 'baby', 'child'],
    [0.1875, 0.5, 'child', 'young'],
    [0.5, 1, 'young', 'old'],
  ]);
  const muscle = piece(m.muscle, [
    [0, 0.5, 'minmuscle', 'averagemuscle'],
    [0.5, 1, 'averagemuscle', 'maxmuscle'],
  ]);
  const weight = piece(m.weight, [
    [0, 0.5, 'minweight', 'averageweight'],
    [0.5, 1, 'averageweight', 'maxweight'],
  ]);
  const height = m.height < 0.5 ? { minheight: 1 - m.height / 0.5 } : { maxheight: (m.height - 0.5) / 0.5 };
  const prop = m.proportions < 0.5 ? { uncommonproportions: 1 - m.proportions / 0.5 } : { idealproportions: (m.proportions - 0.5) / 0.5 };
  const eSum = m.african + m.asian + m.caucasian || 1;
  const ethnic = { african: m.african / eSum, asian: m.asian / eSum, caucasian: m.caucasian / eSum };
  const out = [];
  const md = join(dir, 'targets', 'macrodetails');
  const add = (file, w) => {
    if (w > 1e-5 && existsSync(file)) out.push([file, w]);
  };
  for (const [g, wg] of Object.entries(gender)) {
    for (const [a, wa] of Object.entries(age)) {
      for (const [e, we] of Object.entries(ethnic)) add(join(md, `${e}-${g}-${a}.target.gz`), we * wg * wa);
      for (const [mu, wm] of Object.entries(muscle)) {
        for (const [we, ww] of Object.entries(weight)) {
          const w = wg * wa * wm * ww;
          add(join(md, `universal-${g}-${a}-${mu}-${we}.target.gz`), w);
          for (const [h, wh] of Object.entries(height)) add(join(md, 'height', `${g}-${a}-${mu}-${we}-${h}.target.gz`), w * wh);
          for (const [p, wp] of Object.entries(prop)) add(join(md, 'proportions', `${g}-${a}-${mu}-${we}-${p}.target.gz`), w * wp);
        }
      }
    }
  }
  return out;
}

/** Base positions + weighted targets (a target file, or a decoded target `{ idx, d }`). */
export function applyTargets(base, targets) {
  const out = Float64Array.from(base);
  for (const [file, w] of targets) {
    const t = typeof file === 'string' ? readTarget(file) : file;
    for (let k = 0; k < t.idx.length; k++) {
      const i = t.idx[k] * 3;
      out[i] += t.d[k * 3] * w;
      out[i + 1] += t.d[k * 3 + 1] * w;
      out[i + 2] += t.d[k * 3 + 2] * w;
    }
  }
  return out;
}

// ---- proxies (.mhclo): every proxy vertex is bound to a triangle of the base mesh + a scaled offset ---------------

export function readMhclo(file) {
  const lines = readFileSync(file, 'utf8').split('\n');
  const scale = {};
  const refs = [];
  let inVerts = false;
  let obj = null;
  for (const line of lines) {
    const p = line.trim().split(/\s+/);
    if (!p[0] || p[0].startsWith('#')) continue;
    if (p[0] === 'obj_file') obj = p[1];
    else if (p[0] === 'x_scale' || p[0] === 'y_scale' || p[0] === 'z_scale') scale[p[0][0]] = [+p[1], +p[2], +p[3]];
    else if (p[0] === 'verts') inVerts = true;
    else if (inVerts) {
      if (p.length === 1 && /^\d+$/.test(p[0])) refs.push({ v: [+p[0], +p[0], +p[0]], w: [1, 0, 0], d: [0, 0, 0] });
      else if (p.length >= 9 && /^\d+$/.test(p[0])) refs.push({ v: [+p[0], +p[1], +p[2]], w: [+p[3], +p[4], +p[5]], d: [+p[6], +p[7], +p[8]] });
      else inVerts = false;
    }
  }
  return { obj, scale, refs };
}

/** Positions of the proxy's vertices for base mesh positions `pos`. */
export function fitProxy(clo, pos) {
  const sc = (axis, c) => {
    const s = clo.scale[axis];
    if (!s) return 1;
    return Math.abs(pos[s[0] * 3 + c] - pos[s[1] * 3 + c]) / s[2];
  };
  const k = [sc('x', 0), sc('y', 1), sc('z', 2)];
  const out = new Float64Array(clo.refs.length * 3);
  clo.refs.forEach((r, i) => {
    for (let c = 0; c < 3; c++) {
      out[i * 3 + c] = r.w[0] * pos[r.v[0] * 3 + c] + r.w[1] * pos[r.v[1] * 3 + c] + r.w[2] * pos[r.v[2] * 3 + c] + r.d[c] * k[c];
    }
  });
  return out;
}

export function listDir(dir) {
  return existsSync(dir) ? readdirSync(dir) : [];
}

// ---- the vertex pool of humans.bin: base mesh vertices of these groups, in this order (+ the eye proxy after them) ----
export const LASH_GROUPS = ['helper-l-eyelashes-1', 'helper-l-eyelashes-2', 'helper-r-eyelashes-1', 'helper-r-eyelashes-2'];
export const PART_GROUPS = {
  body: ['body'],
  lashes: LASH_GROUPS,
  skirt: ['helper-skirt'],
  hair: ['helper-hair'],
};
/** `map`: pool index of every base mesh vertex (-1: not in the pool); `list`: base vertex of every pool index. */
export function poolOfBase(obj, groups) {
  const map = new Int32Array(obj.v.length / 3).fill(-1);
  const list = [];
  for (const gs of Object.values(PART_GROUPS)) {
    for (const g of gs) {
      for (const v of groups.get(g)) {
        if (map[v] < 0) {
          map[v] = list.length;
          list.push(v);
        }
      }
    }
  }
  return { map, list };
}
