import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { assetUrl, hasDom, whenIdle } from '../../assets/loader';
import type { PhotoLayer } from './SkyEnvironment';

/**
 * Image-based light from photographed skies (CC0 HDRIs, see public/assets/CREDITS.md): a day sky, a
 * sunset and a night city, blended by the time of day by SkyEnvironment. The visible sky stays procedural.
 *
 * Each photo is prepared once, in idle time after it has loaded: its own sun is clamped away (our sun's
 * glow is added where it really is) and it is pre-filtered (PMREM). Per frame only the blend weights,
 * the turn towards our sun and a normalisation change: every photo lights an upward-facing surface as
 * much as the procedural sky does at that moment (exposure stays as tuned), keeping `ownColor` of its
 * own colour balance, and the procedural ground replaces the lower hemisphere where a photo has none.
 * Used only where the device and the network allow it (see assets/tiers.ts); until the photos are ready
 * (and in Node) the procedural gradient lights the scene.
 */

interface Source {
  file: string;
  /** how much of the lower hemisphere is replaced by the procedural ground colour */
  ground: number;
  /** pre-filtered, sun-clamped photo */
  env: THREE.WebGLCubeRenderTarget | null;
  /** azimuth of the brightest region (radians, three's equirect convention) */
  sunPhi: number;
  /** luminance clamp (removes the photographed sun) */
  clamp: number;
  /** cosine-weighted mean colour of the upper hemisphere (what lights an upward-facing surface) */
  irr: THREE.Color;
}

const FILES: [string, number][] = [
  ['kloofendal_48d_partly_cloudy_puresky_1k.hdr', 1],
  ['highway_bridge_sunset_1k.hdr', 0.55],
  ['modern_buildings_night_1k.hdr', 0.45],
];

export interface HdriParams {
  /** weights of the day, sunset and night photos (sum 1) */
  weights: [number, number, number];
  /** cosine-weighted mean colour of the procedural sky at this time: the photos are matched to it */
  skyIrradiance: THREE.Color;
  /** how much of the photos' own colour is kept (0 = the procedural colour, 1 = the photo's) */
  ownColor: number;
  sunDir: THREE.Vector3;
}

const lum = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

export class HdriEnvironment {
  ready = false;
  onReady: (() => void) | null = null;
  private sources: Source[] = FILES.map(([file, ground]) => ({ file, ground, env: null, sunPhi: 0, clamp: 100, irr: new THREE.Color(1, 1, 1) }));
  private layers: PhotoLayer[] = [];
  private loading = false;
  private disposed = false;

  constructor(private renderer: THREE.WebGLRenderer) {}

  /** Start loading the photos (once; nothing happens in Node). */
  load(): void {
    if (this.loading || !hasDom) return;
    this.loading = true;
    void this.fetch();
  }

  /** The graphics card lost everything: the filtered skies are made again from the photos. */
  restore(): void {
    if (!this.ready) return;
    this.ready = this.loading = false;
    this.layers = [];
  }

  private async fetch(): Promise<void> {
    let textures: THREE.DataTexture[];
    try {
      const { HDRLoader } = await import('three/examples/jsm/loaders/HDRLoader.js');
      const loader = new HDRLoader();
      textures = await Promise.all(
        this.sources.map(async (s) => {
          const tex = (await loader.loadAsync(assetUrl(`hdri/${s.file}`))) as THREE.DataTexture;
          tex.mapping = THREE.EquirectangularReflectionMapping;
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.generateMipmaps = false;
          analyse(tex, s);
          return tex;
        }),
      );
    } catch (err) {
      console.warn('HDRI environment unavailable, keeping the procedural one', err);
      return;
    }
    // one photo per idle slot: pre-filtering is a burst of GPU work
    const next = (i: number) => {
      if (this.disposed) return;
      if (i >= textures.length) {
        this.ready = true;
        this.onReady?.();
        return;
      }
      try {
        this.sources[i].env = this.prefilter(textures[i], this.sources[i].clamp);
      } catch (err) {
        console.warn('HDRI environment unavailable, keeping the procedural one', err);
        return;
      } finally {
        textures[i].dispose();
      }
      whenIdle(() => next(i + 1), 4000);
    };
    whenIdle(() => next(0), 4000);
  }

