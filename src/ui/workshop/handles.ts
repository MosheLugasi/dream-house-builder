/** The dots one can drag on the vehicle: where they are, along which axes they move, and what moving them changes. */
import { LIMITS, clamp, within, type CraftDesign, type ExtraKind, type WingDesign } from '../../craft/design';
import { bodySize, setLength, setWidth } from '../../craft/edit';
import { balloonAxes, cabinSpan, outline, sectionAt, sectionZ, wingAt, zOf } from '../../craft/shape';
import type { StepId, ViewId } from './bench';
import type { Point } from './Stage';

export interface Handle {
  id: string;
  at: Point;
  /** free axes; 'skin' = slides over the painted surface */
  axes: string;
  icon: string;
  title: string;
  /** a part's own dot (chooses it), one that sizes the chosen part, or one of the body */
  look: 'part' | 'size' | 'body' | 'cabin';
  /** part (or station) it chooses */
  part?: string;
  drag(d: CraftDesign, p: Point): void;
}

export const EXTRA_ICON: Record<ExtraKind, string> = { ballast: '🏋️', tailrotor: '🌀', balloon: '🎈', floats: '🛟', skids: '🎿', sail: '⛵', fuel: '⛽' };
export const WING_ICON = { wing: '✈️', tail: '🐟', canard: '🦆', fin: '🦈', spoiler: '🏁' } as const;

const snap = (v: number, step = 0.01) => Math.round(v / step) * step;
const deg = 180 / Math.PI;
const byId = <T extends { id: string }>(l: T[], id: string): T => l.find((p) => p.id === id)!;

function body(d: CraftDesign, view: ViewId, sel: string | null): Handle[] {
  const out: Handle[] = [];
  const b = d.body;
  const L = b.len / 2;
  const mid = (t: number) => {
    const s = sectionAt(b.st, t);
    return b.y + (s.hi + s.lo) / 2;
  };
  // (a little in front of the body, so that it does not hide the dots of the first and the last section)
  const off = 0.05 + b.len * 0.05;
  const end = (id: string, side: 1 | -1, title: string): Handle => ({
    id,
    at: [0, mid(side > 0 ? 1 : 0), side * (L + off)],
    axes: 'z',
    icon: '↔',
    title,
    look: 'body',
    drag: (x, p) => setLength(x, snap(2 * Math.max(0.1, side * p[2] - off), 0.05)),
  });
  out.push(end('nose', 1, 'חרטום: לגרור כדי להאריך'), end('tail', -1, 'זנב: לגרור כדי להאריך'));
  const last = b.st.length - 1;
  b.st.forEach((s, i) => {
    const z = zOf(b, s.t);
    const move = (x: CraftDesign, p: Point) => {
      const st = x.body.st;
      if (i > 0 && i < last) st[i].t = clamp(p[2] / x.body.len + 0.5, st[i - 1].t + 0.04, st[i + 1].t - 0.04);
    };
    const chosen = sel === `st-${i}`;
    if (view === 'side' || view === 'free')
      out.push({
        id: `hi-${i}`,
        at: [0, b.y + s.hi, z],
        axes: i > 0 && i < last ? 'yz' : 'y',
        icon: '',
        title: 'קו הגג: למעלה ולמטה, קדימה ואחורה',
        look: 'body',
        part: `st-${i}`,
        drag: (x, p) => {
          x.body.st[i].hi = Math.max(x.body.st[i].lo + 0.06, snap(p[1] - x.body.y));
          move(x, p);
        },
      });
    if (view === 'side' || (view === 'free' && chosen))
      out.push({
        id: `lo-${i}`,
        at: [0, b.y + s.lo, z],
        axes: 'y',
        icon: '',
        title: 'קו הגחון',
        look: 'body',
        part: `st-${i}`,
        drag: (x, p) => {
          x.body.st[i].lo = Math.min(x.body.st[i].hi - 0.06, snap(p[1] - x.body.y));
        },
      });
    if (view === 'top' || (view === 'free' && chosen))
      out.push({
        id: `w-${i}`,
        at: [s.w, b.y + (s.hi + s.lo) / 2, z],
        axes: i > 0 && i < last ? 'xz' : 'x',
        icon: '',
        title: 'רוחב',
        look: 'body',
        part: `st-${i}`,
        drag: (x, p) => {
          x.body.st[i].w = within(snap(p[0]), LIMITS.halfW);
          move(x, p);
        },
      });
  });
  if (view === 'front') {
    const s = bodySize(d);
    const wide = b.st.reduce((a, q) => (q.w > a.w ? q : a));
    out.push({ id: 'wide', at: [wide.w, b.y + (wide.hi + wide.lo) / 2, 0], axes: 'x', icon: '↔', title: 'רוחב כל הגוף', look: 'body', drag: (x, p) => setWidth(x, Math.max(0.1, snap(p[0]) * 2)) });
    out.push({ id: 'rise', at: [0, b.y + s.lo, 0], axes: 'y', icon: '↕', title: 'גובה מהקרקע', look: 'body', drag: (x, p) => (x.body.y = within(snap(p[1] - s.lo), LIMITS.bodyY)) });
  }
  const c = d.cabin;
  if (c.kind !== 'none' && view !== 'front') {
    const { z0, z1 } = cabinSpan(b, c);
    const top = (z: number) => b.y + sectionZ(b, z).hi;
    if (c.kind === 'saddle') out.push({ id: 'seat', at: [0, top(c.z) + 0.1, c.z], axes: 'z', icon: '💺', title: 'מקום המושב', look: 'cabin', drag: (x, p) => (x.cabin.z = snap(p[2])) });
    else {
      out.push({ id: 'roof', at: [0, top(c.z) + c.h, c.z], axes: 'yz', icon: '🪟', title: 'תא הנהג: גובה ומקום', look: 'cabin', drag: (x, p) => {
        x.cabin.h = within(snap(p[1] - top(c.z)), LIMITS.cabinH);
        x.cabin.z = snap(p[2]);
      } });
      const edge = (id: string, z: number, other: number, title: string): Handle => ({ id, at: [0, top(z) + 0.04, z], axes: 'z', icon: '↔', title, look: 'cabin', drag: (x, p) => {
        x.cabin.len = within(Math.abs(snap(p[2]) - other), LIMITS.cabinLen);
        x.cabin.z = other + (Math.sign(z - other) * x.cabin.len) / 2;
      } });
      out.push(edge('cab1', z1, z0, 'השמשה הקדמית'), edge('cab0', z0, z1, 'החלון האחורי'));
    }
  }
  return out;
}

