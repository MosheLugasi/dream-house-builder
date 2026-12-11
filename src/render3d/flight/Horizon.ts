import * as THREE from 'three';

/**
 * The country round the neighborhood: a patchwork of fields and low hills from the edge of the ground
 * plane out to 3 km, then a flat skirt out to `SKIRT` (deep in the haze), one mesh with vertex colours
 * (one draw call, no textures). The sky panoramas end a little below the horizon (render/PhotoSky.ts), so
 * wherever the ground plane ends in view (near the airfields at the edge, or from the air) this covers
 * the rest. Shown in walk mode; flying pushes the haze out (`flightRange`) and shows the fields.
 */
const OUTER = 3200;
const STEP = 160;
/** the skirt's outer edge, m (`flightRange` keeps the far plane inside it) */
export const SKIRT = 12000;

const FIELDS = ['#6f8f4a', '#7d9a52', '#8aa057', '#a9a065', '#b6a66c', '#9a8a5a', '#56743f', '#6a8a50', '#c2b27a', '#7a9460'].map(
  (c) => new THREE.Color(c),
);
const NEAR_GREEN = new THREE.Color('#6b8a48');

function hash(i: number, j: number): number {
  let h = (i * 374761393 + j * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** smooth value noise */
function noise(x: number, z: number): number {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const fx = x - i;
  const fz = z - j;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash(i, j);
  const b = hash(i + 1, j);
  const c = hash(i, j + 1);
  const d = hash(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** height of the country at a point: flat near the town, rolling hills far out */
export function horizonHeight(x: number, z: number, half: number): number {
  const r = Math.max(Math.abs(x), Math.abs(z));
  const t = Math.max(0, Math.min(1, (r - half - 500) / 1400));
  const k = t * t * (3 - 2 * t);
  return -0.06 + k * (noise(x / 520, z / 520) * 70 + noise(x / 190 + 7, z / 190 - 3) * 18);
}

export function horizonGeometry(half: number): THREE.BufferGeometry {
  const lines = new Set<number>([-half, half]);
  for (let x = -OUTER; x <= OUTER; x += STEP) lines.add(x);
  const xs = [...lines].sort((a, b) => a - b);
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < xs.length; j++) {
      const x0 = xs[i];
      const x1 = xs[i + 1];
      const z0 = xs[j];
      const z1 = xs[j + 1];
      const cx = (x0 + x1) / 2;
      const cz = (z0 + z1) / 2;
      if (Math.abs(cx) < half && Math.abs(cz) < half) continue;
      // a field: one colour, a little lighter or darker; next to the town it blends into the grass
      c.copy(FIELDS[Math.floor(hash(Math.round(cx), Math.round(cz) + 17) * FIELDS.length)]);
      c.multiplyScalar(0.9 + hash(Math.round(cz), Math.round(cx)) * 0.2);
      const edge = Math.max(Math.abs(cx), Math.abs(cz)) - half;
      c.lerp(NEAR_GREEN, Math.max(0, 1 - edge / 420));
      const base = pos.length / 3;
      for (const [x, z] of [
        [x0, z0],
        [x1, z0],
        [x1, z1],
        [x0, z1],
      ]) {
        pos.push(x, horizonHeight(x, z, half), z);
        col.push(c.r, c.g, c.b);
      }
      idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }
  // the skirt: one quad per border segment of the grid, out to SKIRT (no cracks), flat and plain
  const skirt = new THREE.Color('#7f9658');
  const k = SKIRT / OUTER;
  const quad = (pts: Array<[number, number, number]>) => {
    const base = pos.length / 3;
    for (const [x, y, z] of pts) {
      pos.push(x, y, z);
      col.push(skirt.r, skirt.g, skirt.b);
    }
    // facing up whatever the order of the corners
    const [a, b, c2] = pts;
    const up = (b[2] - a[2]) * (c2[0] - a[0]) - (b[0] - a[0]) * (c2[2] - a[2]) > 0;
    if (up) idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  };
  for (let i = 0; i + 1 < xs.length; i++) {
    const a = xs[i];
    const b = xs[i + 1];
    if (a < -OUTER || b > OUTER) continue;
    for (const side of [-OUTER, OUTER]) {
      // along x = side, and along z = side
      quad([
        [side, horizonHeight(side, a, half), a],
        [side, horizonHeight(side, b, half), b],
        [side * k, 0, b * k],
        [side * k, 0, a * k],
      ]);
      quad([
        [a, horizonHeight(a, side, half), side],
        [b, horizonHeight(b, side, half), side],
        [b * k, 0, side * k],
        [a * k, 0, side * k],
      ]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export class Horizon {
  readonly mesh: THREE.Mesh;
  private half = -1;

  constructor() {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }));
    this.mesh.name = 'horizon';
    this.mesh.matrixAutoUpdate = false;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.receiveShadow = false;
  }

  /** `fogFar` = the haze's world edge (0 = hidden: not in walk mode), `groundSize` = the ground plane's side */
  update(_camera: THREE.Camera, fogFar: number, groundSize: number): void {
    const show = fogFar > 0;
    this.mesh.visible = show;
    if (!show) return;
    const half = groundSize / 2;
    if (half !== this.half) {
      this.half = half;
      this.mesh.geometry.dispose();
      this.mesh.geometry = horizonGeometry(half);
    }
  }
}
