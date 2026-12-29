import * as THREE from 'three';
import { applyShaderPatches } from '../../materials/shaderPatches';
import { CHUNK_N, TERRAIN_CHUNK, TERRAIN_STEP, type TerrainField } from '../../model/terrain/field';
import { noise2 } from '../../model/terrain/noise';
import { brush, heading, windStrength, windTime } from '../effects';

/**
 * What grows wild in the open country, near the camera: tufts of tall grass, dry grass, flowers, ferns
 * under the trees. One instanced draw call of small leaf cards on a world-locked grid that wraps round the
 * camera, so nothing swims or pops: only the cells that come into range are looked up again (a few dozen a
 * frame at driving speed), and tufts grow out of the ground at the edge of the range.
 *
 * What grows where follows from the terrain (`TerrainField`): its surface, how wild the land is (none in
 * town) and the water. Pictures are drawn once into a small canvas (no download). The cards are lit like
 * the ground they stand on, let the sun through like leaves, sway in the wind and bend under whoever walks
 * or drives through them.
 */

export type MeadowLevel = 0 | 1 | 2 | 3;
/** cells across, size of a cell (m) */
const LEVELS: Record<Exclude<MeadowLevel, 0>, { n: number; cell: number }> = {
  1: { n: 46, cell: 0.72 },
  2: { n: 92, cell: 0.62 },
  3: { n: 136, cell: 0.6 },
};
/** pictures in the atlas */
export const PLANTS = ['grass', 'straw', 'flowers', 'fern'] as const;
const PIC = 256;

export interface Tuft {
  /** ground height, −1e3 = nothing grows here */
  y: number;
  /** 0…3: PLANTS */
  kind: number;
  /** height of the tuft, m */
  size: number;
}

