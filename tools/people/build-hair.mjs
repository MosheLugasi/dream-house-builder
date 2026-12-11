// Builds public/assets/people/hair.bin: MakeHuman hair proxies (CC0: the MakeHuman system assets and CC0 community
// asset packs, as re-packed in the npm package "ara3d-data"), bound to the vertex pool of humans.bin so the game can
// fit them to every body / build / face at run time (the MakeHuman "mhclo" rule: a weighted sum of three reference
// vertices plus an offset scaled by the head's size). Strand cards, their texture coordinates, and three levels of
// detail (all cards / the larger cards / the main shell).
//
// usage: node tools/people/build-hair.mjs <mpfb2 src/mpfb/data> <ara3d-data assets> <out dir>
// (textures: tools/people/bake-hair.py)
import { gunzipSync, gzipSync } from 'node:zlib';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { readObj, groupVerts, poolOfBase } from './mh.mjs';

const [, , MPFB, ASSETS, OUT] = process.argv;
if (!OUT) {
  console.error('usage: node tools/people/build-hair.mjs <mpfb2 src/mpfb/data> <ara3d-data assets> <out dir>');
  process.exit(1);
}

/** the styles the game uses: file id → [name in hair.bin, LOD1 share, LOD2 share of the faces] */
export const STYLES = {
  short02: ['short-m'],
  short03: ['short-f'],
  short04: ['buzz'],
  bob02: ['bob'],
  long01: ['long'],
  ponytail01: ['ponytail'],
  braid01: ['braid'],
  afro01: ['afro'],
  rehmanpolanski_hair_bun_brown: ['bun'],
};

// ---- ara3d-data ".pack": gzip("MHP1", u32 header length, JSON header, typed arrays) ------------------------------------
const T = { Uint32Array, Float32Array, Uint8Array, Uint16Array, Int16Array, Int32Array };
function readPack(file) {
  const d = gunzipSync(readFileSync(file));
  if (d.toString('latin1', 0, 4) !== 'MHP1') throw new Error('not a pack: ' + file);
  const n = d.readUInt32LE(4);
  const h = JSON.parse(d.toString('utf8', 8, 8 + n));
  const arrays = {};
  for (const a of h.arrays) {
    const C = T[a.type];
    const start = d.byteOffset + 8 + n + a.offset;
    arrays[a.name] = new C(d.buffer.slice(start, start + a.length * C.BYTES_PER_ELEMENT));
  }
  return { meta: h.meta, ...arrays };
}

// ---- the pool of humans.bin (same order as build-humans.mjs) ------------------------------------------------------------
const obj = readObj(join(MPFB, '3dobjs', 'base.obj'));
const { map: poolOf } = poolOfBase(obj, groupVerts(obj));

const out = { styles: {} };
const blobs = [];
const addBlob = (name, arr) => {
  blobs.push({ name, arr });
  return name;
};

