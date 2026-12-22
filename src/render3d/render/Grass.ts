import * as THREE from 'three';
import { applyShaderPatches } from '../../materials/shaderPatches';
import { getGraph } from '../../model/graph';
import { ROAD_CELL, toSite, type Project } from '../../model/types';
import { brush, heading, windStrength, windTime } from '../effects';
import { fillStreetFootprint } from '../../editor2d/streets2d';

/**
 * Blades of grass around the camera (high: a lighter, smaller patch; ultra: the full one). One instanced draw call: tufts sit on a
 * world-locked grid that wraps around the camera (so the grass never swims), are thinned out with
 * distance, fade out at the edge of the patch and only grow where the ground is a lawn (a top-down mask
 * of the site: no grass on roads, paths, water or inside buildings). Wind uses the shared wind clock.
 * The blades are shaded with ground-like normals so that they blend into the lawn texture underneath.
 */

/** density levels: 1 = high (≈ 320 k vertices), 2 = ultra (≈ 1.2 M vertices) */
const LEVELS = {
  1: { tile: 28, radius: 13, tufts: 10800, blades: 10 },
  2: { tile: 40, radius: 19, tufts: 22000, blades: 18 },
} as const;
export type GrassLevel = 0 | 1 | 2;
const MASK_RES = 0.25; // m per mask pixel
const LAWNS = new Set(['grass', 'grass-dry']);

/**
 * A tuft of mown lawn: slim single-triangle blades, 3–9 cm tall and a few millimetres wide, most of them
 * short and a few standing out. `position` is the blade's middle line, `aBlade` the sideways offset of
 * the vertex (x, z) and its share of the blade's height: the shader widens far blades to about a pixel.
 */
