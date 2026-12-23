import { useEffect, useRef, useState } from 'react';
import { getFurniture } from '../catalog';
import { against, challengeLink, cleanName, DRIVE_CARS, NAME_MAX } from '../game/minigames/driving/challenge';
import { FAULT_TEXT, LICENCE, ranks, TOPIC_NAME, type DriveScore } from '../game/minigames/driving/score';
import { useDrivingGame, type DrivingLive, type RouteMap } from '../game/minigames/driving/store';
import type { RouteSize, StepIcon } from '../game/minigames/driving/route';
import './driving.css';

/** The screens of the driving contest (game/minigames/driving): loaded when somebody plays it. */

const MEDAL = { gold: '🥇', silver: '🥈', bronze: '🥉' } as const;
const SIZES: Array<{ id: RouteSize; name: string }> = [
  { id: 'short', name: 'קצר' },
  { id: 'medium', name: 'בינוני' },
  { id: 'long', name: 'ארוך' },
];
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** the button the Enter key presses; a panel higher than the screen still opens at its top */
const first = (b: HTMLButtonElement | null) => b?.focus({ preventScroll: true });

/** a panel over the game; unlike the app's dialogs a click beside it does not close it */
function Panel({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`modal-backdrop dv-over ${className}`}>
      <div className="modal dv-panel" role="dialog">
        {children}
      </div>
    </div>
  );
}

function MapView({ map }: { map: RouteMap }) {
  const w = map.box[2];
  return (
    <svg className="dv-map" viewBox={map.box.join(' ')} role="img" aria-label="מפת המסלול">
      {map.roads.map((r, i) => (
        <path key={i} d={r.d} stroke="#c6ccd3" strokeWidth={Math.max(r.w, w / 110)} fill="none" strokeLinecap="round" />
      ))}
      <path d={map.route} stroke="#ffffff" strokeWidth={w / 52} fill="none" strokeLinejoin="round" strokeLinecap="round" />
      <path d={map.route} stroke="#1f8fe0" strokeWidth={w / 85} fill="none" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={map.start.x} cy={map.start.y} r={w / 48} fill="#1c9a54" stroke="#fff" strokeWidth={w / 160} />
      <g transform={`translate(${map.end.x} ${map.end.y})`}>
        <circle r={w / 48} fill="#fff" stroke="#1b1e24" strokeWidth={w / 160} />
        <text fontSize={w / 34} textAnchor="middle" dominantBaseline="central">
          🏁
        </text>
      </g>
    </svg>
  );
}

