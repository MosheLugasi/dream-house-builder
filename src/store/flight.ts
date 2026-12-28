import { create } from 'zustand';

/**
 * The flight HUD (walk mode, while an aeroplane or a helicopter is flown – `render3d/flight/`): what the
 * instruments show and the power level the player chose (keys 1–5 / 0, or the HUD's buttons). Play state:
 * never saved. ('ride': one of the player's own designs that drives on land and water, `src/craft/`: no power levels.)
 */
export interface FlightHudState {
  /** an aircraft is being flown */
  active: boolean;
  kind: 'plane' | 'helicopter' | 'ride';
  /** engine power / collective level 0…5 (0 = idle) */
  power: number;
  /** km/h */
  speed: number;
  /** the aircraft's top speed, km/h (the airspeed dial's range) */
  top: number;
  /** height above what is below, m */
  height: number;
  /** vertical speed, m/s (+ climbing) */
  climb: number;
  /** attitude, radians: pitch (nose up +), bank (right wing down +), heading (compass: 0 = north / −y, clockwise) */
  pitch: number;
  bank: number;
  heading: number;
  /** 0…1 how close to the stall (aeroplanes) */
  stall: number;
  onGround: boolean;
  /** 1 = landing gear down (retracting gear) */
  gear: number;
  /** 0…1 damage after hard landings and bumps */
  damage: number;
  /** auto-landing in progress (E in the air) */
  autoLand: boolean;
  /** a design of the player's own is swimming */
  afloat: boolean;
  set(patch: Partial<Omit<FlightHudState, 'set' | 'setPower'>>): void;
  setPower(level: number): void;
}

export const useFlight = create<FlightHudState>((set) => ({
  active: false,
  kind: 'plane',
  power: 0,
  speed: 0,
  top: 200,
  height: 0,
  climb: 0,
  pitch: 0,
  bank: 0,
  heading: 0,
  stall: 0,
  onGround: true,
  gear: 1,
  damage: 0,
  autoLand: false,
  afloat: false,
  set: (patch) => set(patch),
  setPower: (level) => set({ power: Math.max(0, Math.min(5, Math.round(level))) }),
}));
