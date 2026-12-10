import * as THREE from 'three';

/**
 * The scene's image-based light, built without PMREMGenerator.
 *
 * three's PMREMGenerator filters a cube map with 256 GGX samples per texel: about a second of GPU work
 * on a software renderer (SwiftShader) and a visible hitch on weak GPUs every time the time of day
 * changed. The procedural sky is smooth, so its pre-filtered levels can be written directly:
 *  - the elevation gradient (zenith / horizon / ground) depends only on the direction's height: it is
 *    convolved with each level's GGX lobe on the CPU into a small lookup table (a few thousand samples),
 *  - the sun / moon glow is a sum of cosine lobes: convolving a lobe with the GGX lobe of a level widens
 *    it, which is done analytically (exponents add as variances, energy kept),
 *  - photographed skies (HDRIs, when loaded) are pre-filtered once each (see HdriEnvironment) and only
 *    blended, turned towards the sun and normalised here.
 * Every level is one cheap draw per cube face (~0.5 M texels in all, no loops), so the light follows a
 * running clock smoothly. The target has the same size and mip chain as a PMREM (`isPMREMTexture`), so
 * the materials' programs do not change when it replaces one.
 */

/** face size and mip levels of three's PMREM (WebGLPrograms bakes ENVMAP_MAX_LOD into the programs) */
export const ENV_SIZE = 256;
const LOD_MIN = 3;
export const ENV_MAX_LOD = Math.log2(ENV_SIZE) - LOD_MIN;
/** entries of the elevation lookup table (direction y from -1 to 1) */
const LUT_W = 128;
/** GGX samples per table entry */
const LUT_SAMPLES = 96;

/** Roughness a mip level is filtered for (same mapping as three's PMREMGenerator). */
export function lodToRoughness(lod: number, maxLod = ENV_MAX_LOD): number {
  return maxLod > 0 ? 1 - Math.sqrt(1 - lod / maxLod) : 0;
}

export interface SkyGradient {
  zenith: THREE.Color;
  horizon: THREE.Color;
  ground: THREE.Color;
}

/** Radiance of the gradient dome in a direction of height `y` (-1…1), the same shape as before. */
export function gradientAt(g: SkyGradient, y: number, out: [number, number, number]): [number, number, number] {
  if (y > 0) {
    const t = Math.pow(y, 0.55);
    out[0] = g.horizon.r + (g.zenith.r - g.horizon.r) * t;
    out[1] = g.horizon.g + (g.zenith.g - g.horizon.g) * t;
    out[2] = g.horizon.b + (g.zenith.b - g.horizon.b) * t;
  } else {
    const t = Math.pow(-y, 0.35);
    out[0] = g.horizon.r * 0.75 + (g.ground.r - g.horizon.r * 0.75) * t;
    out[1] = g.horizon.g * 0.75 + (g.ground.g - g.horizon.g * 0.75) * t;
    out[2] = g.horizon.b * 0.75 + (g.ground.b - g.horizon.b * 0.75) * t;
  }
  return out;
}

// GGX (V = N) sample directions in the lobe's frame: [sinθ·cosφ, cosθ, sinθ·sinφ, weight], per level
const lobes: Float32Array[] = [];
function lobe(lod: number): Float32Array {
  let l = lobes[lod];
  if (l) return l;
  const r = lodToRoughness(lod);
  const a2 = Math.pow(r * r, 2);
  l = new Float32Array(LUT_SAMPLES * 4);
  for (let i = 0; i < LUT_SAMPLES; i++) {
    // Hammersley point, the same VNDF mapping as PMREMGenerator's GGX pass
    const u = (i + 0.5) / LUT_SAMPLES;
    let bits = i;
    let v = 0;
    let f = 0.5;
    while (bits) {
      if (bits & 1) v += f;
      bits >>= 1;
      f *= 0.5;
    }
    const invQ = 1 / (1 - u + a2 * u);
    const nl = r < 0.001 ? 1 : (1 - u - a2 * u) * invQ;
    const st = r < 0.001 ? 0 : 2 * Math.sqrt(a2) * Math.sqrt(u * (1 - u)) * invQ;
    const phi = 2 * Math.PI * v;
    l.set([st * Math.cos(phi), nl, st * Math.sin(phi), Math.max(0, nl)], i * 4);
  }
  lobes[lod] = l;
  return l;
}

