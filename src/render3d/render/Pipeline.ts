import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { N8AOPass } from 'n8ao';
import { AccumulatePass } from './AccumulatePass';
import { GradedOutputPass } from './GradedOutputPass';
import { SanitizePass } from './SanitizePass';
import type { RenderPreset } from './presets';

/** Which passes of the chain run (automatic quality steps; see QualityStep). */
export interface PassSwitches {
  /** ambient occlusion (off: the scene is drawn by a plain render pass) */
  ao: boolean;
  bloom: boolean;
  /** the NaN / firefly guard (off: bloom and the output clamp what they read) */
  sanitize: boolean;
  /** antialiasing: SMAA (three full-screen passes) or FXAA inside the graded output (none extra) */
  aa: 'smaa' | 'fxaa';
}

export const ALL_PASSES: PassSwitches = { ao: true, bloom: true, sanitize: true, aa: 'smaa' };

/** Halton low-discrepancy sequence: well spread sub-pixel offsets. */
function halton(i: number, base: number): number {
  let f = 1;
  let r = 0;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}
const JITTER: [number, number][] = Array.from({ length: 32 }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5]);

/**
 * UnrealBloomPass passes a pixel's whole colour once it crosses the threshold (a 0.01 wide step). A
 * small bright source – a far street lamp, a bulb, a sparkle – lands on the half-resolution bright pass
 * with a weight that depends on where it falls between pixels, so it crossed the step on some frames and
 * not on others: lamps' halos pulsed and blinked while walking. Here the bright pass averages the four
 * pixels with Karis weights (as in Call of Duty's bloom: tiny very bright features cannot dominate) and a
 * soft knee lets only the brightness above the threshold through, eased in over `smoothWidth` (as in
 * Unreal / Unity), which is continuous.
 */
