/**
 * What stands and hangs at a front door on each holiday and in each season. Everything is drawn in the frame of
 * the door: x to the right as seen from the street, y up, z out of the wall, metres. `solid` is lit like any other
 * thing, `glow` holds the flames and the little lamps, shown after dark.
 */
import type { HolidayId, Season } from '../../model/calendar/holidays';
import type { Porch } from '../../model/calendar/porch';
import type { Festive } from '../../store/festive';
import type { Paint } from './Paint';

type P = [number, number, number];
export interface Pots {
  solid: Paint;
  glow: Paint;
  /** 0…1, the same for the same house every time */
  rnd: () => number;
}

const WOOD = '#9a6b43';
const DARK = '#6b4a30';
const GREEN = '#4f7d43';

// ---- over the door -------------------------------------------------------------------------------------

type Bead = (k: Pots, at: P, i: number, along: P) => void;

/** A cord hanging from a to b with something on it every `step` metres. */
function swag(k: Pots, a: P, b: P, dip: number, step: number, cord: string, bead: Bead, from = 0): number {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  if (len < 0.15) return from;
  const on = (t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - dip * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t];
  const n = Math.max(4, Math.round(len / 0.22));
  for (let i = 0; i < n; i++) k.solid.rod(on(i / n), on((i + 1) / n), 0.006, cord, 3);
  const beads = Math.max(1, Math.round(len / step));
  const dir: P = [(b[0] - a[0]) / len, (b[1] - a[1]) / len, (b[2] - a[2]) / len];
  for (let i = 0; i < beads; i++) bead(k, on((i + 0.5) / beads), from + i, dir);
  return from + beads;
}

/** Along the edge of the canopy and back to the wall on both sides, or along the wall when there is no canopy. */
function garland(k: Pots, p: Porch, step: number, cord: string, bead: Bead): void {
  const l = -Math.min(p.left - 0.12, p.w / 2 + 1.7);
  const r = Math.min(p.right - 0.12, p.w / 2 + 1.7);
  let i = 0;
  if (p.canopy) {
    const e = p.w / 2 + 0.36;
    const y = p.top + 0.2;
    const f = 0.97;
    if (l < -e - 0.3) i = swag(k, [l, y + 0.1, 0.06], [-e, y, f], 0.16, step, cord, bead, i);
    i = swag(k, [-e, y, f], [0, y, f], 0.1, step, cord, bead, i);
    i = swag(k, [0, y, f], [e, y, f], 0.1, step, cord, bead, i);
    if (r > e + 0.3) swag(k, [e, y, f], [r, y + 0.1, 0.06], 0.16, step, cord, bead, i);
    return;
  }
  const y = p.top + 0.28;
  const n = Math.max(1, Math.round((r - l) / 1.2));
  for (let j = 0; j < n; j++) i = swag(k, [l + ((r - l) * j) / n, y, 0.07], [l + ((r - l) * (j + 1)) / n, y, 0.07], 0.13, step, cord, bead, i);
}

const flags = (colors: string[]): Bead => (k, [x, y, z], i, [dx, , dz]) => {
  const h = 0.075;
  k.solid.sheet([[x - dx * h, y, z - dz * h], [x + dx * h, y, z + dz * h], [x, y - 0.19, z]], colors[i % colors.length]);
};
const chain = (colors: string[]): Bead => (k, [x, y, z], i) => k.solid.box(x, y - 0.045, z, i % 2 ? 0.075 : 0.02, 0.08, i % 2 ? 0.02 : 0.075, colors[i % colors.length]);
const lamps = (colors: string[]): Bead => (k, [x, y, z], i) => {
  k.solid.tube(x, y - 0.035, z, 0.013, 0.035, '#2c3a2e', 1, 5);
  k.glow.ball(x, y - 0.06, z, 0.027, colors[i % colors.length], 1.25);
};
const blossom = (petals: string[], leaf: string): Bead => (k, [x, y, z], i) => {
  const a = i * 2.4;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  k.solid.sheet([[x, y, z], [x + c * 0.07, y + 0.05, z + s * 0.07], [x + c * 0.12, y - 0.04, z + s * 0.12], [x + c * 0.03, y - 0.06, z + s * 0.03]], leaf);
  if (i % 3 === 0) {
    k.solid.ball(x, y - 0.01, z, 0.05, petals[(i / 3) % petals.length], 0.7, 1, true);
    k.solid.ball(x, y - 0.012, z + 0.036, 0.018, '#f2c94c');
  }
};

// ---- beside the door -----------------------------------------------------------------------------------

