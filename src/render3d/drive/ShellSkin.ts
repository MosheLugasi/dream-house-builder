import type { VehicleSoftBody } from '../../physics/softBody';

interface Surface {
  local: Float32Array;
  localN: Float32Array | null;
  disp: Float32Array;
  bend: Float32Array | null;
  lo: number;
  hi: number;
  dirty: boolean;
  touched: Uint8Array;
}

interface Binding {
  surface: Surface;
  /** Vertex indices grouped by lattice cell. */
  start: Uint32Array;
  vertices: Uint32Array;
  fractions: Float32Array;
}

const clamp = (x: number, n: number) => Math.max(0, Math.min(n - 1, x));

/** Trilinear skinning in undeformed vehicle space. Update only the cells whose
 * nodes moved. Accumulate deltas so panel folds and bumper hinges remain additive. */
export class ShellSkin {
  private readonly previous: Float32Array;
  private readonly bindings: Binding[] = [];
  private readonly change: Float32Array;
  private revision = -1;

  constructor(readonly shell: VehicleSoftBody, panels: Surface[], cx: number, cz: number) {
    const { count, nx, ny, nz, hx, hy, hz } = shell;
    this.previous = new Float32Array(count * 3);
    this.change = new Float32Array(count * 3);
    for (const surface of panels) {
      const p = surface.local;
      const n = p.length / 3;
      const cells = new Uint16Array(n);
      const start = new Uint32Array(count + 1);
      const fractions = new Float32Array(p.length);
      for (let i = 0, k = 0; i < n; i++, k += 3) {
        const x = clamp(((p[k] + cx - shell.cx) / hx + 1) * (nx - 1) / 2, nx);
        const y = clamp(((p[k+1] - shell.cy) / hy + 1) * (ny - 1) / 2, ny);
        const z = clamp(((p[k+2] + cz - shell.cz) / hz + 1) * (nz - 1) / 2, nz);
        const ix = Math.min(nx - 2, Math.floor(x)), iy = Math.min(ny - 2, Math.floor(y)), iz = Math.min(nz - 2, Math.floor(z));
        fractions[k] = x - ix;
        fractions[k+1] = y - iy;
        fractions[k+2] = z - iz;
        const cell = ix + nx * (iy + ny * iz);
        cells[i] = cell;
        start[cell+1]++;
      }
      for (let c = 1; c <= count; c++) start[c] += start[c-1];
      const cursor = start.slice();
      const vertices = new Uint32Array(n);
      for (let i = 0; i < n; i++) vertices[cursor[cells[i]]++] = i;
      this.bindings.push({ surface, start, fractions, vertices });
    }
  }

  update(): void {
    const s = this.shell;
    if (this.revision === s.revision) return;
    this.revision = s.revision;
    const delta = this.change;
    for (let i = 0; i < delta.length; i++) {
      const d = s.offset[i] - this.previous[i];
      // Accumulate sub-millimetre movement until visible. Always apply final rest pose.
      if (s.active && Math.abs(d) < 0.00025) delta[i] = 0;
      else {
        delta[i] = d;
        this.previous[i] = s.offset[i];
      }
    }
    const row = s.nx * 3, plane = row * s.ny;
    const sx = (s.nx - 1) / (2 * s.hx), sy = (s.ny - 1) / (2 * s.hy), sz = (s.nz - 1) / (2 * s.hz);
    for (let z = 0; z < s.nz-1; z++) for (let y = 0; y < s.ny-1; y++) for (let x = 0; x < s.nx-1; x++) {
      const cell = x + s.nx * (y + s.ny * z);
      for (let axis = 0; axis < 3; axis++) {
        // Eight corner samples expressed as a polynomial and its spatial gradient.
        const i = cell * 3 + axis;
        const a = delta[i], b = delta[i+3]-a, c = delta[i+row]-a, d = delta[i+plane]-a;
        const e = delta[i+row+3]-a-b-c, f = delta[i+plane+3]-a-b-d, g = delta[i+plane+row]-a-c-d;
        const h = delta[i+plane+row+3]-a-b-c-d-e-f-g;
        if (!(a || b || c || d || e || f || g || h)) continue;
        for (const binding of this.bindings) {
          const { surface, start, fractions, vertices } = binding;
          const end = start[cell+1];
          if (start[cell] === end) continue;
          const { disp, bend, localN } = surface;
          surface.dirty = true;
          surface.lo = Math.min(surface.lo, vertices[start[cell]]);
          surface.hi = Math.max(surface.hi, vertices[end-1]);
          for (let j = start[cell]; j < end; j++) {
            surface.touched[vertices[j]] = 1;
            const k = vertices[j] * 3;
            const u = fractions[k], v = fractions[k+1], w = fractions[k+2];
            const dw = d + f*u + (g+h*u)*v;
            disp[k+axis] += a + b*u + (c+e*u)*v + dw*w;
            if (localN && bend) {
              // First order inverse transpose of the deformation gradient.
              const n = localN[k+axis];
              bend[k] -= n * (b + e*v + (f+h*v)*w) * sx;
              bend[k+1] -= n * (c + e*u + (g+h*u)*w) * sy;
              bend[k+2] -= n * dw * sz;
            }
          }
        }
      }
    }
  }
}
