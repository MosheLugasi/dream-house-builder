import * as THREE from 'three';
import { registerShaderPatch } from '../../materials/shaderPatches';
// (its patch comes first: it adds the world position this one reads)
import './IndoorAmbient';
import { PROXY_SHAPES, type Proxy, type ProxyShape } from './farProxies';

/**
 * Sun shadows beyond the sharp square around the walker. The renderer's own shadow map covers ±17…26 m
 * (it is drawn every frame, with everything that moves); past it houses, trees and lamps used to stand
 * on the lawn without any shadow. This second map covers a few hundred metres and is drawn from light
 * stand-ins (`farProxies.ts`: a handful of instanced draws), and only when the walker has moved on, the
 * sun has turned or the site has changed – a frame that does not redraw it pays one texture sample per
 * pixel outside the near square, and nothing inside it.
 *
 * The stand-ins' BACK faces are drawn (seen from the sun): what is lit on a building or a crown is then
 * always in front of the map, so coarse shapes cannot shade the model they stand in for.
 */

/** half the covered square, m, by height above the ground (walking … flying) */
export const FAR_RANGES = [240, 420, 700] as const;
/** a redraw when the focus is this share of the half-size away from the middle */
const DRIFT = 0.22;
/** … or the sun has turned by this (cosine): 0.4° */
const TURN_COS = Math.cos((0.4 * Math.PI) / 180);
const DEPTH = 900;
/** shadows give way to full light over the last share of the square */
const EDGE = 0.1;

export const farShadowUniforms = {
  dhbFarMap: { value: null as THREE.Texture | null },
  dhbFarMatrix: { value: new THREE.Matrix4() },
  /** strength (0 = off), blur radius (uv), depth bias (0…1), – */
  dhbFarAmount: { value: new THREE.Vector4(0, 0, 0, 0) },
};

const DECL = /* glsl */ `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
uniform sampler2DShadow dhbFarMap;
uniform mat4 dhbFarMatrix;
uniform vec4 dhbFarAmount;
// the far map at this fragment: 1 lit … 0 in shadow
float dhbFarShadow() {
  if ( dhbFarAmount.x < 0.001 ) return 1.0;
  vec3 c = ( dhbFarMatrix * vec4( vDhbWorld, 1.0 ) ).xyz;
  vec2 e = abs( c.xy - 0.5 ) * 2.0;
  float inside = 1.0 - smoothstep( ${(1 - EDGE).toFixed(2)}, 1.0, max( e.x, e.y ) );
  if ( inside <= 0.0 || c.z >= 1.0 ) return 1.0;
  c.z -= dhbFarAmount.z;
  float r = dhbFarAmount.y;
  float s = r > 0.0
    ? ( texture( dhbFarMap, c + vec3( r, 0.4 * r, 0.0 ) ) + texture( dhbFarMap, c + vec3( -0.4 * r, r, 0.0 ) )
      + texture( dhbFarMap, c + vec3( -r, -0.4 * r, 0.0 ) ) + texture( dhbFarMap, c + vec3( 0.4 * r, -r, 0.0 ) ) ) * 0.25
    : texture( dhbFarMap, c );
  return 1.0 - ( 1.0 - s ) * inside * dhbFarAmount.x;
}
#endif
`;

const NEAR_CALL = /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? (getShadow\( directionalShadowMap\[ i \][^;]*?vDirectionalShadowCoord\[ i \] \)) : 1\.0;/;

/** `lights_fragment_begin` with the first directional light's shadow handed over to the far map outside its square. */
export function farShadowLights(chunk: string): string | null {
  if (!NEAR_CALL.test(chunk)) return null;
  return chunk.replace(
    NEAR_CALL,
    (_all, near: string) => `if ( directLight.visible && receiveShadow ) {
			#if UNROLLED_LOOP_INDEX == 0
				vec2 dhbNearE = abs( vDirectionalShadowCoord[ i ].xy - 0.5 );
				float dhbFarW = smoothstep( 0.44, 0.5, max( dhbNearE.x, dhbNearE.y ) );
				float dhbNearS = dhbFarW < 1.0 ? ${near} : 1.0;
				directLight.color *= dhbFarW > 0.0 ? mix( dhbNearS, dhbFarShadow(), dhbFarW ) : dhbNearS;
			#else
				directLight.color *= ${near};
			#endif
		}`,
  );
}

let lightsChunk: string | null | undefined;