/**
 * The elevation table: row `lod` holds the gradient convolved with that level's GGX lobe, for direction
 * heights -1…1. Pure (exported for tests).
 */
export function gradientTable(g: SkyGradient, out = new Float32Array(LUT_W * (ENV_MAX_LOD + 1) * 4)): Float32Array {
  const c: [number, number, number] = [0, 0, 0];
  for (let lod = 0; lod <= ENV_MAX_LOD; lod++) {
    const L = lobe(lod);
    for (let x = 0; x < LUT_W; x++) {
      const ny = (x / (LUT_W - 1)) * 2 - 1;
      const nh = Math.sqrt(Math.max(0, 1 - ny * ny));
      // frame: N = (nh, ny, 0), T = (-ny, nh, 0) in the vertical plane, B = (0, 0, 1)
      let r = 0;
      let gg = 0;
      let b = 0;
      let w = 0;
      for (let i = 0; i < LUT_SAMPLES; i++) {
        const k = i * 4;
        const wt = L[k + 3];
        if (wt <= 0) continue;
        // only the height of the sample direction matters
        const y = L[k + 1] * ny + L[k] * nh;
        gradientAt(g, Math.max(-1, Math.min(1, y)), c);
        r += c[0] * wt;
        gg += c[1] * wt;
        b += c[2] * wt;
        w += wt;
      }
      const o = (lod * LUT_W + x) * 4;
      out[o] = r / w;
      out[o + 1] = gg / w;
      out[o + 2] = b / w;
      out[o + 3] = 1;
    }
  }
  return out;
}

/**
 * Exponent of a cosine lobe `pow(cos, n)` after convolution with the GGX lobe of roughness `r`, and the
 * factor that keeps its energy (∫ pow(cos, n) dΩ ≈ 2π / (n + 1)). Pure (exported for tests).
 */
export function widenLobe(n: number, r: number): [number, number] {
  if (r < 0.001) return [n, 1];
  const a2 = Math.pow(r * r, 2);
  // the GGX lobe around the reflected direction (V = N) as a cosine power: ~ (1/α² - 1) / 2, at least 1
  const nr = Math.max(1, (1 / a2 - 1) / 2);
  const nn = 1 / (1 / n + 1 / nr);
  return [nn, (nn + 1) / (n + 1)];
}

export interface PhotoLayer {
  /** pre-filtered photo (same size / mips as this environment) */
  texture: THREE.Texture;
  /** turn around the vertical axis so that the photo's bright side faces the sun, radians */
  turn: number;
  /** colour multiplier (normalisation × blend weight) */
  scale: THREE.Vector3;
  /** blend weight (the share of the procedural ground below the horizon) */
  weight: number;
  /** how much of the lower hemisphere the procedural ground replaces */
  groundMix: number;
}

export interface SkyParams {
  gradient: SkyGradient;
  /** unit vector towards the sun (or the moon at night) */
  sunDir: THREE.Vector3;
  /** strength of the glow around it */
  glow: number;
  /** photographed skies replacing the gradient (weights in their scales; up to three) */
  photos?: PhotoLayer[];
}

const GLOW_N1 = 90;
const GLOW_N2 = 6;

export class SkyEnvironment {
  readonly target: THREE.WebGLCubeRenderTarget;
  private lutData = new Float32Array(LUT_W * (ENV_MAX_LOD + 1) * 4);
  /** (half floats: linear filtering of 32-bit float textures is an extension many phones lack) */
  private lutHalf = new Uint16Array(LUT_W * (ENV_MAX_LOD + 1) * 4);
  private lut: THREE.DataTexture;
  private material: THREE.ShaderMaterial;
  private box: THREE.Mesh;
  private cam: THREE.CubeCamera;
  private blank: THREE.CubeTexture;

