import * as THREE from 'three';
import type { ShadowVolume } from './StaticBatches';

export interface LampSource {
  id: string;
  pos: THREE.Vector3;
  color: string;
  /** catalog intensity (candela-ish, tuned for a dark room) */
  intensity: number;
  distance: number;
  /** false: the source draws its own glow (e.g. street lamps batched by the road view) */
  glow?: boolean;
  /** lamps out in the open: height of the ground they light (their pools are painted: render/StreetGlow.ts) */
  ground?: number;
}

/**
 * Lights have a size: three's point / spot light falloff 1 / max(d², 0.01) gives the lamp's own head,
 * shade and pole – centimetres from the light – up to 100× the light's intensity. Those few pixels were
 * the brightest of the frame by far, so bloom turned them into big halos that pulsed and blinked as
 * sub-pixel motion showed or hid them (street lamps at night). A source radius of 25 cm,
 * 1 / (d² + r²), keeps them sane and changes nothing a metre away (−6 %) or further.
 */
const FALLOFF = 'float distanceFalloff = 1.0 / max( pow( lightDistance, decayExponent ), 0.01 );';
if (THREE.ShaderChunk.lights_pars_begin.includes(FALLOFF)) {
  THREE.ShaderChunk.lights_pars_begin = THREE.ShaderChunk.lights_pars_begin.replace(
    FALLOFF,
    'float distanceFalloff = 1.0 / ( pow( lightDistance, decayExponent ) + 0.0625 );',
  );
}

/** point lights in the pool at most (the presets may use fewer: `setPoolSize`) */
export const POOL = 8;
const STREET_LIFT = 0.15;
/** brightness of the glow sprites */
const GLOW = 2.4;
/** lamps reaching further than this never cast shadows */
const SHADOW_RANGE = 10;

interface Slot {
  light: THREE.PointLight;
  source: LampSource | null;
  target: number;
}
/** catalog intensities are scaled down: by day a lamp only adds a faint pool of light */
const DAY_SCALE = 0.025;
const NIGHT_SCALE = 0.075;
/** street lamps (they reach further than any room) burn this much brighter than their catalog intensity */
const STREET = 5.5;
/** what a lamp's catalog intensity comes to at night (see `strength` in `update`) */
export const nightPower = (s: Pick<LampSource, 'intensity' | 'distance'>): number => s.intensity * NIGHT_SCALE * (s.distance > 15 ? STREET : 1);

let glowTexture: THREE.CanvasTexture | null = null;
function glowMap(): THREE.CanvasTexture {
  if (glowTexture) return glowTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  // a hot core with a fast, smooth fall-off (glare around a bulb, not a lit disc)
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.07, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.2, 'rgba(255,255,255,0.3)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.07)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  glowTexture = new THREE.CanvasTexture(c);
  return glowTexture;
}

function glowAt(sprite: THREE.Sprite, src: LampSource): void {
  // (bright enough to drive the bloom: the soft, steady sprite makes the lamp's halo, not the
  // few pixels of the fixture next to the light)
  sprite.material.color.set(src.color).multiplyScalar(GLOW);
  sprite.position.copy(src.pos);
  sprite.scale.setScalar((0.18 + Math.sqrt(src.intensity) * 0.024) * 1.7);
}

function lightAt(light: THREE.PointLight, src: LampSource): void {
  light.position.copy(src.pos);
  // a street light sits a little up inside its head: the diffuser under the bulb faces away from
  // it instead of being lit from centimetres away (a blown-out sliver that made the halo blink)
  if (src.distance > 15) light.position.y += STREET_LIFT;
  light.color.set(src.color);
  light.distance = src.distance;
}

/**
 * Lamps. Every lamp that is on shows a glow, but real-time lights are expensive (and changing
 * their number recompiles every shader), so a fixed pool of point lights is handed to the lamps
 * nearest to the viewer and faded in and out.
 */
