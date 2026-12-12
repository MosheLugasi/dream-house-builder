/**
 * A deformable space frame in the rigid chassis' coordinates (metres, kg, seconds).
 * Rapier owns bulk momentum, wheels and suspension. Here we solve only deformation
 * relative to that frame: length springs, diagonal bracing and yielding mounts.
 * Coordinates are relative to the collider centre, +Z forward and +X left.
 */
const H = 1 / 240;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi));

export interface ShellImpact {
  x: number; y: number; z: number;
  /** Impulse vector on this vehicle, in local coordinates, N s. */
  jx: number; jy: number; jz: number;
  /** Horizontal radius of the manifold, zero for a single point. */
  spread: number;
}

export class VehicleSoftBody {
  readonly nx = 5;
  readonly ny = 4;
  readonly nz: number;
  readonly count: number;
  readonly origin: Float32Array;
  readonly offset: Float32Array;
  private readonly velocity: Float32Array;
  private readonly mount: Float32Array;
  private readonly force: Float32Array;
  private readonly stiffness: Float32Array;
  private readonly limit: Float32Array;
  private readonly weights: Float32Array;
  private readonly nodeMass: number;
  // Endpoints (offsets into xyz arrays), original length, rest length, stiffness.
  private readonly beams: Float32Array;
  private remainder = 0;
  private quiet = 0;
  active = false;
  revision = 0;