function wheels(d: CraftDesign, view: ViewId, sel: string | null): Handle[] {
  const out: Handle[] = [];
  for (const w of d.wheels) {
    const pair = w.x > 0.02;
    out.push({
      id: w.id,
      at: [pair ? w.x + w.w / 2 : 0, w.r, w.z],
      axes: pair ? 'xz' : 'z',
      icon: '🛞',
      title: 'גלגל: לגרור למקום אחר',
      look: 'part',
      part: w.id,
      drag: (x, p) => {
        const o = byId(x.wheels, w.id);
        o.z = snap(p[2], 0.02);
        if (pair) o.x = Math.max(0.1, snap(p[0] - w.w / 2, 0.02));
      },
    });
    if (sel === w.id && view !== 'top')
      out.push({ id: `${w.id}:r`, at: [pair ? w.x + w.w / 2 : 0, w.r * 2 + 0.03, w.z], axes: 'y', icon: '↕', title: 'גודל הגלגל', look: 'size', drag: (x, p) => (byId(x.wheels, w.id).r = within(snap((p[1] - 0.03) / 2), LIMITS.wheelR)) });
  }
  return out;
}

function engines(d: CraftDesign, view: ViewId, sel: string | null): Handle[] {
  const out: Handle[] = [];
  for (const e of d.engines) {
    const pair = e.x > 0.02;
    out.push({
      id: e.id,
      at: [e.x, e.y, e.z],
      axes: pair ? 'xyz' : 'yz',
      icon: e.kind === 'jet' ? '🚀' : e.out === 'rotor' ? '🚁' : '⚙️',
      title: 'מנוע: לגרור למקום אחר',
      look: 'part',
      part: e.id,
      drag: (x, p) => {
        const o = byId(x.engines, e.id);
        o.y = snap(p[1], 0.02);
        o.z = snap(p[2], 0.02);
        if (pair) o.x = Math.max(0.12, snap(p[0], 0.02));
      },
    });
    if (sel === e.id && e.kind !== 'jet' && (e.out === 'prop' || e.out === 'rotor')) {
      const flat = e.out === 'rotor';
      const r = e.d / 2;
      const y = flat ? e.y + e.shaft : e.y;
      out.push({ id: `${e.id}:d`, at: flat ? [e.x, y, e.z - r] : [e.x, y + r, e.z + (e.push ? -0.3 : 0.3)], axes: flat ? 'z' : 'y', icon: flat ? '↔' : '↕', title: flat ? 'גודל הרוטור' : 'גודל המדחף', look: 'size', drag: (x, p) => (byId(x.engines, e.id).d = within(snap(2 * Math.abs(flat ? p[2] - e.z : p[1] - e.y), 0.05), flat ? LIMITS.rotor : LIMITS.prop)) });
      if (flat && view !== 'top') out.push({ id: `${e.id}:h`, at: [e.x, y, e.z], axes: 'y', icon: '↕', title: 'גובה הרוטור', look: 'size', drag: (x, p) => (byId(x.engines, e.id).shaft = clamp(snap(p[1] - e.y), 0.05, 2.5)) });
    }
  }
  return out;
}