/** Teach a lit built-in shader to read the far map (after the indoor patch, whose world position it uses; idempotent). */
export function patchFarShadow(shader: THREE.WebGLProgramParametersWithUniforms): void {
  const f = shader.fragmentShader;
  if (!f.includes('#include <lights_fragment_begin>') || !f.includes('#include <shadowmap_pars_fragment>')) return;
  if (!f.includes('varying vec3 vDhbWorld') || f.includes('dhbFarMap')) return;
  if (lightsChunk === undefined) lightsChunk = farShadowLights(THREE.ShaderChunk.lights_fragment_begin);
  if (!lightsChunk) return;
  Object.assign(shader.uniforms, farShadowUniforms);
  shader.fragmentShader = f.replace('#include <shadowmap_pars_fragment>', `#include <shadowmap_pars_fragment>\n${DECL}`).replace('#include <lights_fragment_begin>', lightsChunk);
}

registerShaderPatch(patchFarShadow);

// ---- the unit shapes ------------------------------------------------------------------------------

function closed(pos: number[], idx: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

/** Closed low meshes with outward faces (see `Proxy`). */
export function proxyGeometry(shape: ProxyShape): THREE.BufferGeometry {
  if (shape === 'box') return new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  if (shape === 'roof') {
    // eaves at 0, a ridge along x over the middle half
    const p = [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5, -0.28, 1, 0, 0.28, 1, 0];
    return closed(p, [3, 2, 5, 3, 5, 4, 1, 0, 4, 1, 4, 5, 2, 1, 5, 0, 3, 4, 0, 1, 2, 0, 2, 3]);
  }
  if (shape === 'crown') {
    const g = new THREE.IcosahedronGeometry(0.5, 1);
    const p = g.attributes.position;
    // lumpy, not a ball (equal positions move equally, so the mesh stays closed)
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      const k = 0.94 + 0.16 * Math.sin(x * 17.3 + y * 9.1) * Math.cos(z * 14.7 - y * 6.3);
      p.setXYZ(i, x * k, y * k, z * k);
    }
    for (const n of ['uv', 'normal']) g.deleteAttribute(n);
    return g;
  }
  // palm: nine drooping fronds, each a slim closed wedge
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + (i % 2) * 0.12;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const at = (r: number, side: number, y: number) => pos.push(c * r - s * side, y, s * r + c * side);
    const b = pos.length / 3;
    at(0, 0, 0.55);
    at(0.27, 0.085, 0.8);
    at(0.27, -0.085, 0.8);
    at(0.27, 0, 1);
    at(0.5, 0, i % 2 ? 0.15 : 0.4);
    // root · left · right · ridge · tip
    idx.push(b, b + 1, b + 3, b, b + 3, b + 2, b, b + 2, b + 1, b + 4, b + 3, b + 1, b + 4, b + 2, b + 3, b + 4, b + 1, b + 2);
  }
  return closed(pos, idx);
}

// ---- the map --------------------------------------------------------------------------------------

export interface FarShadowNeed {
  focus: { x: number; z: number; y: number };
  /** unit vector to the light */
  dir: { x: number; y: number; z: number };
  range: number;
}

/** Does the map drawn for `was` still serve `now`? */
export function farShadowFresh(was: FarShadowNeed | null, now: FarShadowNeed): boolean {
  if (!was || was.range !== now.range) return false;
  if (Math.hypot(was.focus.x - now.focus.x, was.focus.z - now.focus.z) > now.range * DRIFT) return false;
  if (Math.abs(was.focus.y - now.focus.y) > 60) return false;
  return was.dir.x * now.dir.x + was.dir.y * now.dir.y + was.dir.z * now.dir.z > TURN_COS;
}

