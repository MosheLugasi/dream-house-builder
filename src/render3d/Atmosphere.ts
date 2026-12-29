import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { HdriEnvironment } from './render/HdriEnvironment';
import { PhotoSky, type SkyWeather } from './render/PhotoSky';
import { SkyEnvironment } from './render/SkyEnvironment';
import { installAtmosphericFog } from './render/AtmosphericFog';

// (before any program is compiled: the fog chunks gain aerial perspective)
installAtmosphericFog();

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const DEG = Math.PI / 180;

interface Palette {
  zenith: THREE.Color;
  horizon: THREE.Color;
  ground: THREE.Color;
  /** colour of the haze (≈ the sky at the horizon) */
  fog: THREE.Color;
  /** haze distance at ground level, m (see render/AtmosphericFog.ts) */
  haze: number;
}
const pal = (zenith: string, horizon: string, ground: string, fog: string, haze: number): Palette => ({
  zenith: new THREE.Color(zenith),
  horizon: new THREE.Color(horizon),
  ground: new THREE.Color(ground),
  fog: new THREE.Color(fog),
  haze,
});

/**
 * Sky, sun / moon and ambient light for a time of day.
 * Plan north is -Z: the sun rises in the east (+X), stands in the south (+Z) at noon and sets in the west.
 */
/**
 * What part of the day it is, from the sun's height: day + dusk + night = 1 weigh the looks of the sky, `blue` is
 * how much of the dusk is the blue hour after sunset. `lamps` runs on a clock of its own: lamps go on and people
 * go home a little after sunset, while the light of the sky fades much more slowly (civil twilight ends with the
 * sun 6° below the horizon, the last glow at 12–18°).
 */
export function skyClock(hours: number): { elev: number; day: number; dusk: number; night: number; blue: number; lamps: number } {
  const elev = Math.asin(Atmosphere.sunDirection(hours, new THREE.Vector3()).y) / DEG;
  const day = smooth(0, 18, elev);
  const night = smooth(-2, -13, elev);
  return { elev, day, night, dusk: Math.max(0, 1 - day - night), blue: smooth(1.5, -5, elev), lamps: smooth(3, -7, elev) };
}

