/**
 * GPU time per frame, where the browser can measure it (`EXT_disjoint_timer_query_webgl2`; Chrome on
 * many desktops, not Safari / Firefox). The engine brackets each drawn frame with `begin` / `end`; the
 * results arrive a few frames later (`poll`, never waiting for the GPU). Automatic quality uses it to
 * tell a slow GPU from a slow page, the overlay shows it. Without the extension every call is a no-op.
 */
interface TimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

export class GpuTimer {
  private ext: TimerExt | null = null;
  private free: WebGLQuery[] = [];
  private pending: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;
  /** the last measured frame (ms), −1 = none yet */
  lastMs = -1;

  constructor(private gl: WebGLRenderingContext | WebGL2RenderingContext) {
    if (typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext)) return;
    try {
      this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null;
    } catch {
      this.ext = null;
    }
  }

  get available(): boolean {
    return this.ext !== null;
  }

  begin(): void {
    const gl = this.gl as WebGL2RenderingContext;
    if (!this.ext || this.active || this.pending.length > 4) return;
    const q = this.free.pop() ?? gl.createQuery();
    if (!q) return;
    gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = q;
  }

  end(): void {
    if (!this.ext || !this.active) return;
    (this.gl as WebGL2RenderingContext).endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  /** Collect finished measurements (oldest first); calls `onResult(ms)` for each. */
  poll(onResult: (ms: number) => void): void {
    if (!this.ext || !this.pending.length) return;
    const gl = this.gl as WebGL2RenderingContext;
    const disjoint = !!gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    while (this.pending.length) {
      const q = this.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      if (!disjoint) {
        const ms = Number(gl.getQueryParameter(q, gl.QUERY_RESULT)) / 1e6;
        if (ms >= 0 && ms < 5000) {
          this.lastMs = ms;
          onResult(ms);
        }
      }
      this.free.push(q);
    }
  }

  dispose(): void {
    if (!this.ext) return;
    const gl = this.gl as WebGL2RenderingContext;
    if (this.active) gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    for (const q of [...this.free, ...this.pending]) gl.deleteQuery(q);
    if (this.active) gl.deleteQuery(this.active);
    this.free = [];
    this.pending = [];
    this.active = null;
  }
}