function table(k: Pots, x: number, z: number, cloth: string): number {
  k.solid.tube(x, 0, z, 0.15, 0.03, DARK);
  k.solid.tube(x, 0.03, z, 0.03, 0.56, DARK);
  k.solid.tube(x, 0.59, z, 0.3, 0.03, WOOD, 1, 16);
  k.solid.tube(x, 0.5, z, 0.31, 0.125, cloth, 0.985, 16);
  return 0.625;
}

function pot(k: Pots, x: number, z: number, r: number, h: number, color = '#b5663f'): void {
  k.solid.tube(x, 0, z, r * 0.78, h, color, 1.28, 12);
  k.solid.tube(x, h - 0.03, z, r * 1.06, 0.045, color, 1, 12);
  k.solid.tube(x, h, z, r * 0.92, 0.02, '#4a3524', 1, 12);
}

/** A few flowers around (x, z), each a stem with a bloom. */
function flowers(k: Pots, x: number, y: number, z: number, n: number, spread: number, tall: number, bloom: (k: Pots, at: P, i: number) => void): void {
  for (let i = 0; i < n; i++) {
    const a = i * 2.4 + k.rnd() * 0.5;
    const r = spread * Math.sqrt((i + 0.4) / n);
    const h = tall * (0.75 + 0.35 * k.rnd());
    const top: P = [x + Math.cos(a) * r * 1.5, y + h, z + Math.sin(a) * r * 1.5];
    const foot: P = [x + Math.cos(a) * r * 0.7, y, z + Math.sin(a) * r * 0.7];
    k.solid.rod(foot, top, 0.006, GREEN, 3);
    const m: P = [(foot[0] + top[0]) / 2, y + h * 0.45, (foot[2] + top[2]) / 2];
    k.solid.sheet([m, [m[0] + 0.05 * Math.cos(a + 1), m[1] + 0.05, m[2] + 0.05 * Math.sin(a + 1)], [m[0] + 0.09 * Math.cos(a + 1), m[1] - 0.01, m[2] + 0.09 * Math.sin(a + 1)]], '#5f9150');
    bloom(k, top, i);
  }
}
const daisy = (petals: string[], heart: string, r: number) => (k: Pots, [x, y, z]: P, i: number) => {
  k.solid.ball(x, y, z, r, petals[i % petals.length], 0.42);
  k.solid.ball(x, y + r * 0.3, z, r * 0.36, heart, 0.7);
};

/** The pot of the season, and in autumn a few leaves the wind has left. */
function season(k: Pots, p: Porch, s: Season, spots: readonly { x: number; y: number }[]): void {
  for (const { x, y: z } of spots) {
    if (s === 'winter') {
      pot(k, x, z, 0.17, 0.26);
      // anemones
      flowers(k, x, 0.27, z, 11, 0.13, 0.2, daisy(['#d3202f', '#d3202f', '#d3202f', '#7a4fa3', '#f3eef2'], '#1c1a22', 0.045));
    } else if (s === 'spring') {
      pot(k, x, z, 0.18, 0.26, '#d9d2c4');
      flowers(k, x, 0.27, z, 14, 0.14, 0.2, daisy(['#f7d44c', '#ef8fb0', '#ffffff', '#f2a24a', '#b78be0'], '#e6a82e', 0.042));
    } else if (s === 'summer') {
      pot(k, x, z, 0.17, 0.3, '#3f7f93');
      // sunflowers look at the street
      flowers(k, x, 0.31, z, 4, 0.09, 0.62, (q, [fx, fy, fz]) => {
        q.solid.ball(fx, fy, fz, 0.1, '#f5b921', 1, 0.22);
        q.solid.ball(fx, fy, fz + 0.012, 0.052, '#5a3a1e', 1, 0.36);
      });
    } else {
      pot(k, x, z, 0.17, 0.26);
      // squill: white candles that announce the rain
      flowers(k, x, 0.27, z, 5, 0.1, 0.5, (q, [fx, fy, fz]) => {
        for (let i = 0; i < 6; i++) q.solid.ball(fx, fy - i * 0.042, fz, 0.019 + i * 0.0035, '#fbf8ef', 0.8);
      });
    }
  }
  if (s !== 'autumn') return;
  const w = Math.min(p.right, p.w / 2 + 1.6) + Math.min(p.left, p.w / 2 + 1.6);
  for (let i = 0; i < 22; i++) {
    const x = -Math.min(p.left, p.w / 2 + 1.6) + w * k.rnd();
    const z = 0.12 + 1.5 * k.rnd() * k.rnd();
    const a = k.rnd() * 6.3;
    const r = 0.045 + 0.03 * k.rnd();
    const y = 0.022;
    k.solid.sheet([0, 1, 2, 3].map((j): P => [x + Math.cos(a + j * 1.57) * r * (j % 2 ? 0.55 : 1), y + (j === 0 ? 0.02 : 0), z + Math.sin(a + j * 1.57) * r * (j % 2 ? 0.55 : 1)]), ['#c8742c', '#a4471f', '#d9a33a', '#8a5a2b'][i % 4]);
  }
}

