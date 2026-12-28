/**
 * The workshop's editing steps that touch more than one number: a longer body takes its wheels with it, a new wing
 * arrives with a sensible size and place, "surprise me" ends with something that works. Pure; they change a draft
 * in place (`ui/workshop/bench.ts` hands them a copy and checks the result with `cleanDesign`).
 */
import { addFin, addMotor, addTail, addTailRotor, addWheels, addWings, analyse, lift, placeGear, type Analysis } from './analyse';
import { LIMITS, MAX, PATTERNS, STICKERS, cleanDesign, clamp, newKey, pairOf, within, type CraftDesign, type EngineDesign, type EngineOut, type ExtraDesign, type ExtraKind, type Finish, type Station, type StickerDesign, type WheelDesign, type WingDesign, type WingRole } from './design';
import { buildModel } from './model';
import { PRESETS } from './presets';
import { boundsOf, sectionZ } from './shape';

const cm = (v: number) => Math.round(v * 100) / 100;

// ---- the body ------------------------------------------------------------------------------------------

export interface BodyShape {
  id: string;
  label: string;
  round: number;
  /** tail → nose: place, width, top and bottom edge as shares of the body's half width and of its height (0 = middle, ±1) */
  st: ReadonlyArray<readonly [t: number, w: number, hi: number, lo: number]>;
}

export const SHAPES: readonly BodyShape[] = [
  { id: 'box', label: 'ארגז', round: 0.12, st: [[0, 0.97, 0.95, -1], [0.33, 1, 1, -1], [0.66, 1, 1, -1], [1, 0.97, 0.95, -1]] },
  { id: 'car', label: 'מכונית', round: 0.5, st: [[0, 0.84, 0.6, -0.7], [0.14, 0.97, 0.95, -1], [0.5, 1, 1, -1], [0.82, 0.97, 0.7, -1], [1, 0.78, 0.1, -0.7]] },
  { id: 'wedge', label: 'חץ', round: 0.4, st: [[0, 0.95, 1, -0.75], [0.2, 1, 1, -1], [0.55, 0.96, 0.5, -1], [0.85, 0.84, -0.2, -1], [1, 0.66, -0.55, -0.95]] },
  { id: 'drop', label: 'טיפה', round: 0.95, st: [[0, 0.06, 0.05, -0.1], [0.3, 0.5, 0.5, -0.5], [0.68, 1, 1, -1], [0.88, 0.85, 0.8, -0.85], [1, 0.42, 0.3, -0.4]] },
  { id: 'tube', label: 'גוף מטוס', round: 0.85, st: [[0, 0.12, 0.45, 0.1], [0.3, 0.55, 0.65, -0.45], [0.6, 1, 1, -1], [0.82, 0.95, 0.75, -0.95], [1, 0.55, 0.25, -0.6]] },
  { id: 'cigar', label: 'סיגר', round: 1, st: [[0, 0.22, 0.2, -0.2], [0.2, 0.85, 0.85, -0.85], [0.5, 1, 1, -1], [0.8, 0.9, 0.9, -0.9], [1, 0.12, 0.1, -0.12]] },
  { id: 'boat', label: 'סירה', round: 0.42, st: [[0, 0.9, 0.7, -0.95], [0.35, 1, 0.75, -1], [0.7, 0.86, 0.85, -0.85], [0.9, 0.42, 0.95, -0.35], [1, 0.08, 1, 0.3]] },
  { id: 'egg', label: 'ביצה', round: 1, st: [[0, 0.45, 0.35, -0.55], [0.25, 0.9, 0.85, -0.95], [0.5, 1, 1, -1], [0.75, 0.92, 0.85, -0.95], [1, 0.45, 0.25, -0.55]] },
  { id: 'ship', label: 'חללית', round: 0.7, st: [[0, 1, 0.55, -0.6], [0.25, 0.95, 1, -0.9], [0.55, 0.62, 0.95, -1], [0.85, 0.3, 0.3, -0.7], [1, 0.05, -0.2, -0.4]] },
  { id: 'can', label: 'חבית', round: 1, st: [[0, 0.82, 0.82, -0.82], [0.2, 1, 1, -1], [0.8, 1, 1, -1], [1, 0.82, 0.82, -0.82]] },
];

