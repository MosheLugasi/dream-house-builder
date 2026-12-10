/**
 * Kid-friendly traffic: pedestrians and animals always get out of the way of a vehicle (they are never
 * run over). Pure: plan coordinates (x, y), headings as in walk mode (forward = (sin h, cos h)).
 */

/** a vehicle as the people around it see it */
export interface Mover {
  x: number;
  y: number;
  heading: number;
  /** forward speed, m/s (negative: reversing) */
  speed: number;
  /** half width / half length, m */
  hw: number;
  hd: number;
}

/** how far ahead (s of driving) somebody starts stepping aside */
const LOOK_AHEAD = 1.3;
/** quick sidestep speed, m/s */
const STEP = 3.6;

/**
 * Move `p` out of `car`'s way for this frame: writes the step into `out` and returns true when it had to.
 * Somebody in the path ahead steps sideways (away from the centre line); somebody the car overlaps is put
 * just outside it.
 */
export function dodge(p: { x: number; y: number }, car: Mover, dt: number, out: { x: number; y: number }, margin = 0.45): boolean {
  out.x = 0;
  out.y = 0;
  const fx = Math.sin(car.heading);
  const fy = Math.cos(car.heading);
  // (left of the vehicle: +X local = (cos h, -sin h))
  const lx = fy;
  const ly = -fx;
  const dx = p.x - car.x;
  const dy = p.y - car.y;
  const along = dx * fx + dy * fy;
  const side = dx * lx + dy * ly;
  const reach = car.hw + margin;
  if (Math.abs(side) >= reach) return false;
  const moving = Math.abs(car.speed) > 0.6;
  const ahead = car.speed >= 0 ? car.hd + margin + (moving ? car.speed * LOOK_AHEAD : 0) : car.hd + margin;
  const behind = car.speed < 0 ? car.hd + margin + (moving ? -car.speed * LOOK_AHEAD : 0) : car.hd + margin;
  if (along > ahead || along < -behind) return false;
  const dir = side >= 0 ? 1 : -1;
  const inside = Math.abs(along) < car.hd + 0.15 && Math.abs(side) < car.hw + 0.15;
  // overlapping: out at once; in the path: a quick sidestep (faster the closer it is)
  const need = reach - Math.abs(side);
  const step = inside ? need : Math.min(need, STEP * dt * (moving ? 1 : 0));
  if (step <= 0) return false;
  out.x = lx * dir * step;
  out.y = ly * dir * step;
  return true;
}