  constructor(private renderer: THREE.WebGLRenderer) {
    const t = new THREE.WebGLCubeRenderTarget(ENV_SIZE, {
      minFilter: THREE.LinearMipmapLinearFilter,
      generateMipmaps: false,
      type: THREE.HalfFloatType,
      colorSpace: THREE.LinearSRGBColorSpace,
      depthBuffer: false,
    });
    for (let lod = 0; lod <= ENV_MAX_LOD; lod++) t.texture.mipmaps.push({ width: ENV_SIZE >> lod, height: ENV_SIZE >> lod } as never);
    t.texture.name = 'PMREM';
    (t.texture as THREE.Texture & { isPMREMTexture: boolean }).isPMREMTexture = true;
    this.target = t;
    this.lut = new THREE.DataTexture(this.lutHalf, LUT_W, ENV_MAX_LOD + 1, THREE.RGBAFormat, THREE.HalfFloatType);
    this.lut.minFilter = this.lut.magFilter = THREE.LinearFilter;
    this.lut.wrapS = this.lut.wrapT = THREE.ClampToEdgeWrapping;
    this.lut.needsUpdate = true;
    this.blank = new THREE.CubeTexture();
    const photoUniforms = () => ({ value: this.blank as THREE.Texture });
    this.material = new THREE.ShaderMaterial({
      name: 'SkyEnvironment',
      uniforms: {
        lut: { value: this.lut },
        lutRow: { value: 0 },
        sunDir: { value: new THREE.Vector3(0, 1, 0) },
        glow1: { value: new THREE.Vector2() },
        glow2: { value: new THREE.Vector2() },
        lod: { value: 0 },
        photo0: photoUniforms(),
        photo1: photoUniforms(),
        photo2: photoUniforms(),
        photoTurn: { value: new THREE.Vector3() },
        photoScale0: { value: new THREE.Vector3() },
        photoScale1: { value: new THREE.Vector3() },
        photoScale2: { value: new THREE.Vector3() },
        photoGround: { value: new THREE.Vector3() },
        photoWeight: { value: new THREE.Vector3() },
      },
      defines: { PHOTOS: 0 },
      vertexShader: THREE.ShaderChunk.cube_vert,
      fragmentShader: /* glsl */ `
        varying vec3 vWorldDirection;
        uniform sampler2D lut;
        uniform float lutRow;
        uniform vec3 sunDir;
        uniform vec2 glow1;
        uniform vec2 glow2;
        uniform float lod;
        #if PHOTOS > 0
          uniform samplerCube photo0;
          uniform samplerCube photo1;
          uniform samplerCube photo2;
          uniform vec3 photoTurn;
          uniform vec3 photoScale0;
          uniform vec3 photoScale1;
          uniform vec3 photoScale2;
          uniform vec3 photoGround;
          uniform vec3 photoWeight;
          vec3 turned( vec3 d, float a ) {
            float c = cos( a ), s = sin( a );
            return vec3( c * d.x - s * d.z, d.y, s * d.x + c * d.z );
          }
        #endif
        void main() {
          vec3 d = normalize( vWorldDirection );
          vec3 grad = texture2D( lut, vec2( ( d.y * 0.5 + 0.5 ) * ${(LUT_W - 1) / LUT_W} + ${0.5 / LUT_W}, lutRow ) ).rgb;
          vec3 c = grad;
          #if PHOTOS > 0
            // below the horizon the procedural ground replaces part of the photos (they lack a ground)
            float lower = 1.0 - smoothstep( -0.06 - 0.25 * lod, 0.01, d.y );
            vec3 p = vec3( 0.0 );
            if ( photoScale0.x + photoScale0.y + photoScale0.z > 0.0 ) p += mix( textureLod( photo0, turned( d, photoTurn.x ), lod ).rgb * photoScale0, grad * photoWeight.x, photoGround.x * lower );
            if ( photoScale1.x + photoScale1.y + photoScale1.z > 0.0 ) p += mix( textureLod( photo1, turned( d, photoTurn.y ), lod ).rgb * photoScale1, grad * photoWeight.y, photoGround.y * lower );
            if ( photoScale2.x + photoScale2.y + photoScale2.z > 0.0 ) p += mix( textureLod( photo2, turned( d, photoTurn.z ), lod ).rgb * photoScale2, grad * photoWeight.z, photoGround.z * lower );
            c = p;
          #endif
          // the sun's (moon's) glow, widened for this level's roughness; none from below the horizon
          float s = max( dot( d, sunDir ), 0.0 );
          float above = smoothstep( -0.05 - 0.3 * lod / ${ENV_MAX_LOD}.0, 0.02, d.y );
          c += vec3( 1.0, 0.9, 0.74 ) * ( pow( s, glow1.x ) * glow1.y + pow( s, glow2.x ) * glow2.y ) * above;
          gl_FragColor = vec4( max( c, vec3( 0.0 ) ), 1.0 );
        }`,
      side: THREE.BackSide,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    this.box = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 5), this.material);
    this.cam = new THREE.CubeCamera(1, 10, this.target);
  }

