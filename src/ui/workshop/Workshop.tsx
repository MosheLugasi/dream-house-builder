import { useEffect, useMemo, useRef, useState } from 'react';
import { KIND_LABEL, type Analysis, type Finding } from '../../craft/analyse';
import { analysisOf } from '../../craft/def';
import { MAX, type CraftBase, type CraftDesign, type PilotStyle } from '../../craft/design';
import { repair, surprise } from '../../craft/edit';
import { packCraft } from '../../craft/file';
import { designById, newCraftId, useGarage } from '../../craft/garage';
import type { MassGroup } from '../../craft/model';
import { TestPilot, type FlightReport } from '../../craft/pilot';
import { PRESETS, presetById } from '../../craft/presets';
import { craftReady } from '../../craft/ready';
import { needsPilot, withFlight, type Check } from '../../craft/verdict';
import { saveFile } from '../../io/storage';
import { useMiniGame } from '../../game/minigames/store';
import { useStore } from '../../store/store';
import { useVehicles } from '../../store/vehicles';
import { useWorkshop } from '../../store/workshop';
import { useBench, type StepId } from './bench';
import { Section, Tiles } from './controls';
import { BodyPanel, EnginePanel, PaintPanel, WheelsPanel, WingsPanel } from './panels';
import { StageView } from './StageView';
import { CraftThumb } from './Thumb';
import './workshop.css';

const STEPS: Array<{ id: StepId; icon: string; label: string }> = [
  { id: 'start', icon: '💡', label: 'רעיון' },
  { id: 'body', icon: '✏️', label: 'צורה' },
  { id: 'wheels', icon: '🛞', label: 'גלגלים' },
  { id: 'engine', icon: '⚙️', label: 'מנוע' },
  { id: 'wings', icon: '✈️', label: 'כנפיים וחלקים' },
  { id: 'paint', icon: '🎨', label: 'צבע ומדבקות' },
  { id: 'check', icon: '🏁', label: 'בדיקה ונסיעה' },
];

const num = (v: number) => Math.round(v).toLocaleString('he');

// ---- the test pilot, a few milliseconds at a time ---------------------------------------------------------

interface Flight {
  a: Analysis;
  report: FlightReport;
  progress: number;
  done: boolean;
}

function useFlight(a: Analysis | null): Flight | null {
  const [f, setF] = useState<Flight | null>(null);
  useEffect(() => {
    if (!a || !needsPilot(a)) return;
    const p = new TestPilot(a.model);
    let t = setTimeout(function go() {
      p.run(7);
      setF({ a, report: { ...p.report, path: [...p.report.path] }, progress: p.progress, done: p.done });
      if (!p.done) t = setTimeout(go, 16);
    }, 450);
    return () => clearTimeout(t);
  }, [a]);
  return f && f.a === a ? f : null;
}

// ---- the numbers under the picture ------------------------------------------------------------------------

interface Gauge {
  icon: string;
  label: string;
  value: number;
  unit: string;
  digits?: number;
  /** more is better (green), less is better, or neither */
  good?: 1 | -1;
}

function gaugesOf(a: Analysis): Gauge[] {
  const out: Gauge[] = [{ icon: '⚖️', label: 'משקל', value: a.mass, unit: 'ק״ג' }];
  if (a.top > 1) out.push({ icon: '🏁', label: 'הכי מהר', value: a.top, unit: 'קמ״ש', good: 1 });
  if (a.quick) out.push({ icon: '⏱️', label: `0–${Math.round(a.quick[0])}`, value: a.quick[1], unit: 'שנ׳', digits: 1, good: -1 });
  if (a.kind === 'plane' && Number.isFinite(a.rotate)) out.push({ icon: '🛫', label: 'ממריא ב־', value: a.rotate, unit: 'קמ״ש', good: -1 });
  if (a.kind === 'plane' || a.kind === 'airship') out.push({ icon: '💨', label: 'דחף', value: a.push * 100, unit: '% מהמשקל', good: 1 });
  if (a.kind === 'hover') out.push({ icon: '🚁', label: 'מרים', value: a.push, unit: 'פעמים את משקלו', digits: 2, good: 1 });
  if (a.kind === 'boat' || a.kind === 'amphibian') out.push({ icon: '🌊', label: 'ציפה', value: a.float, unit: 'פעמים המשקל', digits: 1, good: 1 });
  if (a.kind === 'road' && Number.isFinite(a.tip)) out.push({ icon: '🧲', label: 'יציבות בסיבוב', value: Math.min(9.9, a.tip / Math.max(0.1, a.grip)) * 100, unit: '%', good: 1 });
  return out;
}

