/**
 * Materials of the realistic characters, shared per colour (reference counted). Skin: the baked detail texture
 * (a ratio around 0.5 = ×1) tinted by the skin colour, eyebrows / stubble in the hair colour from a mask, fine pores
 * and a wrap-lighting term that lets light bleed reddish past the terminator (a cheap stand-in for subsurface
 * scattering). Eyes: one eyeball texture whose iris is tinted by the eye colour. Eyelashes: alpha-tested strands.
 * Clothes: tiling fabric normal maps. Every variant of a kind shares one shader program.
 */
import * as THREE from 'three';
import type { CharacterLook } from '../../characterTypes';
import { applyShaderPatches } from '../../../materials/shaderPatches';
import { SLOTS, type Slot } from '../builder';
import { DEFAULT_EYES, acquireMaterials, releaseMaterials } from '../materials';
import { hairTextures, humanTextures } from './asset';
import type { HairProxyName } from './hairData';

interface Entry {
  mat: THREE.Material;
  refs: number;
}
const cache = new Map<string, Entry>();

const SOCK = '#f2f1ec';
/** socks: white; a woman's tights under a long skirt or a dress: dark */
const sockColor = (look: CharacterLook) => (look.body === 'woman' && (look.topStyle === 'dress' || look.bottomStyle === 'skirt') ? '#3e3633' : SOCK);
const SOLE = '#eeece4';

const SKIN_DIFFUSE = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
  'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );',
  `#ifdef HUMAN_SKIN
	float nlRaw = dot( geometryNormal, directLight.direction );
	vec3 sssW = vec3( 0.42, 0.2, 0.14 );
	vec3 wrapped = clamp( ( vec3( nlRaw ) + sssW ) / ( 1.0 + sssW ), 0.0, 1.0 );
	reflectedLight.directDiffuse += wrapped * directLight.color * diffuseBRDF * ( 1.0 - F );
	#else
	reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );
	#endif`,
);

type Fabric = 'knit' | 'denim' | 'fleece';
/** texture repeats per meter of the garments' UVs (`build.ts` maps them in meters) */
const FABRIC_REPEAT: Record<Fabric, number> = { knit: 34, denim: 26, fleece: 18 };

export function fabricOf(key: string, look: CharacterLook): Fabric {
  if (key === 'top') return look.topStyle === 'hoodie' ? 'fleece' : 'knit';
  return look.bottomStyle === 'skirt' || look.topStyle === 'dress' ? 'knit' : 'denim';
}

/** 1: it hangs from the waist (a skirt, the lower half of a dress), 0: it follows the body */
const hangs = (key: string, look: CharacterLook): number => ((key === 'top' ? look.topStyle === 'dress' : look.bottomStyle === 'skirt') ? 1 : 0);

/** where cloth creases, m above the ground: knees, hips, waist, elbows (rest pose, see character/spec.ts) */
const JOINTS: Record<CharacterLook['body'], [number, number, number, number]> = {
  man: [0.515, 0.945, 1.035, 1.16],
  woman: [0.482, 0.885, 0.975, 1.08],
  boy: [0.39, 0.712, 0.785, 0.87],
  girl: [0.39, 0.712, 0.785, 0.87],
};

const FOLDS = /* glsl */ `
varying vec3 vCloth;
uniform vec4 clothJoints;
uniform vec2 clothFall;
float clothHash( vec3 p ) {
  p = fract( p * 0.3183099 + 0.1 );
  p *= 17.0;
  return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float clothNoise( vec3 x ) {
  vec3 i = floor( x ), f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( clothHash( i ), clothHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( clothHash( i + vec3( 0, 1, 0 ) ), clothHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
    mix( mix( clothHash( i + vec3( 0, 0, 1 ) ), clothHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( clothHash( i + vec3( 0, 1, 1 ) ), clothHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
float clothBump( float y, float at, float w ) { float d = ( y - at ) / w; return exp( - d * d ); }
/** how far the cloth stands out here, m */
float clothFolds( vec3 p ) {
  float size = clothJoints.y;
  vec3 q = p / size;
  // hanging cloth falls in folds that run down it and open towards the hem
  float drop = clothFall.x * smoothstep( clothJoints.z, clothJoints.z - 0.45 * size, p.y );
  float h = 0.0;
  if ( drop > 0.0 ) {
    vec2 round_ = normalize( p.xz + vec2( 1e-4, 0.0 ) );
    h += drop * size * ( 0.022 * clothNoise( vec3( round_ * 4.6, q.y * 0.9 ) ) + 0.007 * clothNoise( vec3( round_ * 10.0, q.y * 1.7 + 5.0 ) ) );
  }
  // where the body bends it creases across, elsewhere it pulls in long soft diagonals
  float bends = clothBump( p.y, clothJoints.x, 0.1 * size ) + clothBump( p.y, clothJoints.y - 0.05 * size, 0.07 * size ) + clothBump( p.y, clothJoints.z + 0.04 * size, 0.09 * size ) + clothBump( p.y, clothJoints.w, 0.08 * size ) + 0.9 * clothBump( p.y, 0.13 * size, 0.07 * size );
  float lean = clothNoise( q * 2.3 ) - 0.5;
  float a = 1.0 - abs( 2.0 * clothNoise( vec3( q.x * 7.0 + q.y * 9.0 * lean, q.y * 21.0 + q.x * 6.0, q.z * 7.0 ) ) - 1.0 );
  float b = clothNoise( vec3( q.x * 6.0 + q.y * 5.0, q.y * 5.0 - q.x * 3.0, q.z * 6.0 + 9.0 ) );
  h += ( 1.0 - 0.8 * drop ) * size * clothFall.y * ( 0.0075 * a * a * min( 1.0, bends ) + 0.0095 * b );
  return h;
}
`;

