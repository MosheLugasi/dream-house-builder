import { useState, type ReactNode } from 'react';
import { BODY_MATERIALS, ENGINES, FOILS, TYRES, isJet, type BodyMaterialId, type EngineKind, type FoilId, type TyreId } from '../../craft/tables';
import { FINISHES, LIMITS, MAX, PATTERNS, STICKERS, cleanText, pairOf, type CabinKind, type CraftDesign, type EngineOut, type ExtraKind, type Finish, type PatternId, type WingRole } from '../../craft/design';
import { SHAPES, addEngine, addExtra, addStation, addSticker, addWheel, addWing, bodySize, clearance, dropStation, partOf, removePart, setClearance, setEngineOut, setHeight, setLength, setPair, setShape, setWheelPlan, setWidth, wheelPlanOf, type WheelPlan } from '../../craft/edit';
import type { Analysis } from '../../craft/analyse';
import { Colors, Count, PatternIcon, Section, Slide, StickerIcon, Switch, Tiles, type Tile } from './controls';
import { EXTRA_ICON, WING_ICON } from './handles';
import { useBench } from './bench';

const edit = (fn: (d: CraftDesign) => void, gesture?: string) => useBench.getState().edit(fn, gesture);
/** adds a part and chooses it */
const put = (add: (d: CraftDesign) => string | null) => {
  let id: string | null = null;
  edit((d) => {
    id = add(d);
  });
  if (id) useBench.getState().select(id);
};
const m = (v: number) => (v < 1 ? `${Math.round(v * 100)} ס״מ` : `${(Math.round(v * 100) / 100).toLocaleString('he')} מ׳`);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const deg = (v: number) => `${Math.round(v)}°`;

const tilesOf = <K extends string>(t: Record<K, { label: string; icon?: string; note: string }>): Array<Tile<K>> => (Object.keys(t) as K[]).map((id) => ({ id, label: t[id].label, icon: t[id].icon, note: t[id].note }));
const MATERIALS = tilesOf<BodyMaterialId>(BODY_MATERIALS);
const TYRE_TILES = tilesOf<TyreId>(TYRES);
const ENGINE_TILES = tilesOf<EngineKind>(ENGINES);
const FOIL_TILES = tilesOf<FoilId>(FOILS);

const place = (z: number, len: number) => (z > len * 0.12 ? 'קדימה' : z < -len * 0.12 ? 'אחורה' : 'אמצע');

/** the parts of a kind as buttons, the chosen one marked */
function Parts({ items, sel }: { items: Array<{ id: string; icon: string; label: string }>; sel: string | null }) {
  return (
    <div className="ws-parts">
      {items.map((p) => (
        <button key={p.id} className={p.id === sel ? 'on' : ''} aria-pressed={p.id === sel} onClick={() => useBench.getState().select(p.id === sel ? null : p.id)}>
          <span aria-hidden="true">{p.icon}</span> {p.label}
        </button>
      ))}
    </div>
  );
}

function Remove({ id, what }: { id: string; what: string }) {
  return (
    <button
      className="ws-remove"
      onClick={() => {
        edit((d) => removePart(d, id));
        useBench.getState().select(null);
      }}
    >
      🗑️ להסיר את {what}
    </button>
  );
}

const Tip = ({ children }: { children: ReactNode }) => <p className="ws-tip">{children}</p>;

// ---- the body ------------------------------------------------------------------------------------------

const CABINS: Array<Tile<CabinKind>> = [
  { id: 'closed', label: 'סגור', icon: '🚘', note: 'גג, שמשות ודלתות' },
  { id: 'bubble', label: 'בועה', icon: '🫧', note: 'כיפה שקופה: רואים הכול, והאוויר זורם חלק' },
  { id: 'open', label: 'פתוח', icon: '🌬️', note: 'שמשה קטנה ורוח בשיער. האוויר מאט יותר' },
  { id: 'saddle', label: 'אוכף', icon: '🏇', note: 'יושבים מלמעלה, כמו על אופנוע' },
  { id: 'none', label: 'רק כיסא', icon: '🪑', note: 'כיסא על הגוף, בלי שום דבר מסביב' },
];