  /** The photo without its sun, pre-filtered. */
  private prefilter(tex: THREE.DataTexture, clamp: number): THREE.WebGLCubeRenderTarget {
    const r = this.renderer;
    const flat = new THREE.WebGLRenderTarget(512, 256, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
    flat.texture.mapping = THREE.EquirectangularReflectionMapping;
    const material = new THREE.ShaderMaterial({
      name: 'HdriClamp',
      uniforms: { tPhoto: { value: tex }, clampLum: { value: clamp } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
      fragmentShader: /* glsl */ `
        uniform sampler2D tPhoto;
        uniform float clampLum;
        varying vec2 vUv;
        void main() {
          vec3 c = max( texture2D( tPhoto, vUv ).rgb, vec3( 0.0 ) );
          float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
          if ( l > clampLum ) c *= clampLum / l;
          gl_FragColor = vec4( c, 1.0 );
        }`,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new FullScreenQuad(material);
    const prev = r.getRenderTarget();
    r.setRenderTarget(flat);
    quad.render(r);
    r.setRenderTarget(prev);
    const pmrem = new THREE.PMREMGenerator(r);
    const env = pmrem.fromEquirectangular(flat.texture);
    pmrem.dispose();
    quad.dispose();
    material.dispose();
    flat.dispose();
    return env;
  }

  /** The photo layers for SkyEnvironment at this moment (empty until ready). */
  photos(p: HdriParams): PhotoLayer[] {
    if (!this.ready) return [];
    const sunPhi = Math.atan2(p.sunDir.z, p.sunDir.x);
    const want = p.skyIrradiance;
    this.sources.forEach((s, i) => {
      const layer = (this.layers[i] ??= { texture: s.env!.texture, turn: 0, scale: new THREE.Vector3(), groundMix: s.ground, weight: 0 });
      const w = p.weights[i];
      const kl = lum(want) / Math.max(1e-5, lum(s.irr));
      const mixc = (a: number, b: number) => w * (kl + (a / Math.max(1e-5, b) - kl) * (1 - p.ownColor));
      layer.scale.set(mixc(want.r, s.irr.r), mixc(want.g, s.irr.g), mixc(want.b, s.irr.b));
      layer.weight = w;
      // direction d of the environment shows the photo at azimuth(d) + turn: our sun shows the photo's
      layer.turn = s.sunPhi - sunPhi;
    });
    return this.layers;
  }

  dispose(): void {
    this.disposed = true;
    for (const s of this.sources) s.env?.dispose();
  }
}

/** Sun azimuth, a clamp that removes the photographed sun and the mean sky colour. */
function analyse(tex: THREE.DataTexture, s: Source): void {
  const img = tex.image as { data: Uint16Array | Float32Array; width: number; height: number };
  const { width: w, height: h, data } = img;
  const half = tex.type === THREE.HalfFloatType;
  const get = (i: number) => (half ? THREE.DataUtils.fromHalfFloat((data as Uint16Array)[i]) : (data as Float32Array)[i]);
  const lums: number[] = [];
  let best = -1;
  let bestX = 0;
  // (rows are stored top first; the texture is flipped on upload)
  const step = 2;
  for (let y = 0; y < h / 2; y += step) {
    const lat = (0.5 - (y + 0.5) / h) * Math.PI;
    const wgt = Math.cos(lat);
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const l = 0.2126 * get(i) + 0.7152 * get(i + 1) + 0.0722 * get(i + 2);
      if (!(l >= 0) || !isFinite(l)) continue;
      lums.push(l);
      // brightest region, a little smoothed by preferring lower latitudes when equal
      if (l * (0.6 + 0.4 * wgt) > best) {
        best = l * (0.6 + 0.4 * wgt);
        bestX = x;
      }
    }
  }
  const sorted = lums.slice().sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 1;
  const clamp = median * 12;
  // cosine-weighted (towards the zenith) mean colour, sun clamped
  let r = 0;
  let g = 0;
  let b = 0;
  let cw = 0;
  for (let y = 0; y < h / 2; y += step) {
    const lat = (0.5 - (y + 0.5) / h) * Math.PI;
    const wgt = Math.cos(lat) * Math.sin(lat);
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      let cr = get(i);
      let cg = get(i + 1);
      let cb = get(i + 2);
      if (!(cr >= 0 && cg >= 0 && cb >= 0) || !isFinite(cr + cg + cb)) continue;
      const l = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
      if (l > clamp) {
        cr *= clamp / l;
        cg *= clamp / l;
        cb *= clamp / l;
      }
      r += cr * wgt;
      g += cg * wgt;
      b += cb * wgt;
      cw += wgt;
    }
  }
  s.irr.setRGB(r / cw, g / cw, b / cw);
  s.clamp = clamp;
  s.sunPhi = ((bestX + 0.5) / w - 0.5) * Math.PI * 2;
}
