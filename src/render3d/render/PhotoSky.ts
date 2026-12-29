import * as THREE from 'three';
import { hasDom, loadTexture, whenIdle } from '../../assets/loader';

/**
 * The visible sky from photographs (CC0 HDRIs of Poly Haven, see public/assets/CREDITS.md): a day sky
 * with cumulus clouds, a sunset, a moonlit night and an overcast sky, blended by the time of day.
 *
 * The panoramas were prepared offline (`public/assets/sky/*.webp`): only the upper hemisphere (down to
 * `LOW` below the horizon), the photographed sun and its glare taken out, scaled into 8-bit sRGB. Here
 * each one is turned so that its bright side (where its sun was) faces our sun, and our own sun disc and
 * glow are drawn on top, so the sun can stand anywhere. The night photo keeps its moon: it is turned to
 * where the moonlight comes from and the moon sprite of `Atmosphere` steps aside.
 *
 * Until the pictures have arrived (and in Node), the procedural sky of `Atmosphere` is shown. The mesh
 * becomes visible once they are loaded; ShaderWarmup then compiles it and uploads the textures before it
 * is drawn (no frame stops for it), and `drawn()` tells Atmosphere when the old sky can go.
 */

/** degrees below the horizon kept in the panoramas */
const LOW = 6;
export const SKY_LOW = LOW;

export interface SkyPhoto {
  file: string;
  /** azimuth of the photographed sun / moon (three's equirect convention: atan2(z, x)) */
  sunPhi: number;
  /** its elevation, degrees */
  sunElev: number;
  /** mean colour 0–8° above the horizon (linear, as stored) */
  horizon: [number, number, number];
}

/** made by the offline converter (sky_ldr.py: see the commit that added the panoramas) */
export const SKY_PHOTOS = {
  day: { file: 'day', sunPhi: 0.5975, sunElev: 47.86, horizon: [0.257, 0.2802, 0.3459] },
  dusk: { file: 'dusk', sunPhi: 0.7033, sunElev: 4.61, horizon: [0.2247, 0.2052, 0.194] },
  night: { file: 'night', sunPhi: 0.622, sunElev: 17.01, horizon: [0.2074, 0.2466, 0.2958] },
  overcast: { file: 'overcast', sunPhi: 0.5147, sunElev: 23.07, horizon: [0.2661, 0.2843, 0.3203] },
} satisfies Record<string, SkyPhoto>;

export type SkyWeather = 'clear' | 'overcast';

export interface PhotoSkyParams {
  /** day / dusk / night shares (sum 1) */
  moment: [number, number, number];
  /** 0 … 1 the blue hour: the sunset's picture fades and cools once the sun is down */
  blue?: number;
  /** unit vector to the sun */
  sunDir: THREE.Vector3;
  /** unit vector to the moon light (night) */
  moonDir: THREE.Vector3;
  /** sun colour (linear) and how strong its glow is (0 below the horizon) */
  sunColor: THREE.Color;
  glow: number;
  weather: SkyWeather;
}

// The panoramas are mapped through the sphere's own uv (u = longitude, v = polar angle, both linear
// per vertex), so the fragment shader needs no atan / asin and no seam fix: on a software renderer that
// is most of the cost of a full-screen sky. Each photo's turn is an offset in u (textures repeat in u).
const VERT = /* glsl */ `
uniform vec3 turn;
varying vec3 vDir;
varying vec3 vU;
varying float vV;
const float PI = 3.141592653589793;
const float LOW = ${((LOW * Math.PI) / 180).toFixed(6)};
void main() {
  vDir = position;
  // SphereGeometry: longitude atan2(z, x) = PI - 2 PI uv.x, elevation = PI (uv.y - 0.5)
  vU = turn / ( 2.0 * PI ) - uv.x;
  vV = ( PI * ( uv.y - 0.5 ) + LOW ) / ( 0.5 * PI + LOW );
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  // on the far plane: drawn after the scene (see renderOrder), only where nothing else was drawn
  gl_Position.z = gl_Position.w;
}`;

