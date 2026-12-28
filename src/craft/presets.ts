/**
 * Starting points of the workshop: each one works as it is (tests/craft-presets.test.ts drives, flies and floats
 * them all), so a player begins with something that goes and changes it from there.
 */
import { DEFAULT_PAINT, cleanDesign, newKey, type CabinDesign, type CraftBase, type CraftDesign, type EngineDesign, type ExtraDesign, type PaintDesign, type Station, type WheelDesign, type WingDesign } from './design';

export interface Preset {
  id: string;
  base: CraftBase;
  label: string;
  icon: string;
  /** one line: what is special about it */
  note: string;
  make(): CraftDesign;
}

type Draft = Omit<CraftDesign, 'id' | 'v' | 'at' | 'cabin' | 'paint' | 'stickers' | 'pilot' | 'wheels' | 'engines' | 'wings' | 'extras'> & {
  cabin: Partial<CabinDesign>;
  paint?: Partial<PaintDesign>;
  pilot?: CraftDesign['pilot'];
  wheels?: Array<Partial<WheelDesign>>;
  engines?: Array<Partial<EngineDesign>>;
  wings?: Array<Partial<WingDesign>>;
  extras?: Array<Partial<ExtraDesign>>;
  stickers?: Array<Record<string, unknown>>;
};

const st = (...rows: Array<[t: number, w: number, hi: number, lo: number]>): Station[] => rows.map(([t, w, hi, lo]) => ({ t, w, hi, lo }));

function design(d: Draft): CraftDesign {
  return cleanDesign({ ...d, id: newKey('craft-'), paint: { ...DEFAULT_PAINT, ...d.paint }, stickers: d.stickers ?? [], wheels: d.wheels ?? [], engines: d.engines ?? [], wings: d.wings ?? [], extras: d.extras ?? [] })!;
}

const NACA = { taper: 1, sweep: 0, dihedral: 0, inc: 0, ctrl: true, mat: 'alu' } as const;
const tail = (w: Partial<WingDesign>): Partial<WingDesign> => ({ ...NACA, role: 'tail', foil: 'even', ...w });
const fin = (w: Partial<WingDesign>): Partial<WingDesign> => ({ ...NACA, role: 'fin', up: true, foil: 'even', taper: 0.6, sweep: 25, ...w });
const main = (w: Partial<WingDesign>): Partial<WingDesign> => ({ ...NACA, role: 'wing', foil: 'curved', ...w });