for (const [file, [name]] of Object.entries(STYLES)) {
  const p = readPack(join(ASSETS, 'proxies', `hair_${file}.pack`));
  const nv = p.meta.vertexCount;
  // reference vertices → pool
  const ref = new Uint16Array(nv * 3);
  for (let i = 0; i < nv * 3; i++) {
    const q = poolOf[p.refs[i]];
    if (q < 0) throw new Error(`${file}: reference vertex ${p.refs[i]} is not in the pool`);
    ref[i] = q;
  }
  const W_STEP = 1 / 2048;
  const w = Int16Array.from(p.weights, (x) => Math.round(x / W_STEP));
  let dmax = 0;
  for (const x of p.offsets) dmax = Math.max(dmax, Math.abs(x));
  const D_STEP = dmax / 32000;
  const d = Int16Array.from(p.offsets, (x) => Math.round(x / D_STEP));
  const scale = p.meta.scale.map(([a, b, f]) => {
    if (poolOf[a] < 0 || poolOf[b] < 0) throw new Error(`${file}: scale vertex not in the pool`);
    return [poolOf[a], poolOf[b], f];
  });
  // render vertices: one per (proxy vertex, uv) pair; quads → triangles
  const key = new Map();
  const src = [];
  const uv = [];
  const faces = [];
  let o = 0;
  for (const s of p.faceSizes) {
    const ids = [];
    for (let k = 0; k < s; k++) {
      const v = p.faceVerts[o + k];
      const t = p.faceUVs[o + k];
      const kk = v * 65536 + t;
      let i = key.get(kk);
      if (i === undefined) {
        i = src.length;
        key.set(kk, i);
        src.push(v);
        uv.push(p.uvs[t * 2], p.uvs[t * 2 + 1]);
      }
      ids.push(i);
    }
    faces.push({ ids, verts: Array.from(p.faceVerts.slice(o, o + s)) });
    o += s;
  }
  // cards: connected pieces (by proxy vertex); the levels of detail keep the larger ones
  const par = Int32Array.from({ length: nv }, (_, i) => i);
  const find = (i) => {
    while (par[i] !== i) i = par[i] = par[par[i]];
    return i;
  };
  for (const f of faces) for (let k = 1; k < f.verts.length; k++) par[find(f.verts[k])] = find(f.verts[0]);
  const size = new Map();
  for (const f of faces) size.set(find(f.verts[0]), (size.get(find(f.verts[0])) ?? 0) + 1);
  const order = [...size.entries()].sort((a, b) => b[1] - a[1]).map(([r]) => r);
  const keepTo = (share) => {
    const keep = new Set();
    let n = 0;
    for (const r of order) {
      if (keep.size && n >= share * faces.length) break;
      keep.add(r);
      n += size.get(r);
    }
    return keep;
  };
  const tris = (keep) => {
    const t = [];
    for (const f of faces) {
      if (keep && !keep.has(find(f.verts[0]))) continue;
      const [a, b, c, e] = f.ids;
      t.push(a, b, c);
      if (e !== undefined) t.push(a, c, e);
    }
    return Uint16Array.from(t);
  };
  const levels = [tris(null), tris(keepTo(0.5)), tris(keepTo(0.2))];
  if (src.length > 65535) throw new Error(`${file}: too many vertices`);
  out.styles[name] = {
    source: file,
    proxyVerts: nv,
    verts: src.length,
    wStep: W_STEP,
    dStep: D_STEP,
    scale,
    ref: addBlob(`${name}.ref`, ref),
    w: addBlob(`${name}.w`, w),
    d: addBlob(`${name}.d`, d),
    src: addBlob(`${name}.src`, Uint16Array.from(src)),
    uv: addBlob(`${name}.uv`, Uint16Array.from(uv, (x) => Math.round(Math.min(1, Math.max(0, x)) * 65535))),
    lods: levels.map((l, i) => addBlob(`${name}.lod${i}`, l)),
  };
  console.log(name.padEnd(10), file.padEnd(32), nv, 'proxy verts', src.length, 'render verts', levels.map((l) => l.length / 3).join(' / '), 'tris');
}

// ---- write: "DHBR" magic, header length, JSON header, 4-byte aligned blobs; gzip -----------------------------------------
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
buf.write('DHBR', 0, 'latin1');
buf.writeUInt32LE(header.length, 4);
header.copy(buf, 8);
for (const b of blobs) Buffer.from(b.arr.buffer, b.arr.byteOffset, b.arr.byteLength).copy(buf, headLen + b.offset);
mkdirSync(OUT, { recursive: true });
const gz = gzipSync(buf, { level: 9 });
writeFileSync(join(OUT, 'hair.bin'), gz);
console.log('wrote', join(OUT, 'hair.bin'), (buf.length / 1024).toFixed(0), 'KiB raw,', (gz.length / 1024).toFixed(0), 'KiB gzip');