function Gauges({ a, before }: { a: Analysis; before: Analysis | null }) {
  const old = before && before.kind === a.kind ? gaugesOf(before) : [];
  return (
    <div className="ws-gauges" aria-live="off">
      <span className="ws-kind">{KIND_LABEL[a.kind]}</span>
      {gaugesOf(a).map((g) => {
        const k = 10 ** (g.digits ?? 0);
        const was = old.find((o) => o.icon === g.icon && o.label === g.label);
        const by = was ? Math.round(g.value * k) / k - Math.round(was.value * k) / k : 0;
        return (
          <span key={g.icon} className="ws-gauge" title={g.label}>
            <i aria-hidden="true">{g.icon}</i>
            <span>
              <small>{g.label}</small>
              <b>{(Math.round(g.value * k) / k).toLocaleString('he')}</b> {g.unit}
              {Math.abs(by) >= 1 / k && Number.isFinite(by) && (
                <em className={!g.good ? '' : by * g.good > 0 ? 'up' : 'down'} dir="ltr">
                  {by > 0 ? '▲' : '▼'}
                  {Math.abs(by).toLocaleString('he', { maximumFractionDigits: g.digits ?? 0 })}
                </em>
              )}
            </span>
          </span>
        );
      })}
    </div>
  );
}

// ---- the mechanic ----------------------------------------------------------------------------------------

const MARK = { bad: '⛔', warn: '⚠️', good: '✅' } as const;
const applyFix = (f: Finding) => useBench.getState().edit((x) => f.fix!.apply(x));

