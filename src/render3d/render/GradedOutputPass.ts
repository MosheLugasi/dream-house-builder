import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

/** Look of the final image, applied in the same pass as tone mapping (no extra full-screen pass). */
export interface Grade {
  /** 0 = none … 1 = full smoothstep S-curve on the display values */
  contrast: number;
  /** 1 = unchanged */
  saturation: number;
  /** darkening of the corners, 0…1 */
  vignette: number;
  /** linear white-balance multiplier applied before tone mapping */
  white: THREE.Color;
}

const TONE_DEFINES: [THREE.ToneMapping, string][] = [
  [THREE.LinearToneMapping, 'LINEAR_TONE_MAPPING'],
  [THREE.ReinhardToneMapping, 'REINHARD_TONE_MAPPING'],
  [THREE.CineonToneMapping, 'CINEON_TONE_MAPPING'],
  [THREE.ACESFilmicToneMapping, 'ACES_FILMIC_TONE_MAPPING'],
  [THREE.AgXToneMapping, 'AGX_TONE_MAPPING'],
  [THREE.NeutralToneMapping, 'NEUTRAL_TONE_MAPPING'],
];

/**
 * Drop-in replacement for three's OutputPass (tone mapping + sRGB) with a small colour grade:
 * white balance, saturation, a gentle S-curve, a vignette and dithering against banding in skies.
 *
 * `fxaa`: antialiasing in the same pass (FXAA), for the cheaper automatic quality steps of weak GPUs
 * instead of SMAA's three full-screen passes. What it reads is clamped to a sane range (NaN → 0 on GPUs,
 * as the sanitize pass would) so that the chain can run without that pass too.
 */
export class GradedOutputPass extends Pass {
  readonly grade: Grade = { contrast: 0, saturation: 1, vignette: 0, white: new THREE.Color(1, 1, 1) };
  private material: THREE.RawShaderMaterial;
  private quad: FullScreenQuad;
  private toneMapping: THREE.ToneMapping | null = null;
  private colorSpace: string | null = null;
  private uniforms = {
    tDiffuse: { value: null as THREE.Texture | null },
    toneMappingExposure: { value: 1 },
    uGrade: { value: new THREE.Vector4(0, 1, 0, 0) },
    uWhite: { value: new THREE.Vector3(1, 1, 1) },
    uAspect: { value: 1 },
    uTexel: { value: new THREE.Vector2(1, 1) },
    uFxaa: { value: 0 },
  };
  /** antialiasing in this pass (a uniform: switching it never recompiles) */
  fxaa = false;