export interface BodySize {
  /** the widest place, m (all of it) */
  w: number;
  h: number;
  /** highest and lowest edge from the middle line */
  hi: number;
  lo: number;
}
export function bodySize(d: Pick<CraftDesign, 'body'>): BodySize {
  const hi = Math.max(...d.body.st.map((s) => s.hi));
  const lo = Math.min(...d.body.st.map((s) => s.lo));
  return { w: 2 * Math.max(...d.body.st.map((s) => s.w)), h: hi - lo, hi, lo };
}

/** another outline at the same size, standing at the same height */
export function setShape(d: CraftDesign, id: string): void {
  const s = SHAPES.find((x) => x.id === id);
  if (!s) return;
  const { w, h, lo } = bodySize(d);
  const mid = lo + h / 2;
  d.body.st = s.st.map(([t, sw, hi, low]): Station => ({ t, w: within((sw * w) / 2, LIMITS.halfW), hi: mid + (hi * h) / 2, lo: mid + (low * h) / 2 }));
  d.body.round = s.round;
}

/** a longer or shorter body: what is on it keeps its place along it */
export function setLength(d: CraftDesign, len: number): void {
  const to = within(len, LIMITS.len);
  const k = to / d.body.len;
  d.body.len = to;
  d.cabin.z *= k;
  if (k < 1) d.cabin.len = Math.max(LIMITS.cabinLen[0], d.cabin.len * k);
  for (const l of [d.wheels, d.engines, d.wings, d.extras]) for (const p of l) p.z *= k;
}

/** the widest place (whole width, m); wheels, engines and floats beside the body move out with it */
export function setWidth(d: CraftDesign, width: number): void {
  const old = bodySize(d).w / 2;
  const to = within(width / 2, LIMITS.halfW);
  const k = to / old;
  for (const s of d.body.st) s.w = within(s.w * k, LIMITS.halfW);
  for (const l of [d.wheels, d.engines, d.extras]) for (const p of l) if (p.x > 0.02) p.x = Math.max(0.08, p.x > old * 0.5 ? p.x + to - old : p.x * k);
}

/** a deeper or flatter body: its belly stays where it is, what sits higher moves with the deck */
export function setHeight(d: CraftDesign, h: number): void {
  const s = bodySize(d);
  const k = clamp(h, 0.08, 3) / s.h;
  const belly = d.body.y + s.lo;
  for (const x of d.body.st) {
    x.hi *= k;
    x.lo *= k;
  }
  d.body.y = within(belly - s.lo * k, LIMITS.bodyY);
  const up = (p: { y: number }) => {
    if (p.y > belly) p.y = p.y > belly + s.h ? p.y + s.h * (k - 1) : belly + (p.y - belly) * k;
  };
  d.engines.forEach(up);
  d.wings.forEach(up);
  for (const x of d.extras) if (x.kind !== 'floats' && x.kind !== 'skids') up(x);
}

/** room under the belly, m */
export const clearance = (d: Pick<CraftDesign, 'body'>): number => d.body.y + bodySize(d).lo;
export function setClearance(d: CraftDesign, v: number): void {
  lift(d, v - clearance(d));
}

/** one more bend in the outline, where there is most room for it; null = no more room */
export function addStation(d: CraftDesign): number | null {
  const { st } = d.body;
  if (st.length >= MAX.stations) return null;
  let at = 0;
  for (let i = 1; i < st.length - 1; i++) if (st[i + 1].t - st[i].t > st[at + 1].t - st[at].t) at = i;
  const t = (st[at].t + st[at + 1].t) / 2;
  const s = sectionZ(d.body, (t - 0.5) * d.body.len);
  st.splice(at + 1, 0, { t, w: s.w, hi: s.hi, lo: s.lo });
  return at + 1;
}
export function dropStation(d: CraftDesign, i: number): void {
  if (d.body.st.length > 4 && i > 0 && i < d.body.st.length - 1) d.body.st.splice(i, 1);
}

// ---- parts ---------------------------------------------------------------------------------------------

export type PartRef = { type: 'wheel'; part: WheelDesign } | { type: 'engine'; part: EngineDesign } | { type: 'wing'; part: WingDesign } | { type: 'extra'; part: ExtraDesign } | { type: 'sticker'; part: StickerDesign };

export function partOf(d: CraftDesign, id: string | null): PartRef | null {
  if (!id) return null;
  const by = <T extends { id: string }>(l: T[]) => l.find((p) => p.id === id);
  const w = by(d.wheels);
  if (w) return { type: 'wheel', part: w };
  const e = by(d.engines);
  if (e) return { type: 'engine', part: e };
  const g = by(d.wings);
  if (g) return { type: 'wing', part: g };
  const x = by(d.extras);
  if (x) return { type: 'extra', part: x };
  const s = by(d.stickers);
  return s ? { type: 'sticker', part: s } : null;
}