export class LightManager {
  readonly group = new THREE.Group();
  private pool: Slot[] = [];
  /** the first `shadowSlots` lights of the pool cast shadows */
  private shadowSlots = 0;
  /** lights of the pool in use (the rest are out of the scene's light list) */
  private size = POOL;
  private frame = 0;
  private glows = new Map<string, THREE.Sprite>();
  private sources: LampSource[] = [];
  /** switches flipped by the player: id -> on/off (otherwise lamps follow the time of day) */
  private overrides = new Map<string, boolean>();
  private timer = 0;
  /** changes whenever a lamp was added, removed or switched by hand */
  version = 0;
  /** headlights of the vehicle being driven */
  readonly headlight = new THREE.SpotLight('#fff3d6', 0, 55, 0.46, 0.6, 1.25);

  constructor() {
    for (let i = 0; i < POOL; i++) {
      const light = new THREE.PointLight('#ffffff', 0, 8, 2);
      this.group.add(light);
      this.pool.push({ light, source: null, target: 0 });
    }
    this.group.add(this.headlight, this.headlight.target);
  }

  setSources(list: LampSource[]): void {
    this.sources = list;
    this.version++;
    const byId = new Map(list.map((s) => [s.id, s]));
    for (const [id, sprite] of this.glows) {
      const src = byId.get(id);
      if (src && src.glow !== false) glowAt(sprite, src);
      else {
        this.group.remove(sprite);
        sprite.material.dispose();
        this.glows.delete(id);
      }
    }
    // (a lamp that was moved or painted takes its light along)
    for (const slot of this.pool) {
      if (!slot.source) continue;
      slot.source = byId.get(slot.source.id) ?? null;
      if (slot.source) lightAt(slot.light, slot.source);
    }
    this.timer = 0;
  }

  get list(): readonly LampSource[] {
    return this.sources;
  }

  isOn(id: string, night: number): boolean {
    return this.overrides.get(id) ?? night > 0.45;
  }

  /** Flip a lamp's switch; returns the new state. */
  toggle(id: string, night: number): boolean {
    const next = !this.isOn(id, night);
    this.overrides.set(id, next);
    this.version++;
    this.timer = 0;
    return next;
  }

  /**
   * How much lamp light reaches a point, relative to one ordinary lamp a couple of meters away
   * (lamps behind walls count too – it is only used to let the camera's exposure adapt).
   */
  brightnessAt(p: THREE.Vector3, night: number): number {
    let sum = 0;
    for (const s of this.sources) {
      if (!this.isOn(s.id, night)) continue;
      const d2 = s.pos.distanceToSquared(p);
      if (d2 > s.distance * s.distance) continue;
      sum += s.intensity / (4 + d2);
    }
    return sum / 12;
  }