  constructor() {
    super();
    this.material = new THREE.RawShaderMaterial({
      name: 'GradedOutput',
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        precision highp float;
        uniform mat4 modelViewMatrix;
        uniform mat4 projectionMatrix;
        attribute vec3 position;
        attribute vec2 uv;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
        }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D tDiffuse;
        uniform vec4 uGrade; // contrast, saturation, vignette, -
        uniform vec3 uWhite;
        uniform float uAspect;
        uniform vec2 uTexel;
        uniform float uFxaa;
        #include <tonemapping_pars_fragment>
        #include <colorspace_pars_fragment>
        varying vec2 vUv;
        // white balance and tone mapping of one sample (clamped: NaN, negative or absurd radiance never
        // reaches the screen, with or without the sanitize pass before)
        vec3 look( vec3 c ) {
          c = clamp( c, 0.0, 64.0 ) * uWhite;
          #ifdef LINEAR_TONE_MAPPING
            c = LinearToneMapping( c );
          #elif defined( REINHARD_TONE_MAPPING )
            c = ReinhardToneMapping( c );
          #elif defined( CINEON_TONE_MAPPING )
            c = CineonToneMapping( c );
          #elif defined( ACES_FILMIC_TONE_MAPPING )
            c = ACESFilmicToneMapping( c );
          #elif defined( AGX_TONE_MAPPING )
            c = AgXToneMapping( c );
          #elif defined( NEUTRAL_TONE_MAPPING )
            c = NeutralToneMapping( c );
          #endif
          return c;
        }
        // a cheap perceptual luma straight from radiance (the edge search needs no tone mapping)
        float lumHdr( vec3 c ) {
          float y = dot( clamp( c, 0.0, 64.0 ) * uWhite, vec3( 0.299, 0.587, 0.114 ) ) * toneMappingExposure;
          return sqrt( y / ( 1.0 + y ) );
        }
        // FXAA (console variant): edges found on the luma of the four diagonal neighbours, blended along
        // the edge with four more samples; flat areas keep the centre sample
        vec3 fxaa( vec3 m, vec3 hdr ) {
          float lNW = lumHdr( texture2D( tDiffuse, vUv + vec2( -1.0, -1.0 ) * uTexel ).rgb );
          float lNE = lumHdr( texture2D( tDiffuse, vUv + vec2( 1.0, -1.0 ) * uTexel ).rgb );
          float lSW = lumHdr( texture2D( tDiffuse, vUv + vec2( -1.0, 1.0 ) * uTexel ).rgb );
          float lSE = lumHdr( texture2D( tDiffuse, vUv + vec2( 1.0, 1.0 ) * uTexel ).rgb );
          float lM = lumHdr( hdr );
          float lMin = min( lM, min( min( lNW, lNE ), min( lSW, lSE ) ) );
          float lMax = max( lM, max( max( lNW, lNE ), max( lSW, lSE ) ) );
          if ( lMax - lMin < max( 0.0312, lMax * 0.125 ) ) return m;
          vec2 dir = vec2( -( ( lNW + lNE ) - ( lSW + lSE ) ), ( lNW + lSW ) - ( lNE + lSE ) );
          float reduce = max( ( lNW + lNE + lSW + lSE ) * ( 0.25 / 8.0 ), 1.0 / 128.0 );
          float rcp = 1.0 / ( min( abs( dir.x ), abs( dir.y ) ) + reduce );
          dir = clamp( dir * rcp, vec2( -8.0 ), vec2( 8.0 ) ) * uTexel;
          vec3 a0 = texture2D( tDiffuse, vUv - dir * ( 1.0 / 6.0 ) ).rgb;
          vec3 a1 = texture2D( tDiffuse, vUv + dir * ( 1.0 / 6.0 ) ).rgb;
          vec3 b0 = texture2D( tDiffuse, vUv - dir * 0.5 ).rgb;
          vec3 b1 = texture2D( tDiffuse, vUv + dir * 0.5 ).rgb;
          vec3 a = 0.5 * ( look( a0 ) + look( a1 ) );
          vec3 b = a * 0.5 + 0.25 * ( look( b0 ) + look( b1 ) );
          // (the wide blend crossed another edge: keep the narrow one)
          float lB = lumHdr( 0.25 * ( a0 + a1 + b0 + b1 ) );
          return lB < lMin || lB > lMax ? a : b;
        }
        void main() {
          vec4 c = texture2D( tDiffuse, vUv );
          vec3 hdr = c.rgb;
          c.rgb = look( hdr );
          if ( uFxaa > 0.5 ) c.rgb = fxaa( c.rgb, hdr );
          float luma = dot( c.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
          c.rgb = max( mix( vec3( luma ), c.rgb, uGrade.y ), 0.0 );
          #ifdef SRGB_TRANSFER
            c = sRGBTransferOETF( c );
          #endif
          // S-curve on display values: deeper shadows, brighter highlights, same mid grey
          vec3 s = clamp( c.rgb, 0.0, 1.0 );
          c.rgb = mix( s, s * s * ( 3.0 - 2.0 * s ), uGrade.x );
          vec2 v = ( vUv - 0.5 ) * vec2( uAspect, 1.0 ) / sqrt( uAspect * uAspect * 0.25 + 0.25 );
          c.rgb *= 1.0 - uGrade.z * smoothstep( 0.45, 1.05, length( v ) );
          // triangular dither, +-1/255: no banding in the sky and in soft shadows
          vec2 q = gl_FragCoord.xy;
          float n = fract( sin( dot( q, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) + fract( sin( dot( q, vec2( 39.3468, 11.1353 ) ) ) * 24634.6345 ) - 1.0;
          c.rgb += n / 255.0;
          gl_FragColor = c;
        }`,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  setSize(width: number, height: number): void {
    this.uniforms.uAspect.value = width / Math.max(1, height);
    this.uniforms.uTexel.value.set(1 / Math.max(1, width), 1 / Math.max(1, height));
  }

  /** the shader material (compiled ahead by the pipeline) */
  get shader(): THREE.Material {
    return this.material;
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const u = this.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.toneMappingExposure.value = renderer.toneMappingExposure;
    const g = this.grade;
    u.uGrade.value.set(g.contrast, g.saturation, g.vignette, 0);
    u.uWhite.value.set(g.white.r, g.white.g, g.white.b);
    u.uFxaa.value = this.fxaa ? 1 : 0;
    if (this.toneMapping !== renderer.toneMapping || this.colorSpace !== renderer.outputColorSpace) {
      this.toneMapping = renderer.toneMapping;
      this.colorSpace = renderer.outputColorSpace;
      const defines: Record<string, string> = {};
      if (THREE.ColorManagement.getTransfer(this.colorSpace) === THREE.SRGBTransfer) defines.SRGB_TRANSFER = '';
      const tone = TONE_DEFINES.find(([t]) => t === this.toneMapping);
      if (tone) defines[tone[1]] = '';
      this.material.defines = defines;
      this.material.needsUpdate = true;
    }
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (!this.renderToScreen && this.clear) renderer.clear();
    this.quad.render(renderer);
  }

  dispose(): void {
    this.material.dispose();
    this.quad.dispose();
  }
}
