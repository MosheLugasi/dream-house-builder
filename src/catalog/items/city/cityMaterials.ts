import * as THREE from 'three';
import { hasDom, loadTexture } from '../../../assets/loader';
import { applyShaderPatches } from '../../../materials/shaderPatches';

/**
 * Materials of the city buildings. Few and shared by every building, so that the static batches draw a
 * whole district with a handful of draw calls:
 *  - facade claddings (plaster, Jerusalem stone, concrete…): the photographic PBR sets under
 *    `public/assets/textures/` tinted per colour, with procedural weathering in the shader (splash zone at
 *    the bottom, rain streaks, large-scale variation);
 *  - ONE window material for every window of the city: an "interior mapping" shader draws a room behind
 *    each pane (walls, floor, ceiling, furniture, curtains, blinds, roller shutters, office floors, lit
 *    shops) with no geometry, the glass reflects the sky, and after dark some rooms are lit – emissive
 *    only, no lights. What a window is (home / office / shop…) and its random state come from a vertex
 *    attribute (`cityWin`), so it costs nothing per window;
 *  - ONE far-away facade material (painted window grid, vertex-coloured walls) for the far level of detail;
 *  - signs (Hebrew shop names drawn on a canvas atlas) and billboard ads that light up at night.
 * Everything here works without a DOM (Node tests): textures are then plain placeholders.
 */

// ---- night glow ------------------------------------------------------------------------------------

/** shared uniform of every city shader: 0 by day … 1 at night (lit windows) */
const glowUniform = { value: 0 };
/** materials whose emissive intensity follows the night: [material, by day, at night] */
const nightMats: Array<[THREE.MeshStandardMaterial, number, number]> = [];

/** Lit windows, signs and lamps follow the evening (called with the engine's window glow, 0…1). */
export function setCityGlow(night: number): void {
  if (Math.abs(night - glowUniform.value) < 0.002 && (night > 0 || glowUniform.value === 0)) return;
  glowUniform.value = night;
  for (const [m, day, nightI] of nightMats) m.emissiveIntensity = day + (nightI - day) * night;
}

export function cityGlow(): number {
  return glowUniform.value;
}

// ---- placeholders so that programs never change when photos arrive ----------------------------------

function dataTex(r: number, g: number, b: number, srgb = false): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
let white: THREE.DataTexture | null = null;
let flatNormal: THREE.DataTexture | null = null;
const whiteTex = () => (white ??= dataTex(255, 255, 255, true));
const flatNormalTex = () => (flatNormal ??= dataTex(128, 128, 255));

// ---- shared GLSL -------------------------------------------------------------------------------------

const COMMON = /* glsl */ `
float cityH( float p ) { p = fract( p * 0.1031 ); p *= p + 33.33; p *= p + p; return fract( p ); }
float cityH2( vec2 p ) { vec3 p3 = fract( vec3( p.xyx ) * 0.1031 ); p3 += dot( p3, p3.yzx + 33.33 ); return fract( ( p3.x + p3.y ) * p3.z ); }
float cityNoise( vec2 p ) {
  vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  float a = cityH2( i ); float b = cityH2( i + vec2( 1.0, 0.0 ) ); float c = cityH2( i + vec2( 0.0, 1.0 ) ); float d = cityH2( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}
`;

const VERT_DECL = /* glsl */ `
varying vec2 vCityUv;
varying vec3 vCityPos;
varying vec3 vCityNrm;
// (flat: constant per building / per window – interpolating them would flip floor() and mod() from pixel to pixel)
flat varying vec3 vCityOrigin;
`;
const VERT_CODE = /* glsl */ `
{
  mat4 cityM = modelMatrix;
  #ifdef USE_BATCHING
    cityM = cityM * batchingMatrix;
  #endif
  #ifdef USE_INSTANCING
    cityM = cityM * instanceMatrix;
  #endif
  vCityPos = ( cityM * vec4( transformed, 1.0 ) ).xyz;
  vCityNrm = normalize( mat3( cityM ) * objectNormal );
  vCityOrigin = ( cityM * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
  vCityUv = uv;
}
`;

interface PatchOpts {
  key: string;
  /** extra vertex attributes: GLSL declarations + copies into varyings */
  attrs?: Array<{ name: string; type: 'vec4' | 'vec3' }>;
  fragDecl: string;
  /** code inserted after the given fragment chunk */
  frag: Array<[string, string]>;
}

function patch(m: THREE.MeshStandardMaterial, o: PatchOpts, uniforms: Record<string, { value: unknown }> = {}): void {
  m.onBeforeCompile = (shader) => {
    applyShaderPatches(shader);
    Object.assign(shader.uniforms, uniforms);
    const attrDecl = (o.attrs ?? []).map((a) => `attribute ${a.type} ${a.name};\nflat varying ${a.type} v_${a.name};\n`).join('');
    const attrCopy = (o.attrs ?? []).map((a) => `v_${a.name} = ${a.name};\n`).join('');
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_DECL}${attrDecl}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERT_CODE}\n${attrCopy}`);
    const varDecl = (o.attrs ?? []).map((a) => `flat varying ${a.type} v_${a.name};\n`).join('');
    let fs = shader.fragmentShader.replace('#include <common>', `#include <common>\n${VERT_DECL}${varDecl}${COMMON}${o.fragDecl}`);
    for (const [chunk, code] of o.frag) fs = fs.replace(`#include <${chunk}>`, `#include <${chunk}>\n${code}`);
    shader.fragmentShader = fs;
  };
  m.customProgramCacheKey = () => o.key;
}

// ---- facades -----------------------------------------------------------------------------------------

export type FacadeSet = 'plaster' | 'stone' | 'concrete' | 'brick' | 'smooth' | 'panel' | 'metal';

/** photo set, its size on the wall (m), normal strength, roughness and how much of the photo's contrast to keep */
const PHOTO: Record<FacadeSet, { set: string; tile: number; normal: number; rough: number; contrast: number } | null> = {
  plaster: { set: 'plaster', tile: 3, normal: 0.8, rough: 1, contrast: 0.45 },
  stone: { set: 'sandstone-blocks', tile: 2.4, normal: 1, rough: 1, contrast: 0.9 },
  concrete: { set: 'concrete', tile: 2.5, normal: 0.9, rough: 1, contrast: 0.7 },
  brick: { set: 'brick-red', tile: 1.4, normal: 1, rough: 1, contrast: 1 },
  smooth: { set: 'plaster', tile: 4, normal: 0.35, rough: 0.9, contrast: 0.25 },
  panel: { set: 'concrete', tile: 4, normal: 0.4, rough: 0.7, contrast: 0.35 },
  metal: null,
};

