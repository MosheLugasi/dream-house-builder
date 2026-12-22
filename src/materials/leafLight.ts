import * as THREE from 'three';
import { applyShaderPatches } from './shaderPatches';

/**
 * Leaves on alpha-tested cards, for every quality level (a few instructions, no texture):
 *  - sunlight shines through them: a leaf seen against the sun glows yellow-green instead of turning black,
 *  - far away the picture's mip levels average the leaves with the gaps between them and the alpha test
 *    eats the crown away (thin, dark, glittering trees): the alpha is raised with the mip level, so a crown
 *    stays as full as it is close by.
 */
const ALPHA = /* glsl */ `
#ifdef USE_MAP
{
  vec2 leafT = vMapUv * vec2( textureSize( map, 0 ) );
  vec2 leafX = dFdx( leafT );
  vec2 leafY = dFdy( leafT );
  float leafMip = clamp( 0.5 * log2( max( dot( leafX, leafX ), dot( leafY, leafY ) ) + 1e-6 ), 0.0, 6.0 );
  diffuseColor.a *= 1.0 + 0.3 * leafMip;
}
#endif
#include <alphatest_fragment>`;

const THROUGH = /* glsl */ `
#if NUM_DIR_LIGHTS > 0
{
  // (after the light loops, directLight is still the sun with its shadow)
  float leafBack = saturate( 0.25 - 0.75 * dot( geometryNormal, directLight.direction ) );
  reflectedLight.directDiffuse += directLight.color * leafBack * 0.62 * vec3( 1.05, 1.1, 0.42 ) * BRDF_Lambert( diffuseColor.rgb );
}
#endif
#include <lights_fragment_end>`;

/** Normals that point out of the crown (not out of the card) are right from both sides: they are not turned round. */
const crownNormals = (): string => THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', '');

/** `crown`: the cards carry the normals of the crown's round shape (see `singleCards`). */
export function patchLeafShader(shader: { fragmentShader: string }, crown = false): void {
  const f = shader.fragmentShader;
  if (f.includes('leafBack') || !f.includes('#include <lights_fragment_end>')) return;
  shader.fragmentShader = f.replace('#include <alphatest_fragment>', ALPHA).replace('#include <lights_fragment_end>', THROUGH);
  if (crown) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', crownNormals());
}

/** Leaf cards: cut out by their picture and seen from both sides. */
export const isLeafCard = (m: THREE.Material): boolean => m.alphaTest > 0 && m.side === THREE.DoubleSide;
export const hasCrownNormals = (m: THREE.Material): boolean => m.userData.crownNormals === true;

/** Make a (swayless) leaf material shine through; swaying ones get it from `addWind`. */
export function leafLight<T extends THREE.Material>(mat: T): T {
  const crown = hasCrownNormals(mat);
  mat.onBeforeCompile = (shader) => {
    applyShaderPatches(shader);
    patchLeafShader(shader, crown);
  };
  const key = crown ? 'leaf-light-crown' : 'leaf-light';
  mat.customProgramCacheKey = () => key;
  mat.userData.shaderKey = key;
  return mat;
}

/**
 * The generated trees have every leaf card twice, once per side (for one-sided drawing). The same cards
 * once, for a two-sided material with `crownNormals`: half the triangles and vertices, the same picture.
 * Null when the geometry is not made of such pairs.
 */
export function singleCards(geo: THREE.BufferGeometry): THREE.BufferGeometry | null {
  const idx = geo.index;
  const pos = geo.getAttribute('position');
  if (!idx || !pos || idx.count < 6) return null;
  // corners with the same place get the same number
  const places = new Map<string, number>();
  const place = new Uint32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const k = `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
    let n = places.get(k);
    if (n === undefined) places.set(k, (n = places.size));
    place[i] = n;
  }
  const N = places.size;
  const seen = new Map<number, number>();
  const keep: number[] = [];
  for (let t = 0; t < idx.count; t += 3) {
    const [a, b, c] = [place[idx.getX(t)], place[idx.getX(t + 1)], place[idx.getX(t + 2)]].sort((x, y) => x - y);
    const k = (a * N + b) * N + c;
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    if (n > 2) return null;
    if (n === 1) keep.push(idx.getX(t), idx.getX(t + 1), idx.getX(t + 2));
  }
  if (keep.length * 2 !== idx.count) return null;
  const at = new Map<number, number>();
  const used: number[] = [];
  const index = keep.map((i) => {
    let n = at.get(i);
    if (n === undefined) {
      at.set(i, (n = used.length));
      used.push(i);
    }
    return n;
  });
  const out = new THREE.BufferGeometry();
  out.name = geo.name;
  out.setIndex(index);
  for (const [name, attr] of Object.entries(geo.attributes)) {
    const a = attr as THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
    const il = a instanceof THREE.InterleavedBufferAttribute;
    const src = il ? a.data.array : a.array;
    const stride = il ? a.data.stride : a.itemSize;
    const from = il ? a.offset : 0;
    const arr = new (src.constructor as Float32ArrayConstructor)(used.length * a.itemSize);
    used.forEach((i, n) => {
      for (let c = 0; c < a.itemSize; c++) arr[n * a.itemSize + c] = src[i * stride + from + c];
    });
    out.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize, a.normalized));
  }
  return out;
}
