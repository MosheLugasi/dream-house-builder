import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { underlay } from '../editor2d/underlay';
import { pictureToPlan, planToPicture } from '../model/trace/toLevel';
import type { Vec2 } from '../model/types';
import { lineLength, useTrace } from '../store/trace';

/** The measuring line over the plan: two points to drag along a wall of known length. */
function MeasureLine() {
  const place = useTrace((s) => s.place);
  const line = useTrace((s) => s.line);
  const setLine = useTrace((s) => s.setLine);
  useTrace((s) => s.tick);
  const drag = useRef<'a' | 'b' | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const v = underlay.view();
  if (!place || !line || !v) return null;
  const screen = (p: Vec2): Vec2 => {
    const w = pictureToPlan(place, p.x, p.y);
    return { x: w.x * v.scale + v.x, y: w.y * v.scale + v.y };
  };
  const [a, b] = [screen(line.a), screen(line.b)];
  const move = (e: React.PointerEvent) => {
    if (!drag.current || !svg.current) return;
    const r = svg.current.getBoundingClientRect();
    setLine(drag.current, planToPicture(place, { x: (e.clientX - r.left - v.x) / v.scale, y: (e.clientY - r.top - v.y) / v.scale }));
  };
  const handle = (end: 'a' | 'b', p: Vec2) => (
    <g
      className="trace-handle"
      transform={`translate(${p.x} ${p.y})`}
      tabIndex={0}
      role="button"
      aria-label={end === 'a' ? 'קצה אחד של הקיר, מזיזים בחיצים' : 'הקצה השני של הקיר, מזיזים בחיצים'}
      onKeyDown={(e) => {
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        const step = (e.shiftKey ? 10 : 1) / v.scale / place.scale;
        setLine(end, { x: line[end].x + d[0] * step, y: line[end].y + d[1] * step });
      }}
      onPointerDown={(e) => {
        drag.current = end;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      <circle r="24" fill="rgba(226,112,58,0.16)" />
      <circle r="9" fill="#fff" stroke="#e2703a" strokeWidth="3.5" />
      <path d="M-4 0h8M0 -4v8" stroke="#e2703a" strokeWidth="1.6" />
    </g>
  );
  return (
    <svg ref={svg} className="trace-line">
      <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#fff" strokeWidth="7" strokeLinecap="round" />
      <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#e2703a" strokeWidth="3.5" strokeLinecap="round" />
      {handle('a', a)}
      {handle('b', b)}
    </svg>
  );
}

/** Drag the picture itself (only while "move" is on). */
function MoveLayer() {
  const last = useRef<{ x: number; y: number } | null>(null);
  return (
    <div
      className="trace-move"
      onPointerDown={(e) => {
        last.current = { x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const v = underlay.view();
        if (!last.current || !v) return;
        useTrace.getState().move((e.clientX - last.current.x) / v.scale, (e.clientY - last.current.y) / v.scale);
        last.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={() => (last.current = null)}
      onPointerCancel={() => (last.current = null)}
    />
  );
}

/** Tracing a real plan: first the scale, then finding the walls or drawing over the picture. */
export default function TracePanel() {
  const s = useTrace();
  const ref = useRef<HTMLElement>(null);
  const [text, setText] = useState('');
  const shown = s.open && !!s.place;
  useLayoutEffect(() => {
    const el = ref.current;
    const stage = el?.closest<HTMLElement>('.stage');
    if (!el || !stage) return;
    const ro = new ResizeObserver(() => stage.style.setProperty('--dock', `${el.offsetHeight + 18}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      stage.style.removeProperty('--dock');
    };
  }, [shown]);
  useEffect(() => setText(''), [s.step, shown]);
  if (!s.picture || !s.place) return null;
  if (!s.open) {
    return (
      <button className="chip trace-chip" onClick={() => s.setOpen(true)}>
        🖼️ התוכנית שלי
      </button>
    );
  }
  const guess = lineLength(s);
  const length = text === '' ? guess : parseFloat(text.replace(',', '.'));
  return (
    <>
      {s.step === 'scale' && <MeasureLine />}
      {s.step === 'draw' && s.moving && <MoveLayer />}
      <section ref={ref} className="furnish-panel trace-panel" aria-label="ציור לפי תוכנית">
        {s.step === 'scale' ? (
          <>
            <header>
              <h3>📐 כמה זה במציאות?</h3>
              <button className="icon-btn" aria-label="סגירה" onClick={() => s.setOpen(false)}>
                ✕
              </button>
            </header>
            <p className="trace-text">גררו את שתי הנקודות הכתומות לשני קצוות של קיר שאתם יודעים כמה הוא ארוך, וכתבו את האורך:</p>
            <form
              className="trace-row"
              onSubmit={(e) => {
                e.preventDefault();
                s.setLength(length);
              }}
            >
              <span className="field-input">
                <input type="text" inputMode="decimal" autoFocus value={text === '' ? guess.toFixed(2) : text} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} aria-label="אורך במטרים" />
                <em>מטר</em>
              </span>
              <button className="btn primary" type="submit" disabled={!(length > 0.2 && length < 200)}>
                ✓ זה האורך
              </button>
            </form>
          </>
        ) : (
          <>
            <header>
              <h3>🖼️ התוכנית שלי</h3>
              <button className="btn" onClick={s.drawOver}>
                ✏️ לצייר מעל
              </button>
              <button className="btn primary" disabled={s.busy} onClick={() => void s.detect()}>
                {s.busy ? 'מחפשים קירות…' : '✨ לזהות קירות לבד'}
              </button>
              <button className="icon-btn" aria-label="סגירה" onClick={() => s.setOpen(false)}>
                ✕
              </button>
            </header>
            {s.confirm && (
              <div className="trace-row trace-ask">
                <span>בקומה הזאת כבר יש בית. להחליף את הקירות והרהיטים שלה במה שבתמונה? (אפשר לבטל עם Ctrl+Z)</span>
                <button className="btn primary" onClick={() => void s.detect(true)}>
                  להחליף
                </button>
                <button className="btn" onClick={() => s.setOpen(true)}>
                  לא
                </button>
              </div>
            )}
            {s.message && <p className="trace-text">{s.message}</p>}
            <footer>
              <label className="trace-fade">
                חוזק התמונה
                <input type="range" min={0.1} max={1} step={0.05} value={s.place.opacity} onChange={(e) => s.setOpacity(Number(e.target.value))} />
              </label>
              <button className={`chip toggle ${s.moving ? 'on' : ''}`} aria-pressed={s.moving} onClick={() => s.setMoving(!s.moving)}>
                ✋ להזיז
              </button>
              <button className="chip" onClick={s.measure}>
                📐 קנה מידה
              </button>
              <button className="chip" onClick={s.remove}>
                🗑️ להסיר תמונה
              </button>
              <small>התמונה נשארת רק במחשב הזה</small>
            </footer>
          </>
        )}
      </section>
    </>
  );
}