/**
 * Folds and creases of clothes, worked out in the shader from where on the body a spot is (rest pose): the light
 * catches on them and the hollows are darker. Only near by; every garment shares one program.
 */
function foldCloth(m: THREE.MeshStandardMaterial, look: CharacterLook, key: 'top' | 'bottom', depth: number): void {
  const uniforms = {
    clothJoints: { value: new THREE.Vector4(...JOINTS[look.body]) },
    clothFall: { value: new THREE.Vector2(hangs(key, look), depth) },
  };
  m.onBeforeCompile = (sh) => {
    applyShaderPatches(sh);
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('void main() {', 'varying vec3 vCloth;\nvoid main() {').replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvCloth = position;');
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', `${FOLDS}\nvoid main() {`).replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
	float clothNear = 1.0 - smoothstep( 6.0, 13.0, vViewPosition.z );
	if ( clothNear > 0.0 ) {
		float ch = clothFolds( vCloth );
		vec2 cd = vec2( dFdx( ch ), dFdy( ch ) ) * clothNear;
		vec3 cx = dFdx( - vViewPosition ), cy = dFdy( - vViewPosition );
		vec3 r1 = cross( cy, normal ), r2 = cross( normal, cx );
		float cdet = dot( cx, r1 );
		normal = normalize( abs( cdet ) * normal - sign( cdet ) * ( cd.x * r1 + cd.y * r2 ) );
		float hollow = ch / ( clothJoints.y * ( 0.0125 * clothFall.y + 0.012 * clothFall.x ) );
		diffuseColor.rgb *= mix( 1.0, 0.7 + 0.36 * clamp( hollow, 0.0, 1.0 ), clothNear );
	}`,
    );
  };
  m.customProgramCacheKey = () => 'human-cloth-1';
}

function linear(hex: string): THREE.Color {
  return new THREE.Color(hex);
}

/** cache key of a material (everything that makes it differ) */
function keyOf(name: string, look: CharacterLook): string {
  switch (name) {
    case 'skin':
      return `skin|${look.skin}|${look.hair}|${look.body}|${beardOf(look)}|${scalpOf(look)}`;
    case 'eye':
      return `eye|${look.eyes ?? DEFAULT_EYES}`;
    case 'lashes':
      return `lashes|${look.hair}|${look.body}`;
    case 'top':
      return `top|${look.top}|${fabricOf('top', look)}|${look.body}|${hangs('top', look)}`;
    case 'bottom':
      return `bottom|${look.bottom}|${fabricOf('bottom', look)}|${look.body}|${hangs('bottom', look)}`;
    case 'shoes':
      return `shoes|${look.shoes}`;
    case 'sock':
      return `sock|${sockColor(look)}`;
    case 'sole':
      return 'sole';
    default:
      // hair cards: 'hair:<style>'
      if (name.startsWith('hair:')) return `${name}|${look.hair}`;
      return name;
  }
}

/** men's stubble / short beard by face shape (`CharacterLook.face`): clean-shaven, stubble, a short beard */
const BEARD = [0.2, 0.55, 0.14, 0.85, 0.3, 0.68];
function beardOf(look: CharacterLook): number {
  if (look.body !== 'man') return 0;
  const f = typeof look.face === 'number' && Number.isFinite(look.face) ? Math.round(look.face) : 0;
  return BEARD[Math.max(0, Math.min(BEARD.length - 1, f))];
}
/** how much of the hair colour the scalp under the hair takes (no hairline of bare skin between the strands) */
function scalpOf(look: CharacterLook): number {
  return look.hairStyle === 'bald' ? 0 : look.hairStyle === 'buzz' ? 0.9 : 0.85;
}
/** lip colour (multiplies the skin colour on the lips) */
const LIP_TINT: Record<CharacterLook['body'], [number, number, number]> = {
  woman: [0.97, 0.8, 0.86],
  girl: [0.98, 0.84, 0.88],
  man: [0.97, 0.9, 0.89],
  boy: [0.99, 0.91, 0.9],
};

function skinMaterial(look: CharacterLook): THREE.Material {
  const tx = humanTextures;
  const m = new THREE.MeshStandardMaterial({ color: look.skin, roughness: 0.52, metalness: 0 });
  m.name = 'human-skin';
  m.defines = { HUMAN_SKIN: '' };
  if (tx.skin && tx.skinMask) {
    m.map = tx.skin;
    m.userData.skinMask = tx.skinMask;
  }
  if (tx.pores) {
    tx.pores.repeat.set(26, 26);
    m.normalMap = tx.pores;
    m.normalScale.set(0.14, 0.14);
  }
  const child = look.body === 'girl' || look.body === 'boy';
  // brows a little darker than the hair (fair hair's brows are not as pale as the hair)
  const brow = new THREE.Color(look.hair).lerp(new THREE.Color('#1c1410'), 0.38);
  const uniforms = {
    browColor: { value: brow },
    browAmount: { value: child ? 0.8 : look.body === 'woman' ? 0.95 : 1.0 },
    beardAmount: { value: beardOf(look) },
    scalpAmount: { value: scalpOf(look) },
    hairColor: { value: new THREE.Color(look.hair) },
    lipTint: { value: new THREE.Vector3(...LIP_TINT[look.body]) },
    skinMask: { value: tx.skinMask },
  };
  m.onBeforeCompile = (sh) => {
    applyShaderPatches(sh);
    Object.assign(sh.uniforms, uniforms);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <lights_physical_pars_fragment>', SKIN_DIFFUSE)
      .replace(
        'void main() {',
        'uniform vec3 browColor;\nuniform float browAmount;\nuniform float beardAmount;\nuniform float scalpAmount;\nuniform vec3 hairColor;\nuniform vec3 lipTint;\n#ifdef USE_MAP\nuniform sampler2D skinMask;\n#endif\nvoid main() {',
      )
      .replace(
        '#include <map_fragment>',
        `float lipMask = 0.0;
#ifdef USE_MAP
	diffuseColor.rgb *= texture2D( map, vMapUv ).rgb * 2.0;
	vec4 skm = texture2D( skinMask, vMapUv );
	diffuseColor.rgb = mix( diffuseColor.rgb, hairColor * 0.6, skm.a * scalpAmount );
	diffuseColor.rgb = mix( diffuseColor.rgb, browColor, clamp( skm.r * browAmount, 0.0, 1.0 ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, browColor * 0.8, clamp( skm.g * beardAmount, 0.0, 1.0 ) );
	lipMask = skm.b;
	diffuseColor.rgb *= mix( vec3( 1.0 ), lipTint, lipMask );
#endif`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor, 0.36, lipMask );');
  };
  m.customProgramCacheKey = () => 'human-skin-3';
  return m;
}

/**
 * Eyes: the eyeball texture with the iris in the eye colour, a soft shadow under the upper lid and in the corners
 * (from the eyeball's rest-pose normal: the eyes do not turn) and a wet catchlight that follows the ambient light.
 */
function eyeMaterial(look: CharacterLook): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.07, metalness: 0, envMapIntensity: 1.2 });
  m.name = 'human-eye';
  const tex = humanTextures.eye;
  if (tex) m.map = tex;
  const iris = { value: linear(look.eyes ?? DEFAULT_EYES) };
  m.onBeforeCompile = (sh) => {
    applyShaderPatches(sh);
    sh.uniforms.irisColor = iris;
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec3 vEyeN;\nvoid main() {')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n\tvEyeN = objectNormal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform vec3 irisColor;\nvarying vec3 vEyeN;\nvoid main() {')
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
	vec4 eyeTex = texture2D( map, vMapUv );
	diffuseColor.rgb *= mix( eyeTex.rgb, irisColor * eyeTex.rgb * 3.6, eyeTex.a );
#endif`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
	{
		vec3 en = normalize( vEyeN );
		float lid = 1.0 - 0.5 * smoothstep( -0.05, 0.3, en.y ) - 0.25 * smoothstep( 0.3, 0.6, abs( en.x ) );
		reflectedLight.directDiffuse *= lid;
		reflectedLight.indirectDiffuse *= lid;
		float wet = pow( max( 0.0, dot( normal, normalize( vec3( -0.35, 0.45, 1.0 ) ) ) ), 160.0 );
		float amb = dot( irradiance, vec3( 0.3333 ) );
		reflectedLight.directSpecular += vec3( wet * clamp( amb * 0.6, 0.04, 0.75 ) * lid );
	}`,
      );
  };
  m.customProgramCacheKey = () => 'human-eye-3';
  return m;
}

/** eyelash length by body (the lash texture's R runs from the root to the tip) */
const LASH_LENGTH: Record<CharacterLook['body'], number> = { woman: 1.0, girl: 0.9, man: 0.6, boy: 0.68 };

/**
 * Alpha-tested cards drawn with alpha-to-coverage: the colour replaces what is behind (where the coverage lets it),
 * the stored alpha only grows. (Written as is, a strand's alpha < 1 left see-through pixels in an opaque frame: the
 * page's white showed through as a pale outline around the hair and the lashes.)
 */
function coverageBlending(m: THREE.Material): void {
  m.alphaToCoverage = true;
  m.blending = THREE.CustomBlending;
  m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.ZeroFactor;
  m.blendEquationAlpha = THREE.MaxEquation;
  m.blendSrcAlpha = THREE.OneFactor;
  m.blendDstAlpha = THREE.OneFactor;
}

/**
 * Hair cards: alpha-tested (alpha-to-coverage where the canvas is multisampled), the coverage kept up in the
 * smaller mip levels (distant hair does not thin out), lit from soft normals on both sides, and a strand highlight
 * (Kajiya-Kay: a sharp white lobe and a wider one in the hair's colour, the strands assumed to run down from the
 * crown) that follows the sun where it reaches the hair.
 */
function hairMaterial(look: CharacterLook, style: HairProxyName): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ color: look.hair, roughness: 0.62, metalness: 0, side: THREE.DoubleSide });
  m.name = 'human-hair';
  const tex = hairTextures[style];
  if (!tex) {
    m.visible = false;
    return m;
  }
  m.map = tex;
  m.alphaTest = 0.5;
  coverageBlending(m);
  m.onBeforeCompile = (sh) => {
    applyShaderPatches(sh);
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec3 vHairUp;\nvoid main() {')
      .replace(
        '#include <skinnormal_vertex>',
        `#include <skinnormal_vertex>
#ifdef USE_SKINNING
	vHairUp = normalMatrix * ( skinMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
#else
	vHairUp = normalMatrix * vec3( 0.0, 1.0, 0.0 );
#endif`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'varying vec3 vHairUp;\nvoid main() {')
      .replace(
        '#include <alphatest_fragment>',
        `#ifdef USE_MAP
	{
		vec2 tc = vMapUv * vec2( textureSize( map, 0 ) );
		vec2 ddx = dFdx( tc );
		vec2 ddy = dFdy( tc );
		float mip = 0.5 * log2( max( dot( ddx, ddx ), dot( ddy, ddy ) ) );
		diffuseColor.a *= 1.0 + max( 0.0, mip ) * 0.22;
	}
#endif
#include <alphatest_fragment>`,
      )
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''))
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
	// (the cards' normals are not flipped on their back sides: the plain specular would turn into a white Fresnel
	// rim there; the strand highlight below stands in for it)
	reflectedLight.directSpecular *= 0.12;
	reflectedLight.indirectSpecular *= 0.2;
