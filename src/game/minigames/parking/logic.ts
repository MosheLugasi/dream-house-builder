/**
 * "אלופת החנייה" – pure rules (no three.js): the five parking tasks laid out for a given vehicle,
 * "is the car inside the bay", and the points for a parked car. Plan coordinates (x east, y south);
 * a heading is the plan direction the car's FRONT points to, as an angle: (sin h, cos h).
 */

export type BayKind = 'forward' | 'between' | 'reverse' | 'parallel' | 'cones';

export interface Bay {
  kind: BayKind;
  name: string;
  icon: string;
  /** what to do, one short sentence */
  tip: string;
  /** centre (plot-local until placed) */
  x: number;
  y: number;
  /** heading the car's front must point to when parked */
  heading: number;
  /** bay size: across (w) and along (d) the car */
  w: number;
  d: number;
  /** other cars parked around it (centre + heading) */
  cars: Array<{ x: number; y: number; heading: number }>;
  /** cones around it */
  cones: Array<{ x: number; y: number }>;
}

/** plan heading pointing north (−y) / south / east / west */
export const H = { N: Math.PI, S: 0, E: Math.PI / 2, W: -Math.PI / 2 };

/**
 * The five tasks on the lot (plot-local meters of plot 'w-mid'), sized for a vehicle of
 * `carW` × `carD` meters, from easy to tricky.
 */
export function layoutBays(carW: number, carD: number): Bay[] {
  const bays: Bay[] = [];
  // 1. a wide bay, straight in (front to the north)
  {
    const w = carW + 1.5;
    const d = carD + 1.2;
    bays.push({ kind: 'forward', name: 'חנייה ישרה', icon: '⬆️', tip: 'נוסעים ישר פנימה ועוצרים באמצע', x: 9, y: 4 + d / 2, heading: H.N, w, d, cars: [], cones: [] });
  }
  // 2. between two parked cars
  {
    const w = carW + 1.0;
    const d = carD + 1.0;
    const x = 19;
    const y = 4 + d / 2;
    const off = w / 2 + carW / 2 + 0.3;
    bays.push({ kind: 'between', name: 'בין שתי מכוניות', icon: '🚗', tip: 'נכנסים בזהירות בין שתי המכוניות', x, y, heading: H.N, w, d, cars: [{ x: x - off, y, heading: H.N }, { x: x + off, y, heading: H.N }], cones: [] });
  }
  // 3. reversing in: the car ends up facing out (south)
  {
    const w = carW + 1.2;
    const d = carD + 1.0;
    const x = 33;
    const y = 4 + d / 2;
    const off = w / 2 + carW / 2 + 0.3;
    bays.push({ kind: 'reverse', name: 'חנייה ברוורס', icon: '↩️', tip: 'עוברים את המקום, ונכנסים אחורה (S) – החזית החוצה', x, y, heading: H.S, w, d, cars: [{ x: x + off, y, heading: H.S }], cones: [] });
  }
  // 4. parallel parking along the south kerb, between two cars (front to the east)
  {
    const w = carW + 0.7;
    const d = carD + 2.2;
    const x = 22;
    const y = 27 - w / 2;
    const gap = d / 2 + carD / 2 + 0.25;
    bays.push({ kind: 'parallel', name: 'חנייה מקבילה', icon: '↔️', tip: 'עוצרים ליד המכונית הקדמית ונכנסים ברוורס באלכסון', x, y, heading: H.E, w, d, cars: [{ x: x - gap, y, heading: H.E }, { x: x + gap, y, heading: H.E }], cones: [] });
  }
  // 5. a tight box of cones (front to the east)
  {
    const w = carW + 0.8;
    const d = carD + 0.8;
    const x = 43;
    const y = 15;
    const cones: Array<{ x: number; y: number }> = [];
    const n = Math.max(3, Math.round(d / 1.3));
    for (let i = 0; i <= n; i++) {
      const cx = x - d / 2 + (d * i) / n;
      cones.push({ x: cx, y: y - w / 2 - 0.25 }, { x: cx, y: y + w / 2 + 0.25 });
    }
    for (const t of [-0.5, 0, 0.5]) cones.push({ x: x + d / 2 + 0.3, y: y + t * w });
    bays.push({ kind: 'cones', name: 'בין הקונוסים', icon: '🔶', tip: 'נכנסים לקופסת הקונוסים בלי להפיל אף אחד', x, y, heading: H.E, w, d, cars: [], cones });
  }
  return bays;
}

export const wrapAngle = (a: number): number => {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
};