/** one set of textures per photo set and tile size, shared by all colours */
const photoTex = new Map<string, { map: THREE.Texture; normal: THREE.Texture; rough: THREE.Texture; ready: Promise<void> }>();
function photoSet(set: string, tile: number) {
  const key = `${set}|${tile}`;
  let t = photoTex.get(key);
  if (!t) {
    const entry = { map: whiteTex() as THREE.Texture, normal: flatNormalTex() as THREE.Texture, rough: whiteTex() as THREE.Texture, ready: Promise.resolve() };
    if (hasDom) {
      const dir = `textures/${set}`;
      entry.ready = Promise.all([loadTexture(`${dir}/color.webp`, { srgb: true }), loadTexture(`${dir}/normal.webp`), loadTexture(`${dir}/rough.webp`)])
        .then(([c, n, r]) => {
          const own = (x: THREE.Texture) => {
            const u = x.clone();
            u.repeat.set(1 / tile, 1 / tile);
            u.needsUpdate = true;
            return u;
          };
          entry.map = own(c);
          entry.normal = own(n);
          entry.rough = own(r);
        })
        .catch(() => undefined);
    }
    t = entry;
    photoTex.set(key, t);
  }
  return t;
}

let ribTex: THREE.Texture | null = null;
/** normal map of trapezoidal metal sheet ribs (warehouses), 20 cm pitch along u */
function ribNormal(): THREE.Texture {
  if (ribTex) return ribTex;
  const n = 64;
  const data = new Uint8Array(n * 4 * 4);
  for (let x = 0; x < n; x++) {
    const t = x / n;
    // slope of a trapezoidal profile: flat – up – flat – down
    const s = t < 0.15 ? 0 : t < 0.25 ? 1 : t < 0.55 ? 0 : t < 0.65 ? -1 : 0;
    const nx = -s * 0.7;
    const l = Math.hypot(nx, 1);
    for (let y = 0; y < 4; y++) {
      const i = (y * n + x) * 4;
      data[i] = Math.round(((nx / l) * 0.5 + 0.5) * 255);
      data[i + 1] = 128;
      data[i + 2] = Math.round((1 / l) * 0.5 * 255 + 127);
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, n, 4);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / 0.2, 1);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  ribTex = t;
  return t;
}

const FACADE_FRAG = /* glsl */ `
#ifdef USE_MAP
{
  // keep only part of the photo's contrast (a smooth painted wall, not a blotchy one)
  vec3 cityAvg = textureLod( map, vMapUv, 12.0 ).rgb * diffuse;
  diffuseColor.rgb = mix( cityAvg, diffuseColor.rgb, cityContrast );
}
#endif
{
  // weathering: a darker splash zone at the bottom, rain streaks below ledges, large-scale variation
  float cityHgt = vCityPos.y - vCityOrigin.y;
  float cityVert = 1.0 - abs( normalize( vCityNrm ).y );
  float cityCol = floor( vCityUv.x * 1.6 );
  float cityStreak = cityNoise( vec2( vCityUv.x * 1.6, cityHgt * 0.07 + cityH( cityCol ) * 7.0 ) );
  float cityGrime = ( 1.0 - smoothstep( 0.05, 1.3, cityHgt ) ) * 0.2 * cityVert;
  cityGrime += smoothstep( 0.58, 0.95, cityStreak ) * 0.11 * cityVert;
  float cityMacro = cityNoise( vCityPos.xz * 0.05 + vec2( vCityPos.y * 0.035, 0.0 ) ) - 0.5;
  diffuseColor.rgb *= ( 1.0 - cityGrime ) * ( 1.0 + cityMacro * 0.14 );
  // at night the street lamps and shop windows light the lower floors a little (no real lights)
  cityNight = diffuseColor.rgb * vec3( 1.0, 0.8, 0.58 ) * cityGlow * ( 0.025 + 0.11 * ( 1.0 - smoothstep( 0.0, 11.0, cityHgt ) ) * cityVert );
}
`;

const facadeCache = new Map<string, THREE.MeshStandardMaterial>();

/**
 * A facade cladding (cached; never mutate it). The colour comes from the vertex colours (`color`
 * attribute, linear RGB), so every building of the city clad in one set shares one material – and the
 * static batches draw them all with one draw call.
 */
export function facadeMat(set: FacadeSet): THREE.MeshStandardMaterial {
  let m = facadeCache.get(set);
  if (m) return m;
  const photo = PHOTO[set];
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: photo?.rough ?? 0.55, metalness: set === 'metal' ? 0.35 : 0 });
  mat.name = `city-facade:${set}`;
  if (photo) {
    const t = photoSet(photo.set, photo.tile);
    mat.map = t.map;
    mat.normalMap = t.normal;
    mat.roughnessMap = t.rough;
    mat.normalScale.set(photo.normal, photo.normal);
    // the photo replaces the placeholders in place (same program: nothing recompiles)
    void t.ready.then(() => {
      mat.map = t.map;
      mat.normalMap = t.normal;
      mat.roughnessMap = t.rough;
    });
  } else {
    // metal sheet: ribs in the normal map, the placeholders keep the program the same as the others
    mat.map = whiteTex();
    mat.normalMap = ribNormal();
    mat.roughnessMap = whiteTex();
  }
  patch(
    mat,
    {
      key: 'city-facade',
      fragDecl: 'uniform float cityContrast;\nuniform float cityGlow;\nvec3 cityNight;\n',
      frag: [
        ['map_fragment', FACADE_FRAG],
        ['emissivemap_fragment', 'totalEmissiveRadiance += cityNight;'],
      ],
    },
    { cityContrast: { value: photo?.contrast ?? 1 }, cityGlow: glowUniform },
  );
  facadeCache.set(set, mat);
  m = mat;
  return m;
}

// ---- windows -------------------------------------------------------------------------------------------

/** What a window is (the `cityWin.w` style): see `winStyle`. */
export const WIN = { home: 0, office: 1, shop: 2, lobby: 3, stair: 4, door: 5, frosted: 6, spandrel: 7 } as const;
export type WinKind = keyof typeof WIN;
/** window frame colours: white PVC, anthracite, aluminium, brown */
export const FRAME = { white: 0, dark: 1, alu: 2, brown: 3 } as const;
/** glass tints of offices / colours of roller doors */
export const TINT = { grey: 0, green: 1, bronze: 2, blue: 3 } as const;

export function winStyle(kind: WinKind, o: { frame?: number; tint?: number; shutter?: boolean; spandrel?: boolean; door?: boolean; sliding?: boolean } = {}): number {
  const flags = (o.shutter ? 1 : 0) + (o.spandrel ? 2 : 0) + (o.door ? 4 : 0) + (o.sliding ? 8 : 0);
  return WIN[kind] + 8 * (o.frame ?? 0) + 32 * (o.tint ?? 0) + 128 * flags;
}

