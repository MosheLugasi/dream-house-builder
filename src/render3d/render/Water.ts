import * as THREE from 'three';
import { applyShaderPatches } from '../../materials/shaderPatches';
import { skyUniforms, SKY_LOW } from './PhotoSky';

/**
 * Open water: lakes, streams, ponds and pools painted on the ground.
 *
 * What makes water look like water is mostly what it mirrors, so the surface reflects the sky that is on
 * screen (the photographed clouds, the sun's glow and the haze; the plain sky light until they are loaded)
 * instead of the blurred light the other materials use:
 *  - waves of three sizes, each running at the speed waves of its length have in deep water. Where they
 *    get smaller than a pixel they are taken out of the picture and put into its roughness, so far water
 *    neither glitters nor shows a pattern,
 *  - Fresnel reflection of a rough water surface (Bruneton et al. 2010): one looks into the water at one's
 *    feet and sees the sky in it further out, though never as a perfect mirror,
 *  - depth: the attribute `waterInfo` (depth in metres; 1 in `w` = none given, as WebGL fills in for a
 *    geometry without it) lets the bottom show through near the shore and fade into the water's own
 *    colour, which is lit by the sun and the sky, shadows included,
 *  - streams carry `waterFlow` (metres along and across, speed; their direction in `waterInfo.yz`): their waves run down with the water, and
 *    it foams where it falls.
 * One program for all of them, fewer texture reads and light lobes than the clear-coated material it
 * replaces.
 */

/** shared clock (set by effects.ts) */
export const waterTime = { value: 0 };

const RIPPLE_N = 256;
/** slope stored as ±1 in the ripple texture */
const SLOPE_MAX = 4;

export interface WaveLayer {
  /** side of the tile, m */
  tile: number;
  /** root-mean-square slope */
  rms: number;
  /** direction it runs in (radians, 0 = +x) and speed, m/s */
  dir: number;
  speed: number;
}
/** deep water: a wave of length L runs at sqrt(g L / 2π) */
export const waveSpeed = (length: number): number => Math.sqrt((9.81 * length) / (2 * Math.PI));
/** the waves of a light breeze on a small lake (the longest wave of a tile is about a quarter of it) */
export const WAVES: readonly WaveLayer[] = [
  { tile: 1.7, rms: 0.045, dir: 0.5, speed: waveSpeed(0.3) },
  { tile: 6.3, rms: 0.042, dir: 0.05, speed: waveSpeed(1.1) },
  { tile: 27, rms: 0.026, dir: -0.35, speed: waveSpeed(4.8) },
];

/**
 * A tile of wind waves: slopes in R and G (unit root-mean-square, ± SLOPE_MAX), height in B (0…1). A sum
 * of plane waves that fit the tile, running about one way (as wind waves do), short ones lower than long
 * ones. Pure (exported for tests).
 */
export function rippleData(n = RIPPLE_N): Uint8Array<ArrayBuffer> {
  let seed = 4711;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const sx = new Float32Array(n * n);
  const sy = new Float32Array(n * n);
  const hh = new Float32Array(n * n);
  const cx = new Float32Array(n);
  const qx = new Float32Array(n);
  const W = 46;
  for (let w = 0; w < W; w++) {
    // wave numbers 3 … 26 waves per tile, evenly spread over the octaves
    const k = 3 * Math.pow(26 / 3, (w + rnd()) / W);
    // about the wind, now and then well off it
    const a = (rnd() + rnd() + rnd() - 1.5) * 1.5;
    const kx = Math.round(k * Math.cos(a));
    const ky = Math.round(k * Math.sin(a));
    const kk = Math.hypot(kx, ky);
    if (kk < 1) continue;
    const amp = Math.pow(kk, -1.35) * (0.6 + 0.8 * rnd());
    const ph = rnd() * Math.PI * 2;
    const t = (2 * Math.PI) / n;
    for (let x = 0; x < n; x++) {
      cx[x] = Math.cos(kx * x * t + ph);
      qx[x] = Math.sin(kx * x * t + ph);
    }
    for (let y = 0; y < n; y++) {
      const c = Math.cos(ky * y * t);
      const s = Math.sin(ky * y * t);
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        // height sin(φ), slope k cos(φ)
        const cs = cx[x] * c - qx[x] * s;
        const sn = qx[x] * c + cx[x] * s;
        hh[i] += sn * amp;
        sx[i] += cs * amp * kx;
        sy[i] += cs * amp * ky;
      }
    }
  }
  let v = 0;
  let hv = 0;
  for (let i = 0; i < n * n; i++) {
    v += sx[i] * sx[i] + sy[i] * sy[i];
    hv += hh[i] * hh[i];
  }
  const g = 1 / Math.sqrt(v / (n * n));
  const hg = 1 / Math.sqrt(hv / (n * n));
  const out = new Uint8Array(n * n * 4);
  const pack = (x: number, m: number) => Math.max(0, Math.min(255, Math.round((x / m) * 127.5 + 127.5)));
  for (let i = 0; i < n * n; i++) {
    out[i * 4] = pack(sx[i] * g, SLOPE_MAX);
    out[i * 4 + 1] = pack(sy[i] * g, SLOPE_MAX);
    out[i * 4 + 2] = pack(hh[i] * hg, 3);
    out[i * 4 + 3] = 255;
  }
  return out;
}