export function removePart(d: CraftDesign, id: string): void {
  d.wheels = d.wheels.filter((p) => p.id !== id);
  d.engines = d.engines.filter((p) => p.id !== id);
  d.wings = d.wings.filter((p) => p.id !== id);
  d.extras = d.extras.filter((p) => p.id !== id);
  // (stickers leave with the wing they are on)
  d.stickers = d.stickers.filter((p) => p.id !== id && p.on !== id);
}

/** a new pair of wheels (or one in the middle), like the ones it has; the id, or null when there is no room */
export function addWheel(d: CraftDesign, pair: boolean): string | null {
  if (d.wheels.length >= MAX.wheels) return null;
  const like = d.wheels[0];
  const s = sectionZ(d.body, 0);
  const r = like?.r ?? clamp(cm(d.body.y + s.lo + 0.18), 0.16, 0.5);
  // the widest gap along the body
  const zs = d.wheels.map((w) => w.z).sort((a, b) => a - b);
  const L = d.body.len / 2;
  const spots = [L * 0.62, -L * 0.62, 0, L * 0.3, -L * 0.3];
  const z = spots.reduce((a, b) => (Math.min(9, ...zs.map((q) => Math.abs(q - b))) > Math.min(9, ...zs.map((q) => Math.abs(q - a))) + 0.05 ? b : a));
  const id = newKey('g-');
  const x = d.wheels.find((w) => w.x > 0.02)?.x ?? Math.max(0.35, cm(s.w * 0.92));
  d.wheels.push({ id, x: pair ? x : 0, z: cm(z), r, w: like?.w ?? cm(r * 0.62), tyre: like?.tyre ?? 'street', steer: !d.wheels.some((w) => w.steer) && z > 0, drive: !d.wheels.some((w) => w.drive), retract: false });
  return id;
}

export type WheelPlan = '2' | '3' | '3b' | '4' | '6';
/** the usual arrangements, with the tyres it already has */
export function setWheelPlan(d: CraftDesign, plan: WheelPlan): void {
  if (!d.wheels.length) addWheels(d);
  const { r, w, tyre } = d.wheels[0];
  const s = sectionZ(d.body, 0);
  const x = cm(Math.max(0.3, d.wheels.find((o) => o.x > 0.02)?.x ?? s.w * 0.92));
  const L = d.body.len;
  const retract = d.wheels.every((o) => o.retract);
  const powered = d.engines.some((e) => e.out === 'wheels' && e.kind !== 'jet');
  const one = (pair: boolean, z: number, steer: boolean, drive: boolean): WheelDesign => ({ id: newKey('g-'), x: pair ? x : 0, z: cm(z * L), r, w, tyre, steer, drive: drive && powered, retract });
  d.wheels =
    plan === '2'
      ? [one(false, 0.36, true, false), one(false, -0.36, false, true)]
      : plan === '3'
        ? [one(true, 0.3, true, false), one(false, -0.36, false, true)]
        : plan === '3b'
          ? [one(false, 0.36, true, false), one(true, -0.28, false, true)]
          : plan === '4'
            ? [one(true, 0.31, true, false), one(true, -0.31, false, true)]
            : [one(true, 0.34, true, false), one(true, -0.14, false, true), one(true, -0.36, false, true)];
}
export function wheelPlanOf(d: Pick<CraftDesign, 'wheels'>): WheelPlan | null {
  const l = [...d.wheels].sort((a, b) => b.z - a.z);
  const k = l.map(pairOf).join('');
  return k === '11' ? '2' : k === '21' ? '3' : k === '12' ? '3b' : k === '22' ? '4' : k === '222' ? '6' : null;
}

export function addEngine(d: CraftDesign, out: EngineOut): string | null {
  if (d.engines.length >= MAX.engines) return null;
  addMotor(d, out);
  return d.engines[d.engines.length - 1].id;
}

/** What an engine turns is changed: it moves to where that makes sense. */
export function setEngineOut(e: EngineDesign, d: CraftDesign, out: EngineOut): void {
  if (e.out === out) return;
  const kind = e.kind;
  const { kw, id, x } = e;
  const next: CraftDesign = { ...d, engines: [] };
  addMotor(next, out);
  const n = next.engines[0];
  Object.assign(e, n, { id, kind: out === 'rotor' && kind === 'jet' ? n.kind : kind, kw: out === 'rotor' ? Math.max(kw, n.kw) : kw, x });
  if (out === 'wheels' && d.wheels.length && !d.wheels.some((w) => w.drive)) d.wheels.reduce((a, w) => (w.z < a.z ? w : a)).drive = true;
}