const WINDOW_DECL = /* glsl */ `
uniform float cityGlow;
vec3 cityTint( float id ) {
  if ( id < 0.5 ) return vec3( 0.30, 0.38, 0.44 );
  if ( id < 1.5 ) return vec3( 0.24, 0.40, 0.37 );
  if ( id < 2.5 ) return vec3( 0.42, 0.33, 0.25 );
  return vec3( 0.20, 0.32, 0.52 );
}
vec3 cityFrameC( float id ) {
  if ( id < 0.5 ) return vec3( 0.80, 0.80, 0.78 );
  if ( id < 1.5 ) return vec3( 0.045, 0.047, 0.05 );
  if ( id < 2.5 ) return vec3( 0.52, 0.53, 0.54 );
  return vec3( 0.20, 0.13, 0.08 );
}
vec3 cityDoorC( float id ) {
  if ( id < 0.5 ) return vec3( 0.55, 0.57, 0.58 );
  if ( id < 1.5 ) return vec3( 0.50, 0.05, 0.03 );
  if ( id < 2.5 ) return vec3( 0.10, 0.22, 0.42 );
  return vec3( 0.62, 0.45, 0.06 );
}
vec3 cityPick( float r, vec3 a, vec3 b, vec3 c, vec3 d, vec3 e ) {
  return r < 0.2 ? a : r < 0.4 ? b : r < 0.6 ? c : r < 0.8 ? d : e;
}
vec3 cityHue( float r ) {
  return cityPick( r, vec3( 0.65, 0.12, 0.08 ), vec3( 0.1, 0.35, 0.6 ), vec3( 0.85, 0.65, 0.1 ), vec3( 0.15, 0.5, 0.2 ), vec3( 0.75, 0.75, 0.72 ) );
}
float cityTilt;
vec3 cityT;
vec3 cityAlbedo;
float cityRough;
float cityMetal;
vec3 cityEmit;
void cityWindow() {
  float style = v_cityWin.w;
  float kind = mod( style, 8.0 );
  float frameId = mod( floor( style / 8.0 ), 4.0 );
  float tintId = mod( floor( style / 32.0 ), 4.0 );
  float flags = floor( style / 128.0 );
  bool fShutter = mod( flags, 2.0 ) > 0.5;
  bool fSpandrel = mod( floor( flags / 2.0 ), 2.0 ) > 0.5;
  bool fDoor = mod( floor( flags / 4.0 ), 2.0 ) > 0.5;
  bool fSliding = mod( floor( flags / 8.0 ), 2.0 ) > 0.5;
  bool office = abs( kind - 1.0 ) < 0.5;
  float W = max( v_cityWin.y, 0.1 );
  float H = max( v_cityWin.z, 0.1 );
  // a window quad may stand for a row of panels (u counts them) and a stack of floors (v counts them)
  float panel = floor( vCityUv.x );
  float row = floor( max( vCityUv.y, 0.0 ) );
  vec2 f = vec2( vCityUv.x - panel, vCityUv.y - row );
  vec2 pm = vec2( vCityUv.x * W, f.y * H );
  // how big a pixel is on the pane (m): fine patterns fade to their average instead of shimmering
  float pxSize = max( length( vec2( dFdx( pm.x ), dFdy( pm.x ) ) ), length( vec2( dFdx( pm.y ), dFdy( pm.y ) ) ) );
  float detail = 1.0 - smoothstep( 0.02, 0.07, pxSize );
  float bseed = cityH2( floor( vCityOrigin.xz * 0.5 ) * 0.731 + 0.17 );
  float seed = v_cityWin.x + row * 17.31;
  float group = office ? floor( panel / 3.0 ) : panel;
  float r1 = cityH( seed * 1.31 + group * 7.7 + bseed * 113.0 );
  float r2 = cityH( seed * 2.77 + group * 3.1 + bseed * 71.0 + 5.0 );
  float r3 = cityH( seed * 4.19 + group * 5.3 + bseed * 37.0 + 9.0 );
  float glow = cityGlow;
  float dayAmb = 1.0 - glow;
  cityTilt = r1 - 0.5;
  cityT = normalize( cross( vec3( 0.0, 1.0, 0.0 ), normalize( vCityNrm ) ) );
  cityAlbedo = vec3( 0.0 ); cityRough = 0.04; cityMetal = 0.0; cityEmit = vec3( 0.0 );

  // frame and mullions
  float fw = office ? 0.035 : 0.05;
  float ex = min( f.x, 1.0 - f.x ) * W;
  float ey = min( f.y, 1.0 - f.y ) * H;
  bool onFrame = min( ex, ey ) < fw;
  if ( fSliding && abs( f.x - 0.5 ) * W < 0.03 ) onFrame = true;
  if ( fDoor && kind < 0.5 && H > 2.25 && abs( pm.y - 2.05 ) < 0.03 ) onFrame = true;
  if ( kind > 1.5 && kind < 3.5 && W > 2.4 && abs( fract( pm.x / 1.5 ) - 0.5 ) * 1.5 > 0.72 && f.x > 0.05 && f.x < 0.95 ) onFrame = true;

  // roller shutter outside the glass, down from the top (roller doors are all shutter)
  float shut = 0.0;
  if ( abs( kind - 5.0 ) < 0.5 ) shut = 1.0;
  else if ( fShutter ) {
    shut = r1 < 0.3 ? 0.0 : r1 < 0.55 ? 0.1 + r2 * 0.2 : r1 < 0.75 ? 0.35 + r2 * 0.3 : r1 < 0.9 ? 1.0 : 0.6;
    shut = clamp( shut + glow * step( 0.6, r3 ) * 0.45, 0.0, 1.0 );
  }
  if ( f.y > 1.0 - shut - 1e-4 && !( kind > 4.5 && kind < 5.5 && onFrame ) ) {
    float slatW = kind > 4.5 ? 0.08 : 0.048;
    float slat = fract( pm.y / slatW );
    float groove = smoothstep( 0.0, 0.14, slat ) * smoothstep( 1.0, 0.8, slat );
    groove = mix( 0.62, groove, 1.0 - smoothstep( slatW * 0.25, slatW * 0.7, pxSize ) );
    vec3 sc = kind > 4.5 ? cityDoorC( tintId ) : cityPick( r2, vec3( 0.62, 0.60, 0.56 ), vec3( 0.70, 0.68, 0.63 ), vec3( 0.55, 0.50, 0.42 ), vec3( 0.66, 0.66, 0.66 ), vec3( 0.48, 0.47, 0.45 ) );
    cityAlbedo = sc * ( 0.7 + 0.3 * groove );
    if ( kind < 4.5 && abs( f.y - ( 1.0 - shut ) ) * H < 0.04 ) cityAlbedo *= 0.7;
    cityRough = 0.48; cityMetal = kind > 4.5 ? 0.4 : 0.0; cityTilt = 0.0;
    return;
  }
  if ( onFrame ) {
    cityAlbedo = cityFrameC( frameId ); cityRough = 0.35; cityMetal = abs( frameId - 2.0 ) < 0.5 ? 0.6 : 0.0; cityTilt = 0.0;
    return;
  }
  // curtain wall spandrels: opaque glass in front of the slab and the ceiling void
  if ( ( fSpandrel && ( pm.y < 0.85 || pm.y > H - 0.5 ) ) || kind > 6.5 ) {
    cityAlbedo = cityTint( tintId ) * 0.6; cityRough = 0.07; cityMetal = 0.65;
    return;
  }
  if ( kind > 5.5 ) {
    // frosted glass (bathrooms, stores)
    cityAlbedo = vec3( 0.5, 0.52, 0.53 ); cityRough = 0.32;
    cityEmit = vec3( 1.0, 0.86, 0.66 ) * ( 0.05 * dayAmb + 0.4 * step( r3, 0.3 ) * glow );
    return;
  }

  // ---- the room behind the glass (interior mapping) ----
  vec3 N = normalize( vCityNrm );
  vec3 T = cityT;
  vec3 Vw = normalize( vCityPos - cameraPosition );
  vec3 d = vec3( dot( Vw, T ), Vw.y, -dot( Vw, N ) );
  d.z = max( d.z, 0.03 );
  float shop = abs( kind - 2.0 ) < 0.5 ? 1.0 : 0.0;
  float lobby = abs( kind - 3.0 ) < 0.5 ? 1.0 : 0.0;
  float stair = abs( kind - 4.0 ) < 0.5 ? 1.0 : 0.0;
  float sill = fDoor ? 0.0 : office ? ( fSpandrel ? 0.0 : 0.9 ) : shop > 0.5 ? 0.3 : lobby > 0.5 ? 0.0 : 0.9;
  float roomH = office ? ( fSpandrel ? H - 0.55 : 2.9 ) : ( shop + lobby ) > 0.5 ? max( 3.3, H + 0.3 ) : 2.65;
  float depth = office ? 9.0 + r2 * 5.0 : shop > 0.5 ? 6.5 : lobby > 0.5 ? 7.0 : stair > 0.5 ? 2.2 : 3.4 + r2 * 1.6;
  float halfW = office ? 1e4 : max( W * 0.5 + 0.9, 1.75 ) + shop * 1.5;
  vec3 o = vec3( pm.x - ( office ? 0.0 : W * 0.5 ) + ( office ? 0.0 : ( r1 - 0.5 ) * 0.6 ), pm.y + sill, 0.0 );
  float tx = d.x > 0.0 ? ( halfW - o.x ) / max( d.x, 1e-4 ) : ( -halfW - o.x ) / min( d.x, -1e-4 );
  float ty = d.y > 0.0 ? ( roomH - o.y ) / max( d.y, 1e-4 ) : ( -o.y ) / min( d.y, -1e-4 );
  float tz = depth / d.z;
  float t = min( min( tx, ty ), tz );
  vec3 h = o + d * t;
  // 0 back wall, 1 side wall, 2 floor, 3 ceiling
  float face = t == tz ? 0.0 : t == ty ? ( d.y > 0.0 ? 3.0 : 2.0 ) : 1.0;

  vec3 wallC = office ? vec3( 0.62, 0.62, 0.6 ) : cityPick( r1, vec3( 0.78, 0.74, 0.66 ), vec3( 0.66, 0.58, 0.46 ), vec3( 0.55, 0.6, 0.66 ), vec3( 0.6, 0.64, 0.52 ), vec3( 0.74, 0.6, 0.56 ) );
  vec3 floorC = office ? vec3( 0.13, 0.14, 0.16 ) : shop > 0.5 ? vec3( 0.72, 0.71, 0.68 ) : lobby > 0.5 ? vec3( 0.6, 0.57, 0.52 ) : ( r2 < 0.55 ? vec3( 0.33, 0.2, 0.1 ) : vec3( 0.56, 0.54, 0.5 ) );
  if ( shop > 0.5 ) wallC = cityPick( r1, vec3( 0.82, 0.82, 0.8 ), vec3( 0.78, 0.7, 0.58 ), vec3( 0.6, 0.72, 0.68 ), vec3( 0.8, 0.64, 0.62 ), vec3( 0.55, 0.57, 0.6 ) );
  if ( lobby > 0.5 ) wallC = vec3( 0.42, 0.28, 0.16 );
  vec3 col = face < 0.5 ? wallC : face < 1.5 ? wallC * 0.88 : face < 2.5 ? floorC : vec3( office ? 0.5 : 0.86 );
  vec3 plainCol = col;
  float extra = 0.0;

  // office: desks at 0.75 m (rows across the floor) and ceiling light panels
  if ( office ) {
    if ( d.y < 0.0 && o.y > 0.75 ) {
      float td = ( 0.75 - o.y ) / d.y;
      vec3 hd = o + d * td;
      if ( td < t && mod( hd.z, 3.6 ) > 1.0 && mod( hd.z, 3.6 ) < 2.3 && fract( hd.x / 1.7 ) < 0.86 ) {
        col = vec3( 0.5, 0.46, 0.4 ); h = hd; t = td; face = 2.0;
        // a monitor on the desk
        if ( fract( hd.x / 1.7 ) > 0.3 && fract( hd.x / 1.7 ) < 0.6 && mod( hd.z, 3.6 ) < 1.25 ) col = vec3( 0.02 );
      }
    }
    if ( face > 2.5 && fract( h.x / 1.8 ) < 0.42 && fract( h.z / 2.4 ) < 0.28 ) { col = vec3( 0.95 ); extra = 1.0; }
    if ( face < 0.5 && fract( h.x / 4.5 ) < 0.22 && h.y < 2.2 ) col = vec3( 0.25, 0.22, 0.2 );
  } else if ( shop > 0.5 ) {
    // shelves full of products on the walls, light strips on the ceiling
    if ( face < 1.5 && h.y > 0.15 && h.y < 2.67 ) {
      float row = floor( ( h.y - 0.15 ) / 0.42 );
      float along = face < 0.5 ? h.x : h.z;
      float item = floor( along / 0.3 );
      col = fract( ( h.y - 0.15 ) / 0.42 ) < 0.12 ? vec3( 0.55 ) : cityHue( cityH2( vec2( row, item ) + seed ) ) * ( 0.7 + 0.3 * cityH( item * 3.7 + row ) );
    }
    if ( face > 2.5 && fract( h.z / 1.6 ) < 0.12 ) { col = vec3( 1.0 ); extra = 1.0; }
    // a counter
    if ( face > 1.5 && face < 2.5 && abs( h.z - depth * 0.45 ) < 0.4 && abs( h.x ) < 1.2 ) col = vec3( 0.3, 0.2, 0.12 );
  } else if ( lobby > 0.5 ) {
    if ( face > 2.5 && length( vec2( fract( h.x / 2.0 ) - 0.5, fract( h.z / 2.0 ) - 0.5 ) ) < 0.12 ) { col = vec3( 1.0 ); extra = 1.0; }
    if ( face < 0.5 && abs( h.x ) < 1.6 && h.y < 1.0 ) col = vec3( 0.75, 0.73, 0.7 );
  } else if ( stair < 0.5 ) {
    // a home: furniture against the back wall, a picture, a rug, a lamp
    if ( face < 0.5 && h.y < 0.85 && abs( h.x - ( r2 - 0.5 ) * 1.4 ) < 0.95 ) col = cityPick( r3, vec3( 0.32, 0.3, 0.28 ), vec3( 0.45, 0.32, 0.2 ), vec3( 0.18, 0.25, 0.35 ), vec3( 0.55, 0.5, 0.42 ), vec3( 0.4, 0.15, 0.12 ) );
    if ( face < 0.5 && abs( h.y - 1.65 ) < 0.28 && abs( h.x + ( r1 - 0.5 ) * 0.8 ) < 0.38 ) col = cityHue( r3 ) * 0.8;
    if ( face < 1.5 && face > 0.5 && h.z > depth * 0.45 && h.y < 2.1 && r1 > 0.5 ) col = vec3( 0.42, 0.3, 0.2 );
    if ( face > 1.5 && face < 2.5 && abs( h.x ) < 1.0 && abs( h.z - depth * 0.55 ) < 0.75 ) col = cityHue( r2 ) * 0.55;
    if ( face > 2.5 && length( h.xz - vec2( 0.0, depth * 0.5 ) ) < 0.22 ) { col = vec3( 1.0 ); extra = 0.6; }
  }

  // far away the furniture, shelves and ceiling lights blend into their average
  col = mix( plainCol * ( shop > 0.5 ? 0.8 : office ? 0.75 : 1.0 ), col, detail );
  extra = mix( office ? 0.12 : shop > 0.5 ? 0.12 : 0.0, extra, detail );
  // light in the room: daylight from the window falling off inwards; at night a lamp – or darkness
  float litP = office ? 0.5 : shop > 0.5 ? 0.93 : lobby > 0.5 ? 0.96 : stair > 0.5 ? 0.75 : 0.42;
  // (offices are lit a long stretch of a floor at a time)
  float lit = step( office ? cityH( seed * 4.19 + floor( panel / 8.0 ) * 5.3 + bseed * 37.0 + 9.0 ) : r3, litP );
  vec3 lampC = office || stair > 0.5 ? vec3( 0.85, 0.92, 1.0 ) : vec3( 1.0, 0.76, 0.5 );
  float dl = length( h - vec3( 0.0, roomH - 0.15, depth * 0.5 ) );
  float nightL = office ? 0.42 : shop > 0.5 ? 0.34 : lobby > 0.5 ? 0.36 : 0.62 / ( 1.0 + 0.2 * dl * dl ) + 0.05;
  float dayL = ( shop > 0.5 ? 0.24 : lobby > 0.5 ? 0.16 : office ? 0.12 : 0.1 ) * ( 1.0 - 0.55 * clamp( h.z / depth, 0.0, 1.0 ) );
  vec3 light = vec3( dayL ) * dayAmb * ( 1.0 + extra * ( shop + lobby ) ) + lampC * ( nightL * lit * ( 1.0 + extra * 2.5 ) ) * glow + vec3( 0.002, 0.003, 0.006 ) * glow;
  if ( office ) light += vec3( 0.18 ) * extra * dayAmb * lit;
  vec3 room = col * light;

  // curtains / blinds behind the glass of homes (lit through at night)
  if ( kind < 0.5 ) {
    vec3 pc = o + d * ( 0.1 / d.z );
    float cx01 = clamp( ( pc.x + W * 0.5 ) / W, -0.2, 1.2 );
    float ctype = fract( r2 * 7.0 + r1 * 3.0 );
    vec3 cc = cityPick( fract( r3 * 11.0 ), vec3( 0.8, 0.75, 0.64 ), vec3( 0.86, 0.86, 0.84 ), vec3( 0.42, 0.48, 0.54 ), vec3( 0.55, 0.3, 0.22 ), vec3( 0.42, 0.44, 0.3 ) );
    vec3 through = cc * ( vec3( dayL * 1.6 ) * dayAmb + lampC * ( 0.5 * lit ) * glow );
    if ( ctype > 0.4 && ctype < 0.75 ) {
      float cw = 0.16 + 0.22 * fract( r3 * 5.0 );
      float fold = 0.8 + 0.2 * sin( pc.x * 40.0 ) * detail;
      if ( cx01 < cw || cx01 > 1.0 - cw ) room = through * fold;
    } else if ( ctype >= 0.75 && ctype < 0.9 ) {
      room = mix( room, through * ( 0.9 + 0.1 * sin( pc.x * 30.0 ) * detail ), 0.7 );
    } else if ( ctype >= 0.9 ) {
      float bl = 0.35 + 0.6 * fract( r1 * 13.0 );
      if ( pm.y / H > 1.0 - bl ) room = through * ( 0.6 + 0.4 * mix( 0.7, step( 0.3, fract( pm.y / 0.05 ) ), 1.0 - smoothstep( 0.012, 0.035, pxSize ) ) );
    }
  }
  // (at night the lit room counts more than the tint of the glass)
  vec3 tint = office ? mix( cityTint( tintId ) * 1.7, vec3( 0.8 ), glow * 0.5 ) : vec3( 0.9, 0.95, 0.95 );
  cityEmit = room * tint;
  cityAlbedo = office ? cityTint( tintId ) * 0.22 : vec3( 0.0 );
  cityMetal = office ? 0.3 : 0.0;
  cityRough = 0.035;
}
`;