/** the four corners of a car (centre, heading, width × length) */
export function carCorners(x: number, y: number, heading: number, w: number, d: number): Array<{ x: number; y: number }> {
  const fx = Math.sin(heading);
  const fy = Math.cos(heading);
  const sx = -fy;
  const sy = fx;
  const out: Array<{ x: number; y: number }> = [];
  for (const [a, b] of [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ])
    out.push({ x: x + fx * (a * d) / 2 + sx * (b * w) / 2, y: y + fy * (a * d) / 2 + sy * (b * w) / 2 });
  return out;
}

/** a point in bay-local terms: `along` the bay's heading and `across` it */
export function toBay(bay: Pick<Bay, 'x' | 'y' | 'heading'>, p: { x: number; y: number }): { along: number; across: number } {
  const fx = Math.sin(bay.heading);
  const fy = Math.cos(bay.heading);
  const dx = p.x - bay.x;
  const dy = p.y - bay.y;
  return { along: dx * fx + dy * fy, across: dx * -fy + dy * fx };
}

/** every corner of the car inside the bay (with a little tolerance) */
export function insideBay(bay: Bay, car: { x: number; y: number; heading: number; w: number; d: number }, tol = 0.15): boolean {
  return carCorners(car.x, car.y, car.heading, car.w, car.d).every((c) => {
    const l = toBay(bay, c);
    return Math.abs(l.along) <= bay.d / 2 + tol && Math.abs(l.across) <= bay.w / 2 + tol;
  });
}

/** how much of the car is in the bay, 0…1 (corners inside / 4) – for "almost!" hints */
export function cornersInside(bay: Bay, car: { x: number; y: number; heading: number; w: number; d: number }): number {
  return (
    carCorners(car.x, car.y, car.heading, car.w, car.d).filter((c) => {
      const l = toBay(bay, c);
      return Math.abs(l.along) <= bay.d / 2 + 0.15 && Math.abs(l.across) <= bay.w / 2 + 0.15;
    }).length / 4
  );
}

export interface ParkScore {
  /** distance of the car's centre from the bay's centre, m */
  offset: number;
  /** angle between the car and the bay, degrees */
  angle: number;
  accuracy: number;
  straight: number;
  time: number;
  bumps: number;
  total: number;
  /** a kind word for the popup */
  word: string;
}

/**
 * Points for one parked car (at most 200): up to 100 for parking in the middle (0 at 1.5 m off), up
 * to 50 for being straight (0 at 25°), up to 50 for time (full within 15 s, 0 after 60 s), minus
 * 10 per knocked cone – but never fewer than 20: parking is always worth something.
 */
export function parkScore(bay: Bay, car: { x: number; y: number; heading: number }, seconds: number, bumps: number): ParkScore {
  const offset = Math.hypot(car.x - bay.x, car.y - bay.y);
  const angle = (Math.abs(wrapAngle(car.heading - bay.heading)) * 180) / Math.PI;
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const accuracy = Math.round(100 * clamp01(1 - offset / 1.5));
  const straight = Math.round(50 * clamp01(1 - angle / 25));
  const time = Math.round(50 * clamp01(1 - (seconds - 15) / 45));
  const total = Math.max(20, accuracy + straight + time - bumps * 10);
  const word = total >= 180 ? 'מושלם! 🏆' : total >= 140 ? 'מעולה! ⭐' : total >= 90 ? 'יפה מאוד! 👍' : 'חנית! 🙂';
  return { offset, angle, accuracy, straight, time, bumps, total, word };
}

/** a cone is hit when it is inside the car's footprint (plus its own radius) */
export function hitsCone(car: { x: number; y: number; heading: number; w: number; d: number }, cone: { x: number; y: number }, r = 0.2): boolean {
  const l = toBay({ x: car.x, y: car.y, heading: car.heading }, cone);
  return Math.abs(l.along) <= car.d / 2 + r && Math.abs(l.across) <= car.w / 2 + r;
}

/** where the car waits before each task (plot-local): in the middle of the lot, facing the bay */
export function startFor(bay: Bay, carD: number): { x: number; y: number; heading: number } {
  switch (bay.kind) {
    case 'parallel':
      return { x: bay.x - bay.d - carD - 2, y: bay.y - bay.w - 0.6, heading: H.E };
    case 'cones':
      return { x: bay.x - bay.d / 2 - carD - 4, y: bay.y, heading: H.E };
    case 'reverse':
      return { x: bay.x - 7, y: bay.y + bay.d / 2 + 3.6, heading: H.E };
    default:
      return { x: bay.x, y: bay.y + bay.d / 2 + carD / 2 + 6, heading: H.N };
  }
}