/** Nine branches; the candles stand from the right, one more every evening. */
function hanukkiah(k: Pots, x: number, y: number, z: number, candles: number): void {
  const gold = '#c79a3c';
  k.solid.tube(x, y, z, 0.09, 0.02, gold, 0.8, 14);
  k.solid.tube(x, y + 0.02, z, 0.014, 0.26, gold);
  const cup = (cx: number, h: number, lit: boolean, color: string) => {
    k.solid.tube(cx, h, z, 0.012, 0.018, gold, 1.5, 7);
    if (!lit) return;
    k.solid.tube(cx, h + 0.018, z, 0.0085, 0.085, color, 1, 6);
    k.glow.ball(cx, h + 0.123, z, 0.0125, '#ffb347', 2);
  };
  const colors = ['#e4572e', '#2e86ab', '#f3a712', '#6a994e', '#c03a83', '#f6f1e4', '#5a4fcf', '#e4572e'];
  const top = y + 0.28;
  for (let i = 1; i <= 4; i++) {
    const r = i * 0.052;
    let last: P | null = null;
    for (let j = 0; j <= 8; j++) {
      const a = Math.PI + (Math.PI * j) / 8;
      const at: P = [x + Math.cos(a) * r, top + Math.sin(a) * r, z];
      if (last) k.solid.rod(last, at, 0.0075, gold, 5);
      last = at;
    }
    cup(x + r, top, candles >= 5 - i, colors[4 - i]);
    cup(x - r, top, candles >= 4 + i, colors[3 + i]);
  }
  cup(x, top + 0.035, true, '#f6f1e4');
}

/** A flag on a pole `tall` metres high, `size` the width of the cloth. */
function flagOnPole(k: Pots, x: number, z: number, side: number, tall: number, size: number): void {
  const blue = '#1f4fa8';
  k.solid.tube(x, 0, z, 0.16, 0.07, '#8b8f94', 0.8, 12);
  k.solid.tube(x, 0.07, z, 0.018, tall - 0.07, '#e7e8ea', 0.8, 8);
  k.solid.ball(x, tall + 0.02, z, 0.034, '#d8b24a');
  const [w, h] = [size * side, size * 0.727];
  const y0 = tall - 0.05 - h;
  // (a light wind: the cloth waves a little)
  const N = 6;
  const wave = (t: number) => z + 0.05 * Math.sin(t * 6.5) * t;
  const band = (from: number, to: number, color: string, off: number) => {
    for (let i = 0; i < N; i++) {
      const [a, b] = [i / N, (i + 1) / N];
      k.solid.sheet([[x + w * a, y0 + from * h, wave(a) + off], [x + w * b, y0 + from * h, wave(b) + off], [x + w * b, y0 + to * h, wave(b) + off], [x + w * a, y0 + to * h, wave(a) + off]], color);
    }
  };
  band(0, 1, '#ffffff', 0);
  for (const off of [0.004, -0.004]) {
    band(0.1, 0.25, blue, off);
    band(0.75, 0.9, blue, off);
    const r = h / 6;
    for (const turn of [0, Math.PI]) {
      const pt = (j: number, q: number): P => {
        const a = Math.PI / 2 + turn + (j * 2 * Math.PI) / 3;
        const px = 0.5 + (Math.cos(a) * q) / Math.abs(w);
        return [x + w * px, y0 + h / 2 + Math.sin(a) * q, wave(px) + off * 3];
      };
      for (let j = 0; j < 3; j++) k.solid.sheet([pt(j, r), pt(j + 1, r), pt(j + 1, r * 0.76), pt(j, r * 0.76)], blue);
    }
  }
}

function basket(k: Pots, x: number, y: number, z: number, r: number, color: string): void {
  k.solid.tube(x, y, z, r * 0.8, r * 0.95, color, 1.25, 12);
  k.solid.tube(x, y + r * 0.86, z, r * 1.05, r * 0.14, DARK, 1, 12);
  let last: P | null = null;
  for (let j = 0; j <= 8; j++) {
    const a = (Math.PI * j) / 8;
    const at: P = [x + Math.cos(a) * r, y + r + Math.sin(a) * r * 0.9, z];
    if (last) k.solid.rod(last, at, 0.009, DARK, 4);
    last = at;
  }
}