function Setup() {
  const { setup, route, actions, challenge, mismatch, licence } = useDrivingGame();
  const [count, setCount] = useState(setup.players.length);
  const names = useRef(setup.players);
  if (!actions) return null;
  const setPlayers = (list: string[]) => {
    names.current = list;
    actions.change({ players: list });
  };
  const resize = (n: number) => {
    setCount(n);
    setPlayers(Array.from({ length: n }, (_, i) => names.current[i] ?? ''));
  };
  const fixed = !!challenge && !mismatch;
  return (
    <Panel className="dv-setup">
      <header>
        <h2>🚦 אלופי הכביש</h2>
        <span className="dv-licence" title={LICENCE[licence].need}>
          {LICENCE[licence].icon} {LICENCE[licence].name}
        </span>
        <button className="icon-btn" onClick={actions.quit} aria-label="יציאה">
          ✕
        </button>
      </header>
      {challenge && (
        <p className={`dv-invite ${mismatch ? 'warn' : ''}`}>
          {mismatch ? (
            <>
              🎯 הגיעה הזמנה לתחרות מאת {challenge.name}, אבל המסלול שלה עובר ברחובות של שכונה אחרת, או שהרחובות השתנו מאז. אפשר לנסוע כאן מסלול משלכם, או לפתוח ב״הפרויקטים שלי״ את ״שכונה לדוגמה״ וללחוץ שוב על הקישור.
            </>
          ) : (
            <>
              🎯 הציון של {challenge.name} במסלול הזה: {challenge.score}. תצליחו יותר?
            </>
          )}
        </p>
      )}
      {route && <MapView map={route.map} />}
      {route && (
        <p className="dv-facts">
          📏 {Math.round(route.len / 10) * 10} מ׳ · ⏱ בערך {route.minutes} דק׳
          {route.count.stops > 0 && <> · 🛑 {route.count.stops}</>}
          {route.count.signals > 0 && <> · 🚦 {route.count.signals}</>}
          {route.count.rings > 0 && <> · 🔄 {route.count.rings}</>}
          {route.best && (
            <strong>
              {' '}
              · 🏆 השיא: {route.best.score} {route.best.name && `(${route.best.name})`}
            </strong>
          )}
        </p>
      )}
      {!fixed && (
        <div className="dv-row">
          {SIZES.map((x) => (
            <button key={x.id} className={`chip ${setup.size === x.id ? 'on' : ''}`} onClick={() => actions.change({ size: x.id })}>
              {x.name}
            </button>
          ))}
          <button className="chip" onClick={() => actions.change({ seed: 2 + Math.floor(Math.random() * 1.6e6) })}>
            🎲 מסלול אחר
          </button>
        </div>
      )}
      {!fixed && (
        <div className="dv-row">
          <label htmlFor="dv-car">🚗 הרכב של כולם</label>
          <select id="dv-car" value={setup.car} onChange={(e) => actions.change({ car: e.target.value })}>
            {DRIVE_CARS.map((id) => {
              const def = getFurniture(id);
              return def?.vehicle ? (
                <option key={id} value={id}>
                  {def.name}
                </option>
              ) : null;
            })}
          </select>
        </div>
      )}
      <div className="dv-row">
        <span>👥 כמה שחקנים?</span>
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <button key={n} className={`chip ${count === n ? 'on' : ''}`} onClick={() => resize(n)}>
            {n}
          </button>
        ))}
      </div>
      <div className="dv-names">
        {setup.players.map((p, i) => (
          <input
            key={i}
            value={p}
            maxLength={NAME_MAX}
            placeholder={count > 1 ? `כינוי של שחקן ${i + 1}` : 'כינוי (לא חובה)'}
            aria-label={`כינוי של שחקן ${i + 1}`}
            onChange={(e) => setPlayers(names.current.map((x, k) => (k === i ? e.target.value : x)))}
            onBlur={() => setPlayers(names.current.map((x) => cleanName(x)))}
          />
        ))}
      </div>
      <label className="dv-check">
        <input type="checkbox" checked={setup.coach} onChange={(e) => actions.change({ coach: e.target.checked })} />
        להזכיר לפני תמרורים, רמזורים ואיתות
      </label>
      <button className="btn primary dv-go" onClick={actions.begin}>
        ▶ יוצאים לדרך
      </button>
    </Panel>
  );
}

function TurnCard() {
  const { turns, turn, actions } = useDrivingGame();
  const driven = turns.filter((t) => t.result);
  if (!actions) return null;
  return (
    <Panel>
      <div className="dv-big">🚗</div>
      <h2 className="dv-center">התור של {turns[turn]?.name}</h2>
      <p className="dv-center note">אותו מסלול, אותו רכב ואותם רמזורים לכולם</p>
      {driven.length > 0 && <Table />}
      <button className="btn primary dv-go" ref={first} onClick={actions.next}>
        ▶ מוכנים!
      </button>
    </Panel>
  );
}