let ripple: THREE.DataTexture | null = null;
function rippleTexture(): THREE.DataTexture {
  if (ripple) return ripple;
  ripple = new THREE.DataTexture(rippleData(), RIPPLE_N, RIPPLE_N);
  ripple.wrapS = ripple.wrapT = THREE.RepeatWrapping;
  ripple.magFilter = THREE.LinearFilter;
  ripple.minFilter = THREE.LinearMipmapLinearFilter;
  ripple.generateMipmaps = true;
  ripple.anisotropy = 4;
  ripple.needsUpdate = true;
  return ripple;
}

const f = (x: number): string => {
  const s = x.toFixed(5);
  return s;
};

/** one layer of waves: its slopes (turned back into the world's axes) and what of them a pixel still shows */
const layer = (w: WaveLayer, i: number): string => {
  const c = Math.cos(w.dir);
  const s = Math.sin(w.dir);
  return /* glsl */ `
  {
    // (u runs with the waves)
    vec2 q = vec2( waterP.x * ${f(c)} + waterP.y * ${f(s)} - waterClock * ${f(w.speed)}, - waterP.x * ${f(s)} + waterP.y * ${f(c)} ) * ${f(1 / w.tile)};
    vec3 r = texture2D( waterRipple, q${i ? ` + ${f(0.37 * i)}` : ''} ).rgb;
    // the share of this layer's waves that is wider than a pixel (the rest is in the mip levels: averaged away)
    float seen = 1.0 / ( 1.0 + pow2( waterPx * ${f(12 / w.tile)} ) );
    vec2 sl = ( r.rg * 2.0 - 1.0 ) * ${f(SLOPE_MAX * w.rms)};
    waterSlope += vec2( sl.x * ${f(c)} - sl.y * ${f(s)}, sl.x * ${f(s)} + sl.y * ${f(c)} ) * waterRough;
    waterLost += ${f(w.rms * w.rms)} * waterRough * waterRough * ( 1.0 - seen );
    waterCrest += ( r.b * 2.0 - 1.0 ) * ${f(0.34)};
  }`;
};

