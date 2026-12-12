/**
 * Sound contract. Everything is synthesized with the Web Audio API at runtime (no audio files).
 * The engine must be completely silent and side-effect free until `unlock()` was called from a
 * user gesture, and every method must be a safe no-op when Web Audio is unavailable.
 */
export type Surface = 'wood' | 'tile' | 'carpet' | 'grass' | 'asphalt' | 'stone' | 'sand' | 'water' | 'metal';

export type Sfx =
  | 'click'
  | 'place'
  | 'delete'
  | 'door-open'
  | 'door-close'
  | 'door-slide'
  | 'switch-on'
  | 'switch-off'
  | 'sit'
  | 'stand'
  | 'jump'
  | 'land'
  | 'star'
  | 'success'
  | 'fanfare'
  | 'camera'
  | 'whoosh'
  | 'pass-by'
  | 'horn'
  | 'bus-horn'
  | 'bike-bell'
  | 'splash'
  | 'flush'
  | 'bell'
  | 'squeak'
  | 'kick'
  | 'bounce'
  | 'goal'
  | 'bark'
  | 'meow'
  | 'purr'
  | 'yawn'
  // vehicle damage: crumpling metal, a lamp's glass breaking, a wrench repairing
  | 'crunch'
  | 'glass'
  | 'repair';

/** Continuous sounds that are switched on and off (the last four: emergency sirens and the ice-cream van's tune). */
export type Loop = 'tv' | 'tap' | 'shower' | 'washing' | 'fan' | 'stove' | 'fountain' | 'swing' | 'siren-police' | 'siren-ambulance' | 'siren-fire' | 'ice-cream';

export interface SfxOptions {
  /** 0…1, default 1 */
  volume?: number;
  /** playback pitch factor, default 1 */
  pitch?: number;
  /** -1 (left) … 1 (right) */
  pan?: number;
  /** Listener-local metres at onset and after 0.8 seconds for moving street sounds. */
  position?: { x: number; y: number; z: number };
  destination?: { x: number; y: number; z: number };
}

export interface Ambience {
  /** 0 = deep indoors … 1 = outdoors */
  outdoor: number;
  /** 0 = day … 1 = night (birds fade out, crickets fade in) */
  night: number;
  /** 0…1 wind / air movement, default small */
  wind?: number;
  /** 0…1 rain intensity */
  rain?: number;
}

export interface VehicleSound {
  model?: string;
  kind: 'car' | 'bus' | 'bicycle' | 'scooter' | 'other' | 'motorcycle' | 'quad' | 'truck';
  /** optional engine character (catalog `VehicleSpec.engine`); default from `kind` */
  engine?: 'petrol' | 'diesel' | 'electric' | 'moped' | 'sport' | 'vtwin' | 'dirt' | 'kart' | 'quad' | 'truck';
  /** m/s */
  speed: number;
  /** 0…1 accelerator */
  throttle: number;
  /** Optional engine speed, 0…1 of the redline (the driving simulation's gearbox; without it the sound guesses from `speed`) */
  rpm?: number;
  /** Optional gear (−1 = reverse); a change is heard as a shift */
  gear?: number;
  /** Optional 0…1 how hard the tyres slide (screech) */
  skid?: number;
  /** Optional: an aircraft's engine (propeller, jet, helicopter rotor); `rpm` is then the propeller / rotor speed */
  aircraft?: 'prop' | 'jet' | 'rotor';
}

export interface AudioEngine {
  /** Create / resume the AudioContext. Must be called from a user gesture; safe to call repeatedly. */
  unlock(): void;
  readonly unlocked: boolean;
  muted: boolean;
  /** master volume 0…1 */
  volume: number;
  play(sfx: Sfx, opts?: SfxOptions): void;
  /** One footstep on a surface; `strength` ~0.5 walking, 1 running or landing. */
  footstep(surface: Surface, strength?: number): void;
  /** A piano note (MIDI number, 60 = middle C). */
  note(midi: number, duration?: number): void;
  /** Smoothly move the ambient bed (birds, wind, crickets, room tone, rain) to these levels. */
  setAmbience(a: Ambience): void;
  /** Engine / drivetrain sound of the vehicle being driven; null = none. Call every frame while driving. */
  setVehicle(v: VehicleSound | null): void;
  /** Switch a continuous sound on or off; `volume` 0…1 (e.g. scaled by distance). */
  setLoop(loop: Loop, on: boolean, volume?: number): void;
  /** Stop every loop, the vehicle and fade the ambience out (leaving walk mode). */
  silence(): void;
}