function pomegranate(k: Pots, x: number, y: number, z: number, r: number): void {
  k.solid.ball(x, y + r, z, r, '#b3202e', 0.95);
  k.solid.tube(x, y + r * 1.8, z, r * 0.22, r * 0.4, '#8f1a26', 1.7, 6);
}

// ---- in the yard --------------------------------------------------------------------------------------

function sukkah(k: Pots, cx: number, cz: number): void {
  const half = 1.12;
  const h = 2.05;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.solid.box(cx + sx * half, 0, cz + sz * half, 0.07, h, 0.07, WOOD);
  for (const sz of [-1, 1]) k.solid.box(cx, h, cz + sz * half, 2 * half + 0.3, 0.07, 0.07, WOOD);
  for (const sx of [-1, 1]) k.solid.box(cx + sx * half, h, cz, 0.07, 0.07, 2 * half + 0.3, WOOD);
  // cloth on three sides, open to the street, with a printed band
  const cloth = ['#f3e9d2', '#e9f0ea', '#f5e6e2'][Math.floor(k.rnd() * 3)];
  const print = ['#c8553d', '#2e7d6b', '#3f6fb0'][Math.floor(k.rnd() * 3)];
  const [a, b, front, back] = [cx - half, cx + half, cz + half, cz - half];
  const wall = (x0: number, z0: number, x1: number, z1: number) => {
    k.solid.sheet([[x0, 0.12, z0], [x1, 0.12, z1], [x1, h - 0.05, z1], [x0, h - 0.05, z0]], cloth);
    // (the band lies a hair before the cloth on both sides)
    const [nx, nz] = [Math.sign(z1 - z0) * 0.004, Math.sign(x1 - x0) * 0.004];
    for (const s of [1, -1]) k.solid.sheet([[x0 + nx * s, 1.32, z0 + nz * s], [x1 + nx * s, 1.32, z1 + nz * s], [x1 + nx * s, 1.5, z1 + nz * s], [x0 + nx * s, 1.5, z0 + nz * s]], print);
  };
  wall(a, back, b, back);
  wall(a, back, a, front);
  wall(b, back, b, front);
  // the roof: beams, and palm leaves through which one sees the stars
  for (let i = 0; i < 5; i++) k.solid.box(cx - half + (2 * half * i) / 4, h + 0.07, cz, 0.04, 0.04, 2 * half + 0.35, '#b98f5f');
  for (let i = 0; i < 17; i++) k.solid.box(cx + (k.rnd() - 0.5) * 0.3, h + 0.11 + (i % 3) * 0.012, cz - half + (2 * half * (i + 0.5)) / 17, 2 * half + 0.35, 0.012, 0.075 + 0.05 * k.rnd(), ['#5d8a45', '#7b9d4f', '#8aa558'][i % 3], (k.rnd() - 0.5) * 0.22);
  // a paper chain, and fruit hanging from the beams
  swag(k, [a, h - 0.02, front], [cx, h - 0.02, front], 0.16, 0.09, '#ffffff', chain(CHAIN));
  swag(k, [cx, h - 0.02, front], [b, h - 0.02, front], 0.16, 0.09, '#ffffff', chain(CHAIN));
  [[-0.55, -0.3, '#b3202e'], [0.5, -0.45, '#e8912d'], [-0.1, 0.35, '#e9c93b'], [0.6, 0.4, '#7a3f8f']].forEach(([x, z, color]) => {
    const [fx, fz] = [cx + (x as number), cz + (z as number)];
    k.solid.rod([fx, h, fz], [fx, h - 0.3, fz], 0.003, '#efe9dc', 3);
    k.solid.ball(fx, h - 0.36, fz, 0.062, color as string);
  });
  // a table and two benches
  k.solid.box(cx, 0.68, cz - 0.15, 1.1, 0.04, 0.62, WOOD);
  k.solid.box(cx, 0.56, cz - 0.15, 1.12, 0.165, 0.64, '#fbf9f4');
  for (const sx of [-1, 1]) k.solid.box(cx + sx * 0.42, 0, cz - 0.15, 0.06, 0.68, 0.4, DARK);
  for (const sz of [-0.72, 0.42]) {
    k.solid.box(cx, 0.4, cz + sz, 1, 0.04, 0.26, WOOD);
    for (const sx of [-1, 1]) k.solid.box(cx + sx * 0.4, 0, cz + sz, 0.05, 0.4, 0.22, DARK);
  }
  // the etrog in its box
  k.solid.box(cx - 0.2, 0.725, cz - 0.15, 0.17, 0.05, 0.12, '#cfd3d6');
  k.solid.ball(cx - 0.2, 0.795, cz - 0.15, 0.036, '#f0d33c', 1.3);
  pomegranate(k, cx + 0.2, 0.725, cz - 0.1, 0.045);
}

