/**
 * What a player's own vehicle is made of (the vehicle workshop, "סדנת כלי רכב").
 *
 * A design is plain data: a lofted body (cross-sections from tail to nose), a cabin, any number of wheels,
 * engines, wings and other parts, each with its place, size and material, and the paint. Everything else –
 * weight, balance, lift, drag, grip, the 3D model – is derived from it (`model.ts`, `analyse.ts`, `build/`), so
 * a design drives, floats or flies exactly as well as what was drawn.
 *
 * Coordinates: metres, +Z = forward (nose), +X = left, y = 0 is the ground the wheels stand on. Parts with an
 * `x` > 0 come in mirrored pairs; x = 0 is a single part in the middle.
 *
 * Designs are the player's own: kept in this browser (`store.ts`), given away as a file (`file.ts`), and read
 * through `cleanDesign` whatever they come from.
 */
import { BODY_MATERIALS, ENGINES, FOILS, TYRES, type BodyMaterialId, type EngineKind, type FoilId, type TyreId } from './tables';

export type CraftBase = 'car' | 'moto' | 'plane' | 'heli' | 'boat' | 'other';

/** a cross-section of the body */
export interface Station {
  /** place along the body: 0 = tail, 1 = nose */
  t: number;
  /** half width, m */
  w: number;
  /** top and bottom edge, m above / below the body's middle line */
  hi: number;
  lo: number;
}

export interface BodyDesign {
  /** m */
  len: number;
  /** height of the middle line above the ground, m */
  y: number;
  /** tail → nose, 4–9 sections */
  st: Station[];
  /** 0 = a box with sharp edges … 1 = round like a barrel */
  round: number;
  mat: BodyMaterialId;
  /** skin thickness (weight, strength): 0.5 … 1.6 */
  thick: number;
  /** watertight: it floats (a little heavier) */
  sealed: boolean;
}

export type CabinKind = 'closed' | 'bubble' | 'open' | 'saddle' | 'none';

export interface CabinDesign {
  kind: CabinKind;
  /** middle of the cabin, m from the body's middle (+ = forward) */
  z: number;
  len: number;
  /** height above the body, m */
  h: number;
  /** share of the length the windscreen / the rear window slope over */
  front: number;
  rear: number;
  /** width compared with the body */
  w: number;
  /** people it is built for (seats: weight) */
  seats: number;
}

export interface WheelDesign {
  id: string;
  /** half the distance between the pair (0 = one wheel in the middle) */
  x: number;
  z: number;
  r: number;
  w: number;
  tyre: TyreId;
  steer: boolean;
  drive: boolean;
  /** folds away in flight */
  retract: boolean;
}

export type EngineOut = 'wheels' | 'prop' | 'rotor' | 'water';

export interface EngineDesign {
  id: string;
  kind: EngineKind;
  /** kW (jets: kN of thrust × 10) */
  kw: number;
  x: number;
  y: number;
  z: number;
  out: EngineOut;
  /** propeller / rotor diameter, m */
  d: number;
  blades: number;
  /** a propeller behind the engine that pushes (else in front, pulling) */
  push: boolean;
  /** rotors: height of the shaft above the engine, m */
  shaft: number;
}

export type WingRole = 'wing' | 'tail' | 'canard' | 'fin' | 'spoiler';

export interface WingDesign {
  id: string;
  role: WingRole;
  /** upright (a fin): the span goes up */
  up: boolean;
  /** place of the root: distance from the middle (0 = through the middle, > 0 = a pair) */
  x: number;
  y: number;
  /** middle of the root chord */
  z: number;
  /** tip to tip (fins: height), m */
  span: number;
  /** at the root, m */
  chord: number;
  /** tip chord / root chord */
  taper: number;
  /** how far back the tips are swept, degrees */
  sweep: number;
  /** tips up, degrees */
  dihedral: number;
  /** nose-up setting against the body, degrees */
  inc: number;
  foil: FoilId;
  /** has movable control surfaces */
  ctrl: boolean;
  mat: BodyMaterialId;
}

export type ExtraKind = 'ballast' | 'tailrotor' | 'balloon' | 'floats' | 'skids' | 'sail' | 'fuel';