function Table() {
  const turns = useDrivingGame((s) => s.turns);
  const driven = turns.filter((t): t is { name: string; result: DriveScore } => !!t.result);
  const place = ranks(driven.map((t) => t.result));
  const list = driven.map((t, i) => ({ ...t, place: place[i] })).sort((a, b) => a.place - b.place);
  return (
    <table className="dv-table">
      <thead>
        <tr>
          <th />
          <th>שם</th>
          <th>ציון</th>
          <th title="נהיגה יפה">⭐</th>
          <th>זמן</th>
        </tr>
      </thead>
      <tbody>
        {list.map((t, i) => (
          <tr key={i}>
            <td>{['', '🥇', '🥈', '🥉'][t.place] ?? t.place}</td>
            <td>{t.name}</td>
            <td>
              <strong>{t.result.score}</strong>
            </td>
            <td>{t.result.praise}</td>
            <td>{mmss(t.result.time)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Topics({ r }: { r: DriveScore }) {
  return (
    <ul className="dv-topics">
      {r.topics.map((t) => {
        const n = TOPIC_NAME[t.topic];
        return (
          <li key={t.topic} className={t.faults ? 'bad' : 'good'}>
            <span className="dv-topic-icon">{n.icon}</span>
            <span>{n.name}</span>
            <strong>{t.faults ? `−${t.points}` : '✓'}</strong>
            <small>{t.faults === 0 ? 'בלי טעויות' : t.faults === 1 ? 'טעות אחת' : `${t.faults} טעויות`}</small>
          </li>
        );
      })}
    </ul>
  );
}

function Result() {
  const { turns, turn, news, actions, challenge, code } = useDrivingGame();
  const t = turns[turn];
  const [copied, setCopied] = useState(false);
  if (!t?.result || !actions) return null;
  const r = t.result;
  const many = turns.length > 1;
  const last = turn === turns.length - 1;
  const duel = challenge ? against(challenge, r) : null;
  const send = () => {
    if (!code) return;
    const link = challengeLink(code, window.location);
    void navigator.clipboard?.writeText(link).then(
      () => setCopied(true),
      () => window.prompt('העתיקו את הקישור:', link),
    );
  };
  return (
    <Panel className="dv-result">
      <div className="dv-head">
        <div className="dv-score">
          <strong>{r.score}</strong>
          <small>מתוך 100</small>
        </div>
        <div>
          <h2>
            {many ? `${t.name}: ` : ''}
            {r.medal ? `${MEDAL[r.medal]} ${r.score >= 97 ? 'נהיגה מושלמת!' : r.medal === 'gold' ? 'נהיגה מצוינת!' : r.medal === 'silver' ? 'נהיגה טובה מאוד!' : 'נהיגה טובה!'}` : 'סיימתם! בפעם הבאה יהיה טוב יותר'}
          </h2>
          <p className="dv-stars" aria-label={`${r.stars} כוכבים`}>
            {'★'.repeat(r.stars)}
            <span>{'★'.repeat(3 - r.stars)}</span>
          </p>
          <p className="note">
            ⏱ {mmss(r.time)} · ⭐ {r.praise} פעמים נהיגה יפה{r.back ? ` (+${r.back})` : ''}
            {r.late > 0 && ` · 🐢 לאט מאוד −${r.late}`}
            {r.skipped > 0 && ` · ✂️ חלק מהמסלול לא נסע −${r.skipped}`}
          </p>
        </div>
      </div>
      {news?.licence != null && (
        <p className="dv-news">
          {LICENCE[news.licence].icon} דרגה חדשה ברישיון: {LICENCE[news.licence].name}!
        </p>
      )}
      {news?.best && <p className="dv-news">🏆 {news.before ? `שיא חדש במסלול הזה! (לפני כן: ${news.before.score})` : 'השיא הראשון במסלול הזה!'}</p>}
      {duel !== null && challenge && (
        <p className="dv-news">
          🎯 {duel > 0 ? `ניצחתם את ${challenge.name}! (${challenge.score})` : duel < 0 ? `${challenge.name} עדיין במקום הראשון עם ${challenge.score}. עוד ניסיון?` : `תיקו עם ${challenge.name}!`}
        </p>
      )}
      <Topics r={r} />
      {r.tips.length > 0 && (
        <div className="dv-tips">
          {r.tips.map((c) => (
            <p key={c}>💡 {FAULT_TEXT[c].tip}</p>
          ))}
        </div>
      )}
      <div className="row">
        {many ? (
          <button className="btn primary" ref={first} onClick={actions.next}>
            {last ? '🏆 לטבלת המנצחים' : `▶ הבאים בתור: ${turns[turn + 1].name}`}
          </button>
        ) : (
          <>
            <button className="btn primary" ref={first} onClick={actions.again}>
              🔁 עוד פעם
            </button>
            <button className="btn" onClick={actions.back}>
              🗺️ מסלול אחר
            </button>
          </>
        )}
        {code && (
          <button className="btn" onClick={send}>
            {copied ? '✓ הקישור הועתק' : '📨 להזמין לתחרות'}
          </button>
        )}
        <button className="btn" onClick={actions.quit}>
          לשכונה
        </button>
      </div>
      {copied && <p className="note">מי שיפתח את הקישור ינהג באותו מסלול וינסה לעבור את {r.score} הנקודות. בקישור יש רק הכינוי והתוצאה.</p>}
    </Panel>
  );
}

function Podium() {
  const { turns, actions } = useDrivingGame();
  const driven = turns.filter((t): t is { name: string; result: DriveScore } => !!t.result);
  const place = ranks(driven.map((t) => t.result));
  if (!actions || !driven.length) return null;
  const by = (p: number) => driven.filter((_, i) => place[i] === p);
  const winners = by(1);
  return (
    <Panel className="dv-podium">
      <h2 className="dv-center">
        🏆 {winners.length > 1 ? `תיקו! ${winners.map((w) => w.name).join(' ו')}` : `${winners[0].name} במקום הראשון!`}
      </h2>
      <div className="dv-steps">
        {[2, 1, 3].map((p) => (
          <div key={p} className={`dv-step p${p}`}>
            {by(p).map((t, i) => (
              <span key={i}>
                {t.name}
                <b>{t.result.score}</b>
              </span>
            ))}
            <i>{['', '🥇', '🥈', '🥉'][p]}</i>
          </div>
        ))}
      </div>
      <Table />
      <div className="row">
        <button className="btn primary" ref={first} onClick={actions.again}>
          🔁 סיבוב נוסף
        </button>
        <button className="btn" onClick={actions.back}>
          🗺️ מסלול אחר
        </button>
        <button className="btn" onClick={actions.quit}>
          לשכונה
        </button>
      </div>
    </Panel>
  );
}

function NoRoads() {
  const actions = useDrivingGame((s) => s.actions);
  return (
    <Panel>
      <div className="dv-big">🛣️</div>
      <h2 className="dv-center">עוד אין כאן מספיק רחובות</h2>
      <p className="dv-center">
        למסלול נהיגה צריך רחובות שמתחברים לסיבוב שלם, בלי שצריך להסתובב במבוי סתום. במפת השכונה בחרו ״כביש״, ציירו ריבוע של רחובות עם צומת או שניים, וחזרו לכאן.
      </p>
      <button className="btn primary dv-go" onClick={() => actions?.quit()}>
        הבנתי
      </button>
    </Panel>
  );
}

const ARROWS: Record<StepIcon, string> = {
  left: 'M34 50V30a8 8 0 0 0-8-8H14M22 12 11 22l11 10',
  right: 'M22 50V30a8 8 0 0 1 8-8h12M34 12l11 10-11 10',
  straight: 'M28 50V12M17 23 28 11l11 12',
  ring: 'M28 52V42M28 42a13 13 0 1 0-13-13M21 23l-7 7-6-8',
  exit: 'M22 50V34c0-9 8-10 14-16M27 13l11 4-3 11',
  merge: 'M28 50V12M17 23 28 11l11 12M44 50c0-10-7-13-14-18',
  finish: 'M16 50V10M16 12h26l-6 8 6 8H16',
};

function Guidance({ live }: { live: DrivingLive }) {
  const c = live.coach;
  const actions = useDrivingGame((s) => s.actions);
  if (live.lost === 'off')
    return (
      <div className="dv-guide lost">
        <div>
          <strong>יצאתם מהמסלול</strong>
        </div>
        <button
          className="btn"
          onClick={(e) => {
            e.currentTarget.blur();
            actions?.rescue();
          }}
        >
          ↩ חזרה לכביש (R)
        </button>
      </div>
    );
  return (
    <div className={`dv-guide ${live.lost ? 'lost' : ''}`}>
      <svg viewBox="0 0 56 56" aria-hidden="true">
        <path d={ARROWS[live.icon ?? 'straight']} fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        {live.icon === 'ring' && live.exit && (
          <text x="28" y="34" fontSize="14" fontWeight="800" textAnchor="middle" fill="currentColor">
            {live.exit}
          </text>
        )}
      </svg>
      <div>
        <strong>{live.meters > 0 ? `בעוד ${live.meters} מ׳` : 'עכשיו'}</strong>
        <span>{live.text}</span>
        {live.lost && <small>החיצים מחזירים אתכם למסלול</small>}
      </div>
      {live.signal > 0 && (
        <div className="dv-coach signal">
          {live.signal === 1 ? '◀' : '▶'} לאותת <kbd>{live.signal === 1 ? 'ת' : 'ץ'}</kbd>
        </div>
      )}
      {c && (
        <div className={`dv-coach ${c.kind}`}>
          {c.kind === 'stop' ? '🛑 עצירה מלאה' : c.kind === 'yield' ? '🔻 זכות קדימה' : c.kind === 'green' ? '🟢 ירוק' : c.kind === 'yellow' ? '🟡 להתכונן לעצור' : '🔴 לעצור לפני הקו'}
        </div>
      )}
    </div>
  );
}

export default function DrivingHud() {
  const stage = useDrivingGame((s) => s.stage);
  const live = useDrivingGame((s) => s.live);
  // (the dialogs swallow the keys of the walk mode; Esc leaves the contest)
  useEffect(() => {
    if (stage === 'off' || stage === 'drive') return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useDrivingGame.getState().actions?.quit();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [stage]);
  if (stage === 'setup') return <Setup />;
  if (stage === 'turn') return <TurnCard />;
  if (stage === 'result') return <Result key={useDrivingGame.getState().turn} />;
  if (stage === 'podium') return <Podium />;
  if (stage === 'no-roads') return <NoRoads />;
  return stage === 'drive' && live ? <Guidance live={live} /> : null;
}