function bonfire(k: Pots, cx: number, cz: number): void {
  for (let i = 0; i < 11; i++) {
    const a = (i * 2 * Math.PI) / 11;
    k.solid.ball(cx + Math.cos(a) * 0.55, 0.05, cz + Math.sin(a) * 0.55, 0.12 + 0.03 * k.rnd(), ['#8d8a84', '#a19c93', '#77746f'][i % 3], 0.7);
  }
  for (let i = 0; i < 7; i++) {
    const a = (i * 2 * Math.PI) / 7;
    k.solid.rod([cx + Math.cos(a) * 0.4, 0.02, cz + Math.sin(a) * 0.4], [cx - Math.cos(a) * 0.05, 0.62, cz - Math.sin(a) * 0.05], 0.036, ['#5d4028', '#6f4d30'][i % 2], 6);
  }
  k.glow.tube(cx, 0.1, cz, 0.24, 0.72, '#ff7a1f', 0, 9);
  k.glow.tube(cx + 0.09, 0.12, cz + 0.07, 0.13, 0.5, '#ffb02e', 0, 8);
  k.glow.tube(cx - 0.1, 0.12, cz + 0.05, 0.12, 0.42, '#ffc94a', 0, 8);
  // potatoes in foil, and two logs to sit on
  for (const [x, z] of [[0.33, 0.18], [0.28, 0.32], [-0.3, 0.3]]) k.solid.ball(cx + x, 0.055, cz + z, 0.055, '#c9ccd1', 0.75);
  for (const s of [-1, 1]) k.solid.rod([cx + s * 0.95, 0.15, cz - 0.42], [cx + s * 0.95, 0.15, cz + 0.42], 0.15, '#80593a', 9);
}

// ---- the holidays --------------------------------------------------------------------------------------

const CHAIN = ['#e4572e', '#f3a712', '#2e86ab', '#6a994e', '#c03a83', '#f7f3e8'];