let windowMaterial: THREE.MeshStandardMaterial | null = null;

/** The one material of every window of the city (see the top of this file). */
export function windowMat(): THREE.MeshStandardMaterial {
  if (windowMaterial) return windowMaterial;
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.05, metalness: 0, envMapIntensity: 1.25 });
  m.name = 'city-windows';
  patch(
    m,
    {
      key: 'city-windows',
      attrs: [{ name: 'cityWin', type: 'vec4' }],
      fragDecl: WINDOW_DECL,
      frag: [
        ['map_fragment', 'cityWindow();\ndiffuseColor.rgb = cityAlbedo;'],
        ['roughnessmap_fragment', 'roughnessFactor = cityRough;'],
        ['metalnessmap_fragment', 'metalnessFactor = cityMetal;'],
        // a pane is never perfectly flat: each one reflects the sky a little differently
        ['normal_fragment_maps', 'normal = normalize( normal + ( viewMatrix * vec4( cityT * cityTilt * 0.05 + vec3( 0.0, cityTilt * 0.025, 0.0 ), 0.0 ) ).xyz );'],
        ['emissivemap_fragment', 'totalEmissiveRadiance += cityEmit;'],
      ],
    },
    { cityGlow: glowUniform },
  );
  windowMaterial = m;
  return m;
}