export function BodyPanel({ d }: { d: CraftDesign }) {
  const adv = useBench((s) => s.adv);
  const sel = useBench((s) => s.sel);
  const size = bodySize(d);
  const c = d.cabin;
  const at = sel?.startsWith('st-') ? Number(sel.slice(3)) : -1;
  const inner = at > 0 && at < d.body.st.length - 1;
  return (
    <>
      <Tip>גררו את הנקודות שעל הכלי כדי לעצב את הגג, הגחון והרוחב. במבט ״צד״ ו״למעלה״ זה הכי קל.</Tip>
      <Section title="צורה מוכנה להתחלה">
        <Tiles small items={SHAPES.map((s) => ({ id: s.id, label: s.label, icon: <ShapeIcon id={s.id} /> }))} value={null} onPick={(id) => edit((x) => setShape(x, id))} />
      </Section>
      <Section title="מידות">
        <Slide label="אורך" value={d.body.len} min={LIMITS.len[0]} max={LIMITS.len[1]} step={0.05} text={m(d.body.len)} onChange={(v) => edit((x) => setLength(x, v), 'len')} />
        <Slide label="רוחב" value={size.w} min={0.16} max={3.2} step={0.02} text={m(size.w)} onChange={(v) => edit((x) => setWidth(x, v), 'width')} />
        <Slide label="גובה הגוף" value={size.h} min={0.1} max={2.4} step={0.02} text={m(size.h)} onChange={(v) => edit((x) => setHeight(x, v), 'height')} />
        <Slide label="מרווח מהקרקע" value={clearance(d)} min={0} max={2.5} step={0.02} text={m(clearance(d))} onChange={(v) => edit((x) => setClearance(x, v), 'clear')} hint="גבוה = עובר מכשולים. נמוך = יציב בסיבובים" />
        <Slide label="פינות" value={d.body.round} min={0} max={1} text={d.body.round < 0.25 ? 'חדות' : d.body.round > 0.75 ? 'עגולות' : 'מעוגלות'} onChange={(v) => edit((x) => (x.body.round = v), 'round')} hint="גוף עגול עובר באוויר בקלות" />
        {adv && (
          <div className="ws-row">
            <button className="btn" disabled={d.body.st.length >= MAX.stations} onClick={() => { let i: number | null = null; edit((x) => { i = addStation(x); }); if (i !== null) useBench.getState().select(`st-${i}`); }}>
              ＋ עוד נקודת כיפוף
            </button>
            <button className="btn" disabled={!inner || d.body.st.length <= 4} onClick={() => { edit((x) => dropStation(x, at)); useBench.getState().select(null); }}>
              − להסיר נקודה
            </button>
          </div>
        )}
      </Section>
      <Section title="תא הנהג">
        <Tiles items={CABINS} value={c.kind} onPick={(kind) => edit((x) => (x.cabin.kind = kind))} />
        {c.kind !== 'saddle' && <Count label="מקומות ישיבה" value={c.seats} min={1} max={8} onChange={(v) => edit((x) => (x.cabin.seats = v))} />}
        {adv && c.kind !== 'none' && c.kind !== 'saddle' && (
          <>
            <Slide label="אורך התא" value={c.len} min={LIMITS.cabinLen[0]} max={Math.min(LIMITS.cabinLen[1], d.body.len)} text={m(c.len)} onChange={(v) => edit((x) => (x.cabin.len = v), 'c-len')} />
            <Slide label="גובה התא" value={c.h} min={LIMITS.cabinH[0]} max={LIMITS.cabinH[1]} text={m(c.h)} onChange={(v) => edit((x) => (x.cabin.h = v), 'c-h')} />
            <Slide label="שיפוע השמשה" value={c.front} min={0.05} max={0.6} text={c.front > 0.4 ? 'שטוח' : c.front < 0.18 ? 'זקוף' : 'אלכסוני'} onChange={(v) => edit((x) => (x.cabin.front = v), 'c-f')} />
            <Slide label="שיפוע מאחור" value={c.rear} min={0.05} max={0.6} text={c.rear > 0.4 ? 'שטוח' : c.rear < 0.18 ? 'זקוף' : 'אלכסוני'} onChange={(v) => edit((x) => (x.cabin.rear = v), 'c-r')} />
            <Slide label="רוחב התא" value={c.w} min={0.4} max={1} text={pct(c.w)} onChange={(v) => edit((x) => (x.cabin.w = v), 'c-w')} />
          </>
        )}
      </Section>
      <Section title="ממה הוא עשוי?">
        <Tiles items={MATERIALS} value={d.body.mat} onPick={(mat) => edit((x) => (x.body.mat = mat))} />
        {adv && <Slide label="עובי" value={d.body.thick} min={LIMITS.thick[0]} max={LIMITS.thick[1]} text={pct(d.body.thick)} onChange={(v) => edit((x) => (x.body.thick = v), 'thick')} />}
        <Switch label="אטום למים" on={d.body.sealed} onChange={(on) => edit((x) => (x.body.sealed = on))} hint="המים לא נכנסים, אז הוא יכול לצוף" />
      </Section>
    </>
  );
}

