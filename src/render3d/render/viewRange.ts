/**
 * How far the frame looks and how much shadow it draws, by the view budget (render/budget.ts), the
 * camera's height and its speed. Pure: the engine applies the numbers.
 *
 * Every rule is neutral at the full budget on the ground, so a preset the player chose (and the upper
 * automatic steps) look exactly as before.
 */

const clampView = (view: number): number => Math.max(0.4, Math.min(1, view));

/**
 * The haze's far end and with it the far plane (m): a lower view budget pulls them in (down to 82 % at
 * the lowest budget: the hills and mountains stay, the farthest terrain chunks and woods are not drawn).
 */
export function viewWide(base: number, view: number): number {
  return Math.round(base * (0.7 + 0.3 * clampView(view)));
}

/**
 * Half side of the sun's sharp shadow square around the walker (m): tighter on a lower view budget (the
 * far shadow map, render/FarShadow.ts, carries on where it ends).
 */
export function walkShadowRange(base: number, view: number): number {
  return base * (0.5 + 0.5 * clampView(view));
}

/**
 * How far ahead of the walker the shadow square is pushed (m) at a speed (m/s): driving fast, the eye is
 * on the road ahead, and behind the car the square only covers its own shadow.
 */
export function shadowLead(speed: number, range: number): number {
  if (!(speed > 4)) return 0;
  return Math.min(range * 0.5, (speed - 4) * 0.6);
}

export interface ShadowRate {
  /** automatic quality (a preset the player chose always redraws every frame on the ground) */
  auto: boolean;
  /** the step's own rate (QualityStep.shadowEvery) */
  stepEvery: number;
  view: number;
  /** camera height above the ground (m) */
  height: number;
}

/**
 * The sun's shadow map is redrawn every n-th frame while walking. Automatic quality lowers the rate on a
 * low view budget, and high in the air (the square around the aircraft is a few pixels of the view below).
 */
export function shadowEvery(r: ShadowRate): number {
  if (!r.auto) return 1;
  let every = Math.max(1, Math.round(r.stepEvery));
  if (r.view < 0.6) every++;
  if (r.height > 40) every *= 2;
  return Math.min(6, every);
}

/** How far (m) a surface is moved towards the sun / along its normal before it is looked up in the sun's shadow map. */
export function sunShadowBias(range: number, mapSize: number): { depth: number; normal: number } {
  const texel = (2 * range) / Math.max(1, mapSize);
  return { depth: Math.min(0.126, 0.03 + 1.2 * texel), normal: Math.min(0.06, 0.012 + texel) };
}