// ---- far level of detail -------------------------------------------------------------------------------

/** styles of a far facade quad (`cityFar.w`) */
export const FAR = { homes: 0, offices: 1, shops: 2, dark: 3, blank: 4, glass: 5 } as const;

const FAR_DECL = /* glsl */ `
uniform float cityGlow;
`;
const FAR_FRAG = /* glsl */ `
{
  vec2 cell = floor( vCityUv );
  vec2 f = fract( vCityUv );
  float style = v_cityFar.w;
  float bseed = cityH2( floor( vCityOrigin.xz * 0.5 ) * 0.731 + 0.17 );
  float r = cityH2( cell * vec2( 1.7, 3.3 ) + bseed * 57.0 );
  float r2 = cityH2( cell * vec2( 2.9, 1.3 ) + bseed * 31.0 + 4.0 );
  bool win = abs( f.x - 0.5 ) < v_cityFar.x * 0.5 && f.y > v_cityFar.z && f.y < v_cityFar.z + v_cityFar.y && style < 3.5;
  if ( style > 4.5 ) win = true;
  cityFarRough = 0.85;
  if ( style > 2.5 && style < 3.5 ) diffuseColor.rgb *= 0.25;
  float farHgt = vCityPos.y - vCityOrigin.y;
  cityFarEmit = diffuseColor.rgb * vec3( 1.0, 0.8, 0.58 ) * cityGlow * ( 0.025 + 0.11 * ( 1.0 - smoothstep( 0.0, 11.0, farHgt ) ) * ( 1.0 - abs( normalize( vCityNrm ).y ) ) );
  if ( win ) {
    float glow = cityGlow;
    // (glass = a curtain wall: lit like offices)
    bool offi = ( style > 0.5 && style < 1.5 ) || style > 4.5;
    bool shops = style > 1.5 && style < 2.5;
    float litP = style < 0.5 ? 0.42 : offi ? 0.5 : 0.93;
    // offices are lit a stretch of a floor at a time
    float lit = step( offi ? cityH2( vec2( floor( cell.x / 8.0 ), cell.y ) * vec2( 1.7, 3.3 ) + bseed * 57.0 ) : r, litP );
    vec3 lampC = offi ? vec3( 0.85, 0.92, 1.0 ) : vec3( 1.0, 0.76, 0.5 );
    float shut = style < 0.5 ? ( r2 < 0.3 ? 0.0 : r2 < 0.7 ? 0.3 : r2 < 0.88 ? 1.0 : 0.6 ) : 0.0;
    float wy = ( f.y - v_cityFar.z ) / max( v_cityFar.y, 1e-3 );
    if ( wy > 1.0 - shut ) {
      diffuseColor.rgb = vec3( 0.6, 0.58, 0.54 );
      cityFarRough = 0.5;
    } else {
      diffuseColor.rgb = style > 0.5 && style < 1.5 || style > 4.5 ? vec3( 0.05, 0.07, 0.09 ) : vec3( 0.012 );
      cityFarRough = 0.06;
      float day = ( shops ? 0.12 : 0.05 ) * ( 1.0 - glow );
      cityFarEmit = vec3( day ) + lampC * ( shops ? 0.5 : offi ? 0.17 : 0.3 ) * lit * glow;
      // mullions of curtain walls
      if ( style > 0.5 && style < 1.5 && ( f.x < 0.03 || f.x > 0.97 ) ) { diffuseColor.rgb = vec3( 0.2 ); cityFarEmit = vec3( 0.0 ); }
    }
  }
}
`;

