import { useEffect, useMemo, useRef, useState } from 'react';
import type { Analysis } from '../../craft/analyse';
import type { CraftDesign } from '../../craft/design';
import { outerSize } from '../../craft/edit';
import { useBench, type StepId, type ViewId } from './bench';
import { handlesOf, partSpots, type Handle } from './handles';
import { Stage, type Point } from './Stage';

const VIEWS: Array<[ViewId, string, string]> = [
  ['free', '🔄', 'חופשי'],
  ['side', '⬅️', 'צד'],
  ['top', '⬇️', 'למעלה'],
  ['front', '👀', 'מלפנים'],
];

/** The picture of the vehicle with the dots one drags on it. */
export function StageView({ d, a }: { d: CraftDesign; a: Analysis }) {
  const host = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [noGl, setNoGl] = useState(false);
  const [marks, setMarks] = useState(true);
  const step = useBench((s) => s.step);
  const view = useBench((s) => s.view);
  const sel = useBench((s) => s.sel);
  const gesture = useBench((s) => s.gesture);

  useEffect(() => {
    let st: Stage;
    try {
      st = new Stage(host.current!);
    } catch (error) {
      console.error(error);
      setNoGl(true);
      return;
    }
    st.onTurn = () => useBench.getState().setView('free');
    setStage(st);
    (window as unknown as { __stage?: Stage }).__stage = st;
    return () => st.dispose();
  }, []);

  useEffect(() => stage?.show(d, !gesture), [stage, d, gesture]);
  const lastView = useRef<ViewId | null>(null);
  const turned = useRef(false);
  useEffect(() => {
    // (turned by hand: the picture stays as it is)
    if (stage && !(view === 'free' && lastView.current && turned.current)) stage.look(view);
    turned.current = false;
    lastView.current = view;
  }, [stage, view]);

  const handles = useMemo(() => handlesOf(d, step, view, sel), [d, step, view, sel]);
  const balance = marks && step !== 'paint' && step !== 'start';
  const points = useMemo(() => {
    const out: Array<{ id: string; at: Point; icon: string; title: string }> = [];
    if (!balance) return out;
    out.push({ id: 'cg', at: [0, a.model.cg.y, a.model.cg.z], icon: '⚖️', title: 'נקודת האיזון: כאן מרוכז כל המשקל' });
    const s = a.stability;
    if (s && a.model.wing.area > 0.3 && a.model.style === 'fly') out.push({ id: 'cl', at: [0, a.model.cg.y, s.neutral], icon: '⬆️', title: 'נקודת העילוי: צריכה להיות קצת מאחורי נקודת האיזון' });
    return out;
  }, [a, balance]);

  // the dots follow the picture
  useEffect(() => {
    if (!stage) return;
    const all = [...handles, ...points];
    stage.onFrame = () => {
      const box = layer.current;
      if (!box) return;
      for (const h of all) {
        const el = box.querySelector<HTMLElement>(`[data-h="${h.id}"]`);
        if (!el) continue;
        const p = stage.project(h.at);
        el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
        el.style.visibility = p.behind ? 'hidden' : 'visible';
      }
    };
    stage.onFrame();
  }, [stage, handles, points]);

  // ---- turning, zooming, tapping
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const tap = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const spread = () => {
    const [p, q] = [...fingers.current.values()];
    return Math.hypot(p.x - q.x, p.y - q.y);
  };
  const onTap = (x: number, y: number) => {
    if (!stage || !host.current) return;
    const bench = useBench.getState();
    const s = d.stickers.find((q) => q.id === sel);
    if (step === 'paint' && s) {
      const at = stage.skinAt(x, y);
      if (at) bench.edit((q) => Object.assign(q.stickers.find((o) => o.id === s.id)!, at));
      return;
    }
    if (step === 'paint' || step === 'start') return;
    const b = host.current.getBoundingClientRect();
    let best: { id: string; step: StepId } | null = null;
    let near = 46;
    for (const q of partSpots(d)) {
      const p = stage.project(q.at);
      const r = Math.hypot(p.x - (x - b.left), p.y - (y - b.top));
      if (r < near) {
        near = r;
        best = q;
      }
    }
    if (best && best.step !== step) bench.go(best.step);
    bench.select(best?.id ?? null);
  };

  // ---- the dots. They are wide for fingers and may lie on one another: the nearest one is meant.
  const held = useRef<{ x: number; y: number; h: Handle; moved: boolean; pointer: number } | null>(null);
  const grab = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!stage || held.current || !host.current) return;
    e.stopPropagation();
    const b = host.current.getBoundingClientRect();
    let h: Handle | null = null;
    let near = 40;
    for (const q of handles) {
      const p = stage.project(q.at);
      const r = Math.hypot(p.x - (e.clientX - b.left), p.y - (e.clientY - b.top)) - (q.look === 'size' ? 4 : 0);
      if (!p.behind && r < near) {
        near = r;
        h = q;
      }
    }
    if (!h) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    held.current = { x: e.clientX, y: e.clientY, h, moved: false, pointer: e.pointerId };
    if (h.part) useBench.getState().select(h.part);
  };
  const pull = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = held.current;
    if (!s || !stage || e.pointerId !== s.pointer) return;
    if (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 4) return;
    s.moved = true;
    const { edit } = useBench.getState();
    if (s.h.axes === 'skin') {
      const at = stage.skinAt(e.clientX, e.clientY);
      if (at) edit((x) => Object.assign(x.stickers.find((q) => q.id === s.h.id)!, at), `h:${s.h.id}`);
      return;
    }
    const by = stage.drag(s.h.at, s.h.axes, s, { x: e.clientX, y: e.clientY });
    const p: Point = [s.h.at[0] + by[0], s.h.at[1] + by[1], s.h.at[2] + by[2]];
    edit((x) => s.h.drag(x, p), `h:${s.h.id}`);
  };
  const letGo = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== held.current?.pointer) return;
    held.current = null;
    useBench.getState().endGesture();
  };

  if (noGl)
    return (
      <div className="ws-stage">
        <p className="ws-nogl">הדפדפן לא מצליח להציג תלת־ממד כרגע. נסו לסגור חלונות אחרים ולפתוח שוב.</p>
      </div>
    );
  const size = outerSize(d);
  return (
    <div className="ws-stage">
      <div
        ref={host}
        className="ws-canvas"
        role="img"
        aria-label="הכלי שלכם בתלת־ממד: גוררים כדי לסובב"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          tap.current = fingers.current.size === 1 ? { x: e.clientX, y: e.clientY, moved: false } : null;
        }}
        onPointerMove={(e) => {
          const f = fingers.current.get(e.pointerId);
          if (!f || !stage) return;
          if (fingers.current.size === 2) {
            const was = spread();
            f.x = e.clientX;
            f.y = e.clientY;
            stage.zoomBy(spread() / Math.max(20, was));
            return;
          }
          const t = tap.current;
          if (t && !t.moved && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 6) return;
          if (t) t.moved = true;
          if (view !== 'free') turned.current = true;
          stage.turn(e.clientX - f.x, e.clientY - f.y);
          f.x = e.clientX;
          f.y = e.clientY;
        }}
        onPointerUp={(e) => {
          fingers.current.delete(e.pointerId);
          if (tap.current && !tap.current.moved) onTap(e.clientX, e.clientY);
          tap.current = null;
        }}
        onPointerCancel={(e) => {
          fingers.current.delete(e.pointerId);
          tap.current = null;
        }}
        onWheel={(e) => stage?.zoomBy(Math.exp(-e.deltaY * 0.0012))}
      />
      <div ref={layer} className="ws-dots" onPointerDown={grab} onPointerMove={pull} onPointerUp={letGo} onPointerCancel={letGo}>
        {points.map((p) => (
          <span key={p.id} data-h={p.id} className={`ws-mark ${p.id}`} title={p.title}>
            <i>{p.icon}</i>
          </span>
        ))}
        {handles.map((h) => (
          <Dot key={h.id} h={h} on={!!h.part && h.part === sel} />
        ))}
      </div>
      <div className="ws-views" role="group" aria-label="מאיפה מסתכלים">
        {VIEWS.map(([id, icon, label]) => (
          <button key={id} className={view === id ? 'on' : ''} aria-pressed={view === id} aria-label={label} title={label} onClick={() => (view === id ? stage?.look(id) : useBench.getState().setView(id))}>
            <span aria-hidden="true">{icon}</span> <span className="ws-label">{label}</span>
          </button>
        ))}
        <button className={marks ? 'on' : ''} aria-pressed={marks} title="נקודת האיזון ונקודת העילוי" onClick={() => setMarks(!marks)}>
          ⚖️
        </button>
      </div>
      <div className="ws-size" aria-label="מידות">
        {size.l.toFixed(1)} × {size.w.toFixed(1)} × {size.h.toFixed(1)} מ׳
      </div>
    </div>
  );
}

function Dot({ h, on }: { h: Handle; on: boolean }) {
  return (
    <button
      data-h={h.id}
      className={`ws-dot ${h.look} ${on ? 'on' : ''} ${h.icon ? '' : 'bare'}`}
      title={h.title}
      aria-label={h.title}
      onKeyDown={(e) => {
        // (without a mouse: Enter chooses it, the arrows nudge it)
        if ((e.key === 'Enter' || e.key === ' ') && h.part) useBench.getState().select(h.part);
        const k = { ArrowUp: ['y', 1], ArrowDown: ['y', -1], ArrowLeft: ['z', 1], ArrowRight: ['z', -1] }[e.key] as ['y' | 'z', number] | undefined;
        if (!k || h.axes === 'skin') return;
        e.preventDefault();
        const i = h.axes.includes(k[0]) ? { y: 1, z: 2 }[k[0]] : h.axes.includes('x') ? 0 : -1;
        if (i < 0) return;
        const p = [...h.at] as [number, number, number];
        p[i] += k[1] * 0.05;
        useBench.getState().edit((x) => h.drag(x, p));
      }}
    >
      <i>{h.icon}</i>
    </button>
  );
}
