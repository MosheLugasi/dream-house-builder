import * as T from 'three';
import { lineAt, type EdgeGeom } from '../../model/roads/geometry';
import { ASPHALT_Y, SIDEWALK_H } from '../../model/roads/types';
import type { RoadQuery } from '../../model/roads/query';
import { endInfo } from './buildRoads';

// Small, flush fittings share a single geometry per kind. Fine highlights are
// baked into the top faces so these never require additional shadow passes.
function fitting(tactile: boolean) {
  const pos: number[] = [],
    colors: number[] = [];
  function panel(x: number, z: number, w: number, d: number, y: number, tint: number) {
    const c = new T.Color(tint);
    for (const [dx, dz] of [
      [-1, -1],
      [-1, 1],
      [1, 1],
      [-1, -1],
      [1, 1],
      [1, -1],
    ]) {
      pos.push(x + (dx * w) / 2, y, z + (dz * d) / 2);
      colors.push(c.r, c.g, c.b);
    }
  }
  if (tactile) {
    panel(0, 0, 0.54, 1.8, 0, 0x8e7854);
    for (let k = -1; k <= 1; k++) {
      panel(0, k * 0.6, 0.532, 0.588, 0.002, 0xd5aa55);
      for (let x = -2; x <= 2; x++)
        for (let z = -2; z <= 2; z++) {
          panel(x * 0.1, z * 0.11 + k * 0.6, 0.047, 0.049, 0.004, 0x99753c);
          panel(x * 0.1 - 0.004, z * 0.11 + k * 0.6 - 0.006, 0.038, 0.037, 0.006, 0xf1c977);
        }
    }
  } else {
    panel(0, 0, 0.42, 0.72, 0, 0x292b2c);
    panel(0, 0, 0.386, 0.68, 0.002, 0x615b51);
    panel(0, 0, 0.33, 0.61, 0.003, 0x16191a);
    for (let i = -4; i <= 4; i++) panel(0, i * 0.065, 0.34, 0.029, 0.005, 0x595953);
    panel(0, 0, 0.026, 0.62, 0.006, 0x736f63);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

export class StreetDetails {
  private material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.83 });
  private batches = [false, true].map((t) => new T.InstancedMesh(fitting(t), this.material, 64));
  private cells = new Map<string, { matrix: T.Matrix4; kind: number }[]>();
  private last = new T.Vector3(Infinity, 0, 0);
  private range = 0;
  readonly group = new T.Group();
  constructor(q: RoadQuery) {
    for (const m of this.batches) {
      m.count = 0;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(T.DynamicDrawUsage);
      this.group.add(m);
    }
    for (const edge of q.geom.edges) {
      const { body, spec } = edge;
      if (edge.cell || spec.sidewalk < 0.75 || body.length < 2) continue;
      const a = body[0].s,
        b = body[body.length - 1].s;
      for (let s = a + 10; s < b - 9; s += 28) this.pair(edge, s, 0);
      for (const end of ['a', 'b'] as const) {
        const info = endInfo(q, edge, end);
        const d = info.giveWay ? 7 : 2.4;
        if (info.zebra && b - a >= Math.max(6, d + 1)) this.pair(edge, end === 'a' ? a + d : b - d, 1);
      }
    }
  }
  private pair(edge: EdgeGeom, s: number, kind: number) {
    const p = lineAt(edge.body, s);
    const l = lineAt(edge.body, s - 1),
      r = lineAt(edge.body, s + 1);
    const slope = (r.z - l.z) / (r.s - l.s);
    for (const side of [-1, 1]) {
      const off = side * ((side < 0 ? edge.spec.left : edge.spec.right) + (kind ? 0.49 : -0.26));
      const x = p.x - p.ty * off,
        z = p.y + p.tx * off;
      const matrix = new T.Matrix4().makeRotationY(Math.atan2(p.tx, p.ty));
      matrix.elements[9] = slope;
      matrix.setPosition(x, p.z + (kind ? SIDEWALK_H : ASPHALT_Y) + 0.005, z);
      const key = Math.floor(x / 48) + ',' + Math.floor(z / 48);
      let list = this.cells.get(key);
      if (!list) this.cells.set(key, (list = []));
      list.push({ matrix, kind });
    }
  }
  update(camera: T.Vector3, low: boolean) {
    const radius = low ? 21 : 42;
    if (this.range === radius && this.last.distanceToSquared(camera) < 9) return;
    this.range = radius;
    this.last.copy(camera);
    for (const m of this.batches) m.count = 0;
    const cx = Math.floor(camera.x / 48),
      cz = Math.floor(camera.z / 48);
    for (let x = cx - 1; x <= cx + 1; x++)
      for (let z = cz - 1; z <= cz + 1; z++) {
        const list = this.cells.get(x + ',' + z);
        if (!list) continue;
        for (const { matrix, kind } of list) {
          const m = this.batches[kind],
            e = matrix.elements;
          if (
            m.count >= m.instanceMatrix.count ||
            (camera.x - e[12]) ** 2 + (camera.y - e[13]) ** 2 + (camera.z - e[14]) ** 2 > radius * radius
          )
            continue;
          m.setMatrixAt(m.count++, matrix);
        }
      }
    for (const m of this.batches) {
      m.visible = m.count > 0;
      if (m.visible) m.instanceMatrix.needsUpdate = true;
    }
  }
  dispose() {
    for (const m of this.batches) {
      m.dispose();
      m.geometry.dispose();
    }
    this.material.dispose();
    this.cells.clear();
    this.group.removeFromParent();
  }
}
