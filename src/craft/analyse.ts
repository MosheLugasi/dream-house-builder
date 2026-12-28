/**
 * What a design will be like, worked out before anyone gets in: the numbers of the workshop's gauges, what is
 * wrong with it, why, and what to do about it – each with a repair that can be applied with one tap. Pure.
 *
 * The gauges come from the same model that is driven and flown (`model.ts`, `road.ts`, `sim.ts`); whether it
 * really takes off is tried out by the test pilot (`pilot.ts`).
 */
import { areaOf, newKey, pairOf, type CraftDesign, type WingDesign } from './design';
import { G, RHO, RHO_WATER, buoyancy, buildModel, floats, leans, stabilityOf, type CraftModel, type Stability } from './model';
import { roadParams } from './road';
import { boundsOf, sectionZ } from './shape';
import { powerOf, type CraftPower } from './sim';
import { ENGINES } from './tables';
import type { VehicleParams } from '../physics/vehicleParams';

export type CraftKind = 'road' | 'bike' | 'plane' | 'airship' | 'hover' | 'boat' | 'amphibian' | 'still';

export interface Finding {
  id: string;
  level: 'good' | 'warn' | 'bad';
  title: string;
  /** why, in simple words */
  text: string;
  /** a repair: changes the design it is given */
  fix?: { label: string; apply: (d: CraftDesign) => void };
}

export interface Analysis {
  kind: CraftKind;
  model: CraftModel;
  power: CraftPower;
  road: VehicleParams | null;
  /** kg */
  mass: number;
  /** highest speed, km/h (aircraft: level flight) */
  top: number;
  /** [km/h, s] from a standstill (road) */
  quick: [number, number] | null;
  /** cornering, g, before it slides / before it tips over */
  grip: number;
  tip: number;
  /** wings: stalling and take-off speed, km/h; the load they carry, g */
  stall: number;
  rotate: number;
  strength: number;
  stability: Stability | null;
  /** thrust / weight (planes), lift / weight (rotors), floating power / weight */
  push: number;
  float: number;
  /** minutes the fuel lasts at half power */
  minutes: number;
  findings: Finding[];
  /** 'ready' = nothing wrong; 'maybe' = it goes, with a quirk; 'no' = it will not work */
  verdict: 'ready' | 'maybe' | 'no';
}

const round = (v: number, step = 0.05) => Math.round(v / step) * step;

export const KIND_LABEL: Record<CraftKind, string> = {
  road: 'רכב',
  bike: 'דו־גלגלי',
  plane: 'מטוס',
  airship: 'ספינת אוויר',
  hover: 'מסוק',
  boat: 'סירה',
  amphibian: 'רכב אמפיבי',
  still: 'עוד לא נוסע',
};

export function kindOf(m: CraftModel): CraftKind {
  if (m.style === 'hover') return 'hover';
  if (m.style === 'fly') return m.balloon && m.balloon.lift > 0.5 * m.mass * G ? 'airship' : 'plane';
  if (roadParams(m)) return leans(m) ? 'bike' : 'road';
  if (floats(m)) return m.wheels.length ? 'amphibian' : 'boat';
  return 'still';
}

/** level flight: the fastest speed the thrust can hold, m/s */
export function flightTop(m: CraftModel): number {
  const W = m.mass * G - Math.min(m.balloon?.lift ?? 0, m.mass * G * 0.985);
  const S = Math.max(0.1, m.wing.area);
  let cd0 = m.drag.front + (m.balloon?.drag ?? 0);
  let k = 0;
  for (const p of m.panels) {
    cd0 += p.foil.cd0 * p.area;
    if (p.lifts && !p.wash) k += (p.induced * p.area) / S;
  }
  let best = 0;
  const stall = powerOf(m).vStall;
  for (let v = 2; v < 170; v += v < 20 ? 0.25 : 1) {
    const q = 0.5 * RHO * v * v;
    const cl = W / (q * S);
    const thrust = m.thrusters.reduce((s, t) => s + (t.design.out === 'prop' || t.jet ? thrustOf(t, v) : 0), 0);
    if (m.wing.area > 0.2 && v < stall && !m.balloon) continue;
    if (thrust >= q * (cd0 + k * cl * cl * S)) best = v;
  }
  return best;
}
const thrustOf = (t: CraftModel['thrusters'][number], v: number) => {
  const f = Math.min(t.curve.length - 1.001, v / 5);
  const i = Math.floor(f);
  return t.curve[i] + (t.curve[i + 1] - t.curve[i]) * (f - i);
};

// ---- repairs ------------------------------------------------------------------------------------------

const wing = (o: Partial<WingDesign>): WingDesign => ({ id: newKey('w-'), role: 'wing', up: false, x: 0, y: 1, z: 0, span: 8, chord: 1.4, taper: 0.8, sweep: 0, dihedral: 2, inc: 2, foil: 'curved', ctrl: true, mat: 'alu', ...o });

/** the wings' middle, area and chord */
function mainOf(d: CraftDesign): { z: number; area: number; chord: number; y: number } {
  const l = d.wings.filter((w) => w.role === 'wing' && !w.up);
  const area = l.reduce((s, w) => s + areaOf(w), 0);
  return area ? { z: l.reduce((s, w) => s + w.z * areaOf(w), 0) / area, area, chord: area / l.reduce((s, w) => s + w.span, 0), y: l[0].y } : { z: 0, area: 0, chord: 1, y: d.body.y };
}