function tip(w: WingDesign, view: ViewId): Handle {
  const at = wingAt(w, 1, 1);
  const di = w.dihedral / deg;
  return {
    id: `${w.id}:t`,
    at: [at.x, at.y, at.z],
    axes: w.up ? 'yz' : view === 'front' ? 'xy' : 'xz',
    icon: '✥',
    title: w.up ? 'קצה הסנפיר: גובה ונטייה' : view === 'front' ? 'קצה הכנף: אורך והרמה' : 'קצה הכנף: אורך ומשיכה לאחור',
    look: 'size',
    drag: (x, p) => {
      const o = byId(x.wings, w.id);
      let out: number;
      if (w.up) {
        out = Math.max(0.15, p[1] - w.y);
        o.span = within(snap(out / Math.max(0.3, Math.cos(di)), 0.05), LIMITS.span);
      } else {
        const dx = Math.max(0.15, p[0]);
        if (view === 'front') {
          o.dihedral = clamp(snap(Math.atan2(p[1] - w.y, dx) * deg, 1), ...LIMITS.dihedral);
          o.span = within(snap(2 * Math.hypot(dx, p[1] - w.y), 0.1), LIMITS.span);
          return;
        }
        out = dx / Math.max(0.3, Math.cos(di));
        o.span = within(snap(out * 2, 0.1), LIMITS.span);
      }
      const half = w.up ? o.span : o.span / 2;
      const back = w.z + w.chord / 4 - (w.chord * w.taper) / 4 - p[2];
      o.sweep = clamp(snap(Math.atan2(back, half) * deg, 1), ...LIMITS.sweep);
    },
  };
}