/** `spot`: beside the door, or in the yard; `false` = not used, there may be a pot of flowers */
const HOLIDAY: Record<HolidayId, (k: Pots, p: Porch, spot: { x: number; y: number } | null, candles: number) => boolean | void> = {
  'rosh-hashana'(k, p, spot) {
    garland(k, p, 0.17, '#8a6d3b', flags(['#c8342f', '#f2d16b', '#7fa650', '#fdf6e3']));
    if (!spot) return;
    const { x, y: z } = spot;
    const y = table(k, x, z, '#fbf9f4');
    // apples in a bowl, honey, pomegranates
    k.solid.tube(x - 0.1, y, z - 0.03, 0.075, 0.05, '#dfe8ee', 1.5, 12);
    for (const [ax, az, c, h] of [[-0.14, 0, '#c8342f', 0.05], [-0.06, 0.01, '#8db24a', 0.05], [-0.1, -0.07, '#c8342f', 0.05], [-0.1, -0.02, '#d9463b', 0.11]] as const) {
      k.solid.ball(x + ax, y + h + 0.02, z + az, 0.04, c, 0.9);
      k.solid.tube(x + ax, y + h + 0.05, z + az, 0.004, 0.025, DARK, 1, 4);
    }
    k.solid.tube(x + 0.11, y, z + 0.06, 0.042, 0.075, '#e09a1c', 1, 12);
    k.solid.tube(x + 0.11, y + 0.075, z + 0.06, 0.045, 0.018, '#f4ecd8', 1, 12);
    pomegranate(k, x + 0.1, y, z - 0.1, 0.046);
    pomegranate(k, x + 0.19, y, z - 0.05, 0.04);
  },
  sukkot(k, p, spot) {
    garland(k, p, 0.09, '#ffffff', chain(CHAIN));
    if (p.yard) sukkah(k, p.yard.x, p.yard.y);
    if (!spot) return;
    // willow, myrtle and palm in a jar
    k.solid.tube(spot.x, 0, spot.y, 0.12, 0.3, '#c7b299', 1.15, 12);
    for (let i = 0; i < 9; i++) {
      const a = i * 0.7;
      k.solid.rod([spot.x, 0.25, spot.y], [spot.x + Math.cos(a) * 0.12, 0.95 - (i % 3) * 0.1, spot.y + Math.sin(a) * 0.12], 0.009, ['#4d7a3a', '#6b9550', '#86a85a'][i % 3], 3);
    }
  },
  hanukkah(k, p, spot, candles) {
    garland(k, p, 0.24, '#2c3a2e', lamps(['#ffd27a', '#ffe9b8']));
    if (!spot) return;
    const y = table(k, spot.x, spot.y, '#2f5f9e');
    hanukkiah(k, spot.x, y, spot.y - 0.04, candles);
    // a spinning top and doughnuts
    k.solid.box(spot.x + 0.19, y + 0.02, spot.y + 0.13, 0.045, 0.045, 0.045, '#d9463b', 0.6, 0.3);
    k.solid.tube(spot.x - 0.16, y, spot.y + 0.14, 0.08, 0.012, '#f4f4f0', 1.1, 12);
    for (const [dx, dz] of [[-0.035, 0], [0.035, 0.01], [0, -0.04]]) {
      k.solid.ball(spot.x - 0.16 + dx, y + 0.03, spot.y + 0.14 + dz, 0.033, '#c98a45', 0.7);
      k.solid.ball(spot.x - 0.16 + dx, y + 0.049, spot.y + 0.14 + dz, 0.012, '#b3202e', 0.7);
    }
  },
  'tu-bishvat'(k, p, spot) {
    garland(k, p, 0.12, '#7a5a3a', blossom(['#fbeef2', '#f6c9d6'], '#6f9a55'));
    if (!spot) return;
    // an almond tree in bloom, about to be planted
    const { x, y: z } = spot;
    pot(k, x, z, 0.19, 0.28);
    k.solid.rod([x, 0.28, z], [x + 0.02, 0.85, z], 0.02, DARK, 6);
    for (let i = 0; i < 7; i++) {
      const a = i * 0.9;
      const tip: P = [x + Math.cos(a) * 0.26, 1.05 + (i % 3) * 0.16, z + Math.sin(a) * 0.22];
      k.solid.rod([x + 0.015, 0.68 + (i % 3) * 0.06, z], tip, 0.009, DARK, 4);
      for (let j = 0; j < 5; j++) {
        const t = 0.4 + j * 0.15;
        k.solid.ball(x + (tip[0] - x) * t, 0.7 + (tip[1] - 0.7) * t + 0.02, z + (tip[2] - z) * t, 0.042 - j * 0.003, j % 2 ? '#f6c9d6' : '#fdf3f6', 0.8, 1, true);
      }
    }
    // the watering can
    k.solid.tube(x + 0.02, 0, z + 0.4, 0.085, 0.16, '#3f7f93', 0.9, 10);
    k.solid.rod([x + 0.09, 0.05, z + 0.42], [x + 0.24, 0.2, z + 0.46], 0.014, '#3f7f93');
    k.solid.rod([x - 0.02, 0.16, z + 0.4], [x - 0.02, 0.24, z + 0.4], 0.008, '#2f6272', 4);
  },
  purim(k, p, spot) {
    garland(k, p, 0.17, '#4a4a55', flags(['#e4572e', '#f3a712', '#2e86ab', '#6a994e', '#c03a83', '#7a4fcf']));
    if (!spot) return;
    const { x, y: z } = spot;
    const y = table(k, x, z, '#7a4fcf');
    // a basket for the neighbours, and balloons
    basket(k, x, y, z, 0.15, '#c79a5c');
    ['#e4572e', '#f3a712', '#2e86ab', '#6a994e', '#f7f3e8', '#c03a83'].forEach((c, i) => k.solid.ball(x + Math.cos(i * 1.05) * 0.08, y + 0.15 + (i % 2) * 0.03, z + Math.sin(i * 1.05) * 0.08, 0.038, c));
    ([[-0.2, 1.72, '#e4572e'], [0.05, 1.92, '#f3c012'], [0.24, 1.68, '#3f8fd0']] as const).forEach(([dx, h, c]) => {
      k.solid.rod([x, y + 0.27, z], [x + dx, h - 0.16, z], 0.003, '#efe9dc', 3);
      k.solid.ball(x + dx, h, z, 0.135, c, 1.18);
      k.solid.tube(x + dx, h - 0.18, z, 0.018, 0.03, c, 0.2, 6);
    });
  },
  pesach(k, p, spot) {
    garland(k, p, 0.12, '#5f8a4c', blossom(['#ef8fb0', '#ffffff', '#f7d44c', '#b78be0'], '#6f9a55'));
    if (!spot) return;
    const { x, y: z } = spot;
    const y = table(k, x, z, '#fbf9f4');
    // matza under its cloth, and a cup
    for (let i = 0; i < 4; i++) k.solid.box(x - 0.07, y + i * 0.012, z, 0.22, 0.008, 0.22, i % 2 ? '#e3c58f' : '#d8b67a', 0.1 + i * 0.05);
    k.solid.sheet([[x - 0.17, y + 0.052, z - 0.1], [x + 0.01, y + 0.052, z - 0.12], [x + 0.03, y + 0.05, z + 0.02], [x - 0.15, y + 0.05, z + 0.03]], '#2f5f9e');
    k.solid.tube(x + 0.16, y, z + 0.04, 0.034, 0.012, '#cfd3d6', 0.8, 12);
    k.solid.tube(x + 0.16, y + 0.012, z + 0.04, 0.008, 0.05, '#cfd3d6');
    k.solid.tube(x + 0.16, y + 0.06, z + 0.04, 0.022, 0.06, '#d9dde0', 1.5, 12);
    k.solid.tube(x + 0.16, y + 0.116, z + 0.04, 0.03, 0.005, '#6b1626', 1, 12);
    k.solid.tube(x + 0.06, y, z - 0.14, 0.035, 0.12, '#9cc6d6', 1.2, 10);
    flowers(k, x + 0.06, y + 0.1, z - 0.14, 6, 0.03, 0.16, daisy(['#ef8fb0', '#f7d44c', '#ffffff'], '#e6a82e', 0.028));
  },
  independence(k, p, spot) {
    garland(k, p, 0.17, '#dfe3ea', flags(['#1f4fa8', '#ffffff']));
    // (under the eaves only a short pole)
    if (p.yard) flagOnPole(k, p.yard.x - 0.5, p.yard.y, 1, 3.3, 1.2);
    else if (spot) flagOnPole(k, spot.x, spot.y, Math.sign(spot.x) || 1, 1.95, 0.72);
    return !p.yard;
  },
  'lag-baomer'(k, p) {
    if (p.yard) bonfire(k, p.yard.x, p.yard.y);
    else garland(k, p, 0.24, '#2c3a2e', lamps(['#ffb02e', '#ff8a3d']));
    return false;
  },
  shavuot(k, p, spot) {
    garland(k, p, 0.12, '#5f8a4c', blossom(['#ffffff', '#f7d44c', '#fdfaf0'], '#6f9a55'));
    if (!spot) return;
    const { x, y: z } = spot;
    const y = table(k, x, z, '#fbf9f4');
    // the first fruits
    basket(k, x - 0.06, y, z, 0.14, '#c79a5c');
    ([[-0.12, 0.03, '#7a3f8f'], [-0.02, 0.05, '#e8912d'], [-0.08, -0.05, '#7fa650'], [0.01, -0.03, '#b3202e'], [-0.06, 0.01, '#e9c93b']] as const).forEach(([dx, dz, c], i) => k.solid.ball(x + dx, y + 0.14 + (i === 4 ? 0.035 : 0), z + dz, 0.042, c));
    k.solid.tube(x + 0.17, y, z + 0.03, 0.042, 0.15, '#fdfdfb', 0.8, 12);
    // a sheaf of wheat against the wall
    const s = Math.sign(x) || 1;
    for (let i = 0; i < 16; i++) {
      const a = i * 0.8;
      const top: P = [x + s * 0.42 + Math.cos(a) * 0.12, 0.72 + (i % 4) * 0.045, z - 0.12 + Math.sin(a) * 0.09];
      k.solid.rod([x + s * 0.42 + Math.cos(a) * 0.05, 0, z - 0.12 + Math.sin(a) * 0.05], top, 0.005, '#d8b04c', 3);
      k.solid.ball(top[0], top[1] + 0.04, top[2], 0.015, '#e4bd55', 3);
    }
    k.solid.tube(x + s * 0.42, 0.36, z - 0.12, 0.085, 0.04, '#c8553d', 1, 9);
  },
};

