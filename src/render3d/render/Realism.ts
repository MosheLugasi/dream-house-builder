import * as THREE from 'three';
import type { Project } from '../../model/types';
import type { Quality } from '../../store/quality';
import type { Atmosphere } from '../Atmosphere';
import { setCeilingGlow } from '../buildArchitecture';
import type { LightManager } from '../LightManager';
import { Grass } from './Grass';
import { ContactShadows } from './ContactShadows';
import { IndoorAmbient } from './IndoorAmbient';
import { BLOOM_KNEE, RenderPipeline } from './Pipeline';
import { PRESETS, type RenderPreset } from './presets';
import { NEUTRAL_STEP, type QualityStep } from './AdaptiveQuality';
import { WindowLights } from './WindowLights';
import { drawRatio, shadowLead, walkShadowRange } from './viewRange';

/** What the renderer needs to know about the frame being drawn. */
export interface RealismFrame {
  /** walking around (ceilings on, the camera can be inside a room) */
  walking: boolean;
  /** the walker stands inside a room */
  indoors: boolean;
  project: Project;
  /** what the camera looks at (orbit target / walker) */
  focus: THREE.Vector3;
  /** lamp light around the walker, 1 ≈ one ordinary lamp nearby (see LightManager.brightnessAt) */
  lampLight?: number;
}

const _dir = new THREE.Vector3();
const _tint = new THREE.Color();
const _winColor = new THREE.Color();
const WARM_DAYLIGHT = new THREE.Color(1, 0.9, 0.78);

/**
 * Everything that makes the image look photographic, per quality preset: the post-processing pipeline,
 * colour pipeline and grade, daylight through windows, the indoor ambient, exposure adaptation and the
 * supersampled photo. The Engine owns the scene; this class only adds lights and settings to it.
 */