export function addTail(d: CraftDesign): void {
  const m = mainOf(d);
  const z = -d.body.len / 2 + 0.45;
  const arm = Math.max(0.8, m.z - z);
  // tail volume of about 0.55
  const S = Math.max(0.25, Math.min(6, (0.55 * m.area * m.chord) / arm));
  const span = round(Math.sqrt(S * 3.6), 0.1);
  d.wings.push(wing({ role: 'tail', y: round(d.body.y + sectionZ(d.body, z).hi * 0.6), z: round(z), span, chord: round(S / span / 0.88), taper: 0.75, dihedral: 0, inc: -2, foil: 'even', mat: d.wings[0]?.mat ?? 'alu' }));
}

export function addFin(d: CraftDesign): void {
  const m = mainOf(d);
  const z = -d.body.len / 2 + 0.55;
  const span0 = Math.max(2, ...d.wings.filter((w) => !w.up).map((w) => w.span));
  const arm = Math.max(0.8, m.z - z);
  const S = Math.max(0.3, Math.min(4, (0.045 * Math.max(m.area, 3) * span0) / arm));
  const h = round(Math.sqrt(S * 1.4), 0.05);
  d.wings.push(wing({ role: 'fin', up: true, y: round(d.body.y + sectionZ(d.body, z).hi * 0.8), z: round(z), span: h, chord: round(S / h / 0.8), taper: 0.6, sweep: 25, dihedral: 0, inc: 0, foil: 'even', mat: d.wings[0]?.mat ?? 'alu' }));
}

export function addWings(d: CraftDesign): void {
  const m = buildModel(d);
  const S = Math.max(2, m.mass / 45);
  const span = round(Math.min(18, Math.sqrt(S * 7)), 0.1);
  d.wings.unshift(wing({ y: round(d.body.y + sectionZ(d.body, m.cg.z).hi + (d.cabin.kind === 'closed' ? d.cabin.h : 0)), z: round(m.cg.z - 0.1), span, chord: round(S / span / 0.9) }));
}

/** moves the wings (or the wheels) until the balance point sits where it should */
export function balanceWings(d: CraftDesign, margin = 0.18): void {
  for (let i = 0; i < 8; i++) {
    const m = buildModel(d);
    const s = stabilityOf(m);
    const off = (s.margin - margin) * Math.max(0.2, m.wing.mac);
    if (Math.abs(off) < 0.02) break;
    for (const w of d.wings) if (w.role === 'wing' && !w.up) w.z = Math.max(-d.body.len / 2, Math.min(d.body.len / 2, w.z + off * 1.1));
  }
  for (const w of d.wings) w.z = round(w.z, 0.01);
}

/** the wheels of an aeroplane: the main ones just behind the balance point, a small one far from it */
export function placeGear(d: CraftDesign): void {
  const b = boundsOf(d);
  const cg = buildModel(d).cg.z;
  const r = 0.22;
  const nose = Math.min(b.z1 - 0.3, d.body.len / 2 - 0.35);
  d.wheels = [
    { id: newKey('g-'), x: round(Math.max(0.55, b.bodyW / 2 + 0.2)), z: round(cg - 0.28), r, w: 0.15, tyre: 'aero', steer: false, drive: false, retract: false },
    { id: newKey('g-'), x: 0, z: round(nose), r: 0.18, w: 0.12, tyre: 'aero', steer: true, drive: false, retract: false },
  ];
}

const steerFront = (d: CraftDesign) => {
  const front = d.wheels.reduce((a, w) => (w.z > a.z ? w : a));
  for (const w of d.wheels) w.steer = w.id === front.id;
};
const driveRear = (d: CraftDesign) => {
  const rear = d.wheels.reduce((a, w) => (w.z < a.z ? w : a));
  rear.drive = true;
};
export function addWheels(d: CraftDesign): void {
  const s = sectionZ(d.body, 0);
  const x = round(Math.max(0.35, s.w * 0.92));
  const r = round(Math.max(0.16, Math.min(0.5, d.body.y + s.lo + 0.18)));
  const w = { r, w: round(r * 0.62), tyre: 'street' as const, retract: false };
  d.wheels.push({ id: newKey('g-'), x, z: round(d.body.len * 0.31), steer: true, drive: false, ...w }, { id: newKey('g-'), x, z: round(-d.body.len * 0.31), steer: false, drive: true, ...w });
}
export function addMotor(d: CraftDesign, out: 'wheels' | 'prop' | 'rotor' | 'water'): void {
  const mass = buildModel(d).mass;
  const nose = d.body.len / 2;
  if (out === 'wheels') d.engines.push({ id: newKey('e-'), kind: mass < 160 ? 'electric' : 'petrol', kw: Math.round(Math.max(mass < 160 ? 3 : 20, mass * 0.09)), x: 0, y: round(d.body.y), z: round(d.body.len * 0.28), out, d: 1.6, blades: 2, push: false, shaft: 0.5 });
  else if (out === 'prop') {
    const y = round(Math.max(d.body.y, 1.15));
    d.engines.push({ id: newKey('e-'), kind: 'petrol', kw: Math.round(Math.max(30, mass * 0.16)), x: 0, y, z: round(nose - 0.1), out, d: round(Math.min(2.4, 2 * (y - 0.22)), 0.1), blades: 2, push: false, shaft: 0.5 });
  } else if (out === 'rotor') d.engines.push({ id: newKey('e-'), kind: 'turbine', kw: Math.round(Math.max(150, mass * 0.4)), x: 0, y: round(d.body.y + sectionZ(d.body, 0).hi + d.cabin.h * 0.6), z: round(buildModel(d).cg.z), out, d: 8, blades: 3, push: false, shaft: 0.9 });
  else d.engines.push({ id: newKey('e-'), kind: 'petrol', kw: Math.round(Math.max(15, mass * 0.12)), x: 0, y: round(d.body.y + 0.1), z: round(-nose), out, d: 0.4, blades: 3, push: false, shaft: 0.5 });
}
export function addTailRotor(d: CraftDesign): void {
  const z = -d.body.len / 2 + 0.15;
  d.extras.push({ id: newKey('x-'), kind: 'tailrotor', x: 0, y: round(d.body.y + sectionZ(d.body, z).hi + 0.2), z: round(z), size: 1.5 });
}