function softKnee(bloom: UnrealBloomPass): void {
  const m = bloom.materialHighPassFilter;
  m.fragmentShader = /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float luminosityThreshold;
    uniform float smoothWidth;
    varying vec2 vUv;
    float karis( vec3 c ) { return 1.0 / ( 1.0 + max( c.r, max( c.g, c.b ) ) ); }
    vec3 clean( vec3 c ) { return any( isnan( c ) ) || any( isinf( c ) ) ? vec3( 0.0 ) : clamp( c, 0.0, 64.0 ); }
    void main() {
      // the four full-resolution pixels under this half-resolution one, averaged with Karis weights
      // (1 / (1 + brightness)): a lone hot pixel or a one-pixel bright sliver counts about as much as an
      // ordinary bright pixel instead of its full radiance, so it cannot blink a whole halo on and off
      vec2 t = 0.5 / vec2( textureSize( tDiffuse, 0 ) );
      // (clamped as the sanitize pass does: the cheaper steps run without it)
      vec3 a = clean( texture2D( tDiffuse, vUv + vec2( -t.x, -t.y ) ).rgb );
      vec3 b = clean( texture2D( tDiffuse, vUv + vec2( t.x, -t.y ) ).rgb );
      vec3 c = clean( texture2D( tDiffuse, vUv + vec2( -t.x, t.y ) ).rgb );
      vec3 d = clean( texture2D( tDiffuse, vUv + vec2( t.x, t.y ) ).rgb );
      float wa = karis( a ), wb = karis( b ), wc = karis( c ), wd = karis( d );
      vec4 texel = vec4( ( a * wa + b * wb + c * wc + d * wd ) / ( wa + wb + wc + wd ), 1.0 );
      float v = max( texel.r, max( texel.g, texel.b ) );
      float knee = max( smoothWidth, 1e-4 );
      float soft = clamp( v - luminosityThreshold + knee, 0.0, 2.0 * knee );
      soft = soft * soft / ( 4.0 * knee );
      float k = max( soft, v - luminosityThreshold ) / max( v, 1e-4 );
      gl_FragColor = vec4( texel.rgb * k, 1.0 );
    }`;
  m.needsUpdate = true;
}

/** knee of the bloom threshold, as a fraction of the threshold */
export const BLOOM_KNEE = 0.5;

/**
 * The post-processing chain of the 3D view:
 *   N8AO (renders the scene + ambient occlusion) → sanitize (NaN / firefly guard) → bloom → graded output (tone mapping, colour grade, sRGB)
 *   → SMAA → [ultra] accumulation of jittered frames while the camera stands still.
 * Without `preset.post` the scene is rendered straight to the canvas.
 *
 * Cost at 1920×1080 (all passes, high): 24 full-screen passes, 18 Mpx written per frame – AO about 45 %
 * of it, SMAA 23 %, bloom 15 %, sanitize 10 %. The automatic quality steps weak GPUs sit on switch parts
 * off (`setPasses`): FXAA inside the graded output instead of SMAA, no sanitize pass (bloom and the
 * output clamp their input), and at the lowest high steps no AO (a plain render pass draws the scene).
 */
export class RenderPipeline {
  composer: EffectComposer | null = null;
  ao: N8AOPass | null = null;
  bloom: UnrealBloomPass | null = null;
  output: GradedOutputPass | null = null;
  private smaa: SMAAPass | null = null;
  private sanitize: SanitizePass | null = null;
  /** draws the scene when the AO pass is off */
  private plain: RenderPass | null = null;
  private switches: PassSwitches = ALL_PASSES;
  private acc: AccumulatePass | null = null;
  /** frames the camera has not moved (and nothing asked for a fresh image) */
  private still = 0;
  /** cap of the running average (may be lowered while things move around, e.g. in walk mode) */
  maxAccumulate = 0;
  private lastView = new THREE.Matrix4();
  private lastProj = new THREE.Matrix4();
  private width = 1;
  private height = 1;
  private pixelRatio = 1;
  /** passes of the last frame (for diagnostics) */
  passes = 0;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
  ) {}

  configure(preset: RenderPreset, width: number, height: number, pixelRatio: number): void {
    this.dispose();
    // (never 1 px: half-resolution AO would get zero-sized targets before the first resize)
    width = Math.max(2, width);
    height = Math.max(2, height);
    this.width = width;
    this.height = height;
    this.pixelRatio = pixelRatio;
    this.maxAccumulate = preset.accumulate;
    if (!preset.post) return;
    try {
      const composer = new EffectComposer(this.renderer);
      const ao = new N8AOPass(this.scene, this.camera, width, height);
      ao.configuration.aoRadius = 1.1;
      ao.configuration.distanceFalloff = 1.0;
      ao.configuration.intensity = 2.6;
      ao.configuration.color = new THREE.Color(0, 0, 0);
      ao.configuration.halfRes = preset.aoHalfRes;
      ao.configuration.depthAwareUpsampling = true;
      ao.configuration.gammaCorrection = false;
      ao.setQualityMode(preset.ao);
      // N8AO's transparency mode renders the scene two more times every frame (and with them the sun's
      // 4096² shadow map), walks the scene graph five times and allocates a map of every object: it was
      // the most expensive part of the frame for a barely visible gain (no AO on glass and water)
      ao.autoDetectTransparency = false;
      ao.configuration.transparencyAware = false;
      // optional multisampled scene render (the canvas' own antialiasing does not apply off-screen; see
      // RenderPreset.msaa for why the presets leave it off)
      if (preset.msaa > 0) {
        const target = ao.beautyRenderTarget;
        target.samples = Math.min(preset.msaa, this.renderer.capabilities.maxSamples);
      }
      composer.addPass(ao);
      const plain = new RenderPass(this.scene, this.camera);
      plain.enabled = false;
      composer.addPass(plain);
      // no NaN / Inf / single-pixel fireflies may reach bloom and accumulation (they spread and stay)
      const sanitize = new SanitizePass();
      composer.addPass(sanitize);
      // glow around lamps, windows at night and the low sun
      const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), 0.03, 0.5, 4);
      softKnee(bloom);
      composer.addPass(bloom);
      const output = new GradedOutputPass();
      composer.addPass(output);
      const smaa = new SMAAPass();
      composer.addPass(smaa);
      if (preset.accumulate > 0) {
        this.acc = new AccumulatePass(width * pixelRatio, height * pixelRatio);
        composer.addPass(this.acc);
      }
      composer.setPixelRatio(pixelRatio);
      composer.setSize(width, height);
      this.composer = composer;
      this.ao = ao;
      this.bloom = bloom;
      this.output = output;
      this.smaa = smaa;
      this.sanitize = sanitize;
      this.plain = plain;
      this.setPasses(this.switches);
      this.precompile();
    } catch (err) {
      console.warn('post-processing unavailable, falling back to direct rendering', err);
      this.dispose();
    }
  }

  /** Switch parts of the chain on and off (automatic quality; never recompiles anything). */
  setPasses(sw: PassSwitches): void {
    this.switches = sw;
    if (!this.composer) return;
    if (this.ao) this.ao.enabled = sw.ao;
    if (this.plain) this.plain.enabled = !sw.ao;
    if (this.bloom) this.bloom.enabled = sw.bloom;
    // (the still-camera accumulation keeps what it is given: always guarded)
    if (this.sanitize) this.sanitize.enabled = sw.sanitize || this.maxAccumulate > 0;
    if (this.smaa) this.smaa.enabled = sw.aa === 'smaa';
    if (this.output) this.output.fxaa = sw.aa === 'fxaa';
  }

  /**
   * Compile the shaders of the passes a step may switch on later (SMAA, sanitize, the output to the screen
   * and to a target): stepping between automatic quality steps then never stalls on a compile.
   */
  private precompile(): void {
    const composer = this.composer;
    const gl = this.renderer;
    if (!composer) return;
    const mats = (o: unknown, keys: string[]): THREE.Material[] =>
      keys.map((k) => (o as Record<string, THREE.Material | undefined>)[k]).filter((m): m is THREE.Material => !!m && (m as THREE.Material).isMaterial);
    const toTarget = [...mats(this.smaa, ['_materialEdges', '_materialWeights']), ...mats(this.sanitize, ['material']), ...(this.output ? [this.output.shader] : [])];
    const toScreen = [...mats(this.smaa, ['_materialBlend']), ...(this.output ? [this.output.shader] : [])];
    const geo = new THREE.PlaneGeometry(2, 2);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const prev = gl.getRenderTarget();
    try {
      for (const [list, target] of [
        [toTarget, composer.renderTarget1],
        [toScreen, null],
      ] as const) {
        const tmp = new THREE.Scene();
        for (const m of list) tmp.add(new THREE.Mesh(geo, m));
        gl.setRenderTarget(target);
        gl.compile(tmp, cam);
      }
    } catch {
      /* compiled on first use instead */
    } finally {
      gl.setRenderTarget(prev);
      geo.dispose();
    }
  }

  setSize(width: number, height: number): void {
    width = Math.max(2, width);
    height = Math.max(2, height);
    this.width = width;
    this.height = height;
    // (the composer sizes every pass, N8AO included, in device pixels; sizing N8AO again in CSS pixels –
    // as the engine used to – rendered the scene at a fraction of the canvas resolution on HiDPI screens)
    this.composer?.setSize(width, height);
    this.still = 0;
  }

  /** Render at another resolution (automatic quality): resizes the passes' targets. */
  setPixelRatio(pixelRatio: number): void {
    if (pixelRatio === this.pixelRatio) return;
    this.pixelRatio = pixelRatio;
    if (!this.composer) return;
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(this.width, this.height);
    this.still = 0;
  }

  /** Something changed that the running average must not smear (the scene, the light, …). */
  invalidate(): void {
    this.still = 0;
  }

  render(): void {
    const cam = this.camera;
    if (!this.composer) {
      this.renderer.render(this.scene, cam);
      this.passes = 1;
      return;
    }
    cam.updateMatrixWorld();
    if (!cam.matrixWorld.equals(this.lastView) || !cam.projectionMatrix.equals(this.lastProj)) {
      this.still = 0;
      this.lastView.copy(cam.matrixWorld);
      this.lastProj.copy(cam.projectionMatrix);
    }
    const acc = this.acc;
    const n = Math.min(this.still, this.maxAccumulate);
    if (acc) {
      acc.weight = 1 / (n + 1);
      // (switched off, the pass costs nothing: SMAA then draws to the canvas)
      acc.enabled = this.maxAccumulate > 0;
    }
    const jitter = acc && this.maxAccumulate > 0 && this.still > 0;
    if (jitter) this.jitter(this.still, this.width * this.pixelRatio, this.height * this.pixelRatio);
    this.composer.render();
    if (jitter) {
      cam.clearViewOffset();
      this.lastProj.copy(cam.projectionMatrix);
    }
    this.still++;
    let passes = 0;
    for (const p of this.composer.passes) if (p.enabled) passes++;
    this.passes = passes;
  }

  private jitter(i: number, w: number, h: number): void {
    const [jx, jy] = JITTER[i % JITTER.length];
    this.camera.setViewOffset(w, h, jx, jy, w, h);
  }

  /**
   * A supersampled still of the current view: rendered at `scale` × the canvas resolution with `samples`
   * jittered frames averaged per pixel. Returns null when it cannot be done (no post-processing, too
   * little memory…); the caller then saves the canvas as it is.
   */
  capture(scale: number, samples: number): HTMLCanvasElement | null {
    const composer = this.composer;
    if (!composer || (scale <= 1 && samples <= 1)) return null;
    const gl = this.renderer;
    const max = Math.min(gl.capabilities.maxTextureSize, 4096);
    let w = Math.round(this.width * this.pixelRatio * scale);
    let h = Math.round(this.height * this.pixelRatio * scale);
    const fit = Math.min(1, max / Math.max(w, h), Math.sqrt(8.3e6 / (w * h)));
    w = Math.max(1, Math.floor(w * fit));
    h = Math.max(1, Math.floor(h * fit));
    const acc = this.acc ?? new AccumulatePass(w, h);
    const own = !this.acc;
    const wasEnabled = acc.enabled;
    acc.enabled = true;
    if (own) composer.addPass(acc);
    const out = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
    const restore = () => {
      acc.enabled = wasEnabled;
      if (own) {
        composer.removePass(acc);
        acc.dispose();
      }
      out.dispose();
      composer.setPixelRatio(this.pixelRatio);
      composer.setSize(this.width, this.height);
      this.camera.clearViewOffset();
      this.still = 0;
    };
    try {
      composer.setPixelRatio(1);
      composer.setSize(w, h);
      for (let i = 0; i < samples; i++) {
        acc.weight = 1 / (i + 1);
        if (samples > 1) this.jitter(i + 1, w, h);
        else this.camera.clearViewOffset();
        composer.render();
      }
      // copy the average into an 8-bit target and read it back
      const copy = new THREE.MeshBasicMaterial({ map: acc.result.texture, toneMapped: false, depthTest: false, depthWrite: false });
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), copy);
      const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      // (a render target gets no output colour conversion: the average is already display-ready)
      gl.setRenderTarget(out);
      gl.render(quad, ortho);
      gl.setRenderTarget(null);
      copy.dispose();
      quad.geometry.dispose();
      const pixels = new Uint8Array(w * h * 4);
      gl.readRenderTargetPixels(out, 0, 0, w, h, pixels);
      restore();
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const img = ctx.createImageData(w, h);
      const row = w * 4;
      for (let y = 0; y < h; y++) img.data.set(pixels.subarray((h - 1 - y) * row, (h - y) * row), y * row);
      for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
      ctx.putImageData(img, 0, 0);
      return canvas;
    } catch (err) {
      console.warn('supersampled photo failed', err);
      restore();
      return null;
    }
  }

  dispose(): void {
    if (this.composer) for (const p of this.composer.passes) p.dispose();
    this.composer?.dispose();
    this.composer = null;
    this.ao = null;
    this.bloom = null;
    this.output = null;
    this.smaa = null;
    this.sanitize = null;
    this.plain = null;
    this.acc = null;
  }
}