export interface ExtraDesign {
  id: string;
  kind: ExtraKind;
  x: number;
  y: number;
  z: number;
  /** ballast, fuel: kg. tail rotor: diameter, m. balloon: volume, m³. floats, skids: length, m. sail: area, m² */
  size: number;
}

export type Finish = 'gloss' | 'metal' | 'matte' | 'raw';
export type PatternId = 'none' | 'stripe' | 'stripes' | 'side' | 'twotone' | 'flames' | 'checker' | 'camo' | 'dots' | 'stars' | 'zigzag' | 'fade' | 'tiger' | 'waves';

export interface PaintDesign {
  base: string;
  second: string;
  wings: string;
  rims: string;
  seats: string;
  glass: string;
  finish: Finish;
  pattern: PatternId;
  /** 0.4 … 2 */
  scale: number;
}

export interface StickerDesign {
  id: string;
  /** a symbol of `STICKERS`, or 'text' */
  kind: string;
  text: string;
  color: string;
  /** which part: 'body' or the id of a wing */
  on: string;
  /** place on it, 0 … 1 */
  u: number;
  v: number;
  /** m */
  size: number;
  /** degrees */
  rot: number;
  /** the same on the other side */
  both: boolean;
}

/** how it is controlled: like a car (also boats), like an aeroplane, like a helicopter */
export type PilotStyle = 'auto' | 'drive' | 'fly' | 'hover';

export interface CraftDesign {
  id: string;
  v: 1;
  name: string;
  base: CraftBase;
  /** last change (ms): the newer version wins between two tabs */
  at: number;
  body: BodyDesign;
  cabin: CabinDesign;
  wheels: WheelDesign[];
  engines: EngineDesign[];
  wings: WingDesign[];
  extras: ExtraDesign[];
  paint: PaintDesign;
  stickers: StickerDesign[];
  pilot: PilotStyle;
  /** engine sound / horn pitch and other small choices may join here (optional fields) */
}

// ---- limits (the sliders use them too) -------------------------------------------------------------

export type Range = readonly [min: number, max: number];

export const LIMITS = {
  len: [0.8, 14],
  bodyY: [0, 4],
  halfW: [0.05, 1.6],
  edge: [0.03, 1.8],
  thick: [0.5, 1.6],
  cabinH: [0.2, 1.5],
  cabinLen: [0.5, 6],
  wheelX: [0, 3],
  wheelR: [0.12, 0.9],
  wheelW: [0.03, 0.6],
  kw: [0.1, 1500],
  prop: [0.3, 4],
  rotor: [0.6, 14],
  span: [0.3, 26],
  chord: [0.12, 4.5],
  sweep: [-20, 55],
  dihedral: [-15, 50],
  inc: [-15, 12],
  partY: [0.02, 6],
  partX: [0, 9],
  ballast: [5, 1000],
  fuel: [1, 600],
  tailrotor: [0.4, 3],
  balloon: [5, 900],
  floats: [1.5, 9],
  skids: [0.8, 5],
  sail: [1, 40],
  sticker: [0.08, 2.5],
} as const satisfies Record<string, Range>;

export const MAX = { stations: 9, wheels: 6, engines: 6, wings: 8, extras: 10, stickers: 24, designs: 40, name: 24, text: 14 } as const;

export const PATTERNS: ReadonlyArray<{ id: PatternId; label: string }> = [
  { id: 'none', label: 'חלק' },
  { id: 'stripe', label: 'פס אמצע' },
  { id: 'stripes', label: 'פסי מרוץ' },
  { id: 'side', label: 'פס בצד' },
  { id: 'twotone', label: 'שני גוונים' },
  { id: 'fade', label: 'מעבר צבע' },
  { id: 'flames', label: 'להבות' },
  { id: 'checker', label: 'שחמט' },
  { id: 'zigzag', label: 'זיגזג' },
  { id: 'waves', label: 'גלים' },
  { id: 'dots', label: 'נקודות' },
  { id: 'stars', label: 'כוכבים' },
  { id: 'tiger', label: 'טיגריס' },
  { id: 'camo', label: 'הסוואה' },
];