// ---- the check ----------------------------------------------------------------------------------------

/** what `z` is, in words: before / behind */
const cm = (m: number) => `${Math.round(Math.abs(m) * 100)} ס״מ`;
const kmh = (v: number) => Math.round(v * 3.6);

export function analyse(d: CraftDesign, model = buildModel(d)): Analysis {
  const m = model;
  const k = powerOf(m);
  const kind = kindOf(m);
  const road = roadParams(m);
  const W = m.mass * G;
  const out: Finding[] = [];
  const add = (level: Finding['level'], id: string, title: string, text: string, fix?: Finding['fix']) => out.push({ id, level, title, text, fix });
  const fixBy = (label: string, apply: (d: CraftDesign) => void) => ({ label, apply });

  const props = m.thrusters.filter((t) => t.design.out === 'prop' || t.jet);
  const rotors = m.thrusters.filter((t) => t.design.out === 'rotor' && !t.jet);
  const waterM = m.thrusters.filter((t) => t.design.out === 'water');
  const flies = kind === 'plane' || kind === 'airship';
  const stab = m.panels.length ? stabilityOf(m) : null;
  const strength = m.panels.reduce((s, p) => s + (p.lifts && !p.wash ? p.strong : 0), 0) / W;

  // ---- parts that cannot work whatever it is
  for (const e of d.engines) {
    if (e.out !== 'prop' || e.kind === 'jet') continue;
    if (e.y - e.d / 2 < 0.06) {
      const top = Math.max(0.3, 2 * (e.y - 0.15));
      add('bad', `prop-${e.id}`, 'המדחף חובט באדמה', `הקצה שלו נמוך ב־${cm(0.06 - (e.y - e.d / 2))} מדי. צריך מדחף קטן יותר או מנוע גבוה יותר.`, fixBy('להתאים את המדחף', (x) => x.engines.forEach((o) => o.id === e.id && (top > 0.8 ? (o.d = round(top, 0.05)) : (o.y = round(e.d / 2 + 0.2))))));
    }
  }
  const low = Math.min(...m.bumps.filter((b) => b.part === 'belly' || b.part === 'nose' || b.part === 'tail').map((b) => b.y));
  if (m.wheels.length && low < 0.05 && kind !== 'boat') add('bad', 'belly', 'הגחון נוגע באדמה', 'הגוף נמוך מדי והוא מתחכך בכביש. מרימים את הגוף או בוחרים גלגלים גדולים יותר.', fixBy('להרים את הגוף', (x) => lift(x, 0.16 - low)));

  // ---- balance of what stands on wheels
  if (m.wheels.length && !leans(m)) {
    const zs = m.wheels.map((w) => w.z);
    const wide = Math.max(...m.wheels.map((w) => Math.abs(w.x)));
    if (m.cg.z > Math.max(...zs) - 0.02 || m.cg.z < Math.min(...zs) + 0.02) {
      const front = m.cg.z > Math.max(...zs) - 0.02;
      const skid = m.design.extras.some((x) => x.kind === 'skids' || x.kind === 'floats');
      if (!skid) add('bad', 'tips', front ? 'נופל על האף' : 'נופל על הזנב', `נקודת האיזון נמצאת ${front ? 'לפני' : 'מאחורי'} כל הגלגלים. צריך גלגלים משני הצדדים שלה.`, fixBy('להוסיף גלגל', (x) => x.wheels.push({ ...x.wheels[0], id: newKey('g-'), x: 0, z: round((front ? 1 : -1) * (x.body.len / 2 - 0.3)), steer: front && !x.wheels.some((w) => w.steer), drive: false })));
    } else if (wide < 0.2) add('warn', 'narrow', 'צר מאוד', 'הגלגלים קרובים זה לזה: בסיבוב הוא ייפול על הצד.');
  }

  let top = 0;
  let quick: Analysis['quick'] = null;
  let grip = 0;
  let tip = Infinity;
  let push = 0;
  const float = buoyancy(m) / m.mass;

  if (kind === 'road' || kind === 'bike' || kind === 'amphibian' || kind === 'still') {
    if (road) {
      top = road.topSpeed * 3.6;
      quick = [road.target.speed * 3.6, road.target.time];
      grip = road.mu;
      tip = kind === 'bike' ? Infinity : road.track / 2 / road.cgHeight;
    } else if (kind === 'amphibian') {
      top = kmh(Math.min(60, Math.cbrt((m.wheelPower * 0.9) / (0.5 * RHO * m.drag.front + 0.3))));
      grip = 1;
      tip = Math.max(...m.wheels.map((w) => Math.abs(w.x))) / m.cg.y;
    }
    const wheelE = d.engines.filter((e) => e.out === 'wheels' && e.kind !== 'jet');
    if (!m.wheels.length && d.base !== 'boat' && !waterM.length && !m.sail) add('bad', 'wheels', 'אין גלגלים', 'בלי גלגלים, מצופים או רוטור הוא רק עומד במקום.', fixBy('להוסיף גלגלים', addWheels));
    if (!wheelE.length && !props.length && !waterM.length && !m.sail) add('bad', 'engine', 'אין מנוע', 'שום דבר לא דוחף אותו. מוסיפים מנוע ומחברים אותו לגלגלים או למדחף.', fixBy('להוסיף מנוע', (x) => addMotor(x, 'wheels')));
    else if (m.wheels.length && wheelE.length && !m.wheels.some((w) => w.drive)) add('bad', 'drive', 'המנוע לא מחובר לגלגלים', 'צריך לבחור איזה גלגלים המנוע מסובב.', fixBy('לחבר לגלגלים האחוריים', driveRear));
    if (m.wheels.length && !m.wheels.some((w) => w.steer)) add('bad', 'steer', 'אי אפשר לפנות', 'אף גלגל לא מחובר להגה, אז הוא נוסע רק ישר.', fixBy('לחבר הגה לגלגלים הקדמיים', steerFront));
    else if (m.wheels.length > 2 && m.wheels.every((w) => w.steer)) add('warn', 'allsteer', 'כל הגלגלים פונים', 'אם כולם פונים לאותו צד הוא זוחל הצידה במקום להסתובב.', fixBy('רק הקדמיים פונים', steerFront));
    if (road && road.power !== undefined && (road.power > 0 || road.push)) {
      const pw = ((road.power ?? 0) / 1000 / m.mass) * 1000;
      if (top < 12) add('warn', 'slow', 'חלש מאוד', `יגיע רק ל־${Math.round(top)} קמ״ש. עוזר מנוע חזק יותר או פחות משקל.`);
      else if (pw > 750) add('warn', 'wild', 'חזק בטירוף', 'הרבה יותר כוח ממה שהצמיגים יכולים להעביר: הגלגלים יסתובבו במקום. צמיגים רחבים והנעה לכל הגלגלים עוזרים.');
      if (kind === 'road' && tip < road.mu * 0.92)
        add(tip < 0.55 ? 'bad' : 'warn', 'roll', 'עלול להתהפך בסיבוב', `הוא גבוה (${cm(road.cgHeight)} עד נקודת האיזון) וצר. הצמיגים אוחזים חזק יותר ממה שהוא יציב.`, fixBy('להרחיב את הגלגלים', (x) => {
          for (const w of x.wheels) if (pairOf(w) === 2) w.x = round(Math.min(3, w.x * 1.2 + 0.05));
        }));
      if ((road.downforce ?? 0) * top * top * 0.0772 < -0.35 * W) add('warn', 'lifts', 'הכנף מרימה אותו', 'במהירות גבוהה הכנף מורידה משקל מהגלגלים והוא מאבד אחיזה. הופכים את הזווית שלה כדי שתלחץ למטה.');
      const vane = road.vane ?? 0;
      // (compared with what the rear tyres hold)
      if (-vane * (top / 3.6) ** 2 * 0.1 > 0.6 * road.mu * W * Math.max(0.2, road.b)) add('warn', 'vane', 'עלול להסתחרר במהירות', 'כל המשקל מאחור והרוח מסובבת אותו. סנפיר מאחור יחזיק את האף ישר.', fixBy('להוסיף סנפיר', addFin));
      if (kind === 'road') {
        const f = road.wheels!.filter((w) => w.z > 0).reduce((s, w) => s + w.load, 0);
        const steerLoad = road.wheels!.filter((w) => w.steer).reduce((s, w) => s + w.load, 0);
        if (steerLoad < 0.16) add('warn', 'light', 'ההגה קל מדי', `רק ${Math.round(steerLoad * 100)} אחוז מהמשקל על הגלגלים שפונים, אז הם מחליקים. מזיזים משקל אליהם.`);
        else if (f > 0.35 && f < 0.65 && tip > road.mu) add('good', 'balance', 'מאוזן יפה', `${Math.round(f * 100)} אחוז מהמשקל מלפנים, והוא לא יתהפך.`);
      }
    }
  }

  if (kind === 'boat' || kind === 'amphibian') {
    const n = waterM.length;
    if (float < 1.6) add('warn', 'deep', 'שוקע עמוק', 'הוא צף, אבל המים כמעט מגיעים לשפה. גוף גדול יותר או קל יותר יצוף גבוה.');
    else add('good', 'floats', 'צף מצוין', `הגוף יכול לדחוק פי ${float.toFixed(1)} מים מהמשקל שלו.`);
    if (!n && !m.sail && !props.length) add(kind === 'boat' ? 'bad' : 'warn', 'boat-engine', 'מה ידחוף אותו במים?', 'צריך מנוע עם מדחף למים, מפרש או מדחף אוויר.', fixBy('להוסיף מנוע סירה', (x) => addMotor(x, 'water')));
    const gm = metacentre(m);
    if (gm < 0.03) add('bad', 'capsize', 'יתהפך במים', 'המשקל גבוה מדי לגוף צר כזה. מרחיבים את הגוף או מוסיפים משקל למטה.', fixBy('להוסיף משקל למטה', (x) => x.extras.push({ id: newKey('x-'), kind: 'ballast', x: 0, y: round(Math.max(0.05, x.body.y + sectionZ(x.body, 0).lo + 0.05)), z: 0, size: Math.round(m.mass * 0.35) })));
    else if (gm < 0.2) add('warn', 'tender', 'מתנדנד', 'במים הוא יתנדנד מצד לצד. גוף רחב יותר יציב יותר.');
    if (kind === 'boat' && n) {
      const P = waterM.reduce((s, t) => s + t.power, 0);
      top = kmh(boatTop(m, P));
    } else if (kind === 'boat' && m.sail) top = 14;
  }

  if (kind === 'still' && !floats(m) && (waterM.length || m.sail || d.base === 'boat'))
    add('bad', 'sinks', 'ישקע', d.body.sealed ? `הוא כבד מדי: יכול לדחוק ${Math.round(buoyancy(m))} ק״ג מים, ושוקל ${Math.round(m.mass)}.` : 'הגוף לא אטום, אז המים ייכנסו פנימה.', fixBy(d.body.sealed ? 'גוף קל יותר' : 'לאטום את הגוף', (x) => {
      if (x.body.sealed) x.body.mat = 'fibre';
      x.body.sealed = true;
    }));

  if (flies) {
    const T = props.reduce((s, t) => s + t.curve[0], 0);
    push = T / W;
    top = kmh(flightTop(m));
    if (!props.length) add('bad', 'thrust', 'אין דחף', 'מנוע שמסובב מדחף, או סילון, צריך לדחוף אותו קדימה כדי שהאוויר יזרום על הכנפיים.', fixBy('להוסיף מנוע עם מדחף', (x) => addMotor(x, 'prop')));
    if (kind === 'plane') {
      const load = m.wing.area > 0.05 ? m.mass / m.wing.area : Infinity;
      if (m.wing.area < 0.3) add('bad', 'wings', 'אין כנפיים', 'הכנפיים הן מה שמחזיק מטוס באוויר.', fixBy('להוסיף כנפיים', addWings));
      else if (k.vStall > 50) add('bad', 'small', 'הכנפיים קטנות מדי', `כל מ״ר של כנף צריך לשאת ${Math.round(load)} ק״ג. הוא היה צריך להגיע ל־${kmh(k.vRotate)} קמ״ש רק כדי להתרומם.`, fixBy('להגדיל את הכנפיים', growWings));
      else if (k.vStall > 38) add('warn', 'smallish', 'כנפיים קטנות', `צריך מסלול ארוך: מתרומם רק ב־${kmh(k.vRotate)} קמ״ש.`, fixBy('להגדיל את הכנפיים', growWings));
      else add('good', 'lift', 'הכנפיים מרימות אותו', `כל מ״ר נושא ${Math.round(load)} ק״ג, והוא מתרומם ב־${kmh(k.vRotate)} קמ״ש.`);
      if (props.length && T > 0) {
        if (k.vStall <= 50 && top < kmh(k.vRotate)) add('bad', 'weak', 'המנוע חלש מדי', `הדחף הוא רק ${Math.round(push * 100)} אחוז מהמשקל, והוא לא יגיע למהירות ההמראה.`, fixBy('מנוע חזק יותר', strongerProps));
        else if (push < 0.17) add('warn', 'weakish', 'מטפס לאט', `הדחף הוא ${Math.round(push * 100)} אחוז מהמשקל. ההמראה תהיה ארוכה.`);
      }
      const pitchW = m.panels.some((p) => p.ctrl[0]);
      const tailed = d.wings.some((w) => !w.up && (w.role === 'tail' || w.role === 'canard'));
      if (m.wing.area >= 0.3 && !pitchW) add('bad', 'elevator', 'אין מה שירים את האף', 'צריך זנב עם הגה גובה (או כנף קטנה מלפנים) כדי להרים ולהוריד את האף.', fixBy('להוסיף זנב', addTail));
      else if (stab && m.wing.area >= 0.3) {
        const c = m.wing.mac;
        if (stab.margin < -0.02)
          add('bad', 'tail-heavy', 'כבד מאחור', `נקודת האיזון נמצאת ${cm(stab.margin * c)} מאחורי נקודת העילוי: האף יקפוץ למעלה והוא יתהפך. ${tailed ? 'מזיזים את הכנף אחורה או משקל קדימה.' : 'זנב מאחור מתקן את זה.'}`, tailed ? fixBy('להזיז את הכנף', (x) => balanceWings(x)) : fixBy('להוסיף זנב', addTail));
        else if (stab.margin < 0.05) add('warn', 'twitchy', 'עצבני', 'נקודת האיזון קרובה מאוד לנקודת העילוי. הוא זריז, אבל קשה לטוס בו ישר.', fixBy('להזיז קצת את הכנף', (x) => balanceWings(x)));
        else if (stab.margin > 0.75) add('warn', 'nose-heavy', 'כבד מקדימה', 'נקודת האיזון רחוקה לפני הכנף, אז קשה להרים את האף.', fixBy('להזיז את הכנף קדימה', (x) => balanceWings(x, 0.25)));
        else add('good', 'stable', 'יציב באוויר', `המשקל נמצא ${cm(stab.margin * c)} לפני נקודת העילוי, ומה שמאחור מיישר אותו כמו נוצות של חץ.`);
        const trim = tailed ? 0 : trimNeed(m);
        if (!tailed && Math.abs(trim) > 0.8) add('bad', 'trim', trim > 0 ? 'האף נופל' : 'האף קופץ', 'בלי זנב הכנף הזאת מסובבת את עצמה, וההגאים שעליה קרובים מדי לנקודת האיזון כדי לעצור אותה.', fixBy('להוסיף זנב', addTail));
        else if (!tailed && stab.margin > 0) add('good', 'wing-only', 'עף בלי זנב', 'הכנף עצמה מאזנת אותו: משוכה אחורה, עם קצה שמתרומם.');
      }
      if (stab && stab.yaw < 0.15)
        add(stab.yaw < -0.2 ? 'bad' : 'warn', 'fin', 'אין מה שישמור על האף ישר', 'בלי סנפיר זקוף מאחור הוא יחליק הצידה ויסתחרר, כמו חץ בלי נוצות.', fixBy('להוסיף סנפיר', addFin));
      if (m.wing.area >= 0.3 && strength < 1.6) add('bad', 'strong', 'הכנפיים יתקפלו', `הן מחזיקות רק פי ${strength.toFixed(1)} מהמשקל. צריך חומר חזק יותר, או כנף קצרה ורחבה.`, fixBy('חומר חזק יותר', (x) => x.wings.forEach((w) => w.role === 'wing' && (w.mat = 'carbon'))));
      else if (m.wing.area >= 0.3 && strength < 2.6) add('warn', 'soft', 'כנפיים עדינות', `הן מחזיקות פי ${strength.toFixed(1)} מהמשקל: טסים בעדינות, בלי פניות חדות.`);
      if (m.wing.area >= 0.3 && !m.panels.some((p) => p.ctrl[1])) add('warn', 'ailerons', 'קשה לפנות', 'אין מאזנות בכנף. הוא יפנה רק עם ההגה שבזנב.', fixBy('להוסיף מאזנות', (x) => x.wings.forEach((w) => w.role === 'wing' && (w.ctrl = true))));
    } else {
      const l = (m.balloon?.lift ?? 0) / W;
      if (l < 0.96) add(l < 0.8 && !m.wing.area ? 'bad' : 'warn', 'gas', 'הבלון קטן מדי', `ההליום מרים ${Math.round(l * 100)} אחוז מהמשקל. בלון גדול יותר יחזיק אותו באוויר.`, fixBy('להגדיל את הבלון', (x) => x.extras.forEach((e) => e.kind === 'balloon' && (e.size = Math.min(900, Math.ceil(((e.size * 1.02) / l) / 5 + 1) * 5)))));
      else add('good', 'gas-ok', 'קל כמו האוויר', 'ההליום שבבלון נושא כמעט את כל המשקל.');
      if (stab ? stab.yaw < 0 : true) add('warn', 'airfin', 'קשה לכוון אותו', 'סנפיר וזנב ליד הבלון יעזרו לו לפנות ולטוס ישר.');
    }
    if (!floats(m)) {
      const main = m.wheels.filter((w) => w.load > 0);
      if (!m.wheels.length && !d.extras.some((x) => x.kind === 'skids')) add('bad', 'gear', 'על מה הוא יתגלגל?', 'כדי להמריא צריך גלגלים או מצופים.', fixBy('להוסיף גלגלים', placeGear));
      else if (kind === 'plane' && main.length) {
        const behind = Math.min(...main.filter((w) => w.z < m.cg.z).map((w) => m.cg.z - w.z), Infinity);
        const nose = main.some((w) => w.z > m.cg.z);
        if (nose && behind < Infinity && behind > 0.9 * Math.max(0.6, m.wing.mac) && m.wheels.filter((w) => w.z < m.cg.z).every((w) => m.cg.z - w.z > 0.8) && main.filter((w) => w.z > m.cg.z).reduce((s, w) => s + w.load, 0) > 0.3 * W && m.wheels.filter((w) => w.z > m.cg.z).length < 2)
          add('warn', 'rotate', 'הגלגלים האחוריים רחוקים', 'הם נמצאים הרבה מאחורי נקודת האיזון, אז קשה להרים את האף בהמראה.', fixBy('לסדר את הגלגלים', placeGear));
      }
    }
  }

  if (kind === 'hover') {
    const L = rotors.reduce((s, t) => s + t.curve[0], 0);
    push = L / W;
    top = kmh(Math.min(46, 14 * push));
    if (push < 1.03) add('bad', 'rotor-weak', 'לא מתרומם', `הרוטור מרים ${Math.round(L / G)} ק״ג, והוא שוקל ${Math.round(m.mass)}. רוטור גדול יותר עוזר אפילו יותר ממנוע חזק.`, fixBy('להגדיל את הרוטור', (x) => x.engines.forEach((e) => {
      if (e.out !== 'rotor') return;
      e.d = round(Math.min(14, e.d * 1.25), 0.1);
      e.kw = Math.min(ENGINES[e.kind].kw[1], Math.round(e.kw * 1.35));
    })));
    else if (push < 1.25) add('warn', 'rotor-tight', 'מתרומם בקושי', `מרים רק פי ${push.toFixed(2)} מהמשקל שלו.`);
    else add('good', 'rotor-ok', 'מתרומם בקלות', `הרוטורים מרימים פי ${push.toFixed(1)} מהמשקל.`);
    // the torque nothing cancels
    const share = Math.min(1, W / Math.max(1, L));
    const Q = Math.abs(rotors.reduce((s, t) => s + t.spin * t.torque, 0)) * share;
    const hold = m.tailRotor ? m.tailRotor.force * Math.abs(m.cg.z - m.tailRotor.z) : 0;
    if (Q > 25 && hold < Q * 1.05) add('bad', 'spins', 'יסתחרר סביב עצמו', 'הרוטור מסתובב לצד אחד ודוחף את הגוף לצד השני. צריך רוטור קטן בזנב, או שני רוטורים שמסתובבים הפוך.', fixBy(m.tailRotor ? 'רוטור זנב גדול יותר' : 'להוסיף רוטור זנב', (x) => {
      const t = x.extras.find((e) => e.kind === 'tailrotor');
      if (t) {
        t.size = Math.min(3, round(t.size * 1.35 + 0.1));
        t.z = round(-x.body.len / 2 + 0.1);
      } else addTailRotor(x);
    }));
    else if (Q > 25) add('good', 'torque-ok', 'לא מסתחרר', 'רוטור הזנב מחזיק את האף במקום.');
    else if (rotors.length > 1) add('good', 'torque-even', 'לא מסתחרר', 'הרוטורים מסתובבים הפוך זה מזה ומבטלים את הסחרור.');
    const cz = rotors.reduce((s, t) => s + t.z * t.curve[0], 0) / Math.max(1, L);
    const off = m.cg.z - cz;
    const reach = rotors.length > 1 && k.armP > 0.05 ? Math.max(...rotors.map((t) => Math.abs(t.z - cz))) * 0.6 : 0.2 * Math.max(0.3, rotors.reduce((s, t) => s + t.y, 0) / Math.max(1, rotors.length) - m.cg.y);
    if (Math.abs(off) > reach) add('bad', 'hang', off > 0 ? 'תלוי עם האף למטה' : 'תלוי עם הזנב למטה', `נקודת האיזון נמצאת ${cm(off)} ${off > 0 ? 'לפני' : 'מאחורי'} הרוטור. הרוטור צריך להיות מעליה.`, fixBy('להזיז את הרוטור מעל האיזון', centreRotor));
    else if (Math.abs(off) > reach * 0.55) add('warn', 'hang-bit', 'תלוי קצת עקום', `הרוטור לא בדיוק מעל נקודת האיזון (${cm(off)}).`, fixBy('להזיז את הרוטור', centreRotor));
    if (!m.wheels.length && !d.extras.some((x) => x.kind === 'skids' || x.kind === 'floats')) add('warn', 'skids', 'על מה הוא עומד?', 'מגלשיים או גלגלים ישמרו על הגוף בנחיתה.', fixBy('להוסיף מגלשיים', (x) => x.extras.push({ id: newKey('x-'), kind: 'skids', x: round(Math.max(0.4, boundsOf(x).bodyW * 0.45)), y: 0.1, z: round(m.cg.z), size: round(Math.min(5, x.body.len * 0.42)) })));
  }

  // ---- fuel
  const burn = d.engines.reduce((s, e) => s + (ENGINES[e.kind].energy ? e.kw * pairOf(e) : 0), 0) * 1000 * 0.5;
  const minutes = burn > 0 ? (m.energy * 1e6) / burn / 60 : Infinity;

  const order = { bad: 0, warn: 1, good: 2 };
  out.sort((a, b) => order[a.level] - order[b.level]);
  const verdict = out.some((f) => f.level === 'bad') ? 'no' : out.some((f) => f.level === 'warn') ? 'maybe' : 'ready';
  return { kind, model: m, power: k, road, mass: m.mass, top, quick, grip, tip, stall: k.vStall * 3.6, rotate: k.vRotate * 3.6, strength, stability: stab, push, float, minutes, findings: out, verdict };
}