/** The covered half-size for a height above the ground (`view`: the frame budget's draw distance). */
export function farShadowRange(height: number): number {
  return height > 110 ? FAR_RANGES[2] : height > 30 ? FAR_RANGES[1] : FAR_RANGES[0];
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

export class FarShadow {
  /** (tests / console) redraws so far */
  redraws = 0;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera();
  private target: THREE.WebGLRenderTarget | null = null;
  private material: THREE.ShaderMaterial;
  private geos = new Map<ProxyShape, THREE.BufferGeometry>();
  private meshes = new Map<string, THREE.InstancedMesh[]>();
  private drawn: FarShadowNeed | null = null;
  private need: FarShadowNeed = { focus: { x: 0, y: 0, z: 0 }, dir: { x: 0, y: 1, z: 0 }, range: 0 };
  /** map size in texels; 0 = off */
  private size = 0;
  private soft = false;

  constructor() {
    this.scene.matrixWorldAutoUpdate = false;
    this.material = new THREE.ShaderMaterial({
      name: 'FarShadowDepth',
      vertexShader: 'void main() { gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4( position, 1.0 ); }',
      fragmentShader: 'void main() { gl_FragColor = vec4( 1.0 ); }',
      side: THREE.BackSide,
      colorWrite: false,
    });
  }

  /** Map size (0 switches it off) and whether the shadow edges are blurred (four samples instead of one). */
  setQuality(size: number, soft: boolean): void {
    this.soft = soft;
    if (size === this.size) return;
    this.size = size;
    this.target?.dispose();
    this.target?.depthTexture?.dispose();
    this.target = null;
    this.drawn = null;
    if (!size) {
      farShadowUniforms.dhbFarAmount.value.x = 0;
      farShadowUniforms.dhbFarMap.value = null;
    }
  }

  /** The stand-ins of one part of the world (the site, the woods): replaces that part's. */
  setProxies(part: string, list: readonly Proxy[]): void {
    for (const m of this.meshes.get(part) ?? []) {
      this.scene.remove(m);
      m.dispose();
    }
    const meshes: THREE.InstancedMesh[] = [];
    this.meshes.set(part, meshes);
    for (const shape of PROXY_SHAPES) {
      const own = list.filter((p) => p.shape === shape);
      if (!own.length) continue;
      let geo = this.geos.get(shape);
      if (!geo) this.geos.set(shape, (geo = proxyGeometry(shape)));
      const mesh = new THREE.InstancedMesh(geo, this.material, own.length);
      own.forEach((p, i) => mesh.setMatrixAt(i, _m.compose(_p.set(p.x, p.y, p.z), _q.setFromAxisAngle(UP, -p.rot), _s.set(p.w, p.h, p.d))));
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      meshes.push(mesh);
    }
    this.scene.updateMatrixWorld(true);
    this.drawn = null;
  }

  /** Draw the map again if the last one no longer serves. Returns true when it was drawn. */
  update(renderer: THREE.WebGLRenderer, focus: THREE.Vector3, dir: THREE.Vector3, range: number, strength: number): boolean {
    const u = farShadowUniforms;
    if (!this.size || strength <= 0) {
      u.dhbFarAmount.value.x = 0;
      return false;
    }
    u.dhbFarAmount.value.x = strength;
    const need = this.need;
    need.focus.x = focus.x;
    need.focus.y = focus.y;
    need.focus.z = focus.z;
    need.dir.x = dir.x;
    need.dir.y = dir.y;
    need.dir.z = dir.z;
    need.range = range;
    if (farShadowFresh(this.drawn, need)) return false;
    this.drawn = { focus: { ...need.focus }, dir: { ...need.dir }, range };
    if (!this.target) {
      const t = new THREE.WebGLRenderTarget(this.size, this.size, { format: THREE.RedFormat, type: THREE.UnsignedByteType, generateMipmaps: false });
      t.depthTexture = new THREE.DepthTexture(this.size, this.size, THREE.UnsignedShortType);
      t.depthTexture.name = 'far-shadow';
      t.depthTexture.compareFunction = THREE.LessEqualCompare;
      t.depthTexture.minFilter = t.depthTexture.magFilter = THREE.LinearFilter;
      this.target = t;
    }
    // in steps of whole texels, so that a redraw does not make the edges crawl
    const cam = this.camera;
    const texel = (2 * range) / this.size;
    cam.left = cam.bottom = -range;
    cam.right = cam.top = range;
    cam.near = 0;
    cam.far = DEPTH;
    cam.position.set(0, 0, 0);
    cam.lookAt(-dir.x, -dir.y, -dir.z);
    cam.updateMatrixWorld();
    _p.copy(focus).applyQuaternion(_q.copy(cam.quaternion).invert());
    _p.x = Math.round(_p.x / texel) * texel;
    _p.y = Math.round(_p.y / texel) * texel;
    _p.applyQuaternion(cam.quaternion);
    cam.position.copy(_p).addScaledVector(dir as THREE.Vector3, DEPTH / 2);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    u.dhbFarMatrix.value.copy(BIAS).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    const was = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    const shadows = renderer.shadowMap.autoUpdate;
    const wanted = renderer.shadowMap.needsUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = false;
    renderer.autoClear = true;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(this.scene, cam);
    renderer.setRenderTarget(was);
    renderer.autoClear = auto;
    renderer.shadowMap.autoUpdate = shadows;
    renderer.shadowMap.needsUpdate = wanted;
    u.dhbFarMap.value = this.target.depthTexture;
    u.dhbFarAmount.value.set(strength, this.soft ? 0.75 / this.size : 0, 0.18 / DEPTH, 0);
    this.redraws++;
    return true;
  }

  /** The graphics card lost the map: draw it again. */
  restore(): void {
    this.drawn = null;
  }

  dispose(): void {
    this.setQuality(0, false);
    for (const list of this.meshes.values()) for (const m of list) m.dispose();
    for (const g of this.geos.values()) g.dispose();
    this.material.dispose();
  }
}
