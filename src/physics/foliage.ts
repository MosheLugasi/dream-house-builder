import type { WalkBox, WalkWorld } from '../render3d/WalkController';

// Only rooted, flexible plants. A planter, a tree trunk or a wall hidden in a hedge is solid.
export function plantDensity(id: string) {
  switch (id) {
    case 'hedge':
      return 1;
    case 'bush':
      return 0.52;
    case 'lake-reeds':
      return 0.24;
    case 'flower-bed':
      return 0.17;
    default:
      return 0;
  }
}
interface Patch extends WalkBox {
  s: number;
  c: number;
  density: number;
}
const cell = 8;
const key = (x: number, z: number) => x * 1048576 + z;

// Insert once per world rebuild. Each cell includes its vehicle-sized margin, so each
// physics step visits one bucket, even if a long rotated hedge spans several cells.
export class Foliage {
  private cells = new Map<number, Patch[]>();
  add(box: WalkBox, density: number) {
    const { x, y, hw, hd, rotation } = box;
    const c = Math.cos(rotation),
      s = Math.sin(rotation);
    const a = Math.abs(hw * c) + Math.abs(hd * s) + 6,
      b = Math.abs(hw * s) + Math.abs(hd * c) + 6;
    const patch = { ...box, c, s, density };
    for (let i = Math.floor((x - a) / cell); i <= Math.floor((x + a) / cell); i++)
      for (let j = Math.floor((y - b) / cell); j <= Math.floor((y + b) / cell); j++) {
        const k = key(i, j);
        const bucket = this.cells.get(k);
        if (bucket) bucket.push(patch);
        else this.cells.set(k, [patch]);
      }
  }
  // Four separating axes and a vertical test. Grazing a corner bends fewer branches.
  sample(x: number, y: number, z: number, yaw: number, hw: number, hd: number, height: number) {
    const bucket = this.cells.get(key(Math.floor(x / cell), Math.floor(z / cell)));
    if (!bucket) return 0;
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    let drag = 0;
    for (const p of bucket) {
      const depth = Math.min(y + height, p.y1) - Math.max(y + 0.1, p.y0);
      if (depth <= 0) continue;
      const dx = p.x - x,
        dz = p.y - z;
      const u = Math.abs(p.c * c - p.s * s),
        v = Math.abs(p.c * s + p.s * c);
      const overlap = Math.min(
        hw + p.hw * u + p.hd * v - Math.abs(dx * c - dz * s),
        hd + p.hd * u + p.hw * v - Math.abs(dx * s + dz * c),
        p.hw + hw * u + hd * v - Math.abs(dx * p.c + dz * p.s),
        p.hd + hw * v + hd * u - Math.abs(dz * p.c - dx * p.s),
      );
      if (overlap > 0) drag = Math.max(drag, p.density * Math.min(1, depth / 0.75) * Math.min(1, overlap / 0.6));
    }
    return drag;
  }
}

// Remove foliage before generating rigid colliders, walk obstacles and camera blockers.
export function separatePlants(world: WalkWorld) {
  let n = 0;
  for (const b of world.boxes) {
    if (b.foliage) {
      (world.foliage ??= new Foliage()).add(b, b.foliage);
      if (!b.border) continue;
      b.y1 = Math.min(b.y1, b.y0 + b.border);
      b.foliage = 0;
    }
    world.boxes[n++] = b;
  }
  world.boxes.length = n;
}

// Bounded rolling resistance, before collision impulses are measured. Always dissipative.
export function brushScale(density: number, speed: number, mass: number, dt: number) {
  return Math.exp(-density * Math.min(1.8, 1600 / Math.max(1, mass)) * (0.22 + 0.012 * Math.min(35, speed)) * dt);
}