#if NUM_DIR_LIGHTS > 0
	{
		vec3 U = normalize( vHairUp );
		vec3 T = U - normal * dot( U, normal );
		float tl = length( T );
		T = tl > 1e-3 ? T / tl : U;
		vec3 Lh = directionalLights[ 0 ].direction;
		vec3 Hh = normalize( Lh + normalize( vViewPosition ) );
		float d1 = dot( normalize( T + normal * 0.12 ), Hh );
		float d2 = dot( normalize( T - normal * 0.1 ), Hh );
		float s1 = pow( sqrt( max( 0.0, 1.0 - d1 * d1 ) ), 110.0 );
		float s2 = pow( sqrt( max( 0.0, 1.0 - d2 * d2 ) ), 24.0 );
		vec3 sunC = directionalLights[ 0 ].color;
		float albedo = max( dot( diffuseColor.rgb, vec3( 0.3333 ) ), 0.02 );
		float lit = clamp( dot( reflectedLight.directDiffuse, vec3( 0.3333 ) ) * 3.1416 / albedo / max( dot( sunC, vec3( 0.3333 ) ), 1e-3 ), 0.0, 1.0 );
		reflectedLight.directSpecular += sunC * lit * ( 0.07 * s1 + 0.12 * s2 * diffuseColor.rgb / albedo * 0.5 );
	}
