import * as THREE from 'three';
import { registerShaderPatch } from '../../materials/shaderPatches';
import { indoorUniforms } from './IndoorAmbient';

/**
 * The street at night. Real-time lights are few (the nearest 4–8 lamps), so every street further on used
 * to lie in the dark under burning lamps. The light that lamps and shop fronts throw on the ground does
 * not change, so it is painted once into a small top-down map (a pool of light per lamp, a bright strip
 * before a shop window) and every lit material looks it up at night: one texture sample, no lights.
 * Where a real light shines too, the brighter of the two counts – a lamp that hands its real light over
 * to a nearer one keeps its pool.
 */

/** irradiance stored as 1 (as its square root: smooth in the dark, where the pools end) */
const FULL = 4;
/** ground heights stored in the alpha channel, m */
const HEIGHTS = 64;
const MAX_PX = 1024;

export const streetUniforms = {
  dhbStreetMap: { value: null as THREE.Texture | null },
  /** min x, min z, 1 / size x, 1 / size z */
  dhbStreetBox: { value: new THREE.Vector4(0, 0, 0, 0) },
  dhbStreetAmount: { value: 0 },
};

const DECL = /* glsl */ `
uniform sampler2D dhbStreetMap;
uniform vec4 dhbStreetBox;
uniform float dhbStreetAmount;
`;
const CODE = /* glsl */ `
if ( dhbStreetAmount > 0.001 ) {
  vec4 dhbG = texture2D( dhbStreetMap, ( vDhbWorld.xz - dhbStreetBox.xy ) * dhbStreetBox.zw );
  if ( dhbG.r > 0.01 ) {
    float dhbGy = vDhbWorld.y - dhbG.a * ${HEIGHTS.toFixed(1)};
    vec3 dhbGn = normalize( ( vec4( geometryNormal, 0.0 ) * viewMatrix ).xyz );
    vec4 dhbGm = texture2D( dhbIndoorMap, ( vDhbWorld.xz + dhbGn.xz * 0.32 - dhbIndoorBox.xy ) * dhbIndoorBox.zw );
    float dhbGk = ( 0.42 + 0.58 * max( dhbGn.y, 0.0 ) + 0.3 * min( dhbGn.y, 0.0 ) ) * ( 1.0 - smoothstep( 4.5, 10.0, dhbGy ) ) * smoothstep( -4.0, -1.5, dhbGy );
    dhbGk *= 1.0 - dhbGm.r * step( vDhbWorld.y, dhbGm.g * 32.0 );
    vec3 dhbGl = dhbG.rgb * dhbG.rgb * ( ${FULL.toFixed(1)} * dhbStreetAmount * dhbGk ) * BRDF_Lambert( material.diffuseColor );
    reflectedLight.directDiffuse += max( vec3( 0.0 ), dhbGl - reflectedLight.directDiffuse );
  }
}
`;

/** Add the painted street light to a lit built-in shader (after the indoor patch: it uses its world position and room mask). */
export function patchStreetShader(shader: THREE.WebGLProgramParametersWithUniforms): void {
  const f = shader.fragmentShader;
  if (!f.includes('#include <lights_fragment_end>') || !f.includes('varying vec3 vDhbWorld') || f.includes('dhbStreetMap')) return;
  Object.assign(shader.uniforms, streetUniforms);
  if (!streetUniforms.dhbStreetMap.value) streetUniforms.dhbStreetMap.value = blank();
  shader.fragmentShader = DECL + f.replace('#include <lights_fragment_end>', `${CODE}\n#include <lights_fragment_end>`);
}

// (the import of the indoor patch above registered it first)
void indoorUniforms;
registerShaderPatch(patchStreetShader);

let empty: THREE.DataTexture | null = null;
function blank(): THREE.DataTexture {
  if (!empty) {
    empty = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    empty.needsUpdate = true;
  }
  return empty;
}

/** A lamp: `power` in the units of the point lights at night (candela), `reach` where it ends, m. */
export interface GlowLamp {
  x: number;
  z: number;
  /** height of the lamp above the ground, height of that ground */
  h: number;
  ground: number;
  color: THREE.Color;
  power: number;
  reach: number;
}
/** A lit strip before a shop front (or under a canopy): centre, half sizes, turn, irradiance in the middle. */
export interface GlowStrip {
  x: number;
  z: number;
  hw: number;
  hd: number;
  rot: number;
  ground: number;
  color: THREE.Color;
  light: number;
}