  get texture(): THREE.Texture {
    return this.target.texture;
  }

  /** Fill every level for these sky parameters (cheap: see the class comment). */
  update(p: SkyParams): void {
    gradientTable(p.gradient, this.lutData);
    for (let i = 0; i < this.lutData.length; i++) this.lutHalf[i] = THREE.DataUtils.toHalfFloat(this.lutData[i]);
    this.lut.needsUpdate = true;
    const u = this.material.uniforms;
    (u.sunDir.value as THREE.Vector3).copy(p.sunDir);
    const photos = p.photos ?? [];
    const n = Math.min(3, photos.length);
    if (this.material.defines.PHOTOS !== n) {
      this.material.defines.PHOTOS = n;
      this.material.needsUpdate = true;
    }
    for (let i = 0; i < 3; i++) {
      const ph = photos[i];
      u[`photo${i}`].value = ph?.texture ?? this.blank;
      (u[`photoScale${i}`].value as THREE.Vector3).copy(ph?.scale ?? new THREE.Vector3());
      (u.photoTurn.value as THREE.Vector3).setComponent(i, ph?.turn ?? 0);
      (u.photoGround.value as THREE.Vector3).setComponent(i, ph?.groundMix ?? 0);
      (u.photoWeight.value as THREE.Vector3).setComponent(i, ph?.weight ?? 0);
    }
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevXr = r.xr.enabled;
    r.xr.enabled = false;
    for (let lod = 0; lod <= ENV_MAX_LOD; lod++) {
      const rough = lodToRoughness(lod);
      const [n1, k1] = widenLobe(GLOW_N1, rough);
      const [n2, k2] = widenLobe(GLOW_N2, rough);
      (u.glow1.value as THREE.Vector2).set(n1, 5 * k1 * p.glow);
      (u.glow2.value as THREE.Vector2).set(n2, 0.3 * k2 * p.glow);
      u.lod.value = lod;
      u.lutRow.value = (lod + 0.5) / (ENV_MAX_LOD + 1);
      this.renderLevel(lod);
    }
    r.xr.enabled = prevXr;
    r.setRenderTarget(prevTarget);
  }

  private renderLevel(lod: number): void {
    const t = this.target;
    const size = ENV_SIZE >> lod;
    this.cam.activeMipmapLevel = lod;
    // (WebGLRenderer uses the target viewport without scaling it to the active mip)
    t.viewport.set(0, 0, size, size);
    this.cam.update(this.renderer, this.box as unknown as THREE.Object3D);
    t.viewport.set(0, 0, t.width, t.height);
  }

  dispose(): void {
    this.target.dispose();
    this.lut.dispose();
    this.material.dispose();
    this.box.geometry.dispose();
  }
}