function Mechanic({ check, waiting }: { check: Check; waiting: boolean }) {
  const top = check.findings.find((f) => f.level !== 'good');
  const f = top ?? check.findings[0];
  return (
    <div className={`ws-mech ${top?.level ?? 'good'}`} role="status">
      <span className="ws-face" aria-hidden="true">
        🧑‍🔧
      </span>
      <div>
        <b>{f ? `${MARK[f.level]} ${f.title}` : '✅ נראה טוב!'}</b>
        <p>{f ? f.text : 'לא מצאתי שום דבר לתקן.'}</p>
        <div className="ws-row">
          {f?.fix && (
            <button className="btn primary" onClick={() => applyFix(f)}>
              🔧 {f.fix.label}
            </button>
          )}
          <button className="btn" onClick={() => useBench.getState().go('check')}>
            {waiting ? 'טייס הניסוי בדרך…' : check.findings.length > 1 ? `כל הבדיקה (${check.findings.length})` : 'לבדיקה'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---- where one begins --------------------------------------------------------------------------------------

const GROUPS: Array<[CraftBase, string]> = [
  ['car', '🚗 על ארבעה גלגלים, ויותר, ופחות'],
  ['moto', '🏍️ על שני גלגלים'],
  ['plane', '✈️ עם כנפיים'],
  ['heli', '🚁 עם רוטורים'],
  ['boat', '🚤 על המים'],
  ['other', '💡 המצאות'],
];

function StartPanel({ d }: { d: CraftDesign }) {
  const mine = useGarage((s) => s.designs);
  const [from, setFrom] = useState<string | null>(null);
  const begin = (next: CraftDesign, fresh: boolean) => useBench.getState().begin(next, fresh);
  return (
    <>
      <div className="ws-row">
        <button
          className="btn primary big"
          onClick={() => {
            begin(surprise(), true);
            setFrom(null);
          }}
        >
          🎲 הפתיעו אותי
        </button>
      </div>
      {mine.length > 0 && (
        <Section title={`הכלים שלי (${mine.length})`}>
          <div className="ws-cards">
            {mine.map((x) => (
              <button key={x.id} className={x.id === d.id ? 'on' : ''} onClick={() => begin(x, false)}>
                <CraftThumb id={x.id} rev={x.at} />
                <b>{x.name || 'בלי שם'}</b>
              </button>
            ))}
          </div>
        </Section>
      )}
      {GROUPS.map(([base, label]) => (
        <Section key={base} title={label}>
          <div className="ws-cards">
            {PRESETS.filter((p) => p.base === base).map((p) => (
              <button
                key={p.id}
                className={from === p.id ? 'on' : ''}
                title={p.note}
                onClick={() => {
                  begin(p.make(), true);
                  setFrom(p.id);
                }}
              >
                <CraftThumb id={`preset-${p.id}`} />
                <b>{p.label}</b>
                <small>{p.note}</small>
              </button>
            ))}
          </div>
        </Section>
      ))}
    </>
  );
}

// ---- the check, and out to the road -----------------------------------------------------------------------

const GROUP_LABEL: Record<MassGroup, [string, string]> = {
  body: ['גוף', '#e2703a'],
  cabin: ['תא ומושבים', '#f0b53a'],
  people: ['נהג', '#2a8f8a'],
  wheels: ['גלגלים', '#4a5058'],
  engine: ['מנוע', '#c0392b'],
  fuel: ['דלק וסוללה', '#7a5cc4'],
  wings: ['כנפיים', '#3b8fd4'],
  extra: ['חלקים', '#8a9a4a'],
};

function FlightPicture({ f }: { f: Flight }) {
  const { path } = f.report;
  const far = Math.max(60, path[path.length - 1][0], ...path.map((p) => p[0]));
  const high = Math.max(12, ...path.map((p) => p[1])) * 1.25;
  const X = (x: number) => 312 - (x / far) * 296;
  const Y = (y: number) => 82 - (y / high) * 70;
  const [x, y] = path[path.length - 1];
  return (
    <svg className="ws-flight" viewBox="0 0 320 96" role="img" aria-label="המסלול של טיסת הניסוי">
      <rect x="0" y="83" width="320" height="13" className="gr" />
      <polyline points={path.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')} />
      <circle cx={X(x)} cy={Y(y)} r="5" />
      <text x="312" y="93">
        התחלה
      </text>
      <text x="14" y="93" textAnchor="start" direction="ltr">
        {Math.round(far)} m
      </text>
      <text x={X(x)} y={Math.max(12, Y(y) - 9)} textAnchor="middle" direction="ltr">
        {Math.round(y)} m
      </text>
    </svg>
  );
}

const STYLES = [
  { id: 'auto', label: 'לבד', icon: '✨', note: 'המשחק בוחר לפי הבנייה' },
  { id: 'drive', label: 'נוהגים', icon: '🚗', note: 'גז, בלם והגה' },
  { id: 'fly', label: 'טסים', icon: '✈️', note: 'מנוע 1–5, אף למעלה ולמטה, הטיה' },
  { id: 'hover', label: 'מרחפים', icon: '🚁', note: 'כמו מסוק' },
] as const;

function CheckPanel({ d, a, check, flight, onTry }: { d: CraftDesign; a: Analysis; check: Check; flight: Flight | null; onTry: () => void }) {
  const adv = useBench((s) => s.adv);
  const kept = useGarage((s) => s.designs.some((x) => x.id === d.id));
  const [sure, setSure] = useState(false);
  const fixes = check.findings.filter((f) => f.fix && f.level === 'bad').length;
  const pilot = needsPilot(a);
  const total = Object.values(a.model.groups).reduce((s, v) => s + v, 0);
  return (
    <>
      <div className={`ws-verdict ${check.verdict}`}>
        <b>{check.verdict === 'ready' ? '🎉 מוכן לדרך!' : check.verdict === 'maybe' ? '🙂 יעבוד, עם הערות' : '🛠️ עוד לא יעבוד'}</b>
        <span>{check.verdict === 'no' ? 'אפשר לתקן בלחיצה, או לנסות בכל זאת ולראות מה קורה.' : 'אפשר לצאת לנסות.'}</span>
      </div>
      <button className="btn primary big go" onClick={onTry}>
        {a.kind === 'plane' ? '🛫 לטיסה!' : a.kind === 'boat' ? '🌊 למים!' : a.kind === 'hover' || a.kind === 'airship' ? '🚁 לאוויר!' : '🚦 יוצאים לנסיעה!'}
      </button>
      {pilot && (
        <Section title="טיסת ניסוי" extra={flight && !flight.done ? <small> {Math.round(flight.progress * 100)}%</small> : null}>
          {flight ? <FlightPicture f={flight} /> : <p className="ws-note">טייס הניסוי חוגר חגורה…</p>}
        </Section>
      )}
      <Section title="מה המכונאי אומר">
        {fixes > 1 && (
          <button className="btn" onClick={() => useBench.getState().edit((x) => void repair(x))}>
            🧰 תקנו לי הכול
          </button>
        )}
        <ul className="ws-findings">
          {check.findings.map((f) => (
            <li key={f.id} className={f.level}>
              <b>
                {MARK[f.level]} {f.title}
              </b>
              <p>{f.text}</p>
              {f.fix && (
                <button className="btn" onClick={() => applyFix(f)}>
                  🔧 {f.fix.label}
                </button>
              )}
            </li>
          ))}
          {!check.findings.length && <li className="good">✅ לא מצאתי שום דבר לתקן.</li>}
        </ul>
      </Section>
      <Section title={`ממה מורכב המשקל: ${num(a.mass)} ק״ג`}>
        <div className="ws-mass">
          {(Object.keys(GROUP_LABEL) as MassGroup[]).map((g) => {
            const v = a.model.groups[g];
            return v > total * 0.004 ? <i key={g} style={{ flexGrow: v, background: GROUP_LABEL[g][1] }} title={`${GROUP_LABEL[g][0]}: ${num(v)} ק״ג`} /> : null;
          })}
        </div>
        <ul className="ws-legend">
          {(Object.keys(GROUP_LABEL) as MassGroup[]).map((g) => {
            const v = a.model.groups[g];
            return v > total * 0.004 ? (
              <li key={g}>
                <i style={{ background: GROUP_LABEL[g][1] }} /> {GROUP_LABEL[g][0]} <b>{num(v)}</b>
              </li>
            ) : null;
          })}
        </ul>
      </Section>
      {adv && (
        <Section title="איך נוהגים בו">
          <Tiles items={STYLES} value={d.pilot} onPick={(p: PilotStyle) => useBench.getState().edit((x) => (x.pilot = p))} />
        </Section>
      )}
      <Section title="עוד">
        <div className="ws-row wrap">
          <button className="btn" onClick={() => saveFile(packCraft(d), 'כלי-רכב-במתנה.dreamhouse.json')} title="קובץ לחבר. הוא פותח אותו ב״פתיחת קובץ״">
            🎁 לתת לחבר
          </button>
          <button
            className="btn"
            onClick={() => {
              const s = useBench.getState();
              s.save();
              s.begin({ ...d, id: newCraftId(), name: `${d.name || 'הכלי שלי'} 2`.slice(0, MAX.name) }, true);
              s.edit(() => {});
              s.go('body');
            }}
          >
            🧬 לשכפל
          </button>
          {kept && (
            <button
              className="btn danger"
              onClick={() => {
                if (!sure) return setSure(true);
                useGarage.getState().remove(d.id);
                useBench.getState().begin(presetById('family')!.make(), true);
                useBench.getState().go('start');
              }}
              onBlur={() => setSure(false)}
            >
              🗑️ {sure ? 'בטוח? למחוק' : 'למחוק'}
            </button>
          )}
        </div>
      </Section>
    </>
  );
}

// ---- all of it --------------------------------------------------------------------------------------------

export default function Workshop() {
  const d = useBench((s) => s.d);
  const target = useWorkshop((s) => s.target);
  const began = useRef(false);
  if (!began.current) {
    began.current = true;
    const s = useBench.getState();
    const want = target && target !== s.d?.id ? designById(target) : undefined;
    // (what is on the bench since last time stays there, unless another one was asked for)
    if (want) {
      s.begin(want, false);
      s.go('check');
    } else if (!s.d) s.begin(presetById('family')!.make(), true);
    else if (!target) s.go('start');
  }
  const design = d ?? useBench.getState().d;
  return design ? <Bench d={design} /> : null;
}

function Bench({ d }: { d: CraftDesign }) {
  const step = useBench((s) => s.step);
  const adv = useBench((s) => s.adv);
  const past = useBench((s) => s.past);
  const future = useBench((s) => s.future.length);
  const unsaved = useBench((s) => s.unsaved);
  const gameOn = useMiniGame((s) => !!s.active);
  const a = useMemo(() => analysisOf(d), [d]);
  const before = past.length ? analysisOf(past[past.length - 1]) : null;
  const flight = useFlight(a);
  const check = useMemo(() => withFlight(a, flight?.done ? flight.report : null), [a, flight]);
  const panel = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    panel.current?.scrollTo({ top: 0 });
  }, [step]);

  const leave = () => {
    const s = useBench.getState();
    if (s.touched) s.save();
    useWorkshop.getState().close();
  };

  const go = async () => {
    const s = useBench.getState();
    if (!s.save() || !s.d) return;
    const { id } = s.d;
    setBusy(true);
    try {
      await craftReady();
    } catch {
      setBusy(false);
      return;
    }
    useWorkshop.getState().tried(id);
    useVehicles.getState().test(id);
    // (from the map or the plan: the tour begins with it)
    if (useStore.getState().mode !== 'walk') useStore.getState().setMode('walk');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.matches?.('input:not([type=range]), textarea');
      const ctrl = e.ctrlKey || e.metaKey;
      const s = useBench.getState();
      if (e.code === 'Escape') {
        e.preventDefault();
        if (typing) (e.target as HTMLElement).blur();
        else if (s.sel) s.select(null);
        else leave();
      } else if (ctrl && e.code === 'KeyZ' && !typing) {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
      } else if (ctrl && e.code === 'KeyY' && !typing) {
        e.preventDefault();
        s.redo();
      }
      // (nothing of it is for the editor or the game behind)
      e.stopPropagation();
    };
    const el = root.current;
    // on the window as well: the focus may be on nothing
    const onWindow = (e: KeyboardEvent) => {
      if (!el?.contains(e.target as Node)) onKey(e);
    };
    el?.addEventListener('keydown', onKey);
    window.addEventListener('keydown', onWindow, true);
    return () => {
      el?.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onWindow, true);
    };
  }, []);
  const root = useRef<HTMLDivElement>(null);

  const i = STEPS.findIndex((s) => s.id === step);
  const bench = useBench.getState();
  return (
    <div ref={root} className="ws modal-backdrop" role="dialog" aria-label="סדנת כלי הרכב">
      <header className="ws-head">
        <h2>
          🛠️ <span>סדנת כלי הרכב</span>
        </h2>
        <input className="ws-name" value={d.name} maxLength={MAX.name} placeholder="איך קוראים לו?" aria-label="שם הכלי" onChange={(e) => bench.edit((x) => (x.name = e.target.value), 'name')} onBlur={() => bench.endGesture()} />
        <div className="ws-tools">
          <button className="icon-btn" disabled={!past.length} onClick={bench.undo} title="ביטול (Ctrl+Z)" aria-label="ביטול">
            ↩️
          </button>
          <button className="icon-btn" disabled={!future} onClick={bench.redo} title="שוב (Ctrl+Y)" aria-label="ביצוע שוב">
            ↪️
          </button>
          <button className={`chip ${adv ? 'on' : ''}`} aria-pressed={adv} onClick={() => bench.setAdv(!adv)} title="עוד כפתורים למי שרוצה לדייק">
            🎓 <span className="ws-wide">מהנדסים</span>
          </button>
          <button className="icon-btn" onClick={leave} aria-label="סגירה" title="סגירה (הכול נשמר)">
            ✖️
          </button>
        </div>
      </header>
      <nav className="ws-steps" aria-label="שלבי הבנייה">
        {STEPS.map((s, n) => (
          <button key={s.id} className={s.id === step ? 'on' : n < i ? 'done' : ''} aria-current={s.id === step ? 'step' : undefined} onClick={() => bench.go(s.id)}>
            <span aria-hidden="true">{s.icon}</span> {s.label}
            {s.id === 'check' && <i className={`ws-light ${check.verdict}`} />}
          </button>
        ))}
      </nav>
      <div className="ws-main">
        <div className="ws-panel">
          <div ref={panel} className="ws-scroll">
            {step === 'start' && <StartPanel d={d} />}
            {step === 'body' && <BodyPanel d={d} />}
            {step === 'wheels' && <WheelsPanel d={d} a={a} />}
            {step === 'engine' && <EnginePanel d={d} a={a} />}
            {step === 'wings' && <WingsPanel d={d} />}
            {step === 'paint' && <PaintPanel d={d} />}
            {step === 'check' && <CheckPanel d={d} a={a} check={check} flight={flight} onTry={() => void go()} />}
          </div>
          <footer className="ws-foot">
            {unsaved && <span className="ws-full">המוסך מלא: מוחקים כלי ישן כדי לשמור.</span>}
            {i > 0 && (
              <button className="btn" onClick={() => bench.go(STEPS[i - 1].id)}>
                הקודם
              </button>
            )}
            {i < STEPS.length - 1 ? (
              <button className="btn primary" onClick={() => bench.go(STEPS[i + 1].id)}>
                הבא: {STEPS[i + 1].icon} {STEPS[i + 1].label}
              </button>
            ) : (
              <button className="btn primary" disabled={busy || gameOn} title={gameOn ? 'קודם מסיימים את המשחק' : undefined} onClick={() => void go()}>
                {busy ? 'מתניעים…' : '🚦 לנסות בעולם'}
              </button>
            )}
          </footer>
        </div>
        <div className="ws-view">
          <StageView d={d} a={a} />
          {step !== 'check' && step !== 'start' && step !== 'paint' && <Mechanic check={check} waiting={needsPilot(a) && !flight?.done} />}
          <Gauges a={a} before={before} />
        </div>
      </div>
    </div>
  );
}