  update(dt: number, focus: THREE.Vector3, night: number): void {
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.25;
      const on = this.sources.filter((s) => this.isOn(s.id, night));
      // glows
      const lit = new Set(on.map((s) => s.id));
      for (const s of on) {
        if (s.glow === false || this.glows.has(s.id)) continue;
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowMap(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        glowAt(sprite, s);
        this.group.add(sprite);
        this.glows.set(s.id, sprite);
      }
      for (const [id, sprite] of this.glows) sprite.visible = lit.has(id);
      // the nearest lamps get the real lights
      // far-reaching lamps (street lights) matter from further away than a bedside lamp
      const score = (s: LampSource) => s.pos.distanceTo(focus) / s.distance;
      on.sort((a, b) => score(a) - score(b));
      const size = this.size;
      const wanted = on.slice(0, size);
      const scale = DAY_SCALE + (NIGHT_SCALE - DAY_SCALE) * night;
      // the farthest lamps of the pool fade out before they lose their light to a nearer one: walking down
      // a street, lamps hand their light over smoothly instead of switching their pools of light on and
      // off (which flickered)
      const cutoff = on.length > size ? score(on[size]) : Infinity;
      const fade = (src: LampSource) => (cutoff === Infinity ? 1 : Math.max(0, Math.min(1, (cutoff - score(src)) / (cutoff * 0.3))));
      const strength = (src: LampSource) => src.intensity * scale * (src.distance > 15 ? 2 + (STREET - 2) * night : 1) * fade(src);
      // the shadow-casting slots (if any) take the nearest lamps; the others take the rest. A lamp that
      // moves into a shadow slot cross-fades from its old slot.
      const casters = this.pool.slice(0, this.shadowSlots);
      const plain = this.pool.slice(this.shadowSlots, size);
      const assign = (slots: Slot[], want: LampSource[]) => {
        const ids = new Set(want.map((w) => w.id));
        for (const slot of slots) slot.target = slot.source && ids.has(slot.source.id) ? strength(slot.source) : 0;
        const held = new Set(slots.filter((sl) => sl.source && ids.has(sl.source.id)).map((sl) => sl.source!.id));
        for (const src of want) {
          if (held.has(src.id) || strength(src) <= 0) continue;
          const free = slots.find((slot) => slot.light.intensity < 1e-3 && (slot.target === 0 || !slot.source));
          if (!free) break;
          free.source = src;
          free.target = strength(src);
          lightAt(free.light, src);
        }
      };
      // (only room-sized lamps: a street light's shadow cube would cover half the street – too costly)
      assign(casters, wanted.filter((w) => w.distance <= SHADOW_RANGE).slice(0, casters.length));
      const cast = new Set(casters.filter((sl) => sl.source && sl.target > 0).map((sl) => sl.source!.id));
      assign(
        plain,
        wanted.filter((w) => !cast.has(w.id)),
      );
    }
    const k = Math.min(1, dt * 6);
    this.frame++;
    for (const [i, slot] of this.pool.entries()) {
      slot.light.intensity += (slot.target - slot.light.intensity) * k;
      if (slot.target === 0 && slot.light.intensity < 1e-3) {
        slot.light.intensity = 0;
        slot.source = null;
      }
      // shadow maps of lit casters: refreshed every other frame (furniture rarely moves; people and pets do)
      if (i < this.shadowSlots) slot.light.shadow.needsUpdate = !slot.light.shadow.map || (slot.light.intensity > 1e-3 && this.frame % 2 === 0);
    }
  }

  /**
   * Use `n` point lights (1…8). Every lit material's shader loops over all point lights, so fewer is
   * cheaper per pixel – but the number is part of every shader program: change it only together with a
   * quality preset (which recompiles them anyway). Unused lights are hidden (out of the light list).
   */
  setPoolSize(n: number): void {
    n = Math.max(1, Math.min(POOL, Math.floor(n)));
    if (n === this.size) return;
    this.size = n;
    this.pool.forEach((slot, i) => {
      const on = i < n;
      slot.light.visible = on;
      if (!on) {
        slot.light.intensity = 0;
        slot.target = 0;
        slot.source = null;
      }
    });
    if (this.shadowSlots > n) this.setShadowCasters(n);
    this.timer = 0;
  }

  get poolSize(): number {
    return this.size;
  }

  /** Where the shadow-casting lamps' maps see (their light's reach), for culling the casters. */
  shadowReach(out: ShadowVolume[]): void {
    for (let i = 0; i < this.shadowSlots; i++) {
      const l = this.pool[i].light;
      if (!l.visible || !l.castShadow) continue;
      const at = l.position.clone();
      if (l.parent) at.applyMatrix4(l.parent.matrixWorld);
      out.push({ sphere: new THREE.Sphere(at, l.distance || l.shadow.camera.far) });
    }
  }

  /**
   * Let the `n` lamps nearest to the viewer cast soft shadows (0 = none). Their number is fixed so that
   * switching lamps on and off never recompiles shaders; the maps are only rendered while lit.
   */
  setShadowCasters(n: number): void {
    n = Math.max(0, Math.min(this.size, Math.floor(n)));
    if (n === this.shadowSlots) return;
    this.shadowSlots = n;
    this.pool.forEach((slot, i) => {
      const light = slot.light;
      const cast = i < n;
      if (light.castShadow === cast) return;
      light.castShadow = cast;
      light.shadow.map?.dispose();
      light.shadow.map = null;
      if (cast) {
        light.shadow.mapSize.set(512, 512);
        light.shadow.bias = -0.004;
        light.shadow.normalBias = 0.02;
        light.shadow.radius = 5;
        light.shadow.camera.near = 0.08;
        light.shadow.autoUpdate = false;
        light.shadow.needsUpdate = true;
      }
      // a lamp moving between slots must not be lit twice for long
      slot.target = 0;
    });
  }
}
