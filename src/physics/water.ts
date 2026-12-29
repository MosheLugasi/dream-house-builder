import type { PhysMaterial } from './profile';

/**
 * Things in lakes and streams (pure): what floats and what sinks, the drag of the water, and how it slows a
 * vehicle that drives into it. 1 m³ of water weighs 1000 kg.
 */

/**
 * Density of a thing made of this, compared with water, as it goes in: furniture and bins are frames and hollow
 * shells, so less than the solid material where they hold air (< 1 floats).
 */
export const WATER_DENSITY: Readonly<Record<PhysMaterial, number>> = {
  wood: 0.6,
  plastic: 0.32,
  soft: 0.3,
  fabric: 0.75,
  rubber: 0.85,
  glass: 1.7,
  metal: 2.4,
  concrete: 2.3,
  stone: 2.5,
};

/** Upward acceleration (m/s²) of the part of a thing that is `share` under water. */
export const lift = (density: number, share: number): number => (9.81 * Math.max(0, Math.min(1, share))) / density;

/** Share of its speed a thing keeps after `h` seconds with `share` of it under water. */
export const waterDrag = (speed: number, share: number, h: number): number => Math.exp(-(1.3 + 1.6 * speed) * share * h);

/**
 * Share of its speed a vehicle keeps after `h` seconds of driving through water `depth` deep: ½ρCdA·v² on the part
 * of its front that is under water (a knee-deep ford takes a car down to jogging pace, deep water to a crawl).
 */
export function fordDrag(depth: number, width: number, height: number, clearance: number, mass: number, speed: number, h: number): number {
  const wet = Math.max(0, Math.min(height, depth) - clearance * 0.5) * width;
  return 1 / (1 + ((0.5 * 1000 * 0.9 * wet * Math.abs(speed)) / Math.max(1, mass)) * h);
}