const plain = (d: CraftDesign, o: Partial<WingDesign>): WingDesign => ({ id: newKey('w-'), role: 'wing', up: false, x: 0, y: 1, z: 0, span: 2, chord: 0.4, taper: 0.8, sweep: 0, dihedral: 0, inc: 0, foil: 'even', ctrl: true, mat: d.wings[0]?.mat ?? 'alu', ...o });

export function addWing(d: CraftDesign, role: WingRole): string | null {
  if (d.wings.length >= MAX.wings) return null;
  const has = d.wings.filter((w) => w.role === role);
  const L = d.body.len / 2;
  if (role === 'wing') {
    if (has.length) {
      // a second storey over the first
      const w = has[has.length - 1];
      d.wings.push({ ...w, id: newKey('w-'), y: cm(w.y + Math.max(0.8, w.chord * 0.95)) });
    } else {
      addWings(d);
      return d.wings[0].id;
    }
  } else if (role === 'tail') addTail(d);
  else if (role === 'fin') addFin(d);
  else if (role === 'canard') {
    const z = L - 0.4;
    d.wings.push(plain(d, { role, y: cm(d.body.y + sectionZ(d.body, z).hi * 0.4), z: cm(z), span: cm(Math.max(1.2, bodySize(d).w + 1)), chord: 0.4, inc: 2, foil: 'curved' }));
  } else {
    const z = -L + 0.2;
    const w = bodySize(d).w;
    d.wings.push(plain(d, { role, y: cm(d.body.y + sectionZ(d.body, z).hi + 0.28), z: cm(z), span: cm(w * 0.94), chord: 0.32, taper: 1, inc: -8, foil: 'curved', ctrl: false }));
  }
  return d.wings[d.wings.length - 1].id;
}

export function addExtra(d: CraftDesign, kind: ExtraKind): string | null {
  const old = kind === 'ballast' ? undefined : d.extras.find((x) => x.kind === kind);
  if (old) return old.id;
  if (d.extras.length >= MAX.extras) return null;
  if (kind === 'tailrotor') {
    addTailRotor(d);
    return d.extras[d.extras.length - 1].id;
  }
  const b = bodySize(d);
  const m = buildModel(d);
  const top = d.body.y + b.hi;
  const make = (x: number, y: number, z: number, size: number) => d.extras.push({ id: newKey('x-'), kind, x: cm(x), y: cm(y), z: cm(z), size: Math.round(size * 100) / 100 });
  if (kind === 'ballast') make(0, Math.max(0.05, d.body.y + sectionZ(d.body, 0).lo + 0.08), m.cg.z > 0 ? -d.body.len * 0.35 : d.body.len * 0.35, Math.max(10, Math.round(m.mass * 0.08)));
  else if (kind === 'fuel') make(0, d.body.y, m.cg.z, Math.max(5, Math.round(m.mass * 0.04)));
  else if (kind === 'skids') make(Math.max(0.4, b.w * 0.45), 0.1, m.cg.z, clamp(d.body.len * 0.42, 0.8, 5));
  else if (kind === 'floats') {
    // (they stand on the ground in place of the wheels)
    const size = clamp(d.body.len * 0.75, 2.5, 7);
    const under = d.body.y + b.lo;
    if (under < 0.75) lift(d, 0.75 - under);
    make(Math.max(0.7, b.w * 0.6), 0.3, m.cg.z + 0.1, size);
    d.wheels = [];
  } else if (kind === 'balloon') {
    const size = clamp(Math.ceil((m.mass * 1.15) / 5) * 5, 20, 900);
    const r = Math.cbrt((3 * size) / (4 * Math.PI * 2.6));
    make(0, Math.max(top + (d.cabin.kind === 'closed' ? d.cabin.h : 0.9) + 0.5, 2.2) + r, m.cg.z, size);
  } else make(0, top, d.body.len * 0.08, clamp(d.body.len * 2.2, 3, 24));
  return d.extras[d.extras.length - 1].id;
}