export const PRESETS: readonly Preset[] = [
  // ---- cars
  {
    id: 'family',
    base: 'car',
    label: 'מכונית משפחתית',
    icon: '🚗',
    note: 'יציבה, חסכונית, יש מקום לכולם',
    make: () =>
      design({
        name: 'המכונית שלי',
        base: 'car',
        body: { len: 4.2, y: 0.62, round: 0.5, mat: 'steel', thick: 1, sealed: false, st: st([0, 0.72, 0.2, -0.28], [0.12, 0.84, 0.3, -0.4], [0.5, 0.88, 0.3, -0.42], [0.8, 0.86, 0.2, -0.4], [1, 0.68, 0.02, -0.28]) },
        cabin: { kind: 'closed', z: -0.25, len: 2.7, h: 0.56, front: 0.33, rear: 0.2, w: 0.86, seats: 5 },
        wheels: [
          { x: 0.76, z: 1.3, r: 0.32, w: 0.21, tyre: 'street', steer: true, drive: true },
          { x: 0.76, z: -1.3, r: 0.32, w: 0.21, tyre: 'street' },
        ],
        engines: [{ kind: 'petrol', kw: 85, x: 0, y: 0.5, z: 1.45, out: 'wheels' }],
        paint: { base: '#2f7fd1' },
      }),
  },
  {
    id: 'sport',
    base: 'car',
    label: 'מכונית ספורט',
    icon: '🏎️',
    note: 'נמוכה, קלה וחזקה, המנוע מאחורי הנהג',
    make: () =>
      design({
        name: 'הברק',
        base: 'car',
        body: { len: 4.4, y: 0.52, round: 0.55, mat: 'carbon', thick: 1.1, sealed: false, st: st([0, 0.82, 0.3, -0.24], [0.2, 0.95, 0.33, -0.38], [0.5, 0.92, 0.2, -0.4], [0.8, 0.94, 0.1, -0.38], [1, 0.72, -0.1, -0.32]) },
        cabin: { kind: 'closed', z: 0.05, len: 2.2, h: 0.4, front: 0.45, rear: 0.4, w: 0.76, seats: 2 },
        wheels: [
          { x: 0.83, z: 1.35, r: 0.33, w: 0.26, tyre: 'street', steer: true },
          { x: 0.82, z: -1.3, r: 0.35, w: 0.34, tyre: 'street', drive: true },
        ],
        engines: [{ kind: 'sport', kw: 330, x: 0, y: 0.5, z: -0.95, out: 'wheels' }],
        wings: [{ ...NACA, role: 'spoiler', x: 0, y: 1.08, z: -1.95, span: 1.6, chord: 0.32, inc: -9, foil: 'even', mat: 'carbon' }],
        paint: { base: '#e02b2b', second: '#ffffff', pattern: 'stripes' },
      }),
  },
  {
    id: 'jeep',
    base: 'car',
    label: 'ג׳יפ שטח',
    icon: '🚙',
    note: 'גבוה, ארבעה גלגלים מניעים, צמיגי שטח',
    make: () =>
      design({
        name: 'מלך ההרים',
        base: 'car',
        body: { len: 4, y: 0.95, round: 0.16, mat: 'steel', thick: 1.15, sealed: false, st: st([0, 0.82, 0.34, -0.38], [0.08, 0.86, 0.36, -0.42], [0.6, 0.86, 0.34, -0.42], [0.92, 0.82, 0.26, -0.36], [1, 0.8, 0.22, -0.3]) },
        cabin: { kind: 'closed', z: -0.5, len: 2.5, h: 0.72, front: 0.12, rear: 0.05, w: 0.94, seats: 4 },
        wheels: [
          { x: 0.86, z: 1.25, r: 0.44, w: 0.28, tyre: 'offroad', steer: true, drive: true },
          { x: 0.86, z: -1.25, r: 0.44, w: 0.28, tyre: 'offroad', drive: true },
        ],
        engines: [{ kind: 'diesel', kw: 130, x: 0, y: 0.85, z: 1.3, out: 'wheels' }],
        paint: { base: '#5d7a3a', second: '#2e3b1e', pattern: 'camo' },
      }),
  },
  {
    id: 'race',
    base: 'car',
    label: 'מכונית מרוץ',
    icon: '🏁',
    note: 'כנפיים הפוכות דוחפות אותה לכביש',
    make: () =>
      design({
        name: 'פורמולה בית',
        base: 'car',
        body: { len: 4.8, y: 0.42, round: 0.6, mat: 'carbon', thick: 1.3, sealed: false, st: st([0, 0.22, 0.22, -0.2], [0.25, 0.5, 0.32, -0.32], [0.5, 0.55, 0.26, -0.32], [0.75, 0.26, 0.14, -0.26], [1, 0.12, -0.04, -0.22]) },
        cabin: { kind: 'open', z: 0.1, len: 1.1, h: 0.25, w: 0.6, seats: 1 },
        wheels: [
          { x: 0.8, z: 1.55, r: 0.33, w: 0.3, tyre: 'slick', steer: true },
          { x: 0.78, z: -1.5, r: 0.35, w: 0.38, tyre: 'slick', drive: true },
        ],
        engines: [{ kind: 'sport', kw: 560, x: 0, y: 0.45, z: -0.85, out: 'wheels' }],
        wings: [
          { ...NACA, role: 'spoiler', x: 0, y: 0.95, z: -2.15, span: 1.2, chord: 0.5, inc: -13, foil: 'even', mat: 'carbon' },
          { ...NACA, role: 'spoiler', x: 0, y: 0.18, z: 2.3, span: 1.7, chord: 0.4, inc: -9, foil: 'even', mat: 'carbon' },
        ],
        extras: [{ kind: 'ballast', x: 0, y: 0.12, z: 0.3, size: 90 }],
        paint: { base: '#ff7a00', second: '#1b1f2a', pattern: 'side' },
      }),
  },
  {
    id: 'three',
    base: 'car',
    label: 'שלושה גלגלים',
    icon: '🛺',
    note: 'שניים מקדימה ואחד מאחור: קל ומצחיק',
    make: () =>
      design({
        name: 'משולש',
        base: 'car',
        body: { len: 2.9, y: 0.45, round: 0.7, mat: 'fibre', thick: 1, sealed: false, st: st([0, 0.2, 0.2, -0.12], [0.35, 0.5, 0.28, -0.22], [0.7, 0.56, 0.2, -0.24], [1, 0.3, -0.02, -0.18]) },
        cabin: { kind: 'open', z: 0, len: 1.2, h: 0.3, w: 0.8, seats: 2 },
        wheels: [
          { x: 0.72, z: 0.95, r: 0.27, w: 0.17, tyre: 'street', steer: true },
          { x: 0, z: -1.15, r: 0.3, w: 0.2, tyre: 'street', drive: true },
        ],
        engines: [{ kind: 'moped', kw: 22, x: 0, y: 0.42, z: -0.6, out: 'wheels' }],
        paint: { base: '#ffd21a', second: '#1d1d1f', pattern: 'checker' },
      }),
  },
  {
    id: 'six',
    base: 'car',
    label: 'משאית שישה גלגלים',
    icon: '🚚',
    note: 'חזקה וכבדה: שישה גלגלים נושאים את המשקל',
    make: () =>
      design({
        name: 'הענק',
        base: 'car',
        body: { len: 6.4, y: 1.15, round: 0.1, mat: 'steel', thick: 1.4, sealed: false, st: st([0, 1.05, 0.5, -0.4], [0.05, 1.1, 0.55, -0.45], [0.62, 1.1, 0.55, -0.45], [0.7, 1.08, 0.45, -0.45], [1, 1.04, 0.4, -0.4]) },
        cabin: { kind: 'closed', z: 2.05, len: 1.7, h: 0.95, front: 0.16, rear: 0.05, w: 0.96, seats: 3 },
        wheels: [
          { x: 1.08, z: 2.2, r: 0.5, w: 0.3, tyre: 'street', steer: true },
          { x: 1.08, z: -1.1, r: 0.5, w: 0.34, tyre: 'street', drive: true },
          { x: 1.08, z: -2.3, r: 0.5, w: 0.34, tyre: 'street', drive: true },
        ],
        engines: [{ kind: 'diesel', kw: 230, x: 0, y: 0.95, z: 1.7, out: 'wheels' }],
        paint: { base: '#17784f', second: '#f3efe4', pattern: 'twotone' },
      }),
  },
  // ---- two wheels
  {
    id: 'moto',
    base: 'moto',
    label: 'אופנוע',
    icon: '🏍️',
    note: 'קל וזריז, נוטה בסיבובים',
    make: () =>
      design({
        name: 'הצרעה',
        base: 'moto',
        body: { len: 1.5, y: 0.66, round: 0.75, mat: 'alu', thick: 1.2, sealed: false, st: st([0, 0.09, 0.2, 0.04], [0.35, 0.14, 0.14, -0.3], [0.68, 0.19, 0.3, -0.34], [1, 0.12, 0.3, -0.05]) },
        cabin: { kind: 'saddle', z: -0.2, len: 0.8, h: 0.3, seats: 1 },
        wheels: [
          { x: 0, z: 0.76, r: 0.31, w: 0.13, tyre: 'street', steer: true },
          { x: 0, z: -0.72, r: 0.32, w: 0.19, tyre: 'street', drive: true },
        ],
        engines: [{ kind: 'sport', kw: 85, x: 0, y: 0.42, z: 0.08, out: 'wheels' }],
        paint: { base: '#1d8f4e', second: '#101418', pattern: 'flames' },
      }),
  },
  {
    id: 'ebike',
    base: 'moto',
    label: 'אופניים חשמליים',
    icon: '🚲',
    note: 'מנוע קטן, צמיגים דקים, כמעט בלי משקל',
    make: () =>
      design({
        name: 'זום',
        base: 'moto',
        body: { len: 1.05, y: 0.62, round: 0.9, mat: 'alu', thick: 0.7, sealed: false, st: st([0, 0.05, 0.16, 0.06], [0.3, 0.05, 0.1, -0.06], [0.7, 0.05, 0.12, -0.02], [1, 0.05, 0.26, 0.12]) },
        cabin: { kind: 'saddle', z: -0.22, len: 0.6, h: 0.25, seats: 1 },
        wheels: [
          { x: 0, z: 0.58, r: 0.33, w: 0.05, tyre: 'bike', steer: true },
          { x: 0, z: -0.52, r: 0.33, w: 0.05, tyre: 'bike', drive: true },
        ],
        engines: [{ kind: 'electric', kw: 1, x: 0, y: 0.35, z: -0.1, out: 'wheels' }],
        paint: { base: '#19b5c9' },
      }),
  },
  // ---- in the air
  {
    id: 'plane',
    base: 'plane',
    label: 'מטוס קל',
    icon: '🛩️',
    note: 'כנף גבוהה, זנב, מדחף אחד: המטוס הקלאסי',
    make: () =>
      design({
        name: 'השחף',
        base: 'plane',
        body: { len: 7.2, y: 1.2, round: 0.6, mat: 'alu', thick: 0.8, sealed: false, st: st([0, 0.1, 0.25, 0.02], [0.35, 0.36, 0.3, -0.3], [0.62, 0.52, 0.34, -0.46], [0.86, 0.48, 0.28, -0.44], [1, 0.34, 0.16, -0.32]) },
        cabin: { kind: 'closed', z: 0.9, len: 2.5, h: 0.62, front: 0.32, rear: 0.38, w: 0.95, seats: 4 },
        wheels: [
          { x: 0, z: 2.35, r: 0.2, w: 0.14, tyre: 'aero', steer: true },
          { x: 1.15, z: 0.35, r: 0.22, w: 0.16, tyre: 'aero' },
        ],
        engines: [{ kind: 'petrol', kw: 130, x: 0, y: 1.15, z: 3.05, out: 'prop', d: 1.95, blades: 2 }],
        wings: [
          main({ y: 2.18, z: 0.78, span: 11, chord: 1.6, taper: 0.75, dihedral: 2, inc: 2 }),
          tail({ y: 1.4, z: -3.2, span: 3.5, chord: 1, taper: 0.7, inc: -2 }),
          fin({ y: 1.42, z: -3.05, span: 1.45, chord: 1.15 }),
        ],
        paint: { base: '#f5f5f0', second: '#d8343a', wings: '#f5f5f0', pattern: 'side' },
      }),
  },
  {
    id: 'biplane',
    base: 'plane',
    label: 'מטוס דו־כנפי',
    icon: '✈️',
    note: 'שתי כנפיים קצרות: מרים הרבה, מתהפך בקלות',
    make: () =>
      design({
        name: 'הברון האדום',
        base: 'plane',
        body: { len: 6, y: 1.25, round: 0.7, mat: 'fabric', thick: 1.3, sealed: false, st: st([0, 0.08, 0.16, 0], [0.4, 0.32, 0.3, -0.32], [0.7, 0.42, 0.34, -0.44], [0.92, 0.42, 0.32, -0.42], [1, 0.36, 0.26, -0.36]) },
        cabin: { kind: 'open', z: -0.15, len: 1.1, h: 0.25, w: 0.85, seats: 1 },
        wheels: [
          { x: 0.85, z: 1.8, r: 0.28, w: 0.13, tyre: 'aero' },
          { x: 0, z: -2.7, r: 0.12, w: 0.07, tyre: 'aero', steer: true },
        ],
        engines: [{ kind: 'petrol', kw: 130, x: 0, y: 1.25, z: 2.7, out: 'prop', d: 2.2, blades: 2 }],
        wings: [
          main({ y: 2.35, z: 1.0, span: 8, chord: 1.2, dihedral: 1, inc: 2, mat: 'fabric' }),
          main({ y: 0.95, z: 0.7, span: 7.4, chord: 1.2, dihedral: 3, inc: 2, mat: 'fabric' }),
          tail({ y: 1.35, z: -2.6, span: 2.9, chord: 0.95, taper: 0.8, inc: -1, mat: 'fabric' }),
          fin({ y: 1.35, z: -2.6, span: 1.15, chord: 0.95, mat: 'fabric' }),
        ],
        paint: { base: '#c9202c', wings: '#c9202c', second: '#f4efe2' },
      }),
  },
  {
    id: 'jet',
    base: 'plane',
    label: 'מטוס סילון',
    icon: '🚀',
    note: 'כנפיים משוכות לאחור, מהיר מאוד: צריך מסלול',
    make: () =>
      design({
        name: 'החץ',
        base: 'plane',
        body: { len: 9.5, y: 1.35, round: 0.85, mat: 'alu', thick: 0.85, sealed: false, st: st([0, 0.38, 0.36, -0.36], [0.35, 0.55, 0.42, -0.45], [0.65, 0.52, 0.4, -0.44], [0.88, 0.3, 0.16, -0.32], [1, 0.07, -0.08, -0.2]) },
        cabin: { kind: 'bubble', z: 1.9, len: 2.2, h: 0.5, w: 0.75, seats: 2 },
        wheels: [
          { x: 0, z: 3.2, r: 0.22, w: 0.14, tyre: 'aero', steer: true, retract: true },
          { x: 1.2, z: -0.75, r: 0.28, w: 0.2, tyre: 'aero', retract: true },
        ],
        engines: [{ kind: 'jet', kw: 90, x: 0, y: 1.35, z: -2.9, out: 'prop' }],
        wings: [
          main({ y: 1.15, z: -0.3, span: 8.6, chord: 2.7, taper: 0.4, sweep: 25, dihedral: 3, inc: 1.5 }),
          tail({ y: 1.5, z: -4.05, span: 3.6, chord: 1.2, taper: 0.55, sweep: 25, inc: -2 }),
          fin({ y: 1.7, z: -3.9, span: 1.7, chord: 1.6, taper: 0.45, sweep: 35 }),
        ],
        extras: [{ kind: 'fuel', x: 0, y: 1.2, z: 1.1, size: 300 }],
        paint: { base: '#20242c', second: '#ffb000', wings: '#20242c', pattern: 'zigzag', finish: 'metal' },
      }),
  },
  {
    id: 'glider',
    base: 'plane',
    label: 'מטוס דוושות',
    icon: '🦢',
    note: 'טסים בכוח הרגליים: כנף ענקית וקלה מאוד',
    make: () =>
      design({
        name: 'הברבור',
        base: 'plane',
        body: { len: 7.5, y: 1.1, round: 0.8, mat: 'fabric', thick: 0.5, sealed: false, st: st([0, 0.05, 0.06, -0.02], [0.45, 0.05, 0.05, -0.05], [0.62, 0.28, 0.4, -0.55], [0.85, 0.3, 0.45, -0.75], [1, 0.05, 0, -0.2]) },
        cabin: { kind: 'bubble', z: 1.9, len: 1.5, h: 0.45, w: 0.9, seats: 1 },
        wheels: [
          { x: 0, z: 2.6, r: 0.2, w: 0.04, tyre: 'bike', steer: true },
          { x: 0.45, z: 0.75, r: 0.22, w: 0.04, tyre: 'bike' },
        ],
        engines: [
          { kind: 'pedals', kw: 0.45, x: 0, y: 1.9, z: -0.4, out: 'prop', d: 3.6, blades: 2, push: true },
        ],
        wings: [
          main({ y: 1.7, z: 0.95, span: 26, chord: 1.35, taper: 0.55, dihedral: 4, inc: 4, foil: 'lift', mat: 'fabric' }),
          tail({ y: 1.15, z: -3.4, span: 3.6, chord: 0.75, inc: -3, mat: 'fabric' }),
          fin({ y: 1.15, z: -3.45, span: 1.6, chord: 0.8, mat: 'fabric' }),
        ],
        paint: { base: '#ffffff', wings: '#dff3ff', second: '#19a5d8', glass: '#d8f0fa' },
      }),
  },
  {
    id: 'flyingwing',
    base: 'plane',
    label: 'כנף מעופפת',
    icon: '🦇',
    note: 'בלי זנב בכלל: האיזון בא מצורת הכנף',
    make: () =>
      design({
        name: 'העטלף',
        base: 'plane',
        body: { len: 3.4, y: 1, round: 0.8, mat: 'carbon', thick: 0.9, sealed: false, st: st([0, 0.4, 0.1, -0.2], [0.35, 0.62, 0.3, -0.34], [0.7, 0.5, 0.26, -0.34], [1, 0.1, -0.04, -0.2]) },
        cabin: { kind: 'bubble', z: 0.45, len: 1.6, h: 0.4, w: 0.8, seats: 1 },
        wheels: [
          { x: 0, z: 1.2, r: 0.2, w: 0.13, tyre: 'aero', steer: true, retract: true },
          { x: 1.1, z: -0.72, r: 0.22, w: 0.15, tyre: 'aero', retract: true },
        ],
        engines: [{ kind: 'petrol', kw: 95, x: 0, y: 1.05, z: -1.3, out: 'prop', d: 1.7, blades: 3, push: true }],
        wings: [
          main({ y: 0.95, z: 0.15, span: 10.5, chord: 2.3, taper: 0.4, sweep: 27, dihedral: 2, inc: 3, foil: 'reflex', mat: 'carbon' }),
          fin({ x: 4.9, y: 1.05, z: -2.2, span: 1, chord: 0.9, mat: 'carbon' }),
        ],
        extras: [{ kind: 'ballast', x: 0, y: 0.8, z: 1.5, size: 80 }],
        paint: { base: '#3d2c5e', wings: '#3d2c5e', second: '#b28cff', finish: 'matte' },
      }),
  },
  {
    id: 'seaplane',
    base: 'plane',
    label: 'מטוס ימי',
    icon: '🌊',
    note: 'מצופים במקום גלגלים: ממריא מהאגם',
    make: () =>
      design({
        name: 'השקנאי',
        base: 'plane',
        body: { len: 7.2, y: 1.95, round: 0.65, mat: 'alu', thick: 0.75, sealed: false, st: st([0, 0.1, 0.25, 0.02], [0.35, 0.36, 0.3, -0.3], [0.62, 0.52, 0.34, -0.46], [0.86, 0.48, 0.28, -0.44], [1, 0.34, 0.16, -0.32]) },
        cabin: { kind: 'closed', z: 0.9, len: 2.4, h: 0.6, front: 0.32, rear: 0.38, w: 0.95, seats: 4 },
        wheels: [],
        engines: [{ kind: 'turbine', kw: 260, x: 0, y: 1.95, z: 2.95, out: 'prop', d: 2.3, blades: 3 }],
        wings: [
          main({ y: 2.92, z: 0.75, span: 12.4, chord: 1.65, taper: 0.8, dihedral: 2, inc: 2.5, foil: 'lift' }),
          tail({ y: 2.15, z: -3.2, span: 3.9, chord: 1.1, taper: 0.7, inc: -3 }),
          fin({ y: 2.2, z: -3.05, span: 1.6, chord: 1.25 }),
        ],
        extras: [{ kind: 'floats', x: 1.15, y: 0.5, z: 0.75, size: 6.6 }],
        paint: { base: '#ffcc29', wings: '#ffcc29', second: '#1d4ed8', pattern: 'waves' },
      }),
  },
  {
    id: 'heli',
    base: 'heli',
    label: 'מסוק',
    icon: '🚁',
    note: 'רוטור גדול מרים, הקטן בזנב מונע סחרור',
    make: () =>
      design({
        name: 'השפירית',
        base: 'heli',
        body: { len: 7.4, y: 1.25, round: 0.85, mat: 'alu', thick: 0.6, sealed: false, st: st([0, 0.09, 0.42, 0.24], [0.45, 0.12, 0.4, 0.12], [0.62, 0.6, 0.42, -0.5], [0.85, 0.66, 0.36, -0.62], [1, 0.2, -0.1, -0.45]) },
        cabin: { kind: 'bubble', z: 2.05, len: 2, h: 0.62, w: 0.95, seats: 2 },
        engines: [{ kind: 'turbine', kw: 190, x: 0, y: 1.9, z: 1.15, out: 'rotor', d: 8.6, blades: 3, shaft: 1 }],
        wings: [fin({ y: 1.55, z: -3.4, span: 0.95, chord: 0.7, ctrl: false }), tail({ y: 1.55, z: -2.6, span: 1.5, chord: 0.45, ctrl: false })],
        extras: [
          { kind: 'tailrotor', x: 0, y: 1.75, z: -3.55, size: 1.5 },
          { kind: 'skids', x: 0.95, y: 0.1, z: 1.35, size: 3 },
        ],
        paint: { base: '#1368b3', second: '#ffd21a', pattern: 'side' },
      }),
  },
  {
    id: 'drone',
    base: 'heli',
    label: 'רחפן ענק',
    icon: '🛸',
    note: 'ארבעה רוטורים: זוגות מסתובבים הפוך ומתאזנים',
    make: () =>
      design({
        name: 'החללית',
        base: 'heli',
        body: { len: 2.6, y: 0.85, round: 0.95, mat: 'carbon', thick: 0.9, sealed: false, st: st([0, 0.25, 0.05, -0.15], [0.3, 0.7, 0.2, -0.35], [0.7, 0.7, 0.2, -0.35], [1, 0.25, 0, -0.18]) },
        cabin: { kind: 'bubble', z: 0, len: 1.5, h: 0.65, w: 0.85, seats: 1 },
        engines: [
          { kind: 'electric', kw: 32, x: 1.45, y: 1.05, z: 1.3, out: 'rotor', d: 2.3, blades: 2, shaft: 0.15 },
          { kind: 'electric', kw: 32, x: 1.45, y: 1.05, z: -1.3, out: 'rotor', d: 2.3, blades: 2, shaft: 0.15 },
        ],
        extras: [{ kind: 'skids', x: 0.6, y: 0.1, z: 0, size: 1.8 }],
        paint: { base: '#e9edf2', second: '#00c2a8', pattern: 'stripe', finish: 'metal' },
      }),
  },
  // ---- on the water
  {
    id: 'speedboat',
    base: 'boat',
    label: 'סירת מנוע',
    icon: '🚤',
    note: 'חרטום מחודד, גולשת על המים כשהיא מהירה',
    make: () =>
      design({
        name: 'הדולפין',
        base: 'boat',
        body: { len: 5.2, y: 0.6, round: 0.45, mat: 'fibre', thick: 1, sealed: true, st: st([0, 0.86, 0.22, -0.42], [0.3, 0.95, 0.24, -0.44], [0.65, 0.88, 0.3, -0.42], [0.88, 0.48, 0.38, -0.22], [1, 0.08, 0.44, 0.12]) },
        cabin: { kind: 'open', z: 0.1, len: 1.9, h: 0.45, w: 0.8, seats: 4 },
        engines: [{ kind: 'petrol', kw: 90, x: 0, y: 0.75, z: -2.6, out: 'water' }],
        paint: { base: '#ffffff', second: '#0b7bd1', pattern: 'waves' },
      }),
  },
  {
    id: 'sailboat',
    base: 'boat',
    label: 'מפרשית',
    icon: '⛵',
    note: 'הרוח דוחפת אותה, המשקל למטה שומר שלא תתהפך',
    make: () =>
      design({
        name: 'הרוח',
        base: 'boat',
        body: { len: 5.6, y: 0.65, round: 0.6, mat: 'wood', thick: 1, sealed: true, st: st([0, 0.62, 0.2, -0.24], [0.35, 0.92, 0.18, -0.45], [0.65, 0.84, 0.24, -0.44], [0.88, 0.42, 0.32, -0.26], [1, 0.07, 0.38, 0.05]) },
        cabin: { kind: 'open', z: -0.9, len: 1.7, h: 0.2, w: 0.75, seats: 3 },
        extras: [
          { kind: 'sail', x: 0, y: 0.95, z: 0.5, size: 13 },
          { kind: 'ballast', x: 0, y: 0.05, z: -0.1, size: 190 },
        ],
        paint: { base: '#8a5a33', second: '#f4e9d2', wings: '#fff7e6', pattern: 'stripe', finish: 'raw' },
      }),
  },
  // ---- inventions
  {
    id: 'amphibian',
    base: 'other',
    label: 'מכונית־סירה',
    icon: '🦆',
    note: 'נוסעת על הכביש ונכנסת לאגם',
    make: () =>
      design({
        name: 'הברווז',
        base: 'other',
        body: { len: 4.6, y: 0.8, round: 0.4, mat: 'alu', thick: 1.1, sealed: true, st: st([0, 0.8, 0.28, -0.34], [0.2, 0.9, 0.32, -0.42], [0.6, 0.9, 0.34, -0.42], [0.85, 0.74, 0.32, -0.22], [1, 0.35, 0.3, 0.05]) },
        cabin: { kind: 'open', z: 0, len: 2.1, h: 0.42, w: 0.85, seats: 4 },
        wheels: [
          { x: 0.86, z: 1.3, r: 0.36, w: 0.2, tyre: 'offroad', steer: true },
          { x: 0.86, z: -1.35, r: 0.36, w: 0.2, tyre: 'offroad', drive: true },
        ],
        engines: [
          { kind: 'petrol', kw: 75, x: 0, y: 0.7, z: -1.2, out: 'wheels' },
          { kind: 'electric', kw: 35, x: 0, y: 0.65, z: -2.2, out: 'water' },
        ],
        paint: { base: '#f7c600', second: '#ff7a1a', pattern: 'side' },
      }),
  },
  {
    id: 'flyingcar',
    base: 'other',
    label: 'מכונית מעופפת',
    icon: '🌈',
    note: 'נוסעת, ואם צוברים מהירות – ממריאה',
    make: () =>
      design({
        name: 'חלום מעופף',
        base: 'other',
        pilot: 'fly',
        body: { len: 5.6, y: 0.85, round: 0.65, mat: 'carbon', thick: 1, sealed: false, st: st([0, 0.28, 0.3, 0], [0.3, 0.66, 0.34, -0.34], [0.6, 0.72, 0.3, -0.4], [0.85, 0.6, 0.12, -0.36], [1, 0.32, -0.08, -0.28]) },
        cabin: { kind: 'closed', z: 0.55, len: 2.2, h: 0.5, front: 0.42, rear: 0.36, w: 0.85, seats: 2 },
        wheels: [
          { x: 0.7, z: 1.85, r: 0.28, w: 0.17, tyre: 'street', steer: true },
          { x: 0.72, z: -0.8, r: 0.28, w: 0.17, tyre: 'street', drive: true },
        ],
        engines: [{ kind: 'sport', kw: 150, x: 0, y: 1.25, z: -1.55, out: 'prop', d: 1.75, blades: 4, push: true }],
        wings: [
          main({ y: 1.45, z: -0.86, span: 9.4, chord: 1.4, taper: 0.8, dihedral: 2, inc: 2.5, mat: 'carbon' }),
          tail({ y: 1.95, z: -3.6, span: 2.8, chord: 0.95, inc: -2, mat: 'carbon' }),
          fin({ x: 1.05, y: 0.95, z: -3.5, span: 1.05, chord: 1, taper: 0.8, sweep: 15, mat: 'carbon' }),
        ],
        paint: { base: '#00a7a0', wings: '#ffffff', second: '#ff4f9a', pattern: 'fade' },
      }),
  },
  {
    id: 'airship',
    base: 'other',
    label: 'ספינת אוויר',
    icon: '🎈',
    note: 'בלון הליום ענק: קלה כמעט כמו האוויר',
    make: () =>
      design({
        name: 'ענן',
        base: 'other',
        body: { len: 3.4, y: 0.75, round: 0.75, mat: 'wood', thick: 0.7, sealed: false, st: st([0, 0.4, 0.2, -0.24], [0.3, 0.62, 0.24, -0.36], [0.7, 0.62, 0.24, -0.36], [1, 0.3, 0.2, -0.16]) },
        cabin: { kind: 'open', z: 0.2, len: 1.8, h: 0.3, w: 0.85, seats: 2 },
        wheels: [
          { x: 0.5, z: 0.95, r: 0.2, w: 0.1, tyre: 'aero', steer: true },
          { x: 0.5, z: -0.95, r: 0.2, w: 0.1, tyre: 'aero' },
        ],
        engines: [{ kind: 'electric', kw: 8, x: 1.25, y: 1, z: -0.5, out: 'prop', d: 1.4, blades: 3 }],
        wings: [tail({ y: 5.6, z: -5.1, span: 6.2, chord: 1.5, taper: 0.6, sweep: 20, mat: 'fabric' }), fin({ y: 5.6, z: -5.1, span: 3, chord: 1.6, mat: 'fabric' })],
        extras: [{ kind: 'balloon', x: 0, y: 5.4, z: 0, size: 350 }],
        paint: { base: '#b5773e', second: '#ff6b6b', wings: '#ff6b6b' },
      }),
  },
  {
    id: 'rocketcar',
    base: 'other',
    label: 'מכונית סילון',
    icon: '💨',
    note: 'סילון דוחף, הגלגלים רק מתגלגלים',
    make: () =>
      design({
        name: 'שיא העולם',
        base: 'other',
        pilot: 'drive',
        body: { len: 6.5, y: 0.6, round: 0.8, mat: 'carbon', thick: 1.3, sealed: false, st: st([0, 0.4, 0.34, -0.3], [0.4, 0.5, 0.36, -0.38], [0.75, 0.38, 0.22, -0.34], [1, 0.06, -0.18, -0.28]) },
        cabin: { kind: 'bubble', z: 0.7, len: 1.6, h: 0.36, w: 0.75, seats: 1 },
        wheels: [
          { x: 0.5, z: 2.1, r: 0.3, w: 0.18, tyre: 'street', steer: true },
          { x: 0.95, z: -2.2, r: 0.42, w: 0.26, tyre: 'street' },
        ],
        engines: [{ kind: 'jet', kw: 75, x: 0, y: 0.68, z: -1.5, out: 'prop' }],
        wings: [fin({ y: 0.9, z: -2.65, span: 1.25, chord: 1.3, ctrl: false, mat: 'carbon' })],
        paint: { base: '#0c1220', second: '#26c6ff', pattern: 'flames', finish: 'metal' },
      }),
  },
  {
    id: 'blank',
    base: 'other',
    label: 'המצאה מאפס',
    icon: '💡',
    note: 'רק גוף: את כל השאר מוסיפים לבד',
    make: () =>
      design({
        name: 'ההמצאה שלי',
        base: 'other',
        body: { len: 3, y: 0.6, round: 0.4, mat: 'alu', thick: 1, sealed: false, st: st([0, 0.6, 0.2, -0.25], [0.33, 0.65, 0.22, -0.28], [0.66, 0.65, 0.22, -0.28], [1, 0.5, 0.12, -0.22]) },
        cabin: { kind: 'open', z: 0, len: 1.4, h: 0.3, w: 0.8, seats: 1 },
        paint: { base: '#c7ccd4' },
      }),
  },
];

export const presetById = (id: string): Preset | undefined => PRESETS.find((p) => p.id === id);