/** the symbols one can stick on (drawn by `build/livery.ts`) */
export const STICKERS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'star', label: 'כוכב' },
  { id: 'heart', label: 'לב' },
  { id: 'bolt', label: 'ברק' },
  { id: 'flame', label: 'להבה' },
  { id: 'crown', label: 'כתר' },
  { id: 'flower', label: 'פרח' },
  { id: 'sun', label: 'שמש' },
  { id: 'moon', label: 'ירח' },
  { id: 'drop', label: 'טיפה' },
  { id: 'paw', label: 'כף רגל' },
  { id: 'shark', label: 'פה של כריש' },
  { id: 'eye', label: 'עין' },
  { id: 'circle', label: 'עיגול' },
  { id: 'ring', label: 'טבעת' },
  { id: 'arrow', label: 'חץ' },
  { id: 'chevrons', label: 'חצים' },
  { id: 'check', label: 'דגל מרוץ' },
  { id: 'rainbow', label: 'קשת' },
  { id: 'note', label: 'תו' },
  { id: 'rocket', label: 'רקטה' },
  { id: 'wings', label: 'כנפיים' },
  { id: 'gear', label: 'גלגל שיניים' },
];

export const FINISHES: ReadonlyArray<{ id: Finish; label: string }> = [
  { id: 'gloss', label: 'מבריק' },
  { id: 'metal', label: 'מטאלי' },
  { id: 'matte', label: 'מט' },
  { id: 'raw', label: 'חומר חשוף' },
];

// ---- small helpers ---------------------------------------------------------------------------------

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const within = (v: number, r: Range): number => clamp(v, r[0], r[1]);

export const newKey = (prefix: string, random: () => number = Math.random): string =>
  prefix + Array.from({ length: 8 }, () => Math.floor(random() * 36).toString(36)).join('');

export const CRAFT_ID = /^craft-[a-z0-9]{1,20}$/;
export const isCraftId = (id: string | undefined): id is string => !!id && CRAFT_ID.test(id);

/** how many wheels a wheel entry stands for */
export const pairOf = (p: { x: number }): 1 | 2 => (p.x > 0.02 ? 2 : 1);
export const wheelCount = (d: Pick<CraftDesign, 'wheels'>): number => d.wheels.reduce((n, w) => n + pairOf(w), 0);

/** one wheel behind the other: it is balanced by its rider like a motorcycle */
export const inLine = (d: Pick<CraftDesign, 'wheels' | 'extras'>): boolean =>
  d.wheels.length > 0 && d.wheels.every((w) => pairOf(w) === 1) && !d.extras.some((e) => e.kind === 'skids' || e.kind === 'floats');

/** how the player controls it when the design leaves the choice open */
export function styleOf(d: Pick<CraftDesign, 'pilot' | 'engines' | 'wings' | 'extras' | 'base'>): 'drive' | 'fly' | 'hover' {
  if (d.pilot !== 'auto') return d.pilot;
  if (d.engines.some((e) => e.out === 'rotor')) return 'hover';
  if (d.extras.some((e) => e.kind === 'balloon')) return 'fly';
  const wing = d.wings.filter((w) => !w.up && w.role !== 'spoiler' && w.inc >= -4).reduce((s, w) => s + areaOf(w), 0);
  return wing > 3.5 || (d.base === 'plane' && wing > 0.5) ? 'fly' : 'drive';
}

/** plan area of a wing (both halves of a pair of fins), m² */
export const areaOf = (w: Pick<WingDesign, 'span' | 'chord' | 'taper' | 'up' | 'x'>): number =>
  ((w.span * w.chord * (1 + w.taper)) / 2) * (w.up && w.x > 0.02 ? 2 : 1);

// ---- what comes in, checked ------------------------------------------------------------------------

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const COLOR = /^#[0-9a-f]{6}$/i;
const PART_ID = /^[a-z]{1,3}-[a-z0-9]{1,16}$/;

const num = (v: unknown, r: Range, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(within(v, r) * 1e4) / 1e4 : fallback);
const color = (v: unknown, fallback: string): string => (typeof v === 'string' && COLOR.test(v) ? v.toLowerCase() : fallback);
const one = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
const ids = <T extends string>(o: Record<T, unknown>): T[] => Object.keys(o) as T[];