/** rotors right above the balance point (which moves a little with them) */
function centreRotor(d: CraftDesign): void {
  for (let i = 0; i < 6; i++) {
    const m = buildModel(d);
    const l = m.thrusters.filter((t) => t.design.out === 'rotor' && !t.jet);
    const off = m.cg.z - l.reduce((s, t) => s + t.z * t.curve[0], 0) / Math.max(1, l.reduce((s, t) => s + t.curve[0], 0));
    for (const e of d.engines) if (e.out === 'rotor') e.z = round(e.z + off, 0.01);
  }
}

/**
 * How much of the elevators' power it takes just to fly level at an easy speed (> 0: to hold the nose up;
 * beyond ±1 it cannot be held).
 */
export function trimNeed(m: CraftModel): number {
  const k = powerOf(m);
  if (!Number.isFinite(k.vStall)) return 0;
  const v = k.vStall * 1.35;
  const q = 0.5 * RHO * v * v;
  const W = m.mass * G;
  const at = (al: number) => {
    let L = 0;
    let M = 0;
    let ctl = 0;
    for (const p of m.panels) {
      const a = al + Math.atan2(-p.n[2], p.c[2]) - (p.wash ? k.wash * (W / (q * Math.max(0.1, m.wing.area))) : 0);
      const f = q * p.area * Math.max(-p.foil.clMax, Math.min(p.foil.clMax, p.slope * (a - p.foil.a0))) * p.n[1];
      L += f;
      M += f * (p.z - m.cg.z) + q * p.area * p.chord * p.foil.cm * p.n[1];
      ctl += Math.abs(p.ctrl[0]) * q * p.area * p.slope * 0.23 * Math.abs(p.z - 0.25 * p.chord - m.cg.z) * p.n[1];
    }
    return { L, M, ctl };
  };
  let lo = -0.2;
  let hi = 0.35;
  for (let i = 0; i < 30; i++) {
    const a = (lo + hi) / 2;
    if (at(a).L < W) lo = a;
    else hi = a;
  }
  const r = at(hi);
  return r.ctl > 1 ? -r.M / r.ctl : -Math.sign(r.M) * 9;
}