export class Atmosphere {
  readonly sun = new THREE.DirectionalLight('#fff1dc', 3.1);
  /** unit vector pointing from the scene TO the main light (sun by day, moon by night) */
  readonly lightDir = new THREE.Vector3(0, 1, 0);
  /** 0 = full day … 1 = full night */
  night = 0;
  /** 0 … 1 how dark the sky itself is (later than `night`: the sky keeps some light long after sunset) */
  get dark(): number {
    return this.moment[2];
  }
  /** 0 = sun below the horizon … 1 = sun high: how much daylight comes in through a window */
  daylight = 1;
  /** tone-mapping exposure for this time of day (the renderer may adapt it further, e.g. indoors) */
  exposure = 0.82;
  /** average colour of the sky dome (linear, for light coming in through windows) */
  readonly skyColor = new THREE.Color();
  hours = -1;
  private lastHours = 12;
  private sky = new Sky();
  /** the photographed sky that replaces `sky` once its pictures have loaded (render/PhotoSky.ts) */
  readonly photoSky = new PhotoSky();
  /** clear (cumulus by day) or overcast; the photographed sky follows it */
  weather: SkyWeather = 'clear';
  /** the haze colour of the palette for the current time (before the photographed sky's horizon tints it) */
  private fogBase = new THREE.Color();
  private photoDrawn = false;
  /** how much of the photographed sky's lowest degrees the haze takes, 0…1 */
  horizonHaze = 0.85;
  private hemi = new THREE.HemisphereLight('#fff9f0', '#b3a78f', 0.35);
  private stars: THREE.Points;
  private moon: THREE.Sprite;
  private sunDir = new THREE.Vector3();
  private envUniforms = {
    sunDir: { value: new THREE.Vector3() },
    zenith: { value: new THREE.Color() },
    horizon: { value: new THREE.Color() },
    ground: { value: new THREE.Color() },
    glow: { value: 1 },
  };
  /** the image-based light (pre-filtered sky, written directly: see render/SkyEnvironment.ts) */
  private env: SkyEnvironment;
  private envHours = -99;
  private envCooldown = 0;
  private fog: THREE.Fog;
  /** photographed skies for the image-based light (once loaded; see render/HdriEnvironment.ts) */
  readonly hdri: HdriEnvironment;
  /**
   * Light the scene with the photographed skies (loaded on first use) instead of the procedural
   * gradient dome. Off: see render/HdriEnvironment.ts.
   */
  useHdri = false;
  /** how much of the photographed skies' own colour is kept (the rest follows the procedural palette) */
  hdriOwnColor = 0.35;
  private skyIrr = new THREE.Color();
  /** day / dusk / night shares of the current time */
  private moment: [number, number, number] = [1, 0, 0];
  /** the blue hour: 0 with the sun on the horizon … 1 with it 6° below (the red has gone, the sky still lights) */
  private blue = 0;
  /** linear working colours of the image-based light and the haze for three moments of the day
   * (instance fields so that they can be tuned from the console: then call `retune()`) */
  readonly palette = {
    day: pal('#b2c7ea', '#eef1f2', '#bdb29a', '#c8d6e3', 700),
    dusk: pal('#6f78b0', '#ffae78', '#6e5a4c', '#e0b090', 450),
    /** what dusk turns into once the sun has set */
    blue: pal('#43538f', '#8d86a6', '#3a3d4e', '#6d7292', 520),
    night: pal('#0b1022', '#1c2238', '#0a0a0e', '#0c1220', 900),
  };
  /** light levels (tunable from the console like the palette) */
  readonly look = { sun: 3.9, moon: 0.62, hemiDay: 0.24, hemiDusk: 0.18, hemiNight: 0.07, env: 0.84, sunColor: new THREE.Color('#fff1dc'), lowSunColor: new THREE.Color('#ff8f4d') };
  /** the night sky behind the stars: deep blue overhead, the town's glow at the horizon */
  readonly nightSky = { zenith: new THREE.Color('#050a1c'), horizon: new THREE.Color('#1a2038') };

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
  ) {
    this.sky.scale.setScalar(1000);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 3;
    u.rayleigh.value = 0.9;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.85;
    u.cloudCoverage.value = 0.38;
    u.cloudDensity.value = 0.45;
    // the Preetham sky is black once the sun has set: a night gradient joins it (behind the stars)
    u.nightZenith = { value: new THREE.Color() };
    u.nightHorizon = { value: new THREE.Color() };
    u.nightAmount = { value: 0 };
    this.sky.material.fragmentShader = this.sky.material.fragmentShader
      .replace('uniform float time;', 'uniform float time;\nuniform vec3 nightZenith;\nuniform vec3 nightHorizon;\nuniform float nightAmount;')
      .replace(
        'gl_FragColor = vec4( texColor, 1.0 );',
        `texColor += mix( nightHorizon, nightZenith, pow( clamp( direction.y + 0.02, 0.0, 1.0 ), 0.45 ) ) * nightAmount;
			gl_FragColor = vec4( texColor, 1.0 );`,
      );
    scene.add(this.sky);
    scene.add(this.photoSky.mesh);
    this.photoSky.load();

    // stars
    const n = 1800;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (let i = 0; i < n; i++) {
      const y = rnd() * 0.98 + 0.02;
      const r = Math.sqrt(1 - y * y);
      const a = rnd() * Math.PI * 2;
      pos.set([Math.cos(a) * r * 880, y * 880, Math.sin(a) * r * 880], i * 3);
      const b = 0.45 + rnd() * rnd() * 1.6;
      const warm = rnd();
      col.set([b * (0.9 + warm * 0.1), b * 0.92, b * (1.0 - warm * 0.15)], i * 3);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ size: 1.7, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false }),
    );
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -5;
    scene.add(this.stars);

    // moon
    const mc = document.createElement('canvas');
    mc.width = mc.height = 128;
    const m2 = mc.getContext('2d')!;
    const halo = m2.createRadialGradient(64, 64, 20, 64, 64, 64);
    halo.addColorStop(0, 'rgba(235,240,255,1)');
    halo.addColorStop(0.42, 'rgba(225,232,255,1)');
    halo.addColorStop(0.5, 'rgba(160,180,230,0.28)');
    halo.addColorStop(1, 'rgba(120,150,220,0)');
    m2.fillStyle = halo;
    m2.fillRect(0, 0, 128, 128);
    m2.fillStyle = 'rgba(150,160,190,0.35)';
    for (const [x, y, r] of [[52, 54, 7], [74, 70, 9], [66, 46, 4], [56, 78, 5]]) {
      m2.beginPath();
      m2.arc(x, y, r, 0, Math.PI * 2);
      m2.fill();
    }
    this.moon = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(mc), transparent: true, opacity: 0, depthWrite: false, fog: false, color: new THREE.Color(2.2, 2.2, 2.4) }),
    );
    this.moon.scale.setScalar(110);
    this.moon.renderOrder = -4;
    scene.add(this.moon);

    // lights
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0003;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 2.5;
    scene.add(this.sun, this.sun.target, this.hemi);

    // image based lighting: the gradient sky (or the photographed skies) pre-filtered when the time changes
    this.env = new SkyEnvironment(renderer);
    this.hdri = new HdriEnvironment(renderer);
    this.hdri.onReady = () => {
      this.envHours = -99;
      this.envCooldown = 0;
    };
    // (near / far mean haze distance / the world's edge: see render/AtmosphericFog.ts)
    this.fog = new THREE.Fog('#cfdde8', 700, 620);
    scene.fog = this.fog;
    scene.environmentIntensity = this.look.env;
  }

  /** Sun direction for an hour of the day (0…24). */
  static sunDirection(hours: number, out = new THREE.Vector3()): THREE.Vector3 {
    const elev = 62 * DEG * Math.sin((Math.PI * (hours - 6)) / 12);
    const az = ((12 - hours) / 6) * 90 * DEG; // from south (+Z) towards east (+X)
    return out.set(Math.cos(elev) * Math.sin(az), Math.sin(elev), Math.cos(elev) * Math.cos(az)).normalize();
  }

  setTime(hours: number): void {
    hours = ((hours % 24) + 24) % 24;
    this.lastHours = hours;
    if (Math.abs(hours - this.hours) < 1e-4) return;
    this.hours = hours;
    Atmosphere.sunDirection(hours, this.sunDir);
    const { elev, day, dusk, night, blue, lamps } = skyClock(hours);
    this.night = lamps;
    this.blue = blue;
    this.moment = [day, dusk, night];

    // sky dome
    this.sky.material.uniforms.sunPosition.value.copy(this.sunDir);
    // (the first stars come out when the sky has gone dark, not over sunlit clouds)
    const starry = smooth(0.35, 0.95, night);
    (this.stars.material as THREE.PointsMaterial).opacity = starry * (this.photoDrawn ? 0.45 : 0.95);
    this.stars.visible = starry > 0.01;
    this.moon.material.opacity = night;
    this.moon.visible = night > 0.01 && !this.photoDrawn;

    // main light: the sun, handing over to the moon after dusk
    const L = this.look;
    const sunI = L.sun * smooth(-1.5, 10, elev);
    const moonI = L.moon * night;
    if (sunI >= moonI) {
      this.lightDir.copy(this.sunDir);
      this.sun.color.copy(L.lowSunColor).lerp(L.sunColor, smooth(0, 22, elev));
      this.sun.intensity = sunI;
    } else {
      this.lightDir.set(-this.sunDir.x * 0.6, Math.max(0.45, -this.sunDir.y), -this.sunDir.z * 0.6 - 0.35).normalize();
      this.sun.color.set('#a3b8ec');
      this.sun.intensity = moonI;
    }
    this.moon.position.copy(this.lightDir).multiplyScalar(850);

    this.hemi.intensity = L.hemiDay * day + L.hemiDusk * dusk + L.hemiNight * night;
    const cloudy = this.weather === 'overcast';
    // Broader penumbra in diffuse light, tighter contacts in direct sun.
    this.sun.shadow.radius = cloudy ? 3.6 : 1.7 + 1.3 * dusk;
    this.sky.material.uniforms.cloudCoverage.value = cloudy ? 0.92 : 0.38;
    if (cloudy) {
      this.sun.intensity *= 0.27;
      this.sun.color.lerp(new THREE.Color('#d6e3ef'), 0.66);
      this.hemi.intensity *= 1.65;
      this.stars.visible = false;
      this.moon.visible = false;
    }
    this.scene.environmentIntensity = L.env * (cloudy ? 0.83 : 1);
    this.hemi.color.set('#fff9f0').lerp(new THREE.Color('#7f8fc8'), night);
    this.hemi.groundColor.set('#b3a78f').lerp(new THREE.Color('#1c1d28'), night);

    const { day: DAY, dusk: DUSK, blue: BLUE, night: NIGHT } = this.palette;
    const warm = dusk * (1 - this.blue);
    const cool = dusk * this.blue;
    const mix = (k: 'zenith' | 'horizon' | 'ground' | 'fog', target: THREE.Color) =>
      target.setRGB(
        DAY[k].r * day + DUSK[k].r * warm + BLUE[k].r * cool + NIGHT[k].r * night,
        DAY[k].g * day + DUSK[k].g * warm + BLUE[k].g * cool + NIGHT[k].g * night,
        DAY[k].b * day + DUSK[k].b * warm + BLUE[k].b * cool + NIGHT[k].b * night,
      );
    mix('zenith', this.envUniforms.zenith.value);
    mix('horizon', this.envUniforms.horizon.value);
    mix('ground', this.envUniforms.ground.value);
    mix('fog', this.fogBase);
    this.fog.color.copy(this.fogBase);
    this.fog.near = (DAY.haze * day + DUSK.haze * warm + BLUE.haze * cool + NIGHT.haze * night)*(cloudy?.43:1);
    const su = this.sky.material.uniforms;
    su.nightZenith.value.copy(this.nightSky.zenith);
    su.nightHorizon.value.copy(this.nightSky.horizon);
    su.nightAmount.value = night;
    this.envUniforms.sunDir.value.copy(this.lightDir);
    this.envUniforms.glow.value = day + dusk * 0.8 + night * 0.05;
    // (tuned for the Neutral tone curve, which keeps the darks of the night brighter than ACES did)
    // (a little more at night since the lamps no longer blow their fixtures into a bloom haze that
    // brightened the whole frame)
    this.exposure = 0.82 + 0.1 * warm + 0.34 * cool + 0.2 * night;
    this.renderer.toneMappingExposure = this.exposure;
    this.daylight = smooth(-4, 30, elev);
    const z = this.envUniforms.zenith.value;
    const h = this.envUniforms.horizon.value;
    this.skyColor.setRGB((z.r + h.r * 2) / 3, (z.g + h.g * 2) / 3, (z.b + h.b * 2) / 3);
    // clouds catch less light at night
    this.sky.material.uniforms.cloudDensity.value = (cloudy ? .85 : .45) - .2 * night;
  }

  private photoSun = new THREE.Color();

  /** The photographed sky follows the clock; once it is on screen the procedural dome steps aside. */
  private updatePhotoSky(camera: THREE.Camera): void {
    const [day, dusk, night] = this.moment;
    const elev = this.sunDir.y;
    // the sun's colour as seen in the sky: warm and strong at sunset, white at noon, gone at night
    this.photoSun.copy(this.look.lowSunColor).lerp(this.look.sunColor, smooth(0.0, 0.35, elev));
    this.photoSky.update(
      { moment: [day, dusk, night], blue: this.blue, sunDir: this.sunDir, moonDir: this.lightDir, sunColor: this.photoSun, glow: smooth(-0.06, 0.02, elev), weather: this.weather },
      camera,
    );
    const drawn = this.photoSky.drawn(camera);
    if (drawn !== this.photoDrawn) {
      this.photoDrawn = drawn;
      this.sky.visible = !drawn;
      // (the photo has its own moon and stars: the sprite steps aside, the point stars fade a little)
      this.hours = -1;
      this.setTime(this.lastHours);
    }
    if (drawn) {
      // the haze at the horizon takes on the photographed horizon's colour
      this.fog.color.copy(this.fogBase).lerp(this.photoSky.horizon, 0.55);
      this.photoSky.setHaze(this.fog.color, this.horizonHaze);
    }
  }

  /** Clear sky (cumulus clouds by day) or overcast. */
  setWeather(w: SkyWeather): void {
    if (w === this.weather) return;
    this.weather = w;
    this.retune();
  }

  /**
   * Mix the photographed skies into the image-based light (fast connection on a capable device: see
   * assets/tiers.ts). They download and pre-filter in idle slots; until then the gradient sky lights.
   */
  setHdri(on: boolean): void {
    if (on === this.useHdri) return;
    this.useHdri = on;
    if (on) this.hdri.load();
    this.envHours = -99;
    this.envCooldown = 0;
  }

  /** Call every frame. */
  update(dt: number, camera: THREE.Camera): void {
    this.sky.material.uniforms.time.value += dt;
    this.sky.position.copy(camera.position);
    this.stars.position.copy(camera.position);
    this.moon.position.copy(camera.position).addScaledVector(this.lightDir, 850);
    this.updatePhotoSky(camera);
    // the environment follows the clock in small steps (cheap: render/SkyEnvironment.ts)
    this.envCooldown -= dt;
    if (Math.abs(this.hours - this.envHours) > 0.01 && this.envCooldown <= 0) {
      this.envHours = this.hours;
      this.envCooldown = 0.12;
      if (this.useHdri) this.hdri.load();
      const u = this.envUniforms;
      this.env.update({
        gradient: { zenith: u.zenith.value, horizon: u.horizon.value, ground: u.ground.value },
        sunDir: u.sunDir.value,
        glow: u.glow.value,
        photos: this.useHdri ? this.hdriPhotos() : undefined,
      });
      if (this.scene.environment !== this.env.texture) this.scene.environment = this.env.texture;
    }
  }

  /** The photographed skies for now (none while they are not ready). */
  private hdriPhotos() {
    const z = this.envUniforms.zenith.value;
    const h = this.envUniforms.horizon.value;
    // cosine-weighted mean of the procedural dome's upper half (see SkyEnvironment.gradientAt)
    const irr = this.skyIrr.setRGB(0, 0, 0);
    let wsum = 0;
    for (let k = 0; k < 16; k++) {
      const y = (k + 0.5) / 16;
      const t = Math.pow(y, 0.55);
      irr.r += (h.r + (z.r - h.r) * t) * y;
      irr.g += (h.g + (z.g - h.g) * t) * y;
      irr.b += (h.b + (z.b - h.b) * t) * y;
      wsum += y;
    }
    irr.multiplyScalar(1 / wsum);
    return this.hdri.photos({ weights: this.moment, skyIrradiance: irr, ownColor: this.hdriOwnColor, sunDir: this.envUniforms.sunDir.value });
  }

  /** Apply changed palette / look values (console tuning). */
  retune(): void {
    const h = this.hours;
    this.hours = -1;
    this.setTime(h);
    this.refreshEnvironment();
  }

  /** Re-render the environment now (e.g. after switching between photographed and procedural). */
  refreshEnvironment(): void {
    this.envHours = -99;
    this.envCooldown = 0;
  }

  /** The graphics card lost everything it was given: make what was drawn into textures again. */
  restore(): void {
    this.hdri.restore();
    this.refreshEnvironment();
  }

  dispose(): void {
    this.photoSky.dispose();
    this.hdri.dispose();
    this.env.dispose();
  }
}