const DECL = /* glsl */ `
varying vec4 vWaterInfo;
varying vec3 vWaterFlow;
varying vec3 vWaterWorld;
uniform sampler2D waterRipple;
uniform float waterClock;
uniform vec3 waterDeep;
uniform vec3 waterShallow;
uniform sampler2D sky0;
uniform sampler2D sky1;
uniform sampler2D sky2;
uniform vec3 weight;
uniform vec3 gain;
uniform vec3 turn;
uniform vec3 tint1;
uniform vec3 tint2;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform vec3 glow;
uniform vec4 haze;
uniform float skyOn;
/** the sky on screen in a direction, blurred to \`lod\` (see PhotoSky: the same pictures, turns and glow) */
vec3 waterSky( vec3 d, float lod ) {
  float lon = atan( d.z, d.x ) * 0.15915494;
  float v = clamp( ( asin( clamp( d.y, -1.0, 1.0 ) ) + ${f((SKY_LOW * Math.PI) / 180)} ) / ${f(Math.PI / 2 + (SKY_LOW * Math.PI) / 180)}, 0.0, 1.0 );
  vec3 u = turn * 0.15915494 - 0.5 + lon;
  vec3 c = vec3( 0.0 );
  if ( weight.x > 0.001 ) c += textureLod( sky0, vec2( u.x, v ), lod ).rgb * gain.x * weight.x;
  if ( weight.y > 0.001 ) c += textureLod( sky1, vec2( u.y, v ), lod ).rgb * gain.y * weight.y * tint1;
  if ( weight.z > 0.001 ) c += textureLod( sky2, vec2( u.z, v ), lod ).rgb * gain.z * weight.z * tint2;
  c = mix( c, haze.rgb, haze.a * exp( - 12.0 * max( d.y, 0.0 ) ) );
  float s = max( dot( d, sunDir ), 0.0 );
  c += sunColor * ( pow( s, 90.0 ) * glow.x + pow( s, 7.0 ) * glow.y ) * smoothstep( -0.04, 0.03, d.y );
  return c;
}
`;

const WAVES_CODE = /* glsl */ `
// --- the waves under this pixel
float waterDepth = vWaterInfo.w > 0.5 ? 1.4 : vWaterInfo.x;
if ( waterDepth < -0.02 ) discard;
bool waterRuns = vWaterFlow.z > 0.001;
vec2 waterP = waterRuns ? vec2( vWaterFlow.x - waterClock * vWaterFlow.z, vWaterFlow.y ) : vWaterWorld.xz;
float waterPx = max( length( dFdx( vWaterWorld.xz ) ), length( dFdy( vWaterWorld.xz ) ) );
// (shallow water lies calmer; running water is rougher)
float waterRough = mix( 0.45, 1.0, smoothstep( 0.0, 0.9, waterDepth ) ) * ( 1.0 + 0.8 * min( vWaterFlow.z, 2.5 ) );
vec2 waterSlope = vec2( 0.0 );
float waterLost = 0.0;
float waterCrest = 0.0;
${WAVES.map(layer).join('')}
// (a stream's waves were looked up along its course: back into the world's axes)
if ( waterRuns ) waterSlope = vec2( waterSlope.x * vWaterInfo.y - waterSlope.y * vWaterInfo.z, waterSlope.x * vWaterInfo.z + waterSlope.y * vWaterInfo.y );
vec3 waterN = normalize( vec3( - waterSlope.x, 1.0, - waterSlope.y ) );
float waterSigma = sqrt( waterLost );
// --- its own colour: what comes back up out of the water, darker and bluer the deeper it is
float waterClear = exp( - 0.75 * max( waterDepth, 0.0 ) );
diffuseColor.rgb = mix( waterDeep, waterShallow, waterClear );
// foam: a thin lapping line at the shore, and where a stream falls
float waterEdge = 0.045 + 0.03 * sin( waterClock * 0.9 + vWaterWorld.x * 0.35 + vWaterWorld.z * 0.27 );
float waterFoam = vWaterInfo.w > 0.5 ? 0.0 : ( 1.0 - smoothstep( waterEdge * 0.5, waterEdge * 1.6, waterDepth ) ) * smoothstep( -0.5, 0.7, waterCrest );
waterFoam = max( waterFoam * 0.55, smoothstep( 0.9, 2.6, vWaterFlow.z ) * smoothstep( 0.1, 1.1, waterCrest ) * 0.7 );
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.72 ), waterFoam );
`;