#endif`,
      );
  };
  m.customProgramCacheKey = () => 'human-hair-3';
  return m;
}

function create(name: string, look: CharacterLook): THREE.Material {
  const tx = humanTextures;
  if (name.startsWith('hair:')) return hairMaterial(look, name.slice(5) as HairProxyName);
  switch (name) {
    case 'skin':
      return skinMaterial(look);
    case 'eye':
      return eyeMaterial(look);
    case 'lashes': {
      const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(look.hair).lerp(new THREE.Color('#120d0a'), 0.72), roughness: 0.7, side: THREE.DoubleSide });
      m.name = 'human-lashes';
      if (tx.lashes) {
        m.map = tx.lashes;
        m.alphaTest = 0.35;
        coverageBlending(m);
        const len = { value: LASH_LENGTH[look.body] };
        m.onBeforeCompile = (sh) => {
          applyShaderPatches(sh);
          sh.uniforms.lashLength = len;
          sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform float lashLength;\nvoid main() {').replace(
            '#include <map_fragment>',
            `#ifdef USE_MAP
	vec4 lashTex = texture2D( map, vMapUv );
	diffuseColor.a *= lashTex.a * ( 1.0 - smoothstep( lashLength - 0.1, lashLength, lashTex.r ) );
	diffuseColor.rgb *= 0.6 + 0.5 * lashTex.r;
#endif`,
          );
        };
        m.customProgramCacheKey = () => 'human-lashes-3';
      } else m.visible = false;
      return m;
    }
    case 'top':
    case 'bottom': {
      const fabric = fabricOf(name, look);
      const m = new THREE.MeshStandardMaterial({
        color: name === 'top' ? look.top : look.bottom,
        roughness: fabric === 'denim' ? 0.88 : 0.92,
        metalness: 0,
        side: THREE.DoubleSide,
      });
      m.name = `human-${name}`;
      const nm = tx[fabric];
      if (nm) {
        nm.repeat.set(FABRIC_REPEAT[fabric], FABRIC_REPEAT[fabric]);
        m.normalMap = nm;
        m.normalScale.set(0.55, 0.55);
      }
      if (fabric === 'fleece' || fabric === 'knit') {
        // a soft sheen at grazing angles, like fibres catching the light
        m.roughness = 0.95;
      }
      foldCloth(m, look, name, fabric === 'denim' ? 1.15 : fabric === 'fleece' ? 1.35 : 0.9);
      return m;
    }
    case 'shoes': {
      const m = new THREE.MeshStandardMaterial({ color: look.shoes, roughness: 0.6, metalness: 0 });
      m.name = 'human-shoes';
      return m;
    }
    case 'sock': {
      const m = new THREE.MeshStandardMaterial({ color: sockColor(look), roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
      if (tx.knit) m.normalMap = tx.knit;
      m.name = 'human-sock';
      return m;
    }
    case 'sole': {
      const m = new THREE.MeshStandardMaterial({ color: SOLE, roughness: 0.75, metalness: 0 });
      m.name = 'human-sole';
      return m;
    }
  }
  return new THREE.MeshStandardMaterial({ color: '#ff00ff' });
}

/** The materials for a merged character geometry's material keys (`HumanBuild.mats`), in order. */
export function acquireHumanMaterials(look: CharacterLook, names: string[]): THREE.Material[] {
  let proc: THREE.MeshStandardMaterial[] | null = null;
  const out = names.map((name) => {
    if (name.startsWith('proc-')) {
      proc ??= acquireMaterials(look);
      return proc[SLOTS.indexOf(name.slice(5) as Slot)];
    }
    const key = keyOf(name, look);
    let e = cache.get(key);
    if (!e) {
      e = { mat: create(name, look), refs: 0 };
      cache.set(key, e);
    }
    e.refs++;
    return e.mat;
  });
  return out;
}

export function releaseHumanMaterials(look: CharacterLook, names: string[]): void {
  let proc = false;
  for (const name of names) {
    if (name.startsWith('proc-')) {
      proc = true;
      continue;
    }
    const key = keyOf(name, look);
    const e = cache.get(key);
    if (!e) continue;
    if (--e.refs <= 0) {
      e.mat.dispose();
      cache.delete(key);
    }
  }
  if (proc) releaseMaterials(look);
}