  constructor(readonly hx: number, readonly hy: number, readonly hz: number, readonly mass: number,
    readonly cx = 0, readonly cy = hy, readonly cz = 0) {
    this.nz = clamp(2 * Math.round(hz / 0.48) + 1, 7, 17);
    this.count = this.nx * this.ny * this.nz;
    // Effective vibrating mass. It is already included in Rapier's chassis mass.
    this.nodeMass = mass * 0.32 / this.count;
    this.origin = new Float32Array(3 * this.count);
    this.offset = new Float32Array(this.origin.length);
    this.velocity = new Float32Array(this.origin.length);
    this.mount = new Float32Array(this.origin.length);
    this.force = new Float32Array(this.origin.length);
    this.stiffness = new Float32Array(this.count);
    this.limit = new Float32Array(this.count);
    this.weights = new Float32Array(this.count);
    const links: number[] = [];
    const p = this.origin;
    const area = clamp(hx * hz / 2.35, 0.35, 3);
    const gauge = clamp(Math.pow(mass / (1500 * area), 0.28), 0.78, 1.4);
    for (let z = 0; z < this.nz; z++) for (let y = 0; y < this.ny; y++) for (let x = 0; x < this.nx; x++) {
      const i = x + this.nx * (y + this.ny * z);
      const a = 3 * i;
      p[a] = hx * (2 * x / (this.nx - 1) - 1);
      p[a + 1] = hy * (2 * y / (this.ny - 1) - 1);
      p[a + 2] = hz * (2 * z / (this.nz - 1) - 1);
      const cabin = clamp((0.86 - Math.abs(p[a + 2]) / hz) * 3.8, 0, 1);
      // Strong passenger cell and sills, softer front and rear crush zones.
      const brace = cabin * (y === 0 || x === 2 ? 1.35 : 1);
      this.stiffness[i] = this.nodeMass * gauge * (1250 + 3300 * brace);
      this.limit[i] = Math.min(1, hx) * (0.047 + 0.046 * brace);
      // One link per neighbouring pair, including face and body diagonals.
      for (let dz = -1; dz <= 0; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (x + dx < 0 || x + dx >= this.nx || y + dy < 0 || y + dy >= this.ny || z + dz < 0) continue;
        const b = a + 3 * (dx + this.nx * (dy + this.ny * dz));
        if (b >= a) continue;
        const l = Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]);
        const k = this.nodeMass * gauge * (650 + 410 * brace) / (dx * dx + dy * dy + dz * dz);
        links.push(a, b, l, l, k);
      }
    }
    this.beams = Float32Array.from(links);
  }

  /** Distribute the local part of the contact impulse over the loaded patch.
   * Limit the kinetic energy injected into the lattice even at a very narrow contact. */
  strike(hit: ShellImpact): void {
    const { jx, jy, jz } = hit;
    const impulse = Math.hypot(jx, jy, jz);
    if (!(impulse > 0) || !Number.isFinite(impulse + hit.x + hit.y + hit.z + hit.spread)) return;
    const speed = impulse / this.mass;
    const radius = clamp(0.36 + 0.019 * speed, 0.38, 0.72);
    const rx = radius + Math.min(this.hx, hit.spread) * Math.abs(jz) / impulse;
    const rz = radius + Math.min(this.hz, hit.spread) * Math.abs(jx) / impulse;
    const p = this.origin, u = this.offset;
    let sum = 0, squared = 0, peak = 0;
    for (let i = 0, a = 0; i < this.count; i++, a += 3) {
      const x = (p[a] + u[a] - hit.x) / rx;
      const y = (p[a+1] + u[a+1] - hit.y) / radius;
      const z = (p[a+2] + u[a+2] - hit.z) / rz;
      const w = Math.exp(-1.6 * (x*x + y*y + z*z));
      this.weights[i] = w;
      peak = Math.max(peak, w);
      sum += w;
      squared += w*w;
    }
    if (peak < 1e-6) return;
    const gain = Math.min(0.06 / (sum * this.nodeMass), Math.sqrt(0.09 / (this.mass * this.nodeMass * squared)),
      Math.min(1.25 * speed, 21) / (peak * impulse));
    for (let i = 0, a = 0; i < this.count; i++, a += 3) {
      const scale = gain * this.weights[i];
      this.velocity[a] += jx * scale;
      this.velocity[a+1] += jy * scale;
      this.velocity[a+2] += jz * scale;
    }
    this.active = true;
    this.quiet = 0;
  }

  advance(dt: number): void {
    if (!this.active || !(dt > 0)) return;
    this.remainder += Math.min(dt, 0.1);
    if (this.remainder + 1e-10 < H) return;
    while (this.remainder + 1e-10 >= H && this.active) {
      this.remainder -= H;
      this.integrate();
    }
    this.revision++;
  }

  private integrate(): void {
    const p = this.origin, u = this.offset, v = this.velocity, f = this.force, m = this.mount;
    const mass = this.nodeMass;
    for (let i = 0, a = 0; i < this.count; i++, a += 3) {
      const x = u[a]-m[a], y = u[a+1]-m[a+1], z = u[a+2]-m[a+2];
      const length = Math.sqrt(x*x + y*y + z*z);
      // Plastic flow only above yield. Small loads recover the original shape.
      const yieldAt = this.limit[i];
      if (length > yieldAt) {
        const flow = (1 - yieldAt / length) * 0.26;
        m[a] += flow*x;
        m[a+1] += flow*y;
        m[a+2] += flow*z;
      }
      const k = this.stiffness[i];
      for (let j = a; j < a + 3; j++) f[j] = -k * (u[j]-m[j]) - 18 * mass * v[j];
    }
    const links = this.beams;
    for (let i = 0; i < links.length; i += 5) {
      const a = links[i], b = links[i+1];
      const x = p[b]-p[a] + u[b]-u[a];
      const y = p[b+1]-p[a+1] + u[b+1]-u[a+1];
      const z = p[b+2]-p[a+2] + u[b+2]-u[a+2];
      const length = Math.sqrt(x*x + y*y + z*z) || 1e-8;
      const initial = links[i+2];
      let rest = links[i+3];
      const strain = length - rest;
      const limit = initial * (strain < 0 ? 0.09 : 0.16);
      if (Math.abs(strain) > limit) {
        rest += (strain - Math.sign(strain)*limit) * 0.19;
        links[i+3] = rest = clamp(rest, initial*0.48, initial*1.26);
      }
      const rate = (x*(v[b]-v[a]) + y*(v[b+1]-v[a+1]) + z*(v[b+2]-v[a+2])) / length;
      const pull = (links[i+4] * (length-rest) + 2.4 * mass * rate) / length;
      f[a] += pull*x; f[b] -= pull*x;
      f[a+1] += pull*y; f[b+1] -= pull*y;
      f[a+2] += pull*z; f[b+2] -= pull*z;
    }
    let peak = 0;
    const bound = Math.min(0.39, 0.39*this.hx, 0.23*this.hz);
    for (let a = 0; a < u.length; a += 3) {
      let r2 = 0;
      for (let j = a; j < a+3; j++) {
        v[j] += H * f[j] / mass;
        u[j] += H * v[j];
        r2 += u[j]*u[j];
        peak = Math.max(peak, Math.abs(v[j]));
      }
      // Limit extreme repeated strikes to the available crush space.
      if (r2 > bound*bound) {
        const r = bound / Math.sqrt(r2);
        for (let j = a; j < a+3; j++) {
          u[j] *= r;
          v[j] *= 0.12;
        }
      }
    }
    this.quiet = peak < 0.012 ? this.quiet+1 : 0;
    if (this.quiet >= 10) {
      this.active = false;
      this.remainder = 0;
      this.velocity.fill(0);
    }
  }
}