const REFLECT_CODE = /* glsl */ `
vec3 waterRefl;
float waterF;
{
  vec3 V = normalize( cameraPosition - vWaterWorld );
  vec3 n = waterN;
  // (a facet that would look away from the eye is hidden by the wave before it)
  float cv = max( dot( V, n ), 0.02 );
  waterF = 0.02 + 0.98 * pow( 1.0 - cv, 5.0 * exp( - 2.69 * waterSigma ) ) / ( 1.0 + 22.7 * pow( waterSigma, 1.5 ) );
  vec3 r = reflect( - V, n );
  // what the lost small waves do on average: at a flat angle one sees their near sides, which mirror higher sky
  r.y = abs( r.y ) + waterSigma * 1.6;
  r = normalize( r );
  if ( skyOn > 0.5 ) waterRefl = waterSky( r, clamp( log2( 1.0 + waterSigma * 500.0 ) - 1.0, 0.0, 6.0 ) );
  else {
    #if defined( USE_ENVMAP )
      waterRefl = getIBLRadiance( geometryViewDir, normal, 0.1 + waterSigma );
    #else
      waterRefl = vec3( 0.4, 0.5, 0.6 );
    #endif
  }
  waterF *= 1.0 - waterFoam;
}
reflectedLight.indirectSpecular = waterRefl * waterF;
reflectedLight.directSpecular *= 0.7 * ( 1.0 - waterFoam );
reflectedLight.directDiffuse *= 1.0 - waterF;
reflectedLight.indirectDiffuse *= 1.0 - waterF;
`;

const ALPHA_CODE = /* glsl */ `
{
  // how much of the bottom still shows: along the bent ray, less the deeper; all of the mirror image stays
  float cb = sqrt( 1.0 - ( 1.0 - pow2( max( dot( normalize( cameraPosition - vWaterWorld ), waterN ), 0.0 ) ) ) / 1.77 );
  float body = max( 1.0 - exp( - 0.95 * max( waterDepth, 0.0 ) / cb ), waterFoam );
  float cover = 1.0 - ( 1.0 - body ) * ( 1.0 - waterF );
  // (the first centimetres at the shore: a soft edge)
  float lip = vWaterInfo.w > 0.5 ? 1.0 : smoothstep( -0.01, 0.05, waterDepth );
  outgoingLight = ( ( reflectedLight.directDiffuse + reflectedLight.indirectDiffuse ) * body + reflectedLight.directSpecular + reflectedLight.indirectSpecular ) / max( cover, 1e-3 );
  diffuseColor.a = cover * lip;
}
`;

let water: THREE.MeshStandardMaterial | null = null;

/** Reflective, gently rippling water (one shared material). */
export function waterMaterial(): THREE.MeshStandardMaterial {
  if (water) return water;
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.2, metalness: 0, transparent: true });
  m.name = 'water-animated';
  const uniforms = {
    waterRipple: { value: null as THREE.Texture | null },
    waterClock: waterTime,
    /** light that comes back out of deep / shallow water (linear reflectance) */
    waterDeep: { value: new THREE.Color(0.012, 0.042, 0.05) },
    waterShallow: { value: new THREE.Color(0.06, 0.12, 0.1) },
    ...skyUniforms,
  };
  m.userData.water = uniforms;
  m.onBeforeCompile = (shader) => {
    applyShaderPatches(shader);
    uniforms.waterRipple.value ??= rippleTexture();
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      'attribute vec4 waterInfo;\nattribute vec3 waterFlow;\nvarying vec4 vWaterInfo;\nvarying vec3 vWaterFlow;\nvarying vec3 vWaterWorld;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvWaterInfo = waterInfo;\nvWaterFlow = waterFlow;\nvWaterWorld = ( modelMatrix * vec4( position, 1.0 ) ).xyz;',
      );
    shader.fragmentShader =
      DECL +
      shader.fragmentShader
        .replace('#include <map_fragment>', WAVES_CODE)
        .replace(
          '#include <roughnessmap_fragment>',
          // (roughness² = α, the facets' slope spread: the lost waves widen the sun's glitter)
          'float roughnessFactor = clamp( sqrt( sqrt( 2.0 * waterLost + 0.00025 ) ), 0.12, 0.6 );',
        )
        .replace('#include <normal_fragment_maps>', 'normal = normalize( ( viewMatrix * vec4( waterN, 0.0 ) ).xyz );')
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${REFLECT_CODE}`)
        .replace('#include <opaque_fragment>', `${ALPHA_CODE}\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'dhb-water-1';
  water = m;
  return m;
}