let farMaterial: THREE.MeshStandardMaterial | null = null;

/** Facade of the far level of detail: walls coloured per vertex, a painted window grid. */
export function farMat(): THREE.MeshStandardMaterial {
  if (farMaterial) return farMaterial;
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.85, metalness: 0 });
  m.name = 'city-far';
  patch(
    m,
    {
      key: 'city-far',
      attrs: [{ name: 'cityFar', type: 'vec4' }],
      fragDecl: `${FAR_DECL}float cityFarRough;\nvec3 cityFarEmit;\n`,
      frag: [
        ['color_fragment', FAR_FRAG],
        ['roughnessmap_fragment', 'roughnessFactor = cityFarRough;'],
        ['emissivemap_fragment', 'totalEmissiveRadiance += cityFarEmit;'],
      ],
    },
    { cityGlow: glowUniform },
  );
  farMaterial = m;
  return m;
}

// ---- plain materials ----------------------------------------------------------------------------------

const plainCache = new Map<string, THREE.MeshStandardMaterial>();
function plain(key: string, make: () => THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  let m = plainCache.get(key);
  if (!m) {
    m = make();
    m.name = `city:${key}`;
    plainCache.set(key, m);
  }
  return m;
}

export const CM = {
  /** painted metal, railings, frames */
  metal(color: string, rough = 0.45, metalness = 0.6): THREE.MeshStandardMaterial {
    return plain(`metal|${color}|${rough}|${metalness}`, () => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness }));
  },
  matte(color: string, rough = 0.85): THREE.MeshStandardMaterial {
    return plain(`matte|${color}|${rough}`, () => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 }));
  },
  /** glossy car paint, coloured per vertex (`color` attribute): every parked car shares it */
  paint(): THREE.MeshStandardMaterial {
    return plain('paint', () => new THREE.MeshStandardMaterial({ color: '#ffffff', vertexColors: true, roughness: 0.3, metalness: 0.45, envMapIntensity: 1.2 }));
  },
  /** smoked glass of balcony railings / canopies: opaque, so that it can be batched; it reads as glass by its reflection */
  railGlass(): THREE.MeshStandardMaterial {
    return plain('railglass', () => new THREE.MeshStandardMaterial({ color: '#30404a', roughness: 0.06, metalness: 0.55, envMapIntensity: 1.3 }));
  },
  /** dark tinted glass of skylights and solar panels */
  solar(): THREE.MeshStandardMaterial {
    return plain('solar', () => {
      const m = new THREE.MeshStandardMaterial({ color: '#1c2d4a', roughness: 0.12, metalness: 0.5, envMapIntensity: 1.2 });
      const t = solarTexture();
      if (t) m.map = t;
      return m;
    });
  },
  /** bitumen / gravel roof */
  roof(color = '#8d8b86'): THREE.MeshStandardMaterial {
    return plain(`roof|${color}`, () => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0 });
      const t = photoSet('gravel', 1.6);
      m.map = t.map;
      m.normalMap = t.normal;
      m.roughnessMap = t.rough;
      void t.ready.then(() => {
        m.map = t.map;
        m.normalMap = t.normal;
        m.roughnessMap = t.rough;
      });
      return m;
    });
  },
  /** red clay roof tiles (houses) */
  tiles(color: string): THREE.MeshStandardMaterial {
    return plain(`tiles|${color}`, () => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0 });
      const t = tileTexture();
      if (t) {
        m.map = t;
        m.bumpMap = t;
        m.bumpScale = 1.5;
      }
      return m;
    });
  },
  /** self-lit surface that brightens after dark (lamps, canopy lights, signs) */
  glow(color: string, day: number, night: number, base = '#ffffff'): THREE.MeshStandardMaterial {
    return plain(`glow|${color}|${day}|${night}|${base}`, () => {
      const m = new THREE.MeshStandardMaterial({ color: base, emissive: color, emissiveIntensity: day + (night - day) * glowUniform.value, roughness: 0.5, metalness: 0 });
      nightMats.push([m, day, night]);
      return m;
    });
  },
  /** awning canvas (stripes) */
  awning(color: string, striped: boolean): THREE.MeshStandardMaterial {
    return plain(`awning|${color}|${striped}`, () => {
      const t = striped ? stripeTexture(color) : null;
      const m = new THREE.MeshStandardMaterial({ color: t ? '#ffffff' : color, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
      if (t) m.map = t;
      return m;
    });
  },
  /** front of an air-conditioning unit (fan grille) */
  acFront(): THREE.MeshStandardMaterial {
    return plain('acfront', () => {
      const m = new THREE.MeshStandardMaterial({ color: '#e9e8e3', roughness: 0.55, metalness: 0 });
      const t = acTexture();
      if (t) m.map = t;
      return m;
    });
  },
  /** the shop / building signs atlas (see SIGNS) */
  signs(): THREE.MeshStandardMaterial {
    return plain('signs', () => {
      const t = signAtlas();
      const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.45, metalness: 0, map: t ?? whiteTex(), emissive: '#ffffff', emissiveMap: t ?? whiteTex(), emissiveIntensity: 0.05 });
      nightMats.push([m, 0.04, 0.85]);
      return m;
    });
  },
  /**
   * Billboard advertisements. The face's uv runs 0…1; which ad of the atlas it shows is picked in the
   * shader from the billboard's position, so that identical billboards show different ads.
   */
  ads(): THREE.MeshStandardMaterial {
    return plain('ads', () => {
      const t = adAtlas();
      const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4, metalness: 0, map: t ?? whiteTex(), emissive: '#ffffff', emissiveMap: t ?? whiteTex(), emissiveIntensity: 0.05 });
      nightMats.push([m, 0.04, 0.7]);
      const pick = /* glsl */ `
        float cityAd = floor( cityH2( floor( vCityOrigin.xz * 0.37 ) + 0.5 ) * ${ADS_N}.0 );
        vec2 cityAdUv = vec2( mod( cityAd, 2.0 ) * 0.5, 0.5 - floor( cityAd / 2.0 ) * 0.5 ) + clamp( vCityUv, 0.002, 0.998 ) * 0.5;
      `;
      m.onBeforeCompile = (shader) => {
        applyShaderPatches(shader);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', `#include <common>\n${VERT_DECL}`)
          .replace('#include <project_vertex>', `#include <project_vertex>\n${VERT_CODE}`);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>\n${VERT_DECL}${COMMON}`)
          .replace('#include <map_fragment>', `${pick}\ndiffuseColor *= texture2D( map, cityAdUv );`)
          .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= texture2D( emissiveMap, cityAdUv ).rgb;');
      };
      m.customProgramCacheKey = () => 'city-ads';
      return m;
    });
  },
};

// ---- canvas textures (browser only) -------------------------------------------------------------------

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (!hasDom) return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  return ctx ? [c, ctx] : null;
}

function canvasTex(c: HTMLCanvasElement, srgb = true, repeat = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

let solarT: THREE.Texture | null | undefined;
function solarTexture(): THREE.Texture | null {
  if (solarT !== undefined) return solarT;
  const cv = canvas(64, 64);
  if (!cv) return (solarT = null);
  const [c, ctx] = cv;
  ctx.fillStyle = '#c8d2e6';
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = '#8f9bb0';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 64; i += 16) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 64);
    ctx.moveTo(0, i);
    ctx.lineTo(64, i);
    ctx.stroke();
  }
  const t = canvasTex(c, true, true);
  t.repeat.set(2.5, 2.5);
  return (solarT = t);
}

let tileT: THREE.Texture | null | undefined;
function tileTexture(): THREE.Texture | null {
  if (tileT !== undefined) return tileT;
  const cv = canvas(128, 128);
  if (!cv) return (tileT = null);
  const [c, ctx] = cv;
  for (let row = 0; row < 8; row++) {
    for (let k = -1; k < 6; k++) {
      const x = k * 24 + (row % 2) * 12;
      const g = ctx.createLinearGradient(0, row * 16, 0, row * 16 + 16);
      const v = 200 + ((row * 7 + k * 13) % 5) * 10;
      g.addColorStop(0, `rgb(${v},${v},${v})`);
      g.addColorStop(1, `rgb(${v - 70},${v - 70},${v - 70})`);
      ctx.fillStyle = g;
      ctx.fillRect(x, row * 16, 23, 16);
    }
  }
  const t = canvasTex(c, true, true);
  t.repeat.set(1 / 1.6, 1 / 1.6);
  return (tileT = t);
}

const stripeT = new Map<string, THREE.Texture | null>();
/** canvas stripes: the colour and cream, 30 cm each */
function stripeTexture(color: string): THREE.Texture | null {
  if (stripeT.has(color)) return stripeT.get(color) ?? null;
  const cv = canvas(64, 8);
  if (!cv) {
    stripeT.set(color, null);
    return null;
  }
  const [c, ctx] = cv;
  ctx.fillStyle = '#f2eee4';
  ctx.fillRect(0, 0, 64, 8);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 32, 8);
  const t = canvasTex(c, true, true);
  t.repeat.set(1 / 0.6, 1);
  stripeT.set(color, t);
  return t;
}

let acT: THREE.Texture | null | undefined;
function acTexture(): THREE.Texture | null {
  if (acT !== undefined) return acT;
  const cv = canvas(128, 96);
  if (!cv) return (acT = null);
  const [c, ctx] = cv;
  ctx.fillStyle = '#ebeae5';
  ctx.fillRect(0, 0, 128, 96);
  ctx.fillStyle = '#3a3c3e';
  ctx.beginPath();
  ctx.arc(52, 48, 36, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#d8d8d4';
  ctx.lineWidth = 2;
  for (let r = 8; r < 36; r += 6) {
    ctx.beginPath();
    ctx.arc(52, 48, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = '#c9c9c4';
  for (let y = 12; y < 86; y += 6) ctx.fillRect(98, y, 22, 3);
  const t = canvasTex(c);
  return (acT = t);
}

// ---- signs -----------------------------------------------------------------------------------------------

/**
 * Sign slots of the atlas (Hebrew, invented names only): the first rows are shop names, then the names of
 * the city's public buildings. 2 columns × 16 rows of 512 × 64 px.
 */
export const SIGNS = [
  'מאפיית השכונה',
  'פרחים',
  'מספרה',
  'פיצה',
  'ירקות ופירות',
  'קפה',
  'בית מרקחת',
  'ספרים',
  'צעצועים',
  'גלידה',
  'פלאפל',
  'אופטיקה',
  'נעליים',
  'חנות חיות',
  'מכולת',
  'כלי בית',
  'מכבסה',
  'ממתקים',
  'סלולר',
  'שווארמה',
  'סופר השכונה',
  'קניון העיר',
  'בית ספר יסודי',
  'מרפאה',
  'משטרה',
  'תחנת כיבוי אש',
  'חניון',
  'תחנת דלק',
  'מוסך',
  'מחסן',
  'בית חולים',
  'פיצוציה',
] as const;
export type SignName = (typeof SIGNS)[number];
/** how many of the first SIGNS are shop names */
export const SHOP_SIGNS = 20;

const SIGN_STYLE: Array<[string, string]> = [
  ['#1d3557', '#ffffff'],
  ['#ffffff', '#b3261e'],
  ['#2a2a2a', '#ffd166'],
  ['#f4efe6', '#264653'],
  ['#0b6e4f', '#ffffff'],
  ['#ffffff', '#1d3557'],
  ['#7b2d26', '#fbe9d0'],
  ['#ffcc00', '#222222'],
];

let signT: THREE.Texture | null | undefined;
function signAtlas(): THREE.Texture | null {
  if (signT !== undefined) return signT;
  const cv = canvas(1024, 1024);
  if (!cv) return (signT = null);
  const [c, ctx] = cv;
  SIGNS.forEach((name, i) => {
    const x = (i % 2) * 512;
    const y = Math.floor(i / 2) * 64;
    const [bg, fg] = i >= SHOP_SIGNS ? publicSignStyle(name) : SIGN_STYLE[i % SIGN_STYLE.length];
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, 512, 64);
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(x, y + 58, 512, 6);
    ctx.fillStyle = fg;
    ctx.direction = 'rtl';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let size = 44;
    ctx.font = `bold ${size}px "Rubik", "Heebo", "Assistant", "Noto Sans Hebrew", "Arial Hebrew", "DejaVu Sans", Arial, sans-serif`;
    while (ctx.measureText(name).width > 470 && size > 20) {
      size -= 2;
      ctx.font = `bold ${size}px "Rubik", "Heebo", "Assistant", "Noto Sans Hebrew", "Arial Hebrew", "DejaVu Sans", Arial, sans-serif`;
    }
    ctx.fillText(name, x + 256, y + 33);
    // a little emblem for some public buildings
    if (name === 'מרפאה' || name === 'בית חולים' || name === 'בית מרקחת') {
      ctx.fillStyle = '#2e9e4f';
      ctx.fillRect(x + 22, y + 26, 30, 12);
      ctx.fillRect(x + 31, y + 17, 12, 30);
    }
    if (name === 'חניון') {
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 50px Arial, sans-serif';
      ctx.direction = 'ltr';
      ctx.fillText('P', x + 40, y + 33);
    }
  });
  const t = canvasTex(c);
  t.generateMipmaps = true;
  return (signT = t);
}

function publicSignStyle(name: string): [string, string] {
  switch (name) {
    case 'משטרה':
      return ['#13366b', '#ffffff'];
    case 'תחנת כיבוי אש':
      return ['#b8261c', '#ffffff'];
    case 'חניון':
      return ['#1f4fa3', '#ffffff'];
    case 'מרפאה':
    case 'בית חולים':
      return ['#ffffff', '#1d5d8f'];
    case 'בית ספר יסודי':
      return ['#f6efe0', '#2f5d3a'];
    case 'קניון העיר':
      return ['#2a2a2e', '#f2c14e'];
    default:
      return ['#f7f5f0', '#222222'];
  }
}

/** UV rectangle [u0, v0, u1, v1] of a sign slot in the atlas. */
export function signUV(name: SignName | number): [number, number, number, number] {
  const i = typeof name === 'number' ? name % SIGNS.length : Math.max(0, SIGNS.indexOf(name));
  const col = i % 2;
  const row = Math.floor(i / 2);
  const inset = 0.5 / 1024;
  return [col * 0.5 + inset, 1 - (row + 1) / 16 + inset, col * 0.5 + 0.5 - inset, 1 - row / 16 - inset];
}

// ---- billboard ads -----------------------------------------------------------------------------------------

const ADS_N = 4;
const ADS: Array<{ text: string; sub: string; bg: [string, string]; fg: string; art: 'sun' | 'ice' | 'wave' | 'cup' }> = [
  { text: 'קיץ בעיר!', sub: 'הופעות בפארק כל ערב', bg: ['#ffb347', '#ff6f61'], fg: '#ffffff', art: 'sun' },
  { text: 'גלידה טעימה', sub: 'שלושה כדורים בשקל!', bg: ['#a1e3f9', '#f7c6e0'], fg: '#7b1e57', art: 'ice' },
  { text: 'יוצאים לים', sub: 'רכבת לחוף כל חצי שעה', bg: ['#3fa7d6', '#0b4f6c'], fg: '#ffffff', art: 'wave' },
  { text: 'שוקו קר', sub: 'טעים בכל בוקר', bg: ['#6b3e26', '#c58b5c'], fg: '#fff3e0', art: 'cup' },
];

let adT: THREE.Texture | null | undefined;
function adAtlas(): THREE.Texture | null {
  if (adT !== undefined) return adT;
  const cv = canvas(1024, 512);
  if (!cv) return (adT = null);
  const [c, ctx] = cv;
  ADS.forEach((ad, i) => {
    const x = (i % 2) * 512;
    const y = Math.floor(i / 2) * 256;
    const g = ctx.createLinearGradient(x, y, x + 512, y + 256);
    g.addColorStop(0, ad.bg[0]);
    g.addColorStop(1, ad.bg[1]);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, 512, 256);
    // a simple picture on the left
    ctx.save();
    ctx.translate(x + 110, y + 128);
    if (ad.art === 'sun') {
      ctx.fillStyle = '#fff3a0';
      ctx.beginPath();
      ctx.arc(0, 0, 52, 0, Math.PI * 2);
      ctx.fill();
      for (let k = 0; k < 12; k++) {
        ctx.rotate(Math.PI / 6);
        ctx.fillRect(62, -5, 26, 10);
      }
    } else if (ad.art === 'ice') {
      ctx.fillStyle = '#e0a46a';
      ctx.beginPath();
      ctx.moveTo(-34, 0);
      ctx.lineTo(34, 0);
      ctx.lineTo(0, 100);
      ctx.fill();
      for (const [cx, cy, col] of [[-22, -18, '#ff8fab'], [22, -18, '#fff1c1'], [0, -52, '#9b5de5']] as const) {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(cx, cy, 30, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (ad.art === 'wave') {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 12;
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        for (let t = -80; t <= 80; t += 4) ctx.lineTo(t, -30 + k * 30 + Math.sin(t / 14) * 12);
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-36, -50, 72, 100);
      ctx.fillStyle = '#6b3e26';
      ctx.fillRect(-30, -30, 60, 74);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(44, 0, 20, -Math.PI / 2, Math.PI / 2);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = ad.fg;
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 54px "Rubik", "Heebo", "Noto Sans Hebrew", "DejaVu Sans", Arial, sans-serif';
    ctx.fillText(ad.text, x + 490, y + 100);
    ctx.font = '30px "Rubik", "Heebo", "Noto Sans Hebrew", "DejaVu Sans", Arial, sans-serif';
    ctx.fillText(ad.sub, x + 490, y + 170);
  });
  const t = canvasTex(c);
  return (adT = t);
}

/** UV rectangle of billboard ad `i`. */
export function adUV(i: number): [number, number, number, number] {
  const k = ((i % ADS.length) + ADS.length) % ADS.length;
  const col = k % 2;
  const row = Math.floor(k / 2);
  return [col * 0.5, 1 - (row + 1) / 2, col * 0.5 + 0.5, 1 - row / 2];
}
