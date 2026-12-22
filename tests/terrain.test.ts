import { describe, expect, it } from 'vitest';
import { sampleProject } from '../src/model/neighborhood';
import { roadQuery } from '../src/model/roads/query';
import { installWilds, LAKE_PIER, TRAILHEAD, WILDS_SITE_SIZE, wildTerrain } from '../src/model/terrain/wilds';
import { TerrainField, TERRAIN_CHUNK, CHUNK_N, TERRAIN_STEP } from '../src/model/terrain/field';
import { emptyProject } from '../src/model/defaults';
import { parseProject } from '../src/io/storage';
import { costOf } from './helpers/cost';

const project = sampleProject();
const rq = roadQuery(project.site);
const tf = rq.terrain!;

describe('terrain of the sample city', () => {
  it('is installed with a bigger site, a road out of town and stored content', () => {
    expect(project.site.terrain).toBeTruthy();
    expect(project.site.size).toBe(WILDS_SITE_SIZE);
    expect(project.site.streets!.edges.some((e) => e.id === 'w-north-road')).toBe(true);
    expect(project.site.streets!.edges.some((e) => e.id === 'w-north-span')).toBe(true);
    expect(project.site.props.some((f) => f.id === 'wild-lake-pier')).toBe(true);
    expect(installWilds(project)).toBe(false);
    // needs the city
    expect(installWilds(emptyProject())).toBe(false);
  });

  it('keeps the city, its streets and areas level', () => {
    expect(tf).toBeTruthy();
    for (const [x, y] of [
      [-44, -14],
      [0, 0],
      [36, -24],
      [-585, 0],
      [575, 120],
      [300, 300],
      [-400, -300],
      [TRAILHEAD.x, TRAILHEAD.y],
      [TRAILHEAD.x, -420],
    ])
      expect(tf.heightAt(x, y), `${x},${y}`).toBeCloseTo(0, 3);
    // every road / street point of the network is level
    for (const e of rq.geom.edges) for (const s of e.body.filter((_, i) => i % 7 === 0)) expect(Math.abs(tf.heightAt(s.x, s.y))).toBeLessThan(0.02);
  });

  it('has mountains, hills and a snowy summit in the north', () => {
    const summit = tf.heightAt(-40, -842);
    expect(summit).toBeGreaterThan(110);
    expect(tf.surfaceAt(-40, -842 + 14)).toMatch(/snow|rock/);
    expect(tf.heightAt(-262, -612)).toBeGreaterThan(8);
    // the far edge of the site settles back to the plain (it meets the country beyond)
    expect(tf.heightAt(0, -WILDS_SITE_SIZE + 5)).toBeLessThan(0.5);
  });

  it('has a lake with water, an island and a beach; the pier is on the shore', () => {
    const w = tf.waterAt(-790, -650);
    expect(w?.kind).toBe('lake');
    expect(w!.level).toBe(3);
    expect(w!.depth).toBeGreaterThan(2.2);
    expect(tf.waterAt(-812, -712)).toBeNull(); // the island
    expect(tf.heightAt(-812, -712)).toBeGreaterThan(5);
    expect(tf.waterAt(LAKE_PIER.x + 12, LAKE_PIER.y)).toBeNull();
    expect(tf.surfaceAt(LAKE_PIER.x + 4, LAKE_PIER.y - 8)).toBe('sand');
    // the boats float: water under them
    for (const id of ['wild-boat-kayak', 'wild-boat-motor', 'wild-boat-swan', 'wild-boat-sail']) {
      const b = project.site.props.find((f) => f.id === id)!;
      expect(tf.waterAt(b.x, b.y), id).not.toBeNull();
    }
  });

  it('carves streams that run downhill into the lake, with shallow fords at trails', () => {
    const s = tf.streams.find((x) => x.f.id === 'stream-nesher')!;
    for (let k = 1; k < s.level.length; k++) expect(s.level[k]).toBeLessThanOrEqual(s.level[k - 1] + 1e-6);
    const mid = Math.floor(s.line.n / 2);
    const hit = tf.waterAt(s.line.xs[mid], s.line.ys[mid]);
    expect(hit?.kind).toBe('stream');
    expect(hit!.depth).toBeGreaterThan(0.3);
  });

  it('keeps trails drivable: no steps, gentle cross slope', () => {
    for (const p of tf.paths) {
      let prev = tf.heightAt(p.line.xs[0], p.line.ys[0]);
      for (let k = 1; k < p.line.n; k++) {
        const h = tf.heightAt(p.line.xs[k], p.line.ys[k]);
        expect(Math.abs(h - prev), `${p.f.id} step at ${k}`).toBeLessThan(1.2);
        prev = h;
      }
    }
  });

  it('matches the mesh triangulation between samples', () => {
    const ch = tf.chunk(-2, -12);
    const V = CHUNK_N + 1;
    for (let j = 0; j < 4; j++)
      for (let i = 0; i < 4; i++) expect(tf.heightAt(ch.x0 + i * TERRAIN_STEP, ch.y0 + j * TERRAIN_STEP)).toBeCloseTo(ch.h[j * V + i], 5);
    expect(TERRAIN_CHUNK % TERRAIN_STEP).toBe(0);
  });

  it('grows woods (deterministic), never on trails or in water', () => {
    let n = 0;
    for (let ci = -8; ci <= 8; ci++)
      for (let cj = -16; cj <= -10; cj++) {
        const trees = tf.trees(ci, cj);
        n += trees.length;
        for (const t of trees.filter((_, i) => i % 9 === 0)) {
          expect(tf.waterAt(t.x, t.y)).toBeNull();
          for (const p of tf.paths) expect(p.line.nearest(t.x, t.y, p.f.w + 0.5)).toBeNull();
        }
      }
    expect(n).toBeGreaterThan(800);
    const again = new TerrainField(project.site.terrain!, { rects: [], lines: [] }, WILDS_SITE_SIZE);
    expect(again.trees(0, -13).length).toBe(tf.trees(0, -13).length);
  });

  it('bakes a chunk quickly', () => {
    const per = costOf(() => {
      // (a new field each time: it remembers the chunks it has baked)
      const fresh = new TerrainField(wildTerrain(), { rects: [], lines: [] }, WILDS_SITE_SIZE);
      for (let ci = -3; ci < 3; ci++) fresh.chunk(ci, -13);
    }) / 6;
    expect(per).toBeLessThan(60);
  });

  it('survives saving and loading', () => {
    const back = parseProject(JSON.stringify(project));
    expect(back.site.terrain?.features.length).toBe(project.site.terrain!.features.length);
  });
});