export function tuftGeometry(blades: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const side: number[] = [];
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  for (let b = 0; b < blades; b++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * 0.23;
    const ox = Math.cos(a) * r;
    const oz = Math.sin(a) * r;
    const face = rnd() * Math.PI * 2;
    const fx = Math.cos(face);
    const fz = Math.sin(face);
    const tall = rnd();
    const h = 0.032 + tall * tall * tall * 0.058;
    const w = 0.0024 + rnd() * 0.0016;
    // blades lean over: a lawn is a tangle, not a bed of nails
    const lean = h * (0.25 + rnd() * 0.85);
    pos.push(ox, 0, oz, ox, 0, oz, ox - fz * lean, h, oz + fx * lean);
    side.push(-fx * w, -fz * w, 0, fx * w, fz * w, 0, 0, 0, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aBlade', new THREE.Float32BufferAttribute(side, 3));
  // (the vertex shader replaces the normal; the attribute keeps three from switching to flat shading)
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return g;
}

export class Grass {
  readonly mesh: THREE.Mesh;
  private material: THREE.MeshStandardMaterial;
  private mask: THREE.CanvasTexture | null = null;
  private key: unknown[] = [];
  private uniforms = {
    uGrassCenter: { value: new THREE.Vector2() },
    uGrassFade: { value: 1 },
    uGrassMask: { value: null as THREE.Texture | null },
    uGrassBox: { value: new THREE.Vector4(0, 0, 0, 0) },
    uBrush: brush,
    uHeading: heading,
    uWindTime: windTime,
    uWindStrength: windStrength,
    /** patch wrap size, radius (m) */
    uGrassTile: { value: new THREE.Vector2(LEVELS[2].tile, LEVELS[2].radius) },
  };
  private level: GrassLevel = 2;

  private geometry(l: (typeof LEVELS)[1 | 2]): THREE.InstancedBufferGeometry {
    const tuft = tuftGeometry(l.blades);
    const geo = new THREE.InstancedBufferGeometry();
    for (const name of ['position', 'aBlade', 'normal']) geo.setAttribute(name, tuft.getAttribute(name));
    const data = new Float32Array(l.tufts * 4);
    let seed = 97;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (let i = 0; i < l.tufts; i++) {
      data[i * 4] = rnd() * l.tile;
      data[i * 4 + 1] = rnd() * l.tile;
      data[i * 4 + 2] = rnd() * Math.PI * 2;
      data[i * 4 + 3] = rnd();
    }
    geo.setAttribute('aTuft', new THREE.InstancedBufferAttribute(data, 4));
    geo.instanceCount = l.tufts;
    return geo;
  }

  /** Density of the grass (quality preset); 0 = none. Rebuilds the tufts (no new shader). */
  setLevel(level: GrassLevel): void {
    if (level === this.level || level === 0) return;
    this.level = level;
    const l = LEVELS[level];
    this.mesh.geometry.dispose();
    this.mesh.geometry = this.geometry(l);
    this.uniforms.uGrassTile.value.set(l.tile, l.radius);
  }

  constructor() {
    const geo = this.geometry(LEVELS[2]);
    this.material = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78, metalness: 0, side: THREE.DoubleSide });
    this.material.onBeforeCompile = (shader) => {
      applyShaderPatches(shader);
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute vec4 aTuft;
attribute vec3 aBlade;
uniform vec2 uGrassCenter;
uniform float uGrassFade;
uniform sampler2D uGrassMask;
uniform vec4 uGrassBox;
uniform vec4 uBrush, uHeading;
uniform float uWindTime;
uniform float uWindStrength;
uniform vec2 uGrassTile;
varying vec3 vGrassTint;`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          // lit like the lawn underneath, with a hint of the blade's own orientation
          'vec3 objectNormal = normalize( vec3( 0.0, 1.0, 0.0 ) + vec3( sin( aTuft.z ), 0.0, cos( aTuft.z ) ) * 0.25 );',
        )
        .replace(
          '#include <begin_vertex>',
          `vec2 grassRel = mod( aTuft.xy - uGrassCenter + uGrassTile.x * 0.5, uGrassTile.x ) - uGrassTile.x * 0.5;
vec2 grassXZ = uGrassCenter + grassRel;
float grassD = length( grassRel );
// thinned out with distance: a tuft shrinks away near its threshold instead of popping (walking, the
// thresholds sweep across the lawn and the hard step made the grass crawl)
float grassKeep = smoothstep( aTuft.w, aTuft.w + 0.1, 1.0 / ( 1.0 + grassD * grassD * 0.012 ) );
vec4 grassM = texture2D( uGrassMask, ( grassXZ - uGrassBox.xy ) * uGrassBox.zw );
float grassS = grassKeep * grassM.r * uGrassFade * ( 1.0 - smoothstep( uGrassTile.y * 0.72, uGrassTile.y, grassD ) );
float grassC = cos( aTuft.z );
float grassSn = sin( aTuft.z );
// (a blade is never drawn much thinner than a pixel: far ones are fewer and wider, so the lawn does not glitter)
vec2 grassP = position.xz + aBlade.xy * ( 1.0 + grassD * 0.42 );
vec3 transformed = vec3( grassP.x * grassC - grassP.y * grassSn, position.y, grassP.x * grassSn + grassP.y * grassC );
float grassH = ( 0.7 + 0.7 * fract( aTuft.w * 13.7 ) ) * mix( 1.0, 1.8, grassM.g );
transformed *= vec3( 1.0, grassH, 1.0 ) * step( 0.04, grassS ) * min( 1.0, grassS * 1.6 );
float grassBend = transformed.y * transformed.y * 6.0 * uWindStrength;
transformed.x += ( sin( uWindTime * 1.7 + grassXZ.x * 0.45 + grassXZ.y * 0.2 ) * 0.6 + sin( uWindTime * 3.1 + grassXZ.x * 1.3 ) * 0.25 ) * grassBend * 0.12;
transformed.z += ( cos( uWindTime * 1.3 + grassXZ.y * 0.4 ) * 0.5 + sin( uWindTime * 2.7 + grassXZ.y * 1.1 ) * 0.25 ) * grassBend * 0.09;
// Bend the upper part only. A bridge or aircraft must not flatten the lawn.
vec2 gap=grassXZ-uBrush.xz;
if(uBrush.w>0. && abs(uBrush.y)<.55 && dot(gap,gap)<100.){
  vec2 forward=uHeading.xy, right=vec2(forward.y,-forward.x);
  float lateral=dot(gap,right), along=dot(gap,forward);
  float flatten=(1.-smoothstep(uBrush.w*.7,uBrush.w+.16,abs(lateral)))*
    (1.-smoothstep(uHeading.z,uHeading.z+.23,along))*
    smoothstep(-uHeading.z-.38-2.6*uHeading.w,-uHeading.z,along);
  transformed.xz+=transformed.y*flatten*(forward*.75+right*clamp(lateral,-.5,.5));
  transformed.y*=1.-.84*flatten;
}
transformed.xz += grassXZ;
float grassR = fract( aTuft.w * 71.3 + aTuft.z + position.x * 31.0 );
// (the lawn photo's own greens, a few straw-coloured blades; darker down between the blades)
vec3 grassHue = grassR > 0.93 ? vec3( 0.34, 0.31, 0.15 ) : mix( vec3( 0.095, 0.165, 0.036 ), vec3( 0.2, 0.31, 0.075 ), grassR );
vGrassTint = mix( grassHue, vec3( 0.42, 0.36, 0.18 ) * ( 0.7 + 0.5 * grassR ), grassM.g ) * ( 0.55 + 0.55 * aBlade.z );`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vGrassTint;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vGrassTint;')
        // both sides of a blade face the sky (no flipped, dark back faces)
        .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;');
    };
    this.material.customProgramCacheKey = () => 'dhb-grass-2';
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.name = 'grass';
    this.mesh.visible = false;
  }

  /** Rebuild the lawn mask when the ground, areas, roads or buildings changed. */
  setProject(project: Project): void {
    const site = project.site;
    const key = [site.ground, site.areas, site.roads, project.buildings, site.size, site.streets];
    if (key.every((v, i) => v === this.key[i])) return;
    this.key = key;
    if (typeof document === 'undefined') return;
    const half = Math.max(60, site.size + 20);
    const n = Math.min(2048, Math.ceil((half * 2) / MASK_RES));
    const res = (half * 2) / n;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = n;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const px = (x: number) => (x + half) / res;
    const lawn = (finish: string) => (finish === 'grass' ? '#ff0000' : finish === 'grass-dry' ? '#d0ff00' : '#000000');
    ctx.fillStyle = lawn(site.ground);
    ctx.fillRect(0, 0, n, n);
    for (const a of site.areas) {
      ctx.fillStyle = lawn(a.finish);
      ctx.fillRect(px(Math.min(a.x0, a.x1)), px(Math.min(a.y0, a.y1)), Math.abs(a.x1 - a.x0) / res, Math.abs(a.y1 - a.y0) / res);
    }
    ctx.fillStyle = '#000000';
    for (const [i, j] of site.roads) ctx.fillRect(px(i * ROAD_CELL), px(j * ROAD_CELL), ROAD_CELL / res, ROAD_CELL / res);
    // the street network
    ctx.save();
    ctx.setTransform(1 / res, 0, 0, 1 / res, half / res, half / res);
    fillStreetFootprint(ctx, site);
    ctx.restore();
    // buildings: every room plus a margin for the walls
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 0.8 / res;
    ctx.lineJoin = 'round';
    for (const b of project.buildings) {
      for (const lvl of b.levels.slice(0, 1)) {
        for (const room of getGraph(lvl.walls).rooms) {
          ctx.beginPath();
          room.polygon.forEach((p, k) => {
            const q = toSite(b, p);
            if (k === 0) ctx.moveTo(px(q.x), px(q.y));
            else ctx.lineTo(px(q.x), px(q.y));
          });
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
        for (const w of lvl.walls) {
          const a = toSite(b, w.a);
          const c = toSite(b, w.b);
          ctx.beginPath();
          ctx.moveTo(px(a.x), px(a.y));
          ctx.lineTo(px(c.x), px(c.y));
          ctx.stroke();
        }
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.flipY = false;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    this.mask?.dispose();
    this.mask = tex;
    this.uniforms.uGrassMask.value = tex;
    this.uniforms.uGrassBox.value.set(-half, -half, 1 / (half * 2), 1 / (half * 2));
  }

  /** Follow the camera; `on` = drawn at all (quality preset). */
  update(camera: THREE.Camera, on: boolean): void {
    // blades are too small to matter from high up: fade them out with the camera height
    const fade = on ? 1 - THREE.MathUtils.smoothstep(camera.position.y, 16, 30) : 0;
    this.uniforms.uGrassFade.value = fade;
    this.mesh.visible = fade > 0.01 && !!this.mask;
    this.uniforms.uGrassCenter.value.set(camera.position.x, camera.position.z);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.mask?.dispose();
  }
}
