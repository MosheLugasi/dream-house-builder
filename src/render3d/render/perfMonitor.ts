/**
 * What the performance overlay ("📊 ביצועים", F8) shows and what its "העתקת דוח ביצועים" button copies:
 * the last frames' intervals and main-thread times (a ring buffer the engine fills once per drawn frame),
 * plus a snapshot of the quality state the engine assembles. Pure apart from the clock-free ring buffer:
 * the tests feed it directly. Play state only, never saved.
 */

/** How many frames the overlay keeps (≈ 10 s at 60 fps, 30 s at 20 fps). */
export const PERF_FRAMES = 600;

export interface FrameStats {
  frames: number;
  /** frames per second over the kept frames */
  fps: number;
  medMs: number;
  p95Ms: number;
  maxMs: number;
  /** main-thread time per frame (the engine's own work + issuing the draw calls) */
  cpuMedMs: number;
  cpuP95Ms: number;
  /** GPU time per frame where the browser measures it (EXT_disjoint_timer_query), else -1 */
  gpuMedMs: number;
  over50: number;
  over100: number;
}

/** The p-th quantile (0..1) of the first `n` values of `xs` (copied: `xs` is left as it is). */
export function quantile(xs: ArrayLike<number>, p: number, n = xs.length): number {
  if (n <= 0) return 0;
  const s = Array.from({ length: n }, (_, i) => xs[i]).sort((a, b) => a - b);
  return s[Math.min(n - 1, Math.max(0, Math.floor(p * n)))];
}

export class PerfMonitor {
  private dt = new Float32Array(PERF_FRAMES);
  private cpu = new Float32Array(PERF_FRAMES);
  private gpu = new Float32Array(PERF_FRAMES);
  private gpuN = 0;
  private head = 0;
  private n = 0;
  /** draw calls / triangles of the last drawn frame, every pass (shadow map, scene, post-processing) */
  calls = 0;
  triangles = 0;

  /** One drawn frame: `dtMs` since the previous one, `cpuMs` of main-thread work, all passes' draw calls. */
  record(dtMs: number, cpuMs: number, calls: number, triangles: number): void {
    if (!(dtMs > 0)) return;
    this.dt[this.head] = Math.min(dtMs, 5000);
    this.cpu[this.head] = cpuMs;
    this.head = (this.head + 1) % PERF_FRAMES;
    this.n = Math.min(PERF_FRAMES, this.n + 1);
    this.calls = calls;
    this.triangles = triangles;
  }

  /** A GPU time measured for a recent frame (arrives a few frames late). */
  recordGpu(ms: number): void {
    this.gpu[this.gpuN % PERF_FRAMES] = ms;
    this.gpuN++;
  }

  clear(): void {
    this.head = this.n = this.gpuN = 0;
  }

  /** The kept frame intervals, oldest first (for the graph); at most `max`. */
  history(max = PERF_FRAMES): number[] {
    const k = Math.min(max, this.n);
    const out: number[] = [];
    for (let i = k; i > 0; i--) out.push(this.dt[(this.head - i + PERF_FRAMES) % PERF_FRAMES]);
    return out;
  }

  stats(): FrameStats {
    const n = this.n;
    let total = 0;
    let max = 0;
    let over50 = 0;
    let over100 = 0;
    for (let i = 0; i < n; i++) {
      const d = this.dt[i];
      total += d;
      if (d > max) max = d;
      if (d > 50) over50++;
      if (d > 100) over100++;
    }
    const gn = Math.min(PERF_FRAMES, this.gpuN);
    return {
      frames: n,
      fps: total > 0 ? (n * 1000) / total : 0,
      medMs: quantile(this.dt, 0.5, n),
      p95Ms: quantile(this.dt, 0.95, n),
      maxMs: max,
      cpuMedMs: quantile(this.cpu, 0.5, n),
      cpuP95Ms: quantile(this.cpu, 0.95, n),
      gpuMedMs: gn > 0 ? quantile(this.gpu, 0.5, gn) : -1,
      over50,
      over100,
    };
  }
}