/** Everything at one front door. */
export function decorate(k: Pots, p: Porch, w: Festive): void {
  if (!w.holiday) return season(k, p, w.season, p.beside);
  // (no room beside the door: in the yard)
  const used = HOLIDAY[w.holiday](k, p, p.beside[0] ?? (w.holiday === 'sukkot' ? null : p.yard), w.candles) !== false;
  season(k, p, w.season, p.beside.slice(used ? 1 : 0));
}

// ---- the neighbours' party (Party.ts): drawn around the middle of the ground it is on ---------------------------

/** the ring of lamps and flags, and how far from the middle its poles stand */
const POLES = 2.7;

export function partyGround(k: Pots): void {
  const h = 2.45;
  const at = (i: number): P => [Math.cos(Math.PI / 4 + (i * Math.PI) / 2) * POLES, h, Math.sin(Math.PI / 4 + (i * Math.PI) / 2) * POLES];
  const colors = ['#e4572e', '#f3c012', '#2e86ab', '#6a994e', '#c03a83', '#7a4fcf'];
  for (let i = 0; i < 4; i++) {
    const [a, b] = [at(i), at(i + 1)];
    k.solid.tube(a[0], 0, a[2], 0.15, 0.05, '#8b8f94', 0.85, 12);
    k.solid.tube(a[0], 0.05, a[2], 0.028, h, '#f3efe6', 0.85, 8);
    swag(k, a, b, 0.24, 0.27, '#2c3a2e', lamps(['#ffd27a', '#ff9a8a', '#a8e0ff', '#ffe9b8', '#c9f2a8']));
    swag(k, [a[0], h - 0.3, a[2]], [b[0], h - 0.3, b[2]], 0.2, 0.2, '#efe9dc', flags(colors));
    // balloons on every pole
    for (let j = 0; j < 3; j++) {
      const t = i * 1.3 + j * 2.1;
      const top: P = [a[0] + Math.cos(t) * 0.2, h + 0.45 + j * 0.2, a[2] + Math.sin(t) * 0.2];
      k.solid.rod([a[0], h, a[2]], [top[0], top[1] - 0.17, top[2]], 0.003, '#efe9dc', 3);
      k.solid.ball(...top, 0.15, colors[(i * 3 + j) % colors.length], 1.18);
    }
  }
  // the table
  k.solid.box(0, 0.7, 0, 1.3, 0.04, 0.75, WOOD);
  k.solid.box(0, 0.5, 0, 1.33, 0.245, 0.78, '#fbf9f4');
  k.solid.box(0, 0.56, 0, 1.335, 0.05, 0.785, '#c03a83');
  for (const x of [-0.55, 0.55]) for (const z of [-0.28, 0.28]) k.solid.box(x, 0, z, 0.05, 0.7, 0.05, DARK);
  const y = 0.745;
  // the cake: two layers with cream, berries and candles
  k.solid.tube(0, y, 0, 0.23, 0.015, '#dfe3ea', 1, 20);
  k.solid.tube(0, y + 0.015, 0, 0.19, 0.1, '#f7e3ea', 1, 20);
  k.solid.tube(0, y + 0.115, 0, 0.125, 0.085, '#fbf3e4', 1, 18);
  for (let i = 0; i < 12; i++) k.solid.ball(Math.cos((i * Math.PI) / 6) * 0.158, y + 0.125, Math.sin((i * Math.PI) / 6) * 0.158, 0.021, i % 2 ? '#ffffff' : '#c8342f');
  for (let i = 0; i < 6; i++) {
    const [x, z] = [Math.cos((i * Math.PI) / 3) * 0.08, Math.sin((i * Math.PI) / 3) * 0.08];
    k.solid.tube(x, y + 0.2, z, 0.0065, 0.07, colors[i], 1, 5);
    k.glow.ball(x, y + 0.286, z, 0.0115, '#ffb347', 1.9);
  }
  // plates, cups, a jug and fruit
  for (const [x, z] of [[-0.5, 0.22], [0.5, 0.22], [-0.5, -0.22], [0.5, -0.22]]) {
    k.solid.tube(x, y, z, 0.075, 0.01, '#f4f7fa', 1.15, 14);
    k.solid.tube(x * 0.72, y, z * 1.15, 0.027, 0.075, colors[(x > 0 ? 1 : 0) + (z > 0 ? 2 : 0)], 1.2, 9);
  }
  k.solid.tube(0.52, y, 0, 0.055, 0.17, '#f2a24a', 0.8, 12);
  k.solid.tube(-0.52, y, 0, 0.07, 0.05, '#dfe8ee', 1.5, 12);
  ['#c8342f', '#8db24a', '#e8912d', '#7a3f8f'].forEach((c, i) => k.solid.ball(-0.52 + Math.cos(i * 1.57) * 0.05, y + 0.07, Math.sin(i * 1.57) * 0.05, 0.036, c));
  // the loudspeaker
  const s = at(2);
  k.solid.box(s[0] * 0.82, 0, s[2] * 0.82, 0.32, 0.62, 0.28, '#2b2d33', Math.PI / 4);
  for (const [dy, r] of [[0.2, 0.11], [0.45, 0.065]]) k.solid.ball(s[0] * 0.82 + 0.1, dy, s[2] * 0.82 + 0.1, r, '#565b66');
}