export function addSticker(d: CraftDesign, kind: string, text = '', color?: string): string | null {
  if (d.stickers.length >= MAX.stickers) return null;
  const n = d.stickers.length;
  const id = newKey('s-');
  const h = bodySize(d).h;
  d.stickers.push({ id, kind, text, color: color ?? (d.paint.second.toLowerCase() === d.paint.base.toLowerCase() ? '#ffd21a' : d.paint.second), on: 'body', u: [0.5, 0.3, 0.7, 0.4, 0.6][n % 5], v: 0.24, size: cm(clamp(h * (kind === 'text' ? 0.4 : 0.62), 0.12, 1.4)), rot: 0, both: true });
  return id;
}

/** pairs ↔ one in the middle */
export function setPair(p: { x: number }, d: CraftDesign, pair: boolean): void {
  p.x = pair ? cm(Math.max(0.35, bodySize(d).w * 0.42)) : 0;
}

export { placeGear };

// ---- repairs, surprises --------------------------------------------------------------------------------

/** applies the first repair of whatever is wrong until nothing is (or nothing helps): what was done */
export function repair(d: CraftDesign, look: (a: Analysis) => boolean = () => false): string[] {
  const done: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = analyse(cleanDesign(d)!);
    const next = a.findings.find((f) => f.fix && (f.level === 'bad' || look(a)) && done.filter((x) => x === f.id).length < 3);
    if (!next) break;
    next.fix!.apply(d);
    Object.assign(d, cleanDesign(d)!);
    done.push(next.id);
  }
  return done;
}

const COLORS = ['#d8343a', '#f07a1a', '#ffd21a', '#3fae5a', '#1f9e9a', '#2f7fd1', '#3b4cc0', '#8a4fd0', '#e85aa8', '#ffffff', '#24262b', '#8fd3f4', '#c8f05a'];

/** "הפתיעו אותי": one of the starting points in other proportions and colours, that still works */
export function surprise(random: () => number = Math.random): CraftDesign {
  const pick = <T>(l: readonly T[]): T => l[Math.floor(random() * l.length) % l.length];
  const vary = (k: number) => 1 + (random() * 2 - 1) * k;
  const from = pick(PRESETS.filter((p) => p.id !== 'blank' && p.id !== 'glider'));
  const make = (wild: number): CraftDesign => {
    const d = from.make();
    if (wild > 0) {
      setLength(d, d.body.len * vary(0.22 * wild));
      if (d.base !== 'moto') setWidth(d, bodySize(d).w * vary(0.18 * wild));
      setHeight(d, bodySize(d).h * vary(0.2 * wild));
      const same = SHAPES.filter((s) => (d.base === 'boat' ? s.id === 'boat' : d.base === 'car' ? ['car', 'wedge', 'egg', 'box', 'ship'].includes(s.id) : ['tube', 'drop', 'cigar'].includes(s.id)));
      if (d.base !== 'moto' && d.base !== 'heli' && random() < 0.5 * wild) setShape(d, pick(same).id);
      const k = vary(0.25 * wild);
      if (d.base === 'car') for (const w of d.wheels) w.r *= Math.max(0.85, k);
      for (const e of d.engines) e.kw *= Math.max(0.9, vary(0.4 * wild));
    }
    const [base, second] = [pick(COLORS), pick(COLORS)];
    Object.assign(d.paint, { base, second: second === base ? '#ffffff' : second, wings: random() < 0.5 ? base : pick(COLORS), rims: random() < 0.6 ? '#c9ccd1' : pick(COLORS), pattern: pick(PATTERNS).id, finish: pick<Finish>(['gloss', 'gloss', 'metal', 'matte']), scale: 0.7 + random() * 0.8 });
    d.stickers = [];
    for (let i = Math.floor(random() * 3); i > 0; i--) addSticker(d, pick(STICKERS).id, '', pick(COLORS));
    d.name = `${pick(['ברק', 'סופה', 'כוכב', 'רעם', 'שביט', 'דרקון', 'צבי', 'נמר', 'להבה', 'קשת', 'ענן', 'טורבו'])} ${1 + Math.floor(random() * 99)}`;
    return cleanDesign(d)!;
  };
  for (const wild of [1, 0.6, 0.3]) {
    const d = make(wild);
    repair(d);
    if (analyse(d).verdict !== 'no') return cleanDesign(d)!;
  }
  return make(0);
}

/** the whole vehicle's length, width and height, m */
export function outerSize(d: CraftDesign): { l: number; w: number; h: number } {
  const b = boundsOf(d);
  return { l: b.z1 - b.z0, w: b.w, h: b.h };
}
