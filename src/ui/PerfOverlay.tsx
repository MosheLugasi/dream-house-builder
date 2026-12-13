import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Engine } from '../render3d/Engine';
import { formatCount, formatReport, systemsLine, type PerfSnapshot } from '../render3d/render/perfMonitor';
import { usePerfOverlay } from '../store/perfOverlay';

const PRESET_LABEL: Record<string, string> = { low: 'רגיל', high: 'גבוה', ultra: 'אולטרה' };
const TIER_LABEL: Record<string, string> = { low: 'חלש', mid: 'בינוני', high: 'חזק', top: 'חזק מאוד' };
/** a left-to-right value inside the Hebrew lines (numbers with units, Latin names: no bidi reordering) */
const V = ({ children }: { children: ReactNode }) => <bdi dir="ltr">{children}</bdi>;

const BOTTLENECK_LABEL: Record<string, string> = { gpu: 'כרטיס המסך', cpu: 'המעבד (JS)', other: 'קריאות ציור / דפדפן', none: 'אין – יש מרווח', '-': '-' };

/** Copy text to the clipboard (the async API, else a hidden text area for older browsers / plain http). */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall back below */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** The frame-time graph: the last frames' intervals, with lines at 60 / 30 / 20 frames per second. */
function drawGraph(canvas: HTMLCanvasElement, history: number[]): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const top = 100; // ms at the top edge
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(0, 0, w, h);
  const y = (ms: number) => h - (Math.min(ms, top) / top) * h;
  for (const [ms, color] of [
    [16.7, 'rgba(120,220,120,0.6)'],
    [33.3, 'rgba(240,200,80,0.6)'],
    [50, 'rgba(240,110,90,0.6)'],
  ] as const) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, y(ms));
    ctx.lineTo(w, y(ms));
    ctx.stroke();
  }
  const n = history.length;
  if (!n) return;
  const bw = w / Math.max(n, 1);
  for (let i = 0; i < n; i++) {
    const ms = history[i];
    ctx.fillStyle = ms > 50 ? '#ff6b5a' : ms > 33.4 ? '#f5c451' : '#7fdc7f';
    // (drawn left to right: oldest on the left, like any graph – the panel is RTL but time is not)
    ctx.fillRect(i * bw, y(ms), Math.max(1, bw - 0.5), h - y(ms));
  }
}

/**
 * The performance overlay: FPS, frame times, the quality automatic quality chose, the GPU, draw calls and
 * where the main thread's time goes – and a button that copies all of it as a plain-text report (for
 * the owner to paste what the kids' computer reports). Reads the engine twice a second; never re-renders
 * per frame.
 */
export function PerfOverlay({ engine }: { engine: Engine | null }) {
  const open = usePerfOverlay((s) => s.open);
  const setOpen = usePerfOverlay((s) => s.setOpen);
  const [snap, setSnap] = useState<PerfSnapshot | null>(null);
  const [copied, setCopied] = useState<'' | 'ok' | 'fail'>('');
  const graph = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!open || !engine) return;
    const tick = () => {
      setSnap(engine.perfSnapshot());
      if (graph.current) drawGraph(graph.current, engine.perf.history(180));
    };
    tick();
    const t = window.setInterval(tick, 500);
    return () => window.clearInterval(t);
  }, [open, engine]);

  if (!open) return null;
  const s = snap;
  const fr = s?.frame;
  return (
    <div className="perf-overlay" role="dialog" aria-label="ביצועים">
      <div className="perf-head">
        <strong>📊 ביצועים</strong>
        <button className="perf-close" onClick={() => setOpen(false)} title="סגירה (F8)" aria-label="סגירה">
          ×
        </button>
      </div>
      {!s || !fr ? (
        <div>מודדים…</div>
      ) : (
        <>
          <div className="perf-big">
            <V>
              <span className={fr.fps >= 50 ? 'good' : fr.fps >= 28 ? 'ok' : 'bad'}>{fr.fps.toFixed(0)}</span> FPS
            </V>
            <span className="perf-dim">
              {' '}
              · חציון <V>{fr.medMs.toFixed(1)} ms</V> · <V>p95 {fr.p95Ms.toFixed(1)} ms</V>
            </span>
          </div>
          <canvas ref={graph} className="perf-graph" width={300} height={56} />
          <div>
            פריימים ארוכים: {fr.over50} מעל <V>50 ms</V> · {fr.over100} מעל <V>100 ms</V> <span className="perf-dim">(מתוך {fr.frames})</span>
          </div>
          <div>
            <V>JS</V> לפריים: <V>{fr.cpuMedMs.toFixed(1)} ms (p95 {fr.cpuP95Ms.toFixed(1)})</V> · <V>GPU</V>: {fr.gpuMedMs >= 0 ? <V>{fr.gpuMedMs.toFixed(1)} ms</V> : 'לא נמדד'}
          </div>
          <div>מה מאט: {BOTTLENECK_LABEL[s.bottleneck] ?? s.bottleneck}</div>
          <div>
            איכות: {s.auto ? 'אוטומטי' : 'קבועה'} · {PRESET_LABEL[s.preset] ?? s.preset} · שלב {s.level}/{s.levels - 1} · רזולוציה <V>{Math.round(s.pixelRatio * 100)}% ({s.width}×{s.height})</V>
          </div>
          <div>
            מרחק ציור <V>{Math.round(s.budget.view * 100)}%</V> · סימולציה <V>{Math.round(s.budget.sim * 100)}%</V> · מוסתרים {s.farCulled} · חלופות {s.farStandIns}
          </div>
          <div>
            מכשיר: {TIER_LABEL[s.tier] ?? s.tier}{' '}
            <span className="perf-dim">
              <V>({s.tierReasons.join(', ')})</V>
            </span>
          </div>
          <div className="perf-gpu" dir="ltr">
            {s.gpu || 'GPU ?'}
          </div>
          <div>
            קריאות ציור {s.calls} · משולשים {formatCount(s.triangles)} · תוכניות {s.programs}
          </div>
          <div className="perf-systems" dir="ltr">
            {systemsLine(s.systems)}
          </div>
          <button
            className="perf-copy"
            onClick={async () => {
              const ok = await copyText(formatReport(engine!.perfSnapshot()));
              setCopied(ok ? 'ok' : 'fail');
              window.setTimeout(() => setCopied(''), 2500);
            }}
          >
            {copied === 'ok' ? 'הועתק ✓' : copied === 'fail' ? 'ההעתקה נכשלה' : 'העתקת דוח ביצועים'}
          </button>
        </>
      )}
    </div>
  );
}

/** The chip that opens / closes the overlay (F8 does the same). */
export function PerfChip() {
  const open = usePerfOverlay((s) => s.open);
  const toggle = usePerfOverlay((s) => s.toggle);
  return (
    <button className={`chip ${open ? 'on' : ''}`} onClick={toggle} title="ביצועים: קצב פריימים, איכות ודוח להעתקה (F8)" aria-pressed={open}>
      📊
    </button>
  );
}
