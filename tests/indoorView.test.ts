import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { getGraph } from '../src/model/graph';
import { pointInPolygon } from '../src/model/geom';
import { levelElevation, toSite, type Building } from '../src/model/types';
import { sampleProject } from '../src/model/neighborhood';
import { IndoorView, Offstage, indoorView } from '../src/render3d/render/indoorView';
import { Character } from '../src/render3d/Character';
import { wayUp } from '../src/render3d/BuildingView';

const project = sampleProject();

/** Does the straight line from the eye (in a room) to `p` get out through a hole in every wall it crosses? */
function clear(b: Building, eye: THREE.Vector3, p: THREE.Vector3): boolean {
  for (let i = 0; i < b.levels.length; i++) {
    const lvl = b.levels[i];
    const y0 = levelElevation(b, i);
    // (through a ceiling)
    const c = (y0 + lvl.height - eye.y) / (p.y - eye.y);
    const over = { x: eye.x + (p.x - eye.x) * c, y: eye.z + (p.z - eye.z) * c };
    if (c > 0 && c < 1 && getGraph(lvl.walls).rooms.some((q) => pointInPolygon(over, q.polygon.map((x) => toSite(b, x))))) return false;
    for (const w of lvl.walls) {
      const a = toSite(b, w.a);
      const e = toSite(b, w.b);
      const [dx, dz, wx, wz] = [p.x - eye.x, p.z - eye.z, e.x - a.x, e.y - a.y];
      const det = dx * wz - dz * wx;
      if (Math.abs(det) < 1e-9) continue;
      const t = ((a.x - eye.x) * wz - (a.y - eye.z) * wx) / det;
      const u = ((a.x - eye.x) * dz - (a.y - eye.z) * dx) / det;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const y = eye.y + (p.y - eye.y) * t - y0;
      if (y < 0 || y > lvl.height + 0.3) continue;
      const at = u * Math.hypot(wx, wz);
      if (!lvl.openings.some((o) => o.wallId === w.id && Math.abs(at - o.offset) < o.width / 2 && y > o.sill && y < o.sill + o.height)) return false;
    }
  }
  return true;
}

describe('what shows through the windows of a room', () => {
  it('nothing that a straight line through an opening reaches is left out, and most of the town is', () => {
    const v = new IndoorView();
    let r = 5;
    const rnd = (): number => (r = (r * 16807) % 2147483647) / 2147483647;
    let rooms = 0;
    let seen = 0;
    let asked = 0;
    let lines = 0;
    for (const b of project.buildings) {
      b.levels.forEach((lvl, i) => {
        for (const room of getGraph(lvl.walls).rooms) {
          const c = room.polygon.reduce((s, p) => ({ x: s.x + p.x / room.polygon.length, y: s.y + p.y / room.polygon.length }), { x: 0, y: 0 });
          const at = toSite(b, c);
          const eye = new THREE.Vector3(at.x, levelElevation(b, i) + 1.5, at.y);
          v.look(eye, project.buildings, wayUp);
          if (!v.on) continue;
          rooms++;
          for (let k = 0; k < 400; k++) {
            const a = rnd() * Math.PI * 2;
            const d = 25 + rnd() * 150;
            const p = new THREE.Vector3(eye.x + Math.cos(a) * d, rnd() * 12, eye.z + Math.sin(a) * d);
            const s = v.sees(p.x, p.y, p.z, 0.5);
            asked++;
            if (s) seen++;
            if (clear(b, eye, p)) {
              lines++;
              expect(s, `${b.name} ${i}`).toBe(true);
            }
          }
        }
      });
    }
    expect(rooms).toBeGreaterThan(20);
    expect(lines).toBeGreaterThan(100);
    expect(seen / asked).toBeLessThan(0.45);
  });

  it('outdoors, in a doorway or without a house there are no limits', () => {
    const v = new IndoorView();
    v.look(null, project.buildings, wayUp);
    expect(v.on).toBe(false);
    v.look({ x: 0, y: 40, z: 0 }, project.buildings, wayUp);
    expect(v.on).toBe(false);
    const b = project.buildings.find((x) => x.levels[0].openings.some((o) => o.type === 'door'))!;
    const o = b.levels[0].openings.find((x) => x.type === 'door')!;
    const w = b.levels[0].walls.find((x) => x.id === o.wallId)!;
    const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    const m = toSite(b, { x: w.a.x + ((w.b.x - w.a.x) / l) * o.offset, y: w.a.y + ((w.b.y - w.a.y) / l) * o.offset });
    for (let k = -4; k <= 4; k++) {
      const n = toSite({ x: 0, y: 0, rotation: b.rotation }, { x: (-(w.b.y - w.a.y) / l) * k * 0.05, y: ((w.b.x - w.a.x) / l) * k * 0.05 });
      v.look({ x: m.x + n.x, y: 1.5, z: m.y + n.y }, project.buildings, wayUp);
      // (right at the opening everything beyond its wall is in sight)
      if (v.on) expect(v.sees(m.x - n.x * 400, 2, m.y - n.y * 400, 1) || k === 0).toBe(true);
    }
  });

  it('a character behind the walls is not drawn, but keeps its shadow', () => {
    const b = project.buildings.find((x) => getGraph(x.levels[0].walls).rooms.length > 2)!;
    const room = getGraph(b.levels[0].walls).rooms[0].polygon;
    const c = toSite(b, room.reduce((s, p) => ({ x: s.x + p.x / room.length, y: s.y + p.y / room.length }), { x: 0, y: 0 }));
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
    const frustum = new THREE.Frustum();
    let shown = 0;
    let left = 0;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const ch = new Character();
      ch.root.position.set(c.x + Math.cos(a) * 40, 0, c.y + Math.sin(a) * 40);
      ch.root.updateMatrixWorld(true);
      cam.position.set(c.x, 1.5, c.y);
      cam.lookAt(ch.root.position.x, 1, ch.root.position.z);
      cam.updateMatrixWorld(true);
      frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      let body: THREE.SkinnedMesh | null = null;
      ch.root.traverse((o) => {
        if (o.name === 'character-body') body = o as THREE.SkinnedMesh;
      });
      const drawn = (): boolean => (body as unknown as THREE.SkinnedMesh).intersectsFrustum(frustum);
      indoorView.look(cam.position, project.buildings, wayUp);
      expect(indoorView.on).toBe(true);
      indoorView.listing = true;
      if (drawn()) shown++;
      else left++;
      indoorView.listing = false;
      expect(drawn()).toBe(true);
    }
    expect(shown).toBeGreaterThan(2);
    expect(left).toBeGreaterThan(5);
    indoorView.look(null, [], wayUp);
  });

  it('what is left out of a picture is back afterwards, and what was hidden stays hidden', () => {
    const off = new Offstage();
    const [a, b] = [new THREE.Object3D(), new THREE.Object3D()];
    b.visible = false;
    off.hide(a);
    off.hide(a);
    off.hide(b);
    expect(a.visible).toBe(false);
    off.back();
    expect([a.visible, b.visible, off.count]).toEqual([true, false, 1]);
    off.back();
    expect(a.visible).toBe(true);
  });
});