describe('terrain in the rigid-body world', () => {
  it('streams heightfields matching the mesh round the walker; a prop knocked about on a hill stays on it', async () => {
    const THREE = await import('three');
    const RAPIER = (await import('@dimforge/rapier3d-compat')).default;
    const { createPhysics } = await import('../src/physics/world');
    const { emptyWorld } = await import('../src/render3d/WalkController');
    const { getFurniture } = await import('../src/catalog');
    const physics = await createPhysics();
    const world = emptyWorld();
    world.groundAt = (x, y) => rq.groundAt(x, y);
    world.terrain = tf;
    world.items = [];
    // a cone on the foothills
    const d = getFurniture('race-cone')!;
    const scene = new THREE.Scene();
    const holder = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(d.size.w, d.size.h, d.size.d));
    mesh.position.y = d.size.h / 2;
    holder.add(mesh);
    holder.userData.body = mesh;
    const at = { x: 160, y: -700 };
    const g0 = tf.heightAt(at.x, at.y);
    expect(g0).toBeGreaterThan(3);
    holder.position.set(at.x, g0 + 0.02, at.y);
    scene.add(holder);
    world.items.push({ id: 'cone', def: d, size: d.size, holder });
    physics.setWorld(world);
    const walker = { x: -40, y: 0, z: -760, active: false };
    physics.step(1 / 60, walker);
    const raw = (physics as unknown as { world: InstanceType<typeof RAPIER.World> }).world;
    // rays straight down agree with the mesh heights (same triangles)
    for (const [x, z] of [
      [-40, -760],
      [-21.3, -777.7],
      [-70.9, -731.2],
      // (under the cone: its chunk is kept although the walker is far)
      [at.x + 3.1, at.y + 5.7],
    ]) {
      const hit = raw.castRay(new RAPIER.Ray({ x, y: 400, z }, { x: 0, y: -1, z: 0 }), 500, true);
      expect(hit, `${x},${z}`).toBeTruthy();
      expect(400 - hit!.timeOfImpact, `${x},${z}`).toBeCloseTo(tf.heightAt(x, z), 1);
    }
    // (props rest where they are placed until something knocks them: wake it, it must not fall through)
    const rec = (physics as unknown as { recs: Map<string, { body: { wakeUp(): void } }> }).recs.get('cone');
    expect(rec).toBeTruthy();
    rec!.body.wakeUp();
    for (let i = 0; i < 180; i++) physics.step(1 / 60, walker);
    expect(holder.position.y).toBeGreaterThan(g0 - 1.5);
    expect(holder.position.y).toBeLessThan(g0 + 0.5);
    physics.dispose();
  });
});
