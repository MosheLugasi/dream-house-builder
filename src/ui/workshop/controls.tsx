import { useEffect, useId, useRef, type ReactNode } from 'react';
import { drawPattern, drawSticker } from '../../craft/build/livery';
import type { PatternId } from '../../craft/design';
import { useBench } from './bench';

/** The workshop's knobs. A drag of a slider is one undo step (`gesture`). */
export function Slide(p: { label: string; value: number; min: number; max: number; step?: number; text: string; onChange: (v: number) => void; /** a slider whose middle is a small number: 1 … 1000 */ log?: boolean; hint?: string }) {
  const id = useId();
  const to = (v: number) => (p.log ? Math.log(v / p.min) / Math.log(p.max / p.min) : v);
  const from = (v: number) => (p.log ? p.min * (p.max / p.min) ** v : v);
  const at = to(Math.max(p.min, Math.min(p.max, p.value)));
  const share = p.log ? at : (at - p.min) / (p.max - p.min);
  return (
    <div className="ws-slide">
      <label htmlFor={id}>
        {p.label} <b dir="auto">{p.text}</b>
      </label>
      <input
        id={id}
        type="range"
        min={p.log ? 0 : p.min}
        max={p.log ? 1 : p.max}
        step={p.log ? 0.005 : (p.step ?? 0.01)}
        value={at}
        // (the coloured part ends in the middle of the knob, 24 px wide)
        style={{ ['--at' as string]: `calc(12px + (100% - 24px) * ${share.toFixed(4)})` }}
        aria-valuetext={p.text}
        onChange={(e) => p.onChange(from(Number(e.target.value)))}
        onPointerUp={() => useBench.getState().endGesture()}
        onKeyUp={() => useBench.getState().endGesture()}
        onBlur={() => useBench.getState().endGesture()}
      />
      {p.hint && <small>{p.hint}</small>}
    </div>
  );
}

export interface Tile<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  note?: string;
}

export function Tiles<T extends string>({ items, value, onPick, small }: { items: ReadonlyArray<Tile<T>>; value: T | null; onPick: (id: T) => void; small?: boolean }) {
  const note = items.find((t) => t.id === value)?.note;
  return (
    <>
      <div className={`ws-tiles ${small ? 'small' : ''}`}>
        {items.map((t) => (
          <button key={t.id} className={t.id === value ? 'on' : ''} aria-pressed={t.id === value} title={t.note ?? t.label} onClick={() => onPick(t.id)}>
            {t.icon !== undefined && <span aria-hidden="true">{t.icon}</span>}
            {t.label}
          </button>
        ))}
      </div>
      {note && <p className="ws-note">{note}</p>}
    </>
  );
}

export function Switch({ label, on, onChange, hint }: { label: string; on: boolean; onChange: (on: boolean) => void; hint?: string }) {
  return (
    <label className="ws-switch" title={hint}>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden="true" />
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}

export function Count({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <div className="ws-count">
      <span>{label}</span>
      <button onClick={() => onChange(value - 1)} disabled={value <= min} aria-label={`${label}: פחות`}>
        −
      </button>
      <b>{value}</b>
      <button onClick={() => onChange(value + 1)} disabled={value >= max} aria-label={`${label}: יותר`}>
        +
      </button>
    </div>
  );
}

export const COLORS: ReadonlyArray<[string, string]> = [
  ['#d8343a', 'אדום'],
  ['#8d1f2d', 'בורדו'],
  ['#f07a1a', 'כתום'],
  ['#ffd21a', 'צהוב'],
  ['#c8f05a', 'ליים'],
  ['#3fae5a', 'ירוק'],
  ['#1f5b3a', 'ירוק כהה'],
  ['#1f9e9a', 'טורקיז'],
  ['#8fd3f4', 'תכלת'],
  ['#2f7fd1', 'כחול'],
  ['#1d2f6f', 'כחול כהה'],
  ['#8a4fd0', 'סגול'],
  ['#e85aa8', 'ורוד'],
  ['#f7b6cf', 'ורוד בהיר'],
  ['#8a5a34', 'חום'],
  ['#e6d3ac', 'שמנת'],
  ['#ffffff', 'לבן'],
  ['#c9ccd1', 'כסף'],
  ['#6b7078', 'אפור'],
  ['#24262b', 'שחור'],
];

export function Colors({ label, value, onChange }: { label: string; value: string; onChange: (c: string) => void }) {
  const own = !COLORS.some(([c]) => c === value.toLowerCase());
  return (
    <div className="ws-colors" role="group" aria-label={label}>
      {COLORS.map(([c, name]) => (
        <button key={c} style={{ background: c }} className={c === value.toLowerCase() ? 'on' : ''} title={name} aria-label={`${label}: ${name}`} aria-pressed={c === value.toLowerCase()} onClick={() => onChange(c)} />
      ))}
      <label className={`ws-anycolor ${own ? 'on' : ''}`} title="צבע אחר" style={own ? { background: value } : undefined}>
        {own ? '' : '🎨'}
        <input type="color" value={value} aria-label={`${label}: צבע אחר`} onChange={(e) => onChange(e.target.value)} onBlur={() => useBench.getState().endGesture()} />
      </label>
    </div>
  );
}

/** a small picture drawn on a canvas, sharp on every screen */
function Mini({ w, h, draw, deps }: { w: number; h: number; draw: (c: CanvasRenderingContext2D, k: number) => void; deps: readonly unknown[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    const c = cv?.getContext('2d');
    if (!cv || !c) return;
    const k = Math.min(2, window.devicePixelRatio || 1);
    cv.width = w * k;
    cv.height = h * k;
    c.setTransform(k, 0, 0, k, 0, 0);
    c.clearRect(0, 0, w, h);
    draw(c, k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return <canvas ref={ref} style={{ width: w, height: h }} aria-hidden="true" />;
}

export function StickerIcon({ kind, color, size = 34 }: { kind: string; color: string; size?: number }) {
  return (
    <Mini
      w={size}
      h={size}
      deps={[kind, color, size]}
      draw={(c) => {
        c.translate(size / 2, size / 2);
        drawSticker(c, { kind, text: '', color }, size * 0.86);
      }}
    />
  );
}

export function PatternIcon({ id, base, second }: { id: PatternId; base: string; second: string }) {
  return (
    <Mini
      w={72}
      h={30}
      deps={[id, base, second]}
      draw={(c) => {
        c.fillStyle = base;
        c.fillRect(0, 0, 72, 30);
        if (id === 'none') return;
        // the left flank of a small car, 4 m by 1.6 m; its nose to the left, as on the stage
        c.setTransform(c.getTransform().multiply(new DOMMatrix([-18, 0, 0, 18.75, 72, 0])));
        drawPattern(c, id, second, 1, 4, 1.6);
      }}
    />
  );
}

export function Section({ title, children, extra }: { title: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className="ws-sec">
      <h3>
        {title}
        {extra}
      </h3>
      {children}
    </section>
  );
}