/** Irradiance on level ground `d` m from the foot of a lamp (three's point light with a source radius). */
export function lampIrradiance(l: Pick<GlowLamp, 'h' | 'power' | 'reach'>, d: number): number {
  const r2 = l.h * l.h + d * d;
  const w = Math.max(0, 1 - (r2 * r2) / (l.reach * l.reach * l.reach * l.reach));
  return (l.power * l.h * w * w) / (Math.sqrt(r2) * (r2 + 0.0625));
}

/** Paint the pools of light into RGBA8 texels (`half`: half the side of the square, m). */
export function paintGlow(n: number, half: number, lamps: readonly GlowLamp[], strips: readonly GlowStrip[]): Uint8Array<ArrayBuffer> {
  const rgb = new Float32Array(n * n * 3);
  const peak = new Float32Array(n * n);
  const out = new Uint8Array(n * n * 4);
  const res = (2 * half) / n;
  const put = (i: number, j: number, e: number, c: THREE.Color, ground: number): void => {
    const k = j * n + i;
    rgb[k * 3] += e * c.r;
    rgb[k * 3 + 1] += e * c.g;
    rgb[k * 3 + 2] += e * c.b;
    if (e > peak[k]) {
      peak[k] = e;
      out[k * 4 + 3] = Math.max(0, Math.min(255, Math.round((ground / HEIGHTS) * 255)));
    }
  };
  // (a border of one texel stays dark: the texture is clamped at its edge)
  const cell = (v: number): number => Math.max(1, Math.min(n - 2, Math.floor((v + half) / res)));
  for (const l of lamps) {
    for (let j = cell(l.z - l.reach); j <= cell(l.z + l.reach); j++)
      for (let i = cell(l.x - l.reach); i <= cell(l.x + l.reach); i++) {
        const e = lampIrradiance(l, Math.hypot((i + 0.5) * res - half - l.x, (j + 0.5) * res - half - l.z));
        if (e > 0.002) put(i, j, e, l.color, l.ground);
      }
  }
  const SOFT = 5;
  for (const s of strips) {
    const c = Math.cos(s.rot);
    const q = Math.sin(s.rot);
    const r = Math.hypot(s.hw, s.hd) + SOFT;
    for (let j = cell(s.z - r); j <= cell(s.z + r); j++)
      for (let i = cell(s.x - r); i <= cell(s.x + r); i++) {
        const dx = (i + 0.5) * res - half - s.x;
        const dz = (j + 0.5) * res - half - s.z;
        const a = Math.max(0, Math.abs(dx * c + dz * q) - s.hw);
        const b = Math.max(0, Math.abs(-dx * q + dz * c) - s.hd);
        const f = Math.max(0, 1 - Math.hypot(a, b) / SOFT);
        if (f > 0.02) put(i, j, s.light * f * f, s.color, s.ground);
      }
  }
  for (let k = 0; k < n * n; k++) for (let c = 0; c < 3; c++) out[k * 4 + c] = Math.min(255, Math.round(Math.sqrt(rgb[k * 3 + c] / FULL) * 255));
  return out;
}

export class StreetGlow {
  private texture: THREE.DataTexture | null = null;
  private lamps: GlowLamp[] = [];
  private strips: GlowStrip[] = [];
  private half = 0;
  private dirty = false;

  setSources(half: number, lamps: GlowLamp[], strips: GlowStrip[]): void {
    this.half = half;
    this.lamps = lamps;
    this.strips = strips;
    this.dirty = true;
  }

  /** `amount` 0 (day) … 1 (the lamps are on). The map is painted when it is first needed. */
  update(amount: number): void {
    streetUniforms.dhbStreetAmount.value = amount;
    if (amount <= 0.001 || !this.dirty || !this.half) return;
    this.dirty = false;
    const n = Math.min(MAX_PX, Math.ceil((2 * this.half) / 0.8));
    const data = paintGlow(n, this.half, this.lamps, this.strips);
    if (!this.texture || this.texture.image.width !== n) {
      this.texture?.dispose();
      const t = new THREE.DataTexture(data, n, n);
      t.magFilter = t.minFilter = THREE.LinearFilter;
      this.texture = t;
      streetUniforms.dhbStreetMap.value = t;
    } else this.texture.image.data = data;
    this.texture.needsUpdate = true;
    streetUniforms.dhbStreetBox.value.set(-this.half, -this.half, 1 / (2 * this.half), 1 / (2 * this.half));
  }

  dispose(): void {
    this.texture?.dispose();
    this.texture = null;
    streetUniforms.dhbStreetMap.value = blank();
    streetUniforms.dhbStreetAmount.value = 0;
  }
}