const FRAG = /* glsl */ `
uniform sampler2D sky0;
uniform sampler2D sky1;
uniform sampler2D sky2;
uniform vec3 weight;
uniform vec3 gain;
uniform vec3 tint1;
uniform vec3 tint2;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform vec3 glow;
uniform vec4 haze;
varying vec3 vDir;
varying vec3 vU;
varying float vV;

void main() {
  vec3 d = normalize( vDir );
  vec3 c = vec3( 0.0 );
  float v = clamp( vV, 0.0, 1.0 );
  if ( weight.x > 0.001 ) c += texture2D( sky0, vec2( vU.x, v ) ).rgb * gain.x * weight.x;
  if ( weight.y > 0.001 ) c += texture2D( sky1, vec2( vU.y, v ) ).rgb * gain.y * weight.y * tint1;
  if ( weight.z > 0.001 ) c += texture2D( sky2, vec2( vU.z, v ) ).rgb * gain.z * weight.z * tint2;
  // the air low over the horizon: the sky fades into the haze that far things on the ground fade into
  // (the world has no hard edge against it), and all of it below the horizon
  c = mix( c, haze.rgb, haze.a * exp( - 12.0 * max( d.y, 0.0 ) ) );
  // our sun: a disc and two glow lobes (aureole + wide forward scattering), none below the horizon
  float s = max( dot( d, sunDir ), 0.0 );
  float above = smoothstep( -0.04, 0.03, d.y );
  float disc = smoothstep( 0.99996, 0.999985, s );
  c += sunColor * ( disc * glow.z + pow( s, 90.0 ) * glow.x + pow( s, 7.0 ) * glow.y ) * above;
  gl_FragColor = vec4( c, 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const _white = new THREE.Color(1, 1, 1);
const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
blank.needsUpdate = true;

/** What the sky is drawn with; the water (render/Water.ts) mirrors the same sky. */
export const skyUniforms = {
  sky0: { value: blank as THREE.Texture },
  sky1: { value: blank as THREE.Texture },
  sky2: { value: blank as THREE.Texture },
  weight: { value: new THREE.Vector3() },
  turn: { value: new THREE.Vector3() },
  gain: { value: new THREE.Vector3(1, 1, 1) },
  tint1: { value: new THREE.Color(1, 1, 1) },
  tint2: { value: new THREE.Color(0.62, 0.78, 1.15) },
  sunDir: { value: new THREE.Vector3(0, 1, 0) },
  sunColor: { value: new THREE.Color(1, 1, 1) },
  glow: { value: new THREE.Vector3() },
  haze: { value: new THREE.Vector4(0, 0, 0, 0) },
  /** 1 once the pictures are on screen */
  skyOn: { value: 0 },
};

export class PhotoSky {
  readonly mesh: THREE.Mesh;
  /** all pictures are in (the mesh is then visible; it is drawn once its shader is ready) */
  ready = false;
  private material: THREE.ShaderMaterial;
  private textures = new Map<string, THREE.Texture>();
  private loading = false;
  /** the horizon colour of the blend at the last update (linear), for the haze */
  readonly horizon = new THREE.Color();
  /** brightness of the night photo (it is far brighter than a town's night sky) */
  nightGain = 0.06;
  dayGain = 2.1;
  duskGain = 1.55;
  overcastGain = 1.6;

  constructor() {
    this.material = new THREE.ShaderMaterial({
      name: 'PhotoSky',
      uniforms: skyUniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(950, 96, 48), this.material);
    this.mesh.name = 'photo-sky';
    this.mesh.frustumCulled = false;
    // last of the opaque objects (as three's Sky, which sorts last by its distance): the depth test then
    // skips every pixel the scene already covers instead of shading the whole screen first
    this.mesh.renderOrder = 10;
    this.mesh.visible = false;
  }

  /** Start loading the panoramas (once; in idle time; nothing in Node). */
  load(): void {
    if (this.loading || !hasDom) return;
    this.loading = true;
    whenIdle(() => {
      const files = Object.values(SKY_PHOTOS).map((p) => p.file);
      Promise.all(
        files.map((f) =>
          loadTexture(`sky/${f}.webp`, { srgb: true, anisotropy: 4 }).then((t) => {
            // (each panorama gets its own copy: the loader's shared texture repeats, a sky must clamp in v)
            const u = t.clone();
            u.wrapS = THREE.RepeatWrapping;
            u.wrapT = THREE.ClampToEdgeWrapping;
            u.minFilter = THREE.LinearMipmapLinearFilter;
            u.generateMipmaps = true;
            u.needsUpdate = true;
            this.textures.set(f, u);
          }),
        ),
      )
        .then(() => {
          this.ready = true;
          this.mesh.visible = true;
        })
        .catch((err) => console.warn('photographed sky unavailable, keeping the procedural one', err));
    }, 3000);
  }

  /** The photo sky is on screen (loaded, compiled and not waiting on the warm-up layer). */
  drawn(camera: THREE.Camera): boolean {
    return this.ready && this.mesh.visible && this.mesh.layers.test(camera.layers);
  }

  update(p: PhotoSkyParams, camera: THREE.Camera): void {
    this.mesh.position.copy(camera.position);
    if (!this.ready) return;
    const u: Record<string, THREE.IUniform> = this.material.uniforms;
    u.skyOn.value = this.drawn(camera) ? 1 : 0;
    const first = p.weather === 'overcast' ? SKY_PHOTOS.overcast : SKY_PHOTOS.day;
    const photos: SkyPhoto[] = [first, SKY_PHOTOS.dusk, SKY_PHOTOS.night];
    const gains = [p.weather === 'overcast' ? this.overcastGain : this.dayGain, this.duskGain, this.nightGain];
    const sunPhi = Math.atan2(p.sunDir.z, p.sunDir.x);
    const moonPhi = Math.atan2(p.moonDir.z, p.moonDir.x);
    for (let i = 0; i < 3; i++) {
      u[`sky${i}`].value = this.textures.get(photos[i].file);
      // direction d shows the photo at azimuth(d) + turn: our sun (moon) shows the photo's
      (u.turn.value as THREE.Vector3).setComponent(i, photos[i].sunPhi - (i === 2 ? moonPhi : sunPhi));
      (u.gain.value as THREE.Vector3).setComponent(i, gains[i]);
    }
    const [day, dusk, night] = p.moment;
    (u.weight.value as THREE.Vector3).set(day, dusk, night);
    const bl = p.blue ?? 0;
    const t1 = (u.tint1.value as THREE.Color).setRGB(1 - 0.72 * bl, 1 - 0.63 * bl, 1 - 0.42 * bl);
    (u.sunDir.value as THREE.Vector3).copy(p.sunDir);
    (u.sunColor.value as THREE.Color).copy(p.sunColor);
    // overcast: the sun is hidden behind the clouds (a soft brightening only)
    const clear = p.weather === 'overcast' ? 0 : 1;
    (u.glow.value as THREE.Vector3).set((0.9 + dusk * 1.6) * p.glow * clear, (0.1 + dusk * 0.5) * p.glow * (0.4 + 0.6 * clear), 60 * p.glow * clear);
    const hz = this.horizon.setRGB(0, 0, 0);
    const t2 = u.tint2.value as THREE.Color;
    photos.forEach((ph, i) => {
      const w = p.moment[i] * gains[i];
      const t = i === 2 ? t2 : i === 1 ? t1 : _white;
      hz.r += ph.horizon[0] * w * t.r;
      hz.g += ph.horizon[1] * w * t.g;
      hz.b += ph.horizon[2] * w * t.b;
    });
  }

  /** The haze colour of the scene (its fog) and how much of the horizon it takes. */
  setHaze(c: THREE.Color, amount: number): void {
    (this.material.uniforms.haze.value as THREE.Vector4).set(c.r, c.g, c.b, amount);
  }

  dispose(): void {
    skyUniforms.skyOn.value = 0;
    for (const k of ['sky0', 'sky1', 'sky2'] as const) skyUniforms[k].value = blank;
    this.material.dispose();
    this.mesh.geometry.dispose();
    for (const t of this.textures.values()) t.dispose();
  }
}