export class Realism {
  readonly pipeline: RenderPipeline;
  readonly windows = new WindowLights();
  readonly indoor = new IndoorAmbient();
  readonly contact = new ContactShadows();
  readonly grass = new Grass();
  preset: RenderPreset = PRESETS.high;
  /** look parameters (tuned against screenshots; exposed for experiments from the console) */
  readonly tune = {
    /** sky light left inside rooms: diffuse and reflections */
    indoorDiffuse: 0.42,
    indoorSpecular: 0.2,
    /** … of which deep in a room / right by a window (daylight falls off away from the windows) */
    indoorDeep: 0.55,
    indoorNear: 1.7,
    /** colour of the light left inside: it has bounced off warm floors, walls and furniture (linear) */
    indoorTint: [1.06, 1, 0.86] as [number, number, number],
    /** white balance of the eye inside by day (0 = as outside, 1 = like a warm indoor photo) */
    indoorWarmth: 1,
    /** the daylight through windows is the sky's colour mixed with the sunlit ground and walls */
    windowWarmth: 0.45,
    /** contact shadows under furniture (0 = off) */
    contact: 0.95,
    /** brightness of the view out of a window, × daylight × environment intensity */
    windowRadiance: 10,
    /** exposure multiplier inside by day (the eye adapts to the darker room) */
    indoorExposure: 2.3,
    /** … and by night (a lamp-lit room) */
    indoorExposureNight: 2.3,
    /** how much further the eye opens outside at night, away from every lamp (+ this, × how dark the sky is) */
    darkAdaptation: 1.5,
    /** the ceilings' fake bounce light in walk mode by day / by night (1 = as in the editor) */
    ceilingDay: 0.35,
    ceilingNight: 0.8,
    /**
     * What is left of the light in a corner that sees nothing but its own walls (linear colour, × the surface's
     * own): light is thrown to and fro between them, in a room with pale walls and warm floors far more than in
     * the street. Black corners looked like dirt on white walls.
     */
    bounceRoom: [0.36, 0.31, 0.25] as [number, number, number],
    bounceStreet: [0.1, 0.1, 0.11] as [number, number, number],
    contrast: 0.24,
    /** … plus this much inside by day (the room's light falls off: deeper shadows) */
    indoorContrast: 0.12,
    saturation: 1.05,
    vignette: 0.15,
  };
  /** eye adaptation: exposure multiplier, follows the walker in and out of buildings */
  private adapt = 1;
  /** how much the bounced light in corners is a room's (0 = the street's; eased) */
  private roomy = 0;
  /** current multiplier of the sky light inside rooms (eased) */
  private indoorDiffuse = 1;
  private indoorSpecular = 1;
  private lastHours = -1;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    private camera: THREE.PerspectiveCamera,
    private atmosphere: Atmosphere,
    private lamps: LightManager,
  ) {
    this.pipeline = new RenderPipeline(renderer, scene, camera);
    scene.add(this.windows.group, this.grass.mesh);
    // Khronos PBR Neutral: keeps the colours of paints, fabrics and woods true and rolls bright windows,
    // skies and lamps off to white without the hue shifts and over-saturation of ACES (AgX was flatter
    // still and needed a much stronger grade). Contrast comes from the grade below.
    renderer.toneMapping = THREE.NeutralToneMapping;
    // the placement ghost, hover cursors and keyboard rotation move things without touching the store or
    // the camera: never let the still-camera average smear them
    renderer.domElement.addEventListener('pointermove', this.onInput);
    window.addEventListener('keydown', this.onInput);
  }

  private onInput = (): void => this.pipeline.invalidate();

  /** automatic quality step on top of the preset (see AdaptiveQuality.ts) */
  step: QualityStep = NEUTRAL_STEP;
  /** multiplier of the sun's shadow map sizes (automatic quality) */
  get shadowScale(): number {
    return this.step.shadow;
  }

  private aoFor: { pass: unknown; mode: string } = { pass: null, mode: '' };

  /** size of the picture in CSS pixels */
  private cssPixels = 0;

  private pixelRatio(): number {
    return drawRatio(window.devicePixelRatio || 1, this.preset.pixelRatioCap, this.step.scale, this.cssPixels, this.preset !== PRESETS.low && !this.step.lightAo);
  }

  setQuality(q: Quality, width: number, height: number, step: QualityStep = NEUTRAL_STEP): void {
    const preset = PRESETS[q] ?? PRESETS.high;
    this.preset = preset;
    this.step = step;
    this.cssPixels = width * height;
    const ratio = this.pixelRatio();
    this.renderer.setPixelRatio(ratio);
    const sun = this.atmosphere.sun;
    sun.shadow.mapSize.setScalar(preset.shadowMapSize);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    this.windows.setPoolSize(preset.windowLights);
    if (preset.grass) this.grass.setLevel(preset.grass);
    // (the light count is part of every shader: only with a preset, which recompiles them anyway)
    this.lamps.setPoolSize(preset.pointLights ?? 8);
    this.lamps.setShadowCasters(preset.lampShadows);
    sun.shadow.radius = preset.sharpShadows ? 1.4 : 2.5;
    this.pipeline.configure(preset, width, height, ratio);
    this.applyStepToPasses();
  }

  /** Change the automatic quality step without rebuilding anything (same preset). */
  setStep(step: QualityStep): void {
    this.step = step;
    const ratio = this.pixelRatio();
    this.renderer.setPixelRatio(ratio);
    this.pipeline.setPixelRatio(ratio);
    this.applyStepToPasses();
  }

  private applyStepToPasses(): void {
    const ao = this.pipeline.ao;
    // (each mode change rebuilds the AO shaders: only on a real change)
    const aoMode = this.step.lightAo ? 'Performance' : this.preset.ao;
    if (ao && ao !== this.aoFor.pass) this.aoFor = { pass: ao, mode: this.preset.ao };
    if (ao && aoMode !== this.aoFor.mode) {
      ao.setQualityMode(aoMode);
      this.aoFor.mode = aoMode;
    }
    const st = this.step;
    this.pipeline.setPasses({ ao: st.ao !== false, bloom: st.bloom, sanitize: st.sanitize !== false, aa: st.aa ?? 'smaa' });
    this.pipeline.invalidate();
  }

  setSize(width: number, height: number): void {
    this.cssPixels = width * height;
    const ratio = this.pixelRatio();
    if (Math.abs(ratio - this.renderer.getPixelRatio()) > 0.01) {
      this.renderer.setPixelRatio(ratio);
      this.pipeline.setPixelRatio(ratio);
    }
    this.pipeline.setSize(width, height);
  }

  /** Something in the scene changed: restart the still-camera accumulation. */
  invalidate(): void {
    this.pipeline.invalidate();
  }

  update(dt: number, f: RealismFrame): void {
    const atm = this.atmosphere;
    const k = Math.min(1, dt * 2.5);
    this.indoor.update(f.project.buildings);
    // inside a room the sky is mostly hidden: only walk mode draws ceilings (the 3D editor shows rooms
    // open to the sky from above)
    const t = this.tune;
    const wantD = this.preset.indoorAmbient && f.walking ? t.indoorDiffuse : 1;
    const wantS = this.preset.indoorAmbient && f.walking ? t.indoorSpecular : 1;
    this.indoorDiffuse += (wantD - this.indoorDiffuse) * k;
    this.indoorSpecular += (wantS - this.indoorSpecular) * k;
    if (Math.abs(this.indoorDiffuse - wantD) < 1e-3) this.indoorDiffuse = wantD;
    if (Math.abs(this.indoorSpecular - wantS) < 1e-3) this.indoorSpecular = wantS;
    this.indoor.setAmount(this.indoorDiffuse, this.indoorSpecular);
    this.indoor.setLight(t.indoorDeep, t.indoorNear, _tint.setRGB(...t.indoorTint));
    // (from far above, as over the neighborhood, they would be a few pixels: off; not on the low preset)
    const near = this.preset.contactShadows && (f.walking || this.camera.position.distanceTo(f.focus) < 45);
    this.contact.update(dt, f.project, f.focus, near ? (f.walking ? 10 : 14) : 0, t.contact);

    // daylight through the windows (only matters where ceilings are drawn)
    this.windows.setBuildings(f.project.buildings);
    const radiance = f.walking ? t.windowRadiance * atm.daylight * this.scene.environmentIntensity : 0;
    _winColor.copy(atm.skyColor).lerp(WARM_DAYLIGHT, t.windowWarmth);
    this.windows.update(dt, this.camera.position, radiance, _winColor, f.walking && atm.daylight > 0.01);

    setCeilingGlow(f.walking && this.preset.indoorAmbient ? t.ceilingDay + (t.ceilingNight - t.ceilingDay) * atm.night : 1);

    // lawns grow real blades around the camera (high: a lighter patch; automatic quality may drop them)
    const grass = this.preset.grass > 0 && this.step.grass !== false;
    if (grass) this.grass.setProject(f.project);
    this.grass.update(this.camera, grass);

    // eye adaptation: a room by day is darker than the street, the eye (camera) opens up
    let wantAdapt = f.walking && f.indoors && this.preset.indoorAmbient ? t.indoorExposure + (t.indoorExposureNight - t.indoorExposure) * atm.night : 1;
    // a room full of lit lamps at night: the eye closes down again instead of washing everything out
    if (f.walking && atm.night > 0.3 && (f.lampLight ?? 0) > 1) wantAdapt /= Math.min(3, Math.pow(f.lampLight!, 0.6 * atm.night));
    // out in the dark, away from the lamps, the eye opens up until moonlight is enough to walk by (slowly: it
    // takes a moment to get used to the dark, none to be dazzled)
    if (f.walking && !f.indoors && atm.night > 0.3) wantAdapt *= 1 + t.darkAdaptation * atm.dark * Math.max(0, 1 - (f.lampLight ?? 0) * 2.5);
    this.adapt += (wantAdapt - this.adapt) * Math.min(1, dt * (wantAdapt > this.adapt && !f.indoors ? 0.6 : 1.5));
    this.renderer.toneMappingExposure = atm.exposure * this.adapt;

    // the bloom threshold is set by the engine (time of day); its soft knee follows it
    const bloom = this.pipeline.bloom;
    if (bloom) (bloom.highPassUniforms as Record<string, THREE.IUniform<number>>).smoothWidth.value = bloom.threshold * BLOOM_KNEE;

    // grade: a touch of contrast and colour, warmer in the evening, cooler at night
    const out = this.pipeline.output;
    if (out) {
      const night = atm.night;
      const dusk = Math.max(0, 1 - atm.daylight - night);
      const g = out.grade;
      // inside by day the eye takes the warm room as white: a warmer balance than the street's
      const inside = Math.max(0, Math.min(1, (this.adapt - 1) / Math.max(0.1, t.indoorExposure - 1))) * (1 - night);
      g.contrast = t.contrast + t.indoorContrast * inside;
      g.saturation = t.saturation - 0.1 * night;
      g.vignette = t.vignette;
      const warm = inside * t.indoorWarmth;
      g.white.setRGB(1 + 0.03 * dusk - 0.04 * night + 0.035 * warm, 1, 1 - 0.04 * dusk + 0.05 * night - 0.06 * warm);
    }

    // (the editor looks into the rooms from outside)
    const ao = this.pipeline.ao;
    if (ao) {
      this.roomy += ((f.walking ? (f.indoors ? 1 : 0) : 0.6) - this.roomy) * Math.min(1, dt * 2);
      const a = t.bounceStreet;
      const b = t.bounceRoom;
      const k = this.roomy;
      // (the pass takes the colour as an sRGB one)
      ao.configuration.color.setRGB(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k).convertLinearToSRGB();
    }

    // accumulation: only in the editor. Walking, people, pets, cars and foliage move all the time: a short
    // running average of jittered frames never converges there, it made every edge shimmer and left
    // trails behind whatever moved
    this.pipeline.maxAccumulate = f.walking ? 0 : this.preset.accumulate;
    if (atm.hours !== this.lastHours) {
      this.lastHours = atm.hours;
      this.pipeline.invalidate();
    }
  }

  /** The render target the scene itself is drawn into (null: the canvas), for compiling its shaders. */
  sceneTarget(): THREE.WebGLRenderTarget | null {
    return this.pipeline.ao?.beautyRenderTarget ?? null;
  }

  /**
   * Where the sun's shadow map goes: a square of ±`range` m around `center`. Walking, ultra uses a
   * tighter square pushed ahead of the camera (twice the texels where one looks); otherwise the square
   * is centred on the focus as before.
   */
  sunShadowFit(walking: boolean, focus: THREE.Vector3, orbitDistance: number, center: THREE.Vector3, move: { speed: number; view: number } = { speed: 0, view: 1 }): number {
    // (at the focus's own height: up on a hill the square must be up there with it)
    center.set(focus.x, focus.y, focus.z);
    if (!walking) return Math.max(22, Math.min(170, orbitDistance * 0.9));
    if (!this.preset.sharpShadows) {
      // a lower view budget: a tighter square (fewer casters, the same texels); driving fast it is pushed
      // ahead, where the eye is
      const range = walkShadowRange(26, move.view);
      const lead = shadowLead(move.speed, range);
      if (lead > 0) {
        const dir = this.camera.getWorldDirection(_dir);
        const flat = Math.hypot(dir.x, dir.z) || 1;
        center.x += (dir.x / flat) * lead;
        center.z += (dir.z / flat) * lead;
      }
      return range;
    }
    const dir = this.camera.getWorldDirection(_dir);
    const flat = Math.hypot(dir.x, dir.z) || 1;
    center.x += (dir.x / flat) * 7;
    center.z += (dir.z / flat) * 7;
    return 17;
  }

  render(): void {
    this.pipeline.render();
  }

  /** A supersampled photo of the current view (null: save the canvas as it is). */
  photo(): HTMLCanvasElement | null {
    return this.pipeline.capture(this.preset.photoScale, this.preset.photoSamples);
  }

  dispose(): void {
    this.renderer.domElement.removeEventListener('pointermove', this.onInput);
    window.removeEventListener('keydown', this.onInput);
    this.pipeline.dispose();
    this.windows.dispose();
    this.indoor.dispose();
    this.contact.dispose();
    this.grass.dispose();
  }
}

const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/**
 * Move a shadow map's centre onto the texel grid of the light's view, so that a camera-following map
 * does not make shadow edges crawl and shimmer as the camera moves.
 */
export function snapToShadowTexels(center: THREE.Vector3, lightDir: THREE.Vector3, texel: number): void {
  if (!(texel > 0)) return;
  _x.crossVectors(_up, lightDir);
  if (_x.lengthSq() < 1e-6) return;
  _x.normalize();
  _y.crossVectors(lightDir, _x).normalize();
  const u = center.dot(_x);
  const v = center.dot(_y);
  center.addScaledVector(_x, Math.round(u / texel) * texel - u).addScaledVector(_y, Math.round(v / texel) * texel - v);
}