function ShapeIcon({ id }: { id: string }) {
  const s = SHAPES.find((x) => x.id === id)!;
  // (a side view, nose to the left)
  const pt = (t: number, y: number) => `${(38 - t * 36).toFixed(1)},${(9 - y * 6.5).toFixed(1)}`;
  const top = s.st.map(([t, , hi]) => pt(t, hi));
  const low = [...s.st].reverse().map(([t, , , lo]) => pt(t, lo));
  return (
    <svg width="40" height="18" viewBox="0 0 40 18">
      <polygon points={[...top, ...low].join(' ')} fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

// ---- wheels --------------------------------------------------------------------------------------------

const PLANS: Array<Tile<WheelPlan>> = [
  { id: '2', label: 'שניים', icon: '🏍️', note: 'כמו אופנוע: הנהג מאזן אותו, והוא נוטה בסיבובים' },
  { id: '3', label: 'שניים + אחד', icon: '🛺', note: 'שניים מקדימה ואחד מאחור: יציב כשבולמים' },
  { id: '3b', label: 'אחד + שניים', icon: '🚜', note: 'אחד מקדימה ושניים מאחור: עלול להתהפך בסיבוב חד' },
  { id: '4', label: 'ארבעה', icon: '🚗', note: 'הכי יציב לרוב המכוניות' },
  { id: '6', label: 'שישה', icon: '🚚', note: 'נושא הרבה משקל' },
];

export function WheelsPanel({ d, a }: { d: CraftDesign; a: Analysis }) {
  const adv = useBench((s) => s.adv);
  const sel = useBench((s) => s.sel);
  const w = d.wheels.find((x) => x.id === sel) ?? null;
  const set = (fn: (o: CraftDesign['wheels'][number]) => void, key?: string) => edit((x) => fn(x.wheels.find((o) => o.id === w!.id)!), key && `${w!.id}${key}`);
  const all = (fn: (o: CraftDesign['wheels'][number]) => void, key?: string) => edit((x) => x.wheels.forEach(fn), key);
  const first = d.wheels[0];
  const fold = d.wheels.length > 0 && d.wheels.every((o) => o.retract);
  return (
    <>
      <Tip>גררו גלגל למקום אחר, או לחצו עליו כדי לשנות רק אותו.</Tip>
      <Section title="כמה גלגלים?">
        <Tiles items={PLANS} value={wheelPlanOf(d)} onPick={(p) => { edit((x) => setWheelPlan(x, p)); useBench.getState().select(null); }} />
        <div className="ws-row">
          <button className="btn" disabled={d.wheels.length >= MAX.wheels} onClick={() => put((x) => addWheel(x, true))}>
            ＋ זוג גלגלים
          </button>
          <button className="btn" disabled={d.wheels.length >= MAX.wheels} onClick={() => put((x) => addWheel(x, false))}>
            ＋ גלגל באמצע
          </button>
        </div>
      </Section>
      {first && (
        <Section title={w ? 'הגלגל שנבחר' : 'כל הגלגלים'}>
          <Parts sel={sel} items={d.wheels.map((o) => ({ id: o.id, icon: '🛞', label: `${pairOf(o) === 2 ? 'זוג' : 'אחד'} ${place(o.z, d.body.len)}` }))} />
          <h4>צמיגים</h4>
          <Tiles items={TYRE_TILES} value={w ? w.tyre : d.wheels.every((o) => o.tyre === first.tyre) ? first.tyre : null} onPick={(t) => (w ? set((o) => (o.tyre = t)) : all((o) => (o.tyre = t)))} />
          <Slide label="גודל" value={(w ?? first).r * 2} min={0.24} max={1.8} text={m((w ?? first).r * 2)} onChange={(v) => (w ? set((o) => (o.r = v / 2), ':r') : all((o) => (o.r = v / 2), 'all:r'))} hint="גלגל גדול עובר בורות ואבנים" />
          <Slide label="רוחב הצמיג" value={(w ?? first).w} min={LIMITS.wheelW[0]} max={LIMITS.wheelW[1]} text={m((w ?? first).w)} onChange={(v) => (w ? set((o) => (o.w = v), ':w') : all((o) => (o.w = v), 'all:w'))} hint="רחב = יותר אחיזה, אבל כבד" />
          {d.wheels.some((o) => pairOf(o) === 2) && !(w && pairOf(w) === 1) && (
            <Slide label="מרחק בין ימין לשמאל" value={(w ?? d.wheels.find((o) => pairOf(o) === 2)!).x * 2} min={0.3} max={LIMITS.wheelX[1] * 2} text={m((w ?? d.wheels.find((o) => pairOf(o) === 2)!).x * 2)} onChange={(v) => (w ? set((o) => (o.x = v / 2), ':x') : all((o) => pairOf(o) === 2 && (o.x = v / 2), 'all:x'))} hint="רחוקים = לא מתהפך" />
          )}
          {w && (
            <>
              <Switch label="פונה עם ההגה" on={w.steer} onChange={(on) => set((o) => (o.steer = on))} />
              <Switch label="המנוע מסובב אותו" on={w.drive} onChange={(on) => set((o) => (o.drive = on))} />
              {adv && <Switch label="זוג (ימין ושמאל)" on={pairOf(w) === 2} onChange={(on) => edit((x) => setPair(x.wheels.find((o) => o.id === w.id)!, x, on))} />}
              <Remove id={w.id} what="הגלגלים האלה" />
            </>
          )}
          {(a.model.style === 'fly' || fold) && <Switch label="מתקפלים בזמן טיסה" on={fold} onChange={(on) => all((o) => (o.retract = on))} hint="פחות רוח שמאטה, קצת יותר משקל" />}
        </Section>
      )}
    </>
  );
}

// ---- engines -------------------------------------------------------------------------------------------

const OUTS: Array<Tile<EngineOut>> = [
  { id: 'wheels', label: 'גלגלים', icon: '🛞', note: 'המנוע מסובב את הגלגלים' },
  { id: 'prop', label: 'מדחף', icon: '✈️', note: 'דוחף אוויר אחורה: בשביל לטוס, או אפילו לנסוע' },
  { id: 'rotor', label: 'רוטור', icon: '🚁', note: 'מרים ישר למעלה, כמו מסוק' },
  { id: 'water', label: 'מים', icon: '🚤', note: 'מדחף קטן בתוך המים: בשביל סירה' },
];

/** thrust or power, in words a child knows */
export const powerText = (kind: EngineKind, kw: number): string => (isJet(kind) ? `דחף של ${Math.round((kw * 100) / 9.81).toLocaleString('he')} ק״ג` : kw < 1.5 ? `${Math.round(kw * 1000)} ואט` : `${Math.round(kw * 1.36).toLocaleString('he')} כוחות סוס`);

export function EnginePanel({ d, a }: { d: CraftDesign; a: Analysis }) {
  const adv = useBench((s) => s.adv);
  const sel = useBench((s) => s.sel);
  const e = d.engines.find((x) => x.id === sel) ?? (d.engines.length === 1 ? d.engines[0] : null);
  const set = (fn: (o: CraftDesign['engines'][number], x: CraftDesign) => void, key?: string) => edit((x) => fn(x.engines.find((o) => o.id === e!.id)!, x), key && `${e!.id}${key}`);
  const fuel = d.extras.filter((x) => x.kind === 'fuel').reduce((s, x) => s + x.size, 0);
  const electric = d.engines.some((x) => x.kind === 'electric');
  const burns = d.engines.some((x) => x.kind !== 'pedals');
  const adder = (
    <Section title={d.engines.length ? 'להוסיף עוד מנוע' : 'עוד אין מנוע. מה הוא יסובב?'}>
      <div className="ws-tiles small">
        {OUTS.map((o) => (
          <button key={o.id} disabled={d.engines.length >= MAX.engines} title={o.note} onClick={() => put((x) => addEngine(x, o.id))}>
            <span aria-hidden="true">{o.icon}</span> {o.label}
          </button>
        ))}
      </div>
    </Section>
  );
  return (
    <>
      <Tip>מקום המנוע חשוב: הוא כבד, והוא מזיז את נקודת האיזון ⚖️.</Tip>
      {!d.engines.length && adder}
      {d.engines.length > 1 && (
        <Section title="המנועים">
          <Parts sel={e?.id ?? null} items={d.engines.map((o) => ({ id: o.id, icon: ENGINES[o.kind].icon, label: `${ENGINES[o.kind].label}${pairOf(o) === 2 ? ' ×2' : ''}` }))} />
        </Section>
      )}
      {e && (
        <Section title="המנוע שנבחר">
          <Tiles items={ENGINE_TILES} value={e.kind} onPick={(kind) => set((o) => { o.kind = kind; const [lo, hi] = ENGINES[kind].kw; o.kw = Math.max(lo, Math.min(hi, isJet(kind) !== isJet(e.kind) ? Math.sqrt(lo * hi) : o.kw)); if (isJet(kind) && o.out === 'rotor') o.out = 'prop'; })} />
          <Slide label="עוצמה" log value={e.kw} min={ENGINES[e.kind].kw[0]} max={ENGINES[e.kind].kw[1]} text={powerText(e.kind, e.kw)} onChange={(v) => set((o) => (o.kw = v < 5 ? Math.round(v * 100) / 100 : Math.round(v)), ':kw')} hint={`${Math.round(ENGINES[e.kind].base + ENGINES[e.kind].perKw * e.kw)} ק״ג. חזק יותר = כבד יותר`} />
          {!isJet(e.kind) && (
            <>
              <h4>מה הוא מסובב?</h4>
              <Tiles items={OUTS} value={e.out} onPick={(out) => set((o, x) => setEngineOut(o, x, out))} />
            </>
          )}
          {!isJet(e.kind) && (e.out === 'prop' || e.out === 'rotor') && (
            <>
              <Slide label={e.out === 'rotor' ? 'גודל הרוטור' : 'גודל המדחף'} value={e.d} min={(e.out === 'rotor' ? LIMITS.rotor : LIMITS.prop)[0]} max={(e.out === 'rotor' ? LIMITS.rotor : LIMITS.prop)[1]} step={0.05} text={m(e.d)} onChange={(v) => set((o) => (o.d = v), ':d')} hint="גדול = דוחף יותר באותו מנוע" />
              <Count label="להבים" value={e.blades} min={2} max={6} onChange={(v) => set((o) => (o.blades = v))} />
              {e.out === 'prop' && <Switch label="מדחף מאחור (דוחף)" on={e.push} onChange={(on) => set((o) => (o.push = on))} />}
            </>
          )}
          {adv && <Slide label="מקום: אחורה – קדימה" value={e.z} min={-d.body.len / 2 - 0.5} max={d.body.len / 2 + 0.5} text={place(e.z, d.body.len)} onChange={(v) => set((o) => (o.z = v), ':z')} />}
          {adv && <Slide label="גובה" value={e.y} min={0.1} max={3.5} text={m(e.y)} onChange={(v) => set((o) => (o.y = v), ':y')} />}
          <Switch label="זוג: אחד מכל צד" on={pairOf(e) === 2} onChange={(on) => set((o, x) => { setPair(o, x, on); if (on && o.out === 'prop') o.x = Math.max(o.x, isJet(o.kind) ? 0.5 : o.d / 2 + 0.35); if (on && o.out === 'rotor') o.x = Math.max(o.x, o.d / 2 + 0.2); })} />
          <Remove id={e.id} what="המנוע" />
        </Section>
      )}
      {burns && (
        <Section title={electric ? 'סוללה' : 'דלק'}>
          <Slide label={electric ? 'סוללה נוספת' : 'מכל נוסף'} value={fuel} min={0} max={300} step={5} text={fuel ? `${Math.round(fuel)} ק״ג` : 'אין'} onChange={(v) => edit((x) => { const old = x.extras.find((q) => q.kind === 'fuel'); if (v < 1) x.extras = x.extras.filter((q) => q.kind !== 'fuel'); else if (old) old.size = v; else { const id = addExtra(x, 'fuel'); const n = x.extras.find((q) => q.id === id); if (n) n.size = v; } }, 'fuel')} hint={Number.isFinite(a.minutes) ? `מספיק לנסיעה של ${a.minutes > 90 ? `${Math.round(a.minutes / 60)} שעות` : `${Math.round(a.minutes)} דקות`}` : undefined} />
        </Section>
      )}
      {d.engines.length > 0 && adder}
    </>
  );
}

// ---- wings and the rest --------------------------------------------------------------------------------

const WINGS: Array<{ id: WingRole; label: string; note: string }> = [
  { id: 'wing', label: 'כנף', note: 'האוויר שזורם סביבה מרים את הכלי' },
  { id: 'tail', label: 'זנב', note: 'מאזן את האף למעלה ולמטה' },
  { id: 'fin', label: 'סנפיר', note: 'שומר שהאף יפנה ישר, כמו נוצות של חץ' },
  { id: 'canard', label: 'כנף קדמית', note: 'במקום זנב: כנף קטנה מלפנים' },
  { id: 'spoiler', label: 'ספוילר', note: 'כנף הפוכה: לוחצת את הגלגלים לכביש' },
];
const EXTRAS: Array<{ id: ExtraKind; label: string; note: string; unit: 'kg' | 'm' | 'm2' | 'm3'; size: string }> = [
  { id: 'floats', label: 'מצופים', note: 'ממריאים ונוחתים על המים. באים במקום הגלגלים', unit: 'm', size: 'אורך' },
  { id: 'skids', label: 'מגלשיים', note: 'כמו של מסוק', unit: 'm', size: 'אורך' },
  { id: 'balloon', label: 'בלון הליום', note: 'קל מהאוויר, אז הוא מרים', unit: 'm3', size: 'נפח' },
  { id: 'sail', label: 'מפרש', note: 'הרוח דוחפת בחינם', unit: 'm2', size: 'שטח' },
  { id: 'tailrotor', label: 'רוטור זנב', note: 'עוצר את הסחרור של מסוק', unit: 'm', size: 'קוטר' },
  { id: 'ballast', label: 'משקולת', note: 'מזיזה את נקודת האיזון לאן שרוצים', unit: 'kg', size: 'משקל' },
];
const amount = (u: 'kg' | 'm' | 'm2' | 'm3', v: number) => (u === 'kg' ? `${Math.round(v)} ק״ג` : u === 'm' ? m(v) : u === 'm2' ? `${Math.round(v)} מ״ר` : `${Math.round(v)} מ״ק`);

export function WingsPanel({ d }: { d: CraftDesign }) {
  const adv = useBench((s) => s.adv);
  const sel = useBench((s) => s.sel);
  const p = partOf(d, sel);
  const w = p?.type === 'wing' ? p.part : null;
  const x = p?.type === 'extra' && p.part.kind !== 'fuel' ? p.part : null;
  const set = (fn: (o: CraftDesign['wings'][number]) => void, key?: string) => edit((q) => fn(q.wings.find((o) => o.id === w!.id)!), key && `${w!.id}${key}`);
  const setX = (fn: (o: CraftDesign['extras'][number]) => void, key?: string) => edit((q) => fn(q.extras.find((o) => o.id === x!.id)!), key && `${x!.id}${key}`);
  const extra = x && EXTRAS.find((e) => e.id === x.kind)!;
  const list = [...d.wings.map((o) => ({ id: o.id, icon: WING_ICON[o.role], label: WINGS.find((q) => q.id === o.role)!.label })), ...d.extras.filter((o) => o.kind !== 'fuel').map((o) => ({ id: o.id, icon: EXTRA_ICON[o.kind], label: EXTRAS.find((q) => q.id === o.kind)!.label }))];
  return (
    <>
      <Tip>כדי לטוס צריך כנף גדולה מספיק, זנב וסנפיר. גררו את קצה הכנף כדי להאריך או למשוך אותה לאחור.</Tip>
      <Section title="להוסיף">
        <div className="ws-tiles small">
          {WINGS.map((o) => (
            <button key={o.id} title={o.note} disabled={d.wings.length >= MAX.wings} onClick={() => put((q) => addWing(q, o.id))}>
              <span aria-hidden="true">{WING_ICON[o.id]}</span> {o.label}
            </button>
          ))}
          {EXTRAS.map((o) => (
            <button key={o.id} title={o.note} disabled={d.extras.length >= MAX.extras} onClick={() => put((q) => addExtra(q, o.id))}>
              <span aria-hidden="true">{EXTRA_ICON[o.id]}</span> {o.label}
            </button>
          ))}
        </div>
      </Section>
      {list.length > 0 && (
        <Section title="מה יש על הכלי">
          <Parts sel={sel} items={list} />
          {w && (
            <>
              <p className="ws-note">{WINGS.find((q) => q.id === w.role)!.note}</p>
              <Slide label={w.up ? 'גובה' : 'מקצה לקצה'} value={w.span} min={LIMITS.span[0]} max={w.role === 'wing' ? LIMITS.span[1] : 8} step={0.05} text={m(w.span)} onChange={(v) => set((o) => (o.span = v), ':s')} />
              <Slide label="רוחב הכנף" value={w.chord} min={LIMITS.chord[0]} max={w.role === 'wing' ? LIMITS.chord[1] : 2.5} step={0.02} text={m(w.chord)} onChange={(v) => set((o) => (o.chord = v), ':c')} />
              <Slide label="משוכה לאחור" value={w.sweep} min={LIMITS.sweep[0]} max={LIMITS.sweep[1]} step={1} text={deg(w.sweep)} onChange={(v) => set((o) => (o.sweep = v), ':sw')} hint={w.role === 'wing' ? 'למטוסים מהירים, ולכנף בלי זנב' : undefined} />
              {!w.up && <Slide label="זווית" value={w.inc} min={LIMITS.inc[0]} max={LIMITS.inc[1]} step={0.5} text={`${w.inc.toLocaleString('he')}° ${w.inc > 0 ? 'מרימה' : w.inc < 0 ? 'לוחצת למטה' : 'ישרה'}`} onChange={(v) => set((o) => (o.inc = v), ':i')} />}
              {!w.up && <Slide label="הקצוות למעלה" value={w.dihedral} min={LIMITS.dihedral[0]} max={LIMITS.dihedral[1]} step={1} text={deg(w.dihedral)} onChange={(v) => set((o) => (o.dihedral = v), ':d')} hint="קצת למעלה = מתיישר לבד" />}
              {adv && <Slide label="קצה צר" value={w.taper} min={0.15} max={1} text={pct(w.taper)} onChange={(v) => set((o) => (o.taper = v), ':t')} />}
              {adv && <Slide label="גובה על הגוף" value={w.y} min={0.05} max={5} text={m(w.y)} onChange={(v) => set((o) => (o.y = v), ':y')} />}
              <h4>צורת הכנף מהצד</h4>
              <Tiles small items={FOIL_TILES} value={w.foil} onPick={(f) => set((o) => (o.foil = f))} />
              <h4>חומר</h4>
              <Tiles small items={MATERIALS} value={w.mat} onPick={(mat) => set((o) => (o.mat = mat))} />
              {adv && <Switch label="עם הגאים" on={w.ctrl} onChange={(on) => set((o) => (o.ctrl = on))} hint="החלק שזז ומכוון את הכלי" />}
              {w.up && <Switch label="זוג סנפירים" on={w.x > 0.02} onChange={(on) => set((o) => (o.x = on ? Math.max(0.3, bodySize(d).w * 0.4) : 0))} />}
              <Remove id={w.id} what="החלק הזה" />
            </>
          )}
          {x && extra && (
            <>
              <p className="ws-note">{extra.note}</p>
              <Slide label={extra.size} value={x.size} min={LIMITS[x.kind][0]} max={LIMITS[x.kind][1]} step={extra.unit === 'm' ? 0.05 : extra.unit === 'm2' ? 0.5 : 5} text={amount(extra.unit, x.size)} onChange={(v) => setX((o) => (o.size = v), ':s')} />
              <Slide label="מקום: אחורה – קדימה" value={x.z} min={-d.body.len / 2 - 0.5} max={d.body.len / 2 + 0.5} text={place(x.z, d.body.len)} onChange={(v) => setX((o) => (o.z = v), ':z')} />
              {(x.kind === 'floats' || x.kind === 'skids') && <Slide label="מרחק ביניהם" value={x.x * 2} min={0.5} max={6} text={m(x.x * 2)} onChange={(v) => setX((o) => (o.x = v / 2), ':x')} />}
              <Remove id={x.id} what="החלק הזה" />
            </>
          )}
        </Section>
      )}
    </>
  );
}

// ---- paint and stickers --------------------------------------------------------------------------------

type PaintPart = 'base' | 'second' | 'wings' | 'rims' | 'seats' | 'glass';
const PAINTS: Array<Tile<PaintPart>> = [
  { id: 'base', label: 'גוף', icon: '🚗' },
  { id: 'second', label: 'דוגמה', icon: '🎨' },
  { id: 'wings', label: 'כנפיים', icon: '✈️' },
  { id: 'rims', label: 'חישוקים', icon: '🛞' },
  { id: 'seats', label: 'מושבים', icon: '💺' },
  { id: 'glass', label: 'חלונות', icon: '🪟' },
];

export function PaintPanel({ d }: { d: CraftDesign }) {
  const sel = useBench((s) => s.sel);
  const [part, setPart] = useState<PaintPart>('base');
  const [text, setText] = useState('');
  const s = d.stickers.find((x) => x.id === sel) ?? null;
  const set = (fn: (o: CraftDesign['stickers'][number]) => void, key?: string) => edit((x) => fn(x.stickers.find((o) => o.id === s!.id)!), key && `${s!.id}${key}`);
  const full = d.stickers.length >= MAX.stickers;
  const surfaces = [{ id: 'body', label: 'הגוף' }, ...d.wings.map((w, i) => ({ id: w.id, label: `${WINGS.find((q) => q.id === w.role)!.label}${d.wings.filter((o) => o.role === w.role).length > 1 ? ` ${d.wings.slice(0, i + 1).filter((o) => o.role === w.role).length}` : ''}` }))];
  return (
    <>
      <Section title="צבעים">
        <Tiles small items={PAINTS.filter((p) => p.id !== 'wings' || d.wings.length || d.extras.some((x) => x.kind === 'balloon'))} value={part} onPick={setPart} />
        <Colors label={PAINTS.find((p) => p.id === part)!.label} value={d.paint[part]} onChange={(c) => edit((x) => (x.paint[part] = c), `paint-${part}`)} />
        <h4>גימור</h4>
        <Tiles small items={FINISHES as Array<Tile<Finish>>} value={d.paint.finish} onPick={(f) => edit((x) => (x.paint.finish = f))} />
      </Section>
      <Section title="פסים ודוגמאות">
        <div className="ws-tiles pat">
          {PATTERNS.map((p) => (
            <button key={p.id} className={d.paint.pattern === p.id ? 'on' : ''} aria-pressed={d.paint.pattern === p.id} onClick={() => edit((x) => (x.paint.pattern = p.id as PatternId))}>
              <PatternIcon id={p.id} base={d.paint.base} second={d.paint.second} />
              {p.label}
            </button>
          ))}
        </div>
        {d.paint.pattern !== 'none' && <Slide label="גודל הדוגמה" value={d.paint.scale} min={0.4} max={2} text={pct(d.paint.scale)} onChange={(v) => edit((x) => (x.paint.scale = v), 'scale')} />}
      </Section>
      <Section title="מדבקות וסמלים" extra={<small>{d.stickers.length ? ` ${d.stickers.length}/${MAX.stickers}` : ''}</small>}>
        <form
          className="ws-text"
          onSubmit={(e) => {
            e.preventDefault();
            const t = cleanText(text, MAX.text).trim();
            if (!t || full) return;
            put((x) => addSticker(x, 'text', t));
            setText('');
          }}
        >
          <input value={text} maxLength={MAX.text} placeholder="כתבו שם או מספר…" aria-label="מדבקה עם כיתוב" onChange={(e) => setText(e.target.value)} />
          <button className="btn primary" disabled={!text.trim() || full}>
            להדביק
          </button>
        </form>
        <div className="ws-stickers">
          {STICKERS.map((k) => (
            <button key={k.id} disabled={full} title={k.label} aria-label={`מדבקה: ${k.label}`} onClick={() => put((x) => addSticker(x, k.id))}>
              <StickerIcon kind={k.id} color="#e2703a" />
            </button>
          ))}
        </div>
        {d.stickers.length > 0 && (
          <Parts sel={sel} items={d.stickers.map((q) => ({ id: q.id, icon: q.kind === 'text' ? '🔤' : '⭐', label: q.kind === 'text' ? q.text : STICKERS.find((k) => k.id === q.kind)!.label }))} />
        )}
        {s && (
          <>
            <p className="ws-note">גררו אותה על הכלי למקום שרוצים.</p>
            <Colors label="צבע המדבקה" value={s.color} onChange={(c) => set((o) => (o.color = c), ':c')} />
            <Slide label="גודל" value={s.size} min={LIMITS.sticker[0]} max={LIMITS.sticker[1]} text={m(s.size)} onChange={(v) => set((o) => (o.size = v), ':s')} />
            <Slide label="סיבוב" value={s.rot} min={-180} max={180} step={5} text={deg(s.rot)} onChange={(v) => set((o) => (o.rot = v), ':r')} />
            {surfaces.length > 1 && <Tiles small items={surfaces} value={s.on} onPick={(on) => set((o) => { o.on = on; o.u = 0.5; o.v = on === 'body' ? 0.24 : 0.5; if (on !== 'body') { const w = d.wings.find((q) => q.id === on)!; o.u = w.up ? 0.5 : 0.8; o.size = Math.min(o.size, w.chord * 0.8); } })} />}
            <Switch label="גם בצד השני" on={s.both} onChange={(on) => set((o) => (o.both = on))} />
            <Remove id={s.id} what="המדבקה" />
          </>
        )}
      </Section>
    </>
  );
}