function growWings(d: CraftDesign): void {
  for (let i = 0; i < 12 && powerOf(buildModel(d)).vStall > 32; i++)
    for (const w of d.wings) {
      if (w.role !== 'wing' || w.up) continue;
      w.span = round(Math.min(26, w.span * 1.12), 0.1);
      w.chord = round(Math.min(4.5, w.chord * 1.08));
    }
}

function strongerProps(d: CraftDesign): void {
  for (let i = 0; i < 10; i++) {
    const m = buildModel(d);
    if (flightTop(m) * 0.8 > powerOf(m).vRotate) break;
    for (const e of d.engines) {
      if (e.out !== 'prop') continue;
      const max = ENGINES[e.kind].kw[1];
      if (e.kw * 1.3 > max && (e.kind === 'pedals' || e.kind === 'moped' || e.kind === 'electric')) {
        e.kind = 'petrol';
        e.kw = Math.max(30, e.kw * 1.3);
      } else e.kw = Math.round(Math.min(max, e.kw * 1.3));
      if (e.kind !== 'jet') e.d = round(Math.min(4, Math.max(e.d, 2 * (e.y - 0.2))), 0.05);
    }
  }
}

/** everything on the body goes up with it; the wheels stay on the ground */
export function lift(d: CraftDesign, by: number): void {
  const dy = round(by, 0.01);
  d.body.y = round(d.body.y + dy, 0.01);
  for (const e of d.engines) e.y = round(e.y + dy, 0.01);
  for (const w of d.wings) w.y = round(w.y + dy, 0.01);
  for (const x of d.extras) if (x.kind !== 'floats' && x.kind !== 'skids') x.y = round(x.y + dy, 0.01);
}