function wings(d: CraftDesign, view: ViewId, sel: string | null): Handle[] {
  const out: Handle[] = [];
  for (const w of d.wings) {
    const pair = w.up && w.x > 0.02;
    // (the dot sits on the wing, beside the body)
    const a = wingAt(w, w.up ? 0.4 : 0.28, 1);
    const [dx, dy, dz] = [a.x - (pair ? w.x : 0), a.y - w.y, a.z - w.z];
    out.push({
      id: w.id,
      at: [a.x, a.y, a.z],
      axes: pair ? 'xyz' : 'yz',
      icon: WING_ICON[w.role],
      title: 'לגרור למקום אחר',
      look: 'part',
      part: w.id,
      drag: (x, p) => {
        const o = byId(x.wings, w.id);
        o.y = snap(p[1] - dy, 0.02);
        o.z = snap(p[2] - dz, 0.02);
        if (pair) o.x = Math.max(0.08, snap(p[0] - dx, 0.02));
      },
    });
    if (sel !== w.id) continue;
    out.push(tip(w, view));
    const lead = w.z + w.chord / 2;
    if (view !== 'front')
      out.push({ id: `${w.id}:c`, at: [w.up ? w.x : 0, w.y, w.z - w.chord / 2], axes: 'z', icon: '↔', title: 'רוחב הכנף', look: 'size', drag: (x, p) => {
        const o = byId(x.wings, w.id);
        o.chord = within(snap(lead - p[2], 0.02), LIMITS.chord);
        o.z = lead - o.chord / 2;
      } });
  }
  for (const e of d.extras) {
    const pair = e.x > 0.02;
    out.push({
      id: e.id,
      at: [e.x, e.y, e.z],
      axes: pair ? 'xyz' : 'yz',
      icon: EXTRA_ICON[e.kind],
      title: 'לגרור למקום אחר',
      look: 'part',
      part: e.id,
      drag: (x, p) => {
        const o = byId(x.extras, e.id);
        if (e.kind !== 'skids') o.y = snap(p[1], 0.02);
        o.z = snap(p[2], 0.02);
        if (pair) o.x = Math.max(0.15, snap(p[0], 0.02));
      },
    });
    if (sel === e.id && e.kind === 'balloon') {
      const { r } = balloonAxes(e.size);
      out.push({ id: `${e.id}:r`, at: [0, e.y + r, e.z], axes: 'y', icon: '↕', title: 'גודל הבלון', look: 'size', drag: (x, p) => (byId(x.extras, e.id).size = within(Math.round((((p[1] - e.y) ** 3 * 4 * Math.PI * 2.6) / 3) / 5) * 5, LIMITS.balloon)) });
    }
  }
  return out;
}

/** the place of a sticker on the vehicle */
export function stickerPoint(d: CraftDesign, s: { on: string; u: number; v: number }): Point {
  const w = d.wings.find((x) => x.id === s.on);
  if (w) {
    const side = w.up || s.u >= 0.5 ? 1 : -1;
    const q = wingAt(w, w.up ? s.u : Math.abs(s.u * 2 - 1), side);
    return [q.x, q.y, q.z + q.chord * (0.5 - s.v)];
  }
  // the place on the ring is a share of its length: walk round it
  const z = zOf(d.body, clamp(s.u, 0.002, 0.998));
  const sec = sectionAt(d.body.st, s.u);
  const N = 96;
  const pts = Array.from({ length: N + 1 }, (_, i) => outline(sec, d.body.round, (i / N) * Math.PI * 2));
  const along = [0];
  for (let i = 1; i <= N; i++) along.push(along[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const want = s.v * along[N];
  let i = 0;
  while (i < N - 1 && along[i + 1] < want) i++;
  return [pts[i][0], d.body.y + pts[i][1], z];
}

export function handlesOf(d: CraftDesign, step: StepId, view: ViewId, sel: string | null): Handle[] {
  switch (step) {
    case 'body':
      return body(d, view, sel);
    case 'wheels':
      return wheels(d, view, sel);
    case 'engine':
      return engines(d, view, sel);
    case 'wings':
      return wings(d, view, sel);
    case 'paint':
      return d.stickers.map((s) => ({ id: s.id, at: stickerPoint(d, s), axes: 'skin', icon: '✥', title: 'מדבקה: לגרור למקום אחר', look: 'part', part: s.id, drag: () => {} }));
    default:
      return [];
  }
}

/** every part one can tap to choose it, whatever the step, and the step it belongs to */
export function partSpots(d: CraftDesign): Array<{ id: string; step: StepId; at: Point }> {
  const flip = (p: Point): Point => [-p[0], p[1], p[2]];
  const out: Array<{ id: string; step: StepId; at: Point }> = [];
  const add = (id: string, step: StepId, p: Point) => {
    out.push({ id, step, at: p });
    if (p[0] > 0.05) out.push({ id, step, at: flip(p) });
  };
  for (const w of d.wheels) add(w.id, 'wheels', [w.x, w.r, w.z]);
  for (const e of d.engines) add(e.id, 'engine', [e.x, e.y, e.z]);
  for (const w of d.wings)
    for (const s of w.up ? [0.5] : [0.3, 0.6, 0.9]) {
      const q = wingAt(w, s, 1);
      add(w.id, 'wings', [q.x, q.y, q.z]);
    }
  for (const e of d.extras) add(e.id, 'wings', [e.x, e.y, e.z]);
  return out;
}