/** even hash of a cell, 0…1 */
export function cellHash(i: number, j: number, k: number): number {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const NONE: Tuft = { y: -1e3, kind: 0, size: 0 };

/** What grows at a point of the open country (pure, deterministic). */
export function tuftAt(field: TerrainField, x: number, y: number, r1: number, r2: number, r3: number): Tuft {
  const C = TERRAIN_CHUNK;
  const ch = field.chunk(Math.floor(x / C), Math.floor(y / C));
  if (ch.flat) return NONE;
  const i = Math.min(CHUNK_N, Math.max(0, Math.round((x - ch.x0) / TERRAIN_STEP)));
  const j = Math.min(CHUNK_N, Math.max(0, Math.round((y - ch.y0) / TERRAIN_STEP)));
  const v = j * (CHUNK_N + 1) + i;
  const wild = ch.lie[v * 2] / 255;
  if (wild < 0.3 || ch.lie[v * 2 + 1] > 90) return NONE;
  const w = ch.w;
  const k = v * 8;
  // (weights of the surfaces: meadow, dry, forest floor, dirt, sand, mud, rock, snow)
  const meadow = w[k] / 255;
  const dry = w[k + 1] / 255;
  const wood = w[k + 2] / 255;
  const mud = w[k + 5] / 255;
  // clumps: more here, less there
  const patch = noise2(x / 9, y / 9, 77) * 0.62 + noise2(x / 2.6, y / 2.6, 78) * 0.38;
  const lush = Math.max(0, Math.min(1, (patch - 0.3) * 3));
  const p = (meadow * 0.94 + dry * 0.86 + wood * 0.2 + mud * 0.1) * Math.min(1, (wild - 0.3) * 2.5) * (0.12 + 0.88 * lush);
  if (r1 > p) return NONE;
  let kind: number;
  if (r2 * (meadow + dry + wood) < wood) kind = r3 > 0.45 ? 3 : 1;
  // flowers stand in groups
  else if (noise2(x / 8, y / 8, 91) > 0.6 && r3 < 0.3) kind = 2;
  else kind = r3 < 0.3 + 0.5 * dry ? 1 : 0;
  // (short at the edge of a clump, taller in the middle of it)
  const size = (kind === 2 ? 0.33 : kind === 3 ? 0.36 : 0.31) * (0.55 + 0.5 * r2) * (0.6 + 0.62 * lush);
  return { y: field.heightAt(x, y), kind, size };
}

/** width of a card, × its height */
const WIDE = 2.3;

/** Three cards that cross each other and lean out a little: 6 triangles. */
function tuftGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k < 3; k++) {
    const a = (k * Math.PI) / 3 + 0.2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const lean = 0.12 * (k - 1);
    const b = pos.length / 3;
    for (const [u, v] of [
      [-0.5, 0],
      [0.5, 0],
      [0.5, 1],
      [-0.5, 1],
    ]) {
      const o = v * lean;
      pos.push(u * WIDE * c - o * s, v, u * WIDE * s + o * c);
      uv.push(u + 0.5, v);
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** The four pictures side by side (blades, straw, flowers, ferns) on a clear ground. */
function drawPlants(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = PIC * PLANTS.length;
  cv.height = PIC;
  const g = cv.getContext('2d');
  if (!g) return null;
  let seed = 2027;
  const rnd = (a = 0, b = 1) => a + (((seed = (seed * 16807) % 2147483647) - 1) / 2147483646) * (b - a);
  const hsl = (h: number, s: number, l: number) => `hsl(${h.toFixed(0)} ${s.toFixed(0)}% ${l.toFixed(0)}%)`;
  /** a tapering, bending blade from (x, bottom) up `h` px */
  const blade = (x: number, h: number, bend: number, w: number, base: string, tip: string): [number, number] => {
    const tx = x + bend;
    const ty = PIC - h;
    const mx = x + bend * 0.25;
    const my = PIC - h * 0.6;
    const gr = g.createLinearGradient(0, PIC, 0, ty);
    gr.addColorStop(0, base);
    gr.addColorStop(1, tip);
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(x - w, PIC + 2);
    g.quadraticCurveTo(mx - w * 0.8, my, tx, ty);
    g.quadraticCurveTo(mx + w * 0.8, my, x + w, PIC + 2);
    g.fill();
    return [tx, ty];
  };
  const cell = (k: number, draw: (x0: number) => void): void => {
    g.save();
    g.beginPath();
    g.rect(k * PIC + 2, 0, PIC - 4, PIC);
    g.clip();
    draw(k * PIC);
    g.restore();
  };
  /** the foot of a blade: tussocks are narrow at the ground and fan out; how tall it is there (a dome); −1…1 across */
  const place = (x0: number): [number, number, number] => {
    const u = rnd() * 0.7 + (rnd() + rnd()) * 0.15;
    const c = u * 2 - 1;
    return [x0 + PIC * (0.5 + 0.27 * c), Math.pow(1 - Math.abs(c) ** 2.4, 0.6), c];
  };
  // tall green grass, a few blades gone to seed (the foot of a blade in the tone of the ground it stands on)
  cell(0, (x0) => {
    for (let i = 0; i < 96; i++) {
      const [x, dome, c] = place(x0);
      const h = rnd(0.3, 0.96) * PIC * (0.25 + 0.75 * dome);
      const hue = rnd(64, 90);
      const [tx, ty] = blade(x, h, c * 46 + rnd(-24, 24), rnd(1.5, 2.9), hsl(62, 34, 27), hsl(hue - 4, 40, rnd(34, 50)));
      if (i % 11 === 0) {
        g.fillStyle = hsl(50, 34, 58);
        for (let q = 0; q < 8; q++) g.fillRect(tx - 2 + rnd(-1.6, 1.6), ty + q * 4.5, 3.4, 5);
      }
    }
  });
  cell(1, (x0) => {
    for (let i = 0; i < 88; i++) {
      const [x, dome, c] = place(x0);
      const h = rnd(0.25, 0.97) * PIC * (0.25 + 0.75 * dome);
      const hue = rnd(43, 55);
      const [tx, ty] = blade(x, h, c * 48 + rnd(-30, 30), rnd(1.3, 2.5), hsl(48, 32, 32), hsl(hue, rnd(36, 48), rnd(54, 68)));
      if (i % 5 === 0) {
        g.fillStyle = hsl(44, 42, 64);
        for (let q = 0; q < 9; q++) g.fillRect(tx - 2.1 + rnd(-2, 2), ty + q * 4.2, 3.8, 4.6);
      }
    }
  });
  // anemones, crown daisies and camomile among short grass
  cell(2, (x0) => {
    for (let i = 0; i < 70; i++) {
      const [x, dome, c] = place(x0);
      blade(x, rnd(0.2, 0.6) * PIC * (0.3 + 0.7 * dome), c * 40 + rnd(-24, 24), rnd(1.5, 2.8), hsl(62, 34, 27), hsl(80, 42, rnd(33, 45)));
    }
    const KINDS = [
      { petal: '#c81f28', eye: '#1d1420', n: 7, r: 12, w: 6.5 },
      { petal: '#f0c325', eye: '#d99a12', n: 11, r: 10, w: 3.4 },
      { petal: '#f6f4ec', eye: '#e8b71c', n: 11, r: 9, w: 3 },
    ];
    for (let i = 0; i < 11; i++) {
      const [tx, ty] = blade(x0 + PIC * (0.28 + 0.044 * i + rnd(-0.03, 0.03)), rnd(0.42, 0.92) * PIC, (i - 5) * 8 + rnd(-8, 8), 1.6, hsl(80, 34, 26), hsl(88, 38, 36));
      const f = KINDS[(i * 7 + (i >> 1)) % 3];
      const flat = rnd(0.4, 0.95);
      g.save();
      g.translate(tx, ty);
      g.rotate(rnd(-0.4, 0.4));
      // (the card is drawn wider than it is tall)
      g.scale(1 / WIDE, flat);
      g.scale(1.5, 1.5);
      g.fillStyle = f.petal;
      for (let q = 0; q < f.n; q++) {
        g.save();
        g.rotate((q / f.n) * Math.PI * 2);
        g.beginPath();
        g.ellipse(f.r * 0.6, 0, f.r * 0.55, f.w, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
      g.fillStyle = f.eye;
      g.beginPath();
      g.arc(0, 0, f.r * 0.34, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  });
  // ferns and low leaves of the wood
  cell(3, (x0) => {
    for (let i = 0; i < 13; i++) {
      const a = (-0.5 + (i + 0.5) / 13) * 2.5 + rnd(-0.1, 0.1);
      const len = PIC * rnd(0.55, 0.88) * (1 - 0.28 * Math.abs(a));
      const hue = rnd(78, 100);
      const lit = rnd(21, 34);
      let x = x0 + PIC / 2 + a * 10;
      let y = PIC;
      let dir = a * 0.55;
      const N = 26;
      for (let q = 0; q < N; q++) {
        const t = q / N;
        dir += a * 0.028;
        x += (Math.sin(dir) * len) / N;
        y -= (Math.cos(dir) * len) / N;
        const l = 24 * Math.sin(Math.PI * Math.min(1, t * 1.1 + 0.1)) * (1 - t * 0.55);
        g.fillStyle = hsl(hue, 36, lit + t * 12);
        for (const s of [-1, 1]) {
          g.save();
          g.translate(x, y);
          g.rotate(dir + s * 1.15);
          g.beginPath();
          g.ellipse(0, -l / 2, 3.1, Math.max(1, l / 2), 0, 0, Math.PI * 2);
          g.fill();
          g.restore();
        }
      }
    }
  });
  return cv;
}

/** Colour under the clear pixels: without it the smaller mip levels get dark rims. */
function bleed(cv: HTMLCanvasElement): ImageData {
  const g = cv.getContext('2d')!;
  const img = g.getImageData(0, 0, cv.width, cv.height);
  const d = img.data;
  for (let k = 0; k < PLANTS.length; k++) {
    let r = 0;
    let gg = 0;
    let b = 0;
    let n = 0;
    const each = (f: (i: number) => void): void => {
      for (let y = 0; y < PIC; y++) for (let x = k * PIC; x < (k + 1) * PIC; x++) f((y * cv.width + x) * 4);
    };
    each((i) => {
      if (d[i + 3] < 128) return;
      r += d[i];
      gg += d[i + 1];
      b += d[i + 2];
      n++;
    });
    if (!n) continue;
    each((i) => {
      if (d[i + 3] >= 128) return;
      d[i] = r / n;
      d[i + 1] = gg / n;
      d[i + 2] = b / n;
    });
  }
  return img;
}

export class Meadow {
  readonly mesh: THREE.Mesh;
  private field: TerrainField | null = null;
  private level: MeadowLevel = 0;
  private n = 0;
  private cell = 1;
  private tufts: THREE.InstancedBufferAttribute | null = null;
  private looks: THREE.InstancedBufferAttribute | null = null;
  /** the cell each slot holds (NaN-like: none yet) */
  private heldI = new Int32Array(0);
  private heldJ = new Int32Array(0);
  /** the camera's cell the slots were last filled for; what is still to be filled of it */
  private at = { i: 1e9, j: 1e9 };
  private todo = false;
  private grown = 0;
  /** everything changed: upload all of it */
  private whole = true;
  private uniforms = {
    uMeadowEye: { value: new THREE.Vector3() },
    uMeadowRange: { value: 1 },
    uBrush: brush,
    uHeading: heading,
    uWindTime: windTime,
    uWindStrength: windStrength,
  };
  private material: THREE.MeshStandardMaterial;

  constructor() {
    const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, metalness: 0, side: THREE.DoubleSide, alphaTest: 0.42 });
    m.name = 'meadow';
    m.onBeforeCompile = (shader) => {
      applyShaderPatches(shader);
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute vec4 aTuft;
attribute vec4 aLook;
uniform vec3 uMeadowEye;
uniform float uMeadowRange;
uniform vec4 uBrush, uHeading;
uniform float uWindTime;
uniform float uWindStrength;
varying vec3 vMeadow;`,
        )
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize( vec3( aLook.z, 1.0, aLook.w ) );')
        .replace(
          '#include <begin_vertex>',
          `float mdD = distance( aTuft.xz, uMeadowEye.xz );
// (grows out of the ground at the edge of the range instead of popping up)
float mdS = aTuft.w * ( 1.0 - smoothstep( uMeadowRange * 0.72, uMeadowRange * 0.98, mdD ) );
float mdA = aLook.y * 6.2831853;
vec3 transformed = vec3( position.x * cos( mdA ) - position.z * sin( mdA ), position.y, position.x * sin( mdA ) + position.z * cos( mdA ) ) * mdS;
float mdTop = position.y * position.y * mdS;
float mdGust = sin( uWindTime * 1.15 - dot( aTuft.xz, vec2( 0.18, 0.075 ) ) );
transformed.x += ( sin( uWindTime * 1.9 + aTuft.x * 0.7 + aTuft.z * 0.3 ) * 0.10 + 0.10 * mdGust + 0.06 ) * mdTop * uWindStrength;
transformed.z += ( cos( uWindTime * 1.5 + aTuft.z * 0.6 ) * 0.09 + 0.04 * mdGust ) * mdTop * uWindStrength;
// trodden down by feet and wheels
vec2 mdGap = aTuft.xz - uBrush.xz;
if ( uBrush.w > 0.0 && abs( aTuft.y - uBrush.y ) < 0.8 && dot( mdGap, mdGap ) < 100.0 ) {
  vec2 fwd = uHeading.xy, rgt = vec2( fwd.y, - fwd.x );
  float lat = dot( mdGap, rgt ), alg = dot( mdGap, fwd );
  float flat_ = ( 1.0 - smoothstep( uBrush.w * 0.7, uBrush.w + 0.3, abs( lat ) ) ) * ( 1.0 - smoothstep( uHeading.z, uHeading.z + 0.3, alg ) ) * smoothstep( - uHeading.z - 0.4 - 2.6 * uHeading.w, - uHeading.z, alg );
  transformed.xz += transformed.y * flat_ * ( fwd * 0.75 + rgt * clamp( lat, -0.5, 0.5 ) );
  transformed.y *= 1.0 - 0.8 * flat_;
}
transformed += aTuft.xyz - vec3( 0.0, 0.03, 0.0 );
// a tuft's own tone; darker down between the blades
vMeadow = vec3( 0.86 + 0.36 * fract( aLook.y * 7.31 ), 0.86 + 0.28 * fract( aLook.y * 3.17 ), 0.74 + 0.4 * position.y );`,
        )
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = vec2( ( uv.x + aLook.x ) * 0.25, uv.y );');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vMeadow;')
        .replace(
          '#include <alphatest_fragment>',
          `{
  // (smaller mip levels average blades with the gaps between them: raise them again, or far tufts vanish)
  vec2 mt = vMapUv * vec2( textureSize( map, 0 ) );
  vec2 mx = dFdx( mt ), my = dFdy( mt );
  diffuseColor.a *= 1.0 + 0.28 * clamp( 0.5 * log2( max( dot( mx, mx ), dot( my, my ) ) + 1e-6 ), 0.0, 5.0 );
}
#include <alphatest_fragment>
diffuseColor.rgb *= vec3( vMeadow.x, vMeadow.y, vMeadow.x * 0.9 ) * vMeadow.z;`,
        )
        .replace(
          '#include <lights_fragment_end>',
          `#if NUM_DIR_LIGHTS > 0
{
  float back = saturate( 0.3 - 0.7 * dot( geometryViewDir, directLight.direction ) );
  reflectedLight.directDiffuse += directLight.color * back * back * 0.5 * vec3( 1.05, 1.1, 0.45 ) * BRDF_Lambert( diffuseColor.rgb );
}
#endif
#include <lights_fragment_end>`,
        )
        // both sides of a card are lit like the ground (no flipped, dark back faces)
        .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;');
    };
    m.customProgramCacheKey = () => 'dhb-meadow-2';
    this.material = m;
    const cv = drawPlants();
    if (cv) {
      const img = bleed(cv);
      // (raw pixels, bottom row first: the colour under the clear ones must survive)
      const row = cv.width * 4;
      const px = new Uint8Array(row * cv.height);
      for (let y = 0; y < cv.height; y++) px.set(img.data.subarray(y * row, (y + 1) * row), (cv.height - 1 - y) * row);
      const t = new THREE.DataTexture(px, cv.width, cv.height);
      t.colorSpace = THREE.SRGBColorSpace;
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = 2;
      t.needsUpdate = true;
      m.map = t;
    }
    this.mesh = new THREE.Mesh(tuftGeometry(), m);
    this.mesh.name = 'meadow';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.visible = false;
  }

  setField(field: TerrainField | null): void {
    this.field = field;
    this.forget();
  }

  setLevel(level: MeadowLevel): void {
    if (level === this.level) return;
    this.level = level;
    if (!level) {
      this.mesh.visible = false;
      return;
    }
    const { n, cell } = LEVELS[level];
    if (n === this.n && cell === this.cell) return this.forget();
    this.n = n;
    this.cell = cell;
    const base = tuftGeometry();
    const geo = new THREE.InstancedBufferGeometry();
    for (const k of ['position', 'normal', 'uv']) geo.setAttribute(k, base.getAttribute(k));
    geo.setIndex(base.index);
    this.tufts = new THREE.InstancedBufferAttribute(new Float32Array(n * n * 4), 4);
    // (picture, turn, the ground's slope)
    this.looks = new THREE.InstancedBufferAttribute(new Float32Array(n * n * 4), 4);
    this.tufts.setUsage(THREE.DynamicDrawUsage);
    this.looks.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aTuft', this.tufts);
    geo.setAttribute('aLook', this.looks);
    geo.instanceCount = n * n;
    this.mesh.geometry.dispose();
    this.mesh.geometry = geo;
    this.uniforms.uMeadowRange.value = (n * cell) / 2;
    this.heldI = new Int32Array(n * n);
    this.heldJ = new Int32Array(n * n);
    this.forget();
  }

  private forget(): void {
    this.heldI.fill(0x7fffffff);
    (this.tufts?.array as Float32Array | undefined)?.fill(0);
    this.at = { i: 1e9, j: 1e9 };
    this.grown = 0;
    this.whole = true;
    this.todo = true;
    this.mesh.visible = false;
  }

  /** Follow the camera: look up the cells that came into range (for up to `budgetMs`, then on the next frame). */
  update(camera: THREE.Vector3, budgetMs: number): void {
    const f = this.field;
    if (!f || !this.level || !this.tufts || !this.looks) return;
    const n = this.n;
    const c = this.cell;
    this.uniforms.uMeadowEye.value.copy(camera);
    const ci = Math.floor(camera.x / c);
    const cj = Math.floor(camera.z / c);
    // (high above it, or in the middle of town, nothing of it is to be seen)
    const near = f.hasChunk(Math.floor(camera.x / TERRAIN_CHUNK), Math.floor(camera.z / TERRAIN_CHUNK)) && camera.y - f.heightAt(camera.x, camera.z) < 34;
    this.mesh.visible = near && this.grown > 0;
    if (!near) return;
    if (ci === this.at.i && cj === this.at.j && !this.todo) return;
    this.at.i = ci;
    this.at.j = cj;
    this.todo = false;
    const t0 = performance.now();
    const T = this.tufts.array as Float32Array;
    const L = this.looks.array as Float32Array;
    let lo = n;
    let hi = -1;
    const C = TERRAIN_CHUNK;
    for (let q = 0; q < n && !this.todo; q++) {
      // rows from the camera's own outwards
      const dj = (q & 1 ? 1 : -1) * ((q + 1) >> 1);
      const j = cj + dj;
      const sj = ((j % n) + n) % n;
      let touched = false;
      for (let i = ci - (n >> 1); i < ci - (n >> 1) + n; i++) {
        const si = ((i % n) + n) % n;
        const s = sj * n + si;
        if (this.heldI[s] === i && this.heldJ[s] === j) continue;
        const x = (i + cellHash(i, j, 1)) * c;
        const y = (j + cellHash(i, j, 2)) * c;
        // (ground that is not baked yet: later, when the terrain's own work has got there)
        if (!f.hasChunk(Math.floor(x / C), Math.floor(y / C))) {
          if (T[s * 4 + 3] !== 0) this.grown--;
          T[s * 4 + 3] = 0;
          this.heldI[s] = 0x7fffffff;
          this.todo = true;
          touched = true;
          continue;
        }
        this.heldI[s] = i;
        this.heldJ[s] = j;
        const t = tuftAt(f, x, y, cellHash(i, j, 3), cellHash(i, j, 4), cellHash(i, j, 6));
        if (T[s * 4 + 3] !== 0) this.grown--;
        T[s * 4] = x;
        T[s * 4 + 1] = t.y;
        T[s * 4 + 2] = y;
        T[s * 4 + 3] = t.size;
        if (t.size) {
          this.grown++;
          const e = 0.8;
          L[s * 4] = t.kind;
          L[s * 4 + 1] = cellHash(i, j, 7);
          L[s * 4 + 2] = (t.y - f.heightAt(x + e, y)) / e;
          L[s * 4 + 3] = (t.y - f.heightAt(x, y + e)) / e;
        }
        touched = true;
      }
      if (touched) {
        lo = Math.min(lo, sj);
        hi = Math.max(hi, sj);
      }
      if ((q & 3) === 3 && performance.now() - t0 > budgetMs && q < n - 1) this.todo = true;
    }
    if (hi >= lo) {
      for (const a of [this.tufts, this.looks]) {
        // (the renderer clears the ranges when it uploads them; while the mesh is hidden they add up)
        if (this.whole || a.updateRanges.length > 12) {
          a.clearUpdateRanges();
          a.addUpdateRange(0, n * n * 4);
        } else a.addUpdateRange(lo * n * 4, (hi - lo + 1) * n * 4);
        a.needsUpdate = true;
      }
      this.whole = false;
    }
    this.mesh.visible = this.grown > 0;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }
}
