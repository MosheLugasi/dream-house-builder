/**
 * "מחבואים" – pure rules (no three.js): where the kids hide (behind the garden's own props, on the
 * side away from the base tree), when the seeker gets a hint, and the result.
 */

export interface Cover {
  x: number;
  y: number;
  /** footprint half-extent (the larger one), m */
  r: number;
}

export interface HideSpot {
  x: number;
  y: number;
  /** the cover the kid crouches behind (null = in the open: only when the garden was emptied) */
  cover: Cover | null;
}

/**
 * Pick `count` hiding spots: behind each cover as seen from the base, at least `gap` m apart and at
 * least `minFromBase` m from the base. When there are not enough covers (the garden was edited), the
 * rest are spread on a circle around the base, so a round can always be played.
 */
export function hideSpots(covers: ReadonlyArray<Cover>, base: { x: number; y: number }, count: number, rand: () => number, gap = 5, minFromBase = 6): HideSpot[] {
  const pool = covers
    .map((c) => {
      const dx = c.x - base.x;
      const dy = c.y - base.y;
      const l = Math.hypot(dx, dy) || 1;
      const off = c.r + 0.55;
      return { x: c.x + (dx / l) * off, y: c.y + (dy / l) * off, cover: c as Cover | null, d: l };
    })
    .filter((s) => s.d >= minFromBase)
    .map((s) => ({ s, k: rand() }))
    .sort((a, b) => a.k - b.k)
    .map((e) => e.s);
  const out: HideSpot[] = [];
  for (const s of pool) {
    if (out.length >= count) break;
    if (out.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < gap)) continue;
    out.push({ x: s.x, y: s.y, cover: s.cover });
  }
  for (let i = 0; out.length < count && i < 64; i++) {
    const a = rand() * Math.PI * 2;
    const r = minFromBase + 4 + rand() * 8;
    const p = { x: base.x + Math.cos(a) * r, y: base.y + Math.sin(a) * r };
    if (out.some((o) => Math.hypot(o.x - p.x, o.y - p.y) < gap * 0.6)) continue;
    out.push({ ...p, cover: null });
  }
  return out;
}

/** a kid is found when the seeker comes this close (or presses E within REACH_E) */
export const FIND_DIST = 2.2;
export const REACH_E = 4;

/**
 * How much help the seeker gets, from the seconds since the last kid was found:
 * 0 – giggles only, 1 – sparkles over the nearest hidden kid, 2 – the arrow points at it.
 */
export function hintLevel(sinceLastFind: number): 0 | 1 | 2 {
  return sinceLastFind >= 55 ? 2 : sinceLastFind >= 30 ? 1 : 0;
}

/** seconds between two giggles (more often while the seeker is close to a hidden kid) */
export const giggleEvery = (nearest: number): number => (nearest < 8 ? 3.5 : 7);

export const KIDS = [
  { name: 'נועה', seed: 611, top: '#ff8fb1' },
  { name: 'איתי', seed: 612, top: '#4aa3df' },
  { name: 'מיה', seed: 613, top: '#ffd23a' },
  { name: 'עומר', seed: 614, top: '#5cc489' },
  { name: 'תמר', seed: 615, top: '#a77ce8' },
];