/** Everything the overlay shows and the report copies (assembled by `Engine.perfSnapshot`). */
export interface PerfSnapshot {
  frame: FrameStats;
  gpu: string;
  tier: string;
  tierReasons: string[];
  auto: boolean;
  level: number;
  levels: number;
  preset: string;
  /** effective pixel ratio of the 3D view and its size in device pixels */
  pixelRatio: number;
  width: number;
  height: number;
  devicePixelRatio: number;
  resScale: number;
  bottleneck: string;
  slowMs: number;
  /** charging / plugged in (no energy-saving 30 fps cap possible), unknown = null */
  plugged: boolean | null;
  budget: { view: number; sim: number };
  calls: number;
  triangles: number;
  programs: number;
  geometries: number;
  textures: number;
  heapMB: number;
  systems: Readonly<Record<string, number>>;
  mode: string;
  /** driving / flying / walking … and the camera's height above the ground (m) */
  activity: string;
  cameraHeight: number;
  speedKmh: number;
  cores: number;
  memoryGB: number;
  screen: string;
  userAgent: string;
  /** objects hidden for being far / small, and shown as one-draw-call stand-ins (render/farCull.ts) */
  farCulled: number;
  farStandIns: number;
}

const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '-');
const big = (x: number) => (x >= 1e6 ? `${(x / 1e6).toFixed(2)}M` : x >= 1e4 ? `${(x / 1e3).toFixed(0)}k` : String(Math.round(x)));
export const formatCount = big;

/** The systems by main-thread cost, most expensive first: "traffic 2.1 · walk 1.4 …" (ms per frame). */
export function systemsLine(systems: Readonly<Record<string, number>>, max = 12): string {
  const rows = Object.entries(systems)
    .filter(([, v]) => v >= 0.05)
    .sort((a, b) => b[1] - a[1])
    .slice(0, max);
  return rows.length ? rows.map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' · ') : '-';
}

/** The plain-text report the owner pastes (Hebrew labels, raw numbers; one fact per line). */
export function formatReport(s: PerfSnapshot, when = new Date()): string {
  const fr = s.frame;
  const lines = [
    'דוח ביצועים – בונים חלום',
    `זמן: ${when.toISOString()}`,
    `FPS: ${f1(fr.fps)} | פריים חציוני: ${f1(fr.medMs)} ms | p95: ${f1(fr.p95Ms)} ms | הארוך ביותר: ${f1(fr.maxMs)} ms`,
    `פריימים ארוכים: ${fr.over50} מעל 50 ms, ${fr.over100} מעל 100 ms (מתוך ${fr.frames})`,
    `זמן JS לפריים: חציון ${f1(fr.cpuMedMs)} ms, p95 ${f1(fr.cpuP95Ms)} ms | GPU לפריים: ${fr.gpuMedMs >= 0 ? `${f1(fr.gpuMedMs)} ms` : 'לא נמדד'}`,
    `צוואר בקבוק: ${s.bottleneck} | סף איטיות: ${s.slowMs} ms | חשמל: ${s.plugged === null ? 'לא ידוע' : s.plugged ? 'מחובר' : 'סוללה'}`,
    `איכות: ${s.auto ? 'אוטומטי' : 'קבוע'} | שלב ${s.level}/${s.levels - 1} | ערכה: ${s.preset} | רזולוציה: ${Math.round(s.pixelRatio * 100)}% (${s.width}×${s.height}, ‏dynamic ${Math.round(s.resScale * 100)}%) | DPR ${s.devicePixelRatio}`,
    `תקציב: view ${s.budget.view.toFixed(2)} | sim ${s.budget.sim.toFixed(2)} | מוסתרים רחוקים: ${s.farCulled} | חלופות מרחוק: ${s.farStandIns}`,
    `מכשיר: ${s.tier} (${s.tierReasons.join(', ')}) | ליבות: ${s.cores || '?'} | זיכרון: ${s.memoryGB || '?'} GB | מסך: ${s.screen}`,
    `GPU: ${s.gpu || 'לא ידוע'}`,
    `קריאות ציור: ${s.calls} | משולשים: ${big(s.triangles)} | תוכניות: ${s.programs} | גאומטריות: ${s.geometries} | טקסטורות: ${s.textures} | ערימת JS: ${s.heapMB > 0 ? `${s.heapMB} MB` : '?'}`,
    `מצב: ${s.mode} | ${s.activity} | גובה מצלמה: ${Math.round(s.cameraHeight)} m | מהירות: ${Math.round(s.speedKmh)} km/h`,
    `מערכות (ms לפריים): ${systemsLine(s.systems, 30)}`,
    `דפדפן: ${s.userAgent}`,
  ];
  return lines.join('\n');
}