/** metacentric height, m: does the water push it upright again? */
export function metacentre(m: CraftModel): number {
  // how deep it lies
  let lo = -1;
  let hi = 4;
  const vol = (y: number) => m.buoys.reduce((s, b) => s + b.area * Math.max(0, Math.min(b.h, y - b.y)), 0);
  const want = m.mass / RHO_WATER;
  for (let i = 0; i < 40; i++) {
    const y = (lo + hi) / 2;
    if (vol(y) < want) lo = y;
    else hi = y;
  }
  let inertia = 0;
  let by = 0;
  let v = 0;
  for (const b of m.buoys) {
    const t = Math.max(0, Math.min(b.h, hi - b.y));
    if (t <= 0) continue;
    // (each piece is about as wide as its area over its length)
    const w = b.area / Math.max(0.05, b.len);
    inertia += b.area * (b.x * b.x + (w * w) / 12);
    by += b.area * t * (b.y + t / 2);
    v += b.area * t;
  }
  return v > 0 ? inertia / v + by / v - m.cg.y : -1;
}

/** a hull that planes: about how fast its engine takes it, m/s */
export function boatTop(m: CraftModel, power: number): number {
  const W = m.mass * G;
  let v = 1;
  for (; v < 60; v += 0.25) {
    const area = Math.PI * 0.045;
    const T = Math.min(power / v, power / 3.2 + area * 0);
    const plane = v / Math.sqrt(G * Math.max(1, m.design.body.len));
    const R = W * (plane < 0.5 ? 0.12 * plane : 0.055) + 0.5 * RHO * m.drag.front * v * v + 0.5 * RHO_WATER * 0.0022 * (m.drag.top * 0.4) * v * v * 0.5;
    if (T < R) break;
  }
  return v;
}