/** One line of plain text (no control or direction marks), at most `max` letters. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return [...v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').replace(/\s+/g, ' ').trimStart()].slice(0, max).join('');
}

function list<T extends { id: string }>(raw: unknown, max: number, prefix: string, make: (r: Record<string, unknown>, id: string) => T | null): T[] {
  const out: T[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!isRec(r) || out.length >= max) continue;
    let id = typeof r.id === 'string' && PART_ID.test(r.id) ? r.id : newKey(`${prefix}-`);
    if (out.some((x) => x.id === id)) id = newKey(`${prefix}-`);
    const x = make(r, id);
    if (x) out.push(x);
  }
  return out;
}

export const DEFAULT_PAINT: PaintDesign = { base: '#d8343a', second: '#ffffff', wings: '#f4f4f2', rims: '#c9ccd1', seats: '#2f3136', glass: '#bfe0ee', finish: 'gloss', pattern: 'none', scale: 1 };

const DEFAULT_STATIONS: Station[] = [
  { t: 0, w: 0.6, hi: 0.25, lo: -0.25 },
  { t: 0.33, w: 0.8, hi: 0.35, lo: -0.3 },
  { t: 0.66, w: 0.8, hi: 0.35, lo: -0.3 },
  { t: 1, w: 0.6, hi: 0.2, lo: -0.25 },
];

function cleanBody(raw: unknown): BodyDesign {
  const r = isRec(raw) ? raw : {};
  let st: Station[] = [];
  for (const s of Array.isArray(r.st) ? r.st.slice(0, MAX.stations) : []) {
    if (!isRec(s) || typeof s.t !== 'number' || !Number.isFinite(s.t)) continue;
    const hi = num(s.hi, [-LIMITS.edge[1], LIMITS.edge[1]], 0.3);
    // (never inside out: at least 6 cm high)
    const lo = Math.min(num(s.lo, [-LIMITS.edge[1], LIMITS.edge[1]], -0.3), hi - 0.06);
    st.push({ t: clamp(s.t, 0, 1), w: num(s.w, LIMITS.halfW, 0.6), hi, lo: Math.round(lo * 1e4) / 1e4 });
  }
  st.sort((a, b) => a.t - b.t);
  st = st.filter((s, i) => i === 0 || s.t - st[i - 1].t > 0.02);
  if (st.length < 4) st = DEFAULT_STATIONS.map((s) => ({ ...s }));
  st[0].t = 0;
  st[st.length - 1].t = 1;
  return {
    len: num(r.len, LIMITS.len, 4),
    y: num(r.y, LIMITS.bodyY, 0.6),
    st,
    round: num(r.round, [0, 1], 0.6),
    mat: one(r.mat, ids(BODY_MATERIALS), 'steel'),
    thick: num(r.thick, LIMITS.thick, 1),
    sealed: r.sealed === true,
  };
}

/** A checked copy of whatever is given (a file, localStorage, an edit): every value known, in range and of the right kind. */
export function cleanDesign(raw: unknown): CraftDesign | null {
  if (!isRec(raw) || !isRec(raw.body)) return null;
  const id = typeof raw.id === 'string' && CRAFT_ID.test(raw.id) ? raw.id : newKey('craft-');
  const body = cleanBody(raw.body);
  const c = isRec(raw.cabin) ? raw.cabin : {};
  const p = isRec(raw.paint) ? raw.paint : {};
  const half: Range = [-body.len / 2 - 3, body.len / 2 + 3];
  const wings = list<WingDesign>(raw.wings, MAX.wings, 'w', (r, key) => ({
    id: key,
    role: one(r.role, ['wing', 'tail', 'canard', 'fin', 'spoiler'], 'wing'),
    up: r.up === true,
    x: num(r.x, LIMITS.partX, 0),
    y: num(r.y, LIMITS.partY, 1),
    z: num(r.z, half, 0),
    span: num(r.span, LIMITS.span, 2),
    chord: num(r.chord, LIMITS.chord, 0.6),
    taper: num(r.taper, [0.15, 1], 1),
    sweep: num(r.sweep, LIMITS.sweep, 0),
    dihedral: num(r.dihedral, LIMITS.dihedral, 0),
    inc: num(r.inc, LIMITS.inc, 0),
    foil: one(r.foil, ids(FOILS), 'curved'),
    ctrl: r.ctrl !== false,
    mat: one(r.mat, ids(BODY_MATERIALS), 'alu'),
  }));
  return {
    id,
    v: 1,
    name: cleanText(raw.name, MAX.name),
    base: one(raw.base, ['car', 'moto', 'plane', 'heli', 'boat', 'other'], 'other'),
    at: typeof raw.at === 'number' && Number.isFinite(raw.at) ? raw.at : 0,
    body,
    cabin: {
      kind: one(c.kind, ['closed', 'bubble', 'open', 'saddle', 'none'], 'open'),
      z: num(c.z, [-body.len / 2, body.len / 2], 0),
      len: num(c.len, LIMITS.cabinLen, 1.6),
      h: num(c.h, LIMITS.cabinH, 0.5),
      front: num(c.front, [0.05, 0.6], 0.3),
      rear: num(c.rear, [0.05, 0.6], 0.25),
      w: num(c.w, [0.4, 1], 0.88),
      seats: Math.round(num(c.seats, [1, 8], 1)),
    },
    wheels: list<WheelDesign>(raw.wheels, MAX.wheels, 'g', (r, key) => ({
      id: key,
      x: num(r.x, LIMITS.wheelX, 0),
      z: num(r.z, half, 0),
      r: num(r.r, LIMITS.wheelR, 0.3),
      w: num(r.w, LIMITS.wheelW, 0.2),
      tyre: one(r.tyre, ids(TYRES), 'street'),
      steer: r.steer === true,
      drive: r.drive === true,
      retract: r.retract === true,
    })),
    engines: list<EngineDesign>(raw.engines, MAX.engines, 'e', (r, key) => {
      const kind = one(r.kind, ids(ENGINES), 'petrol');
      const spec = ENGINES[kind];
      const out = one(r.out, ['wheels', 'prop', 'rotor', 'water'], 'wheels');
      return {
        id: key,
        kind,
        kw: num(r.kw, spec.kw, spec.kw[0]),
        x: num(r.x, LIMITS.partX, 0),
        y: num(r.y, LIMITS.partY, 0.6),
        z: num(r.z, half, 0),
        out,
        d: num(r.d, out === 'rotor' ? LIMITS.rotor : LIMITS.prop, out === 'rotor' ? 7 : 1.6),
        blades: Math.round(num(r.blades, [2, 6], 2)),
        push: r.push === true,
        shaft: num(r.shaft, [0.05, 2.5], 0.5),
      };
    }),
    wings,
    extras: list<ExtraDesign>(raw.extras, MAX.extras, 'x', (r, key) => {
      const kind = one(r.kind, ['ballast', 'tailrotor', 'balloon', 'floats', 'skids', 'sail', 'fuel'], 'ballast');
      return { id: key, kind, x: num(r.x, LIMITS.partX, 0), y: num(r.y, [0.02, 14], 0.5), z: num(r.z, half, 0), size: num(r.size, LIMITS[kind], LIMITS[kind][0]) };
    }),
    paint: {
      base: color(p.base, DEFAULT_PAINT.base),
      second: color(p.second, DEFAULT_PAINT.second),
      wings: color(p.wings, DEFAULT_PAINT.wings),
      rims: color(p.rims, DEFAULT_PAINT.rims),
      seats: color(p.seats, DEFAULT_PAINT.seats),
      glass: color(p.glass, DEFAULT_PAINT.glass),
      finish: one(p.finish, FINISHES.map((f) => f.id), 'gloss'),
      pattern: one(p.pattern, PATTERNS.map((f) => f.id), 'none'),
      scale: num(p.scale, [0.4, 2], 1),
    },
    stickers: list<StickerDesign>(raw.stickers, MAX.stickers, 's', (r, key) => {
      const kind = one(r.kind, ['text', ...STICKERS.map((s) => s.id)], 'star');
      const text = kind === 'text' ? cleanText(r.text, MAX.text) : '';
      if (kind === 'text' && !text) return null;
      return {
        id: key,
        kind,
        text,
        color: color(r.color, '#ffd21a'),
        on: typeof r.on === 'string' && wings.some((w) => w.id === r.on) ? r.on : 'body',
        u: num(r.u, [0, 1], 0.5),
        v: num(r.v, [0, 1], 0.25),
        size: num(r.size, LIMITS.sticker, 0.4),
        rot: num(r.rot, [-180, 180], 0),
        both: r.both !== false,
      };
    }),
    pilot: one(raw.pilot, ['auto', 'drive', 'fly', 'hover'], 'auto'),
  };
}
