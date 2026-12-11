/**
 * Every character is dressed modestly, on both body systems (the realistic MakeHuman bodies and the procedural
 * fallback) and in every pose: tops close at the base of the neck (front and back) and cover the shoulders and
 * the midriff; girls' and women's sleeves reach below the elbow; trousers are long; skirts and dresses reach
 * mid-calf and still cover the knees when seated, riding, jumping or dancing.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Character, normalizeLook, setRealisticBuildGap } from '../src/render3d/Character';
import { acquireBuild, releaseBuild } from '../src/render3d/character/assemble';
import { B, SLOTS } from '../src/render3d/character/builder';
import { installHumanData, setHumansEnabled } from '../src/render3d/character/human/asset';
import { type HumanBuild, acquireHuman, releaseHuman } from '../src/render3d/character/human/build';
import { HumanData } from '../src/render3d/character/human/data';
import { specOf } from '../src/render3d/character/spec';
import {
  BODY_OPTIONS,
  BOTTOM_STYLE_OPTIONS,
  DEFAULT_LOOK,
  TOP_STYLE_OPTIONS,
  modestLook,
  randomLook,
  topStyleOptions,
  type BodyType,
  type CharacterLook,
  type Pose,
} from '../src/render3d/characterTypes';

const nodeModule = (name: string): Promise<any> => import(/* @vite-ignore */ name);
const female = (b: BodyType) => b === 'girl' || b === 'woman';

/** every look the creator can make (body × the tops offered to it × bottoms) */
function optionLooks(): CharacterLook[] {
  const out: CharacterLook[] = [];
  for (const { id: body } of BODY_OPTIONS)
    for (const { id: topStyle } of topStyleOptions(body))
      for (const { id: bottomStyle } of BOTTOM_STYLE_OPTIONS) {
        if (topStyle === 'dress' && bottomStyle !== 'pants') continue;
        out.push({ ...DEFAULT_LOOK, body, topStyle, bottomStyle, hairStyle: 'short' });
      }
  return out;
}
const RANDOM = Array.from({ length: 400 }, (_, i) => randomLook(i));

describe('modest options and looks', () => {
  it('offers no shorts, no short sleeves for girls and women', () => {
    expect(BOTTOM_STYLE_OPTIONS.map((o) => o.id).sort()).toEqual(['pants', 'skirt']);
    for (const body of ['girl', 'woman'] as const) expect(topStyleOptions(body).map((o) => o.id)).not.toContain('tshirt');
    // (every top offered to someone is a known style)
    for (const { id } of BODY_OPTIONS) for (const o of topStyleOptions(id)) expect(TOP_STYLE_OPTIONS).toContainEqual(o);
  });

  it('every option and every random look is already modest', () => {
    for (const look of [...optionLooks(), ...RANDOM, DEFAULT_LOOK]) {
      expect(modestLook(look)).toBe(look);
      expect(look.bottomStyle).not.toBe('shorts');
      if (female(look.body)) expect(look.topStyle).not.toBe('tshirt');
    }
  });

  it('maps saved looks with removed styles to modest ones on load', () => {
    const w = normalizeLook({ ...DEFAULT_LOOK, body: 'woman', topStyle: 'tshirt', bottomStyle: 'shorts' });
    expect([w.topStyle, w.bottomStyle]).toEqual(['blouse', 'pants']);
    const g = normalizeLook({ ...DEFAULT_LOOK, body: 'girl', topStyle: 'tank' as never, bottomStyle: 'mini' as never });
    expect([g.topStyle, g.bottomStyle]).toEqual(['longsleeve', 'pants']);
    const m = normalizeLook({ ...DEFAULT_LOOK, body: 'man', topStyle: 'tshirt', bottomStyle: 'shorts' });
    expect([m.topStyle, m.bottomStyle]).toEqual(['tshirt', 'pants']);
    // the oldest saved format (a girl with a short-sleeved shirt)
    const old = normalizeLook({ height: 1.3, skin: '#a56c43', hair: '#111111', shirt: '#ffffff', pants: '#222222', shoes: '#333333', longHair: true, skirt: true });
    expect([old.body, old.topStyle, old.bottomStyle]).toEqual(['girl', 'blouse', 'skirt']);
  });
});

// ---- geometry ----------------------------------------------------------------------------------------------------

interface Vert {
  p: THREE.Vector3;
  bone: number;
}
/** vertices of the material groups whose names match, with their strongest bone (rest pose) */
function verts(g: THREE.BufferGeometry, mats: string[], match: (name: string) => boolean): Vert[] {
  const pos = g.getAttribute('position');
  const si = g.getAttribute('skinIndex');
  const sw = g.getAttribute('skinWeight');
  const idx = g.getIndex()!;
  const seen = new Set<number>();
  const out: Vert[] = [];
  for (const grp of g.groups) {
    if (!match(mats[grp.materialIndex!])) continue;
    for (let i = grp.start; i < grp.start + grp.count; i++) {
      const v = idx.getX(i);
      if (seen.has(v)) continue;
      seen.add(v);
      let best = 0;
      for (let k = 1; k < 4; k++) if (sw.getComponent(v, k) > sw.getComponent(v, best)) best = k;
      out.push({ p: new THREE.Vector3(pos.getX(v), pos.getY(v), pos.getZ(v)), bone: si.getComponent(v, best) });
    }
  }
  return out;
}

type Kind = 'skin' | 'cloth' | null;
/** what a material is to the eye: bare skin, clothing (shoes, socks, the hood…) or neither (hair, eyes, a backpack) */
function kindOf(name: string): Kind {
  const n = name.replace(/^proc-/, '');
  if (n === 'skin') return 'skin';
  if (['top', 'bottom', 'shoes', 'sock', 'sole', 'detail'].includes(n)) return 'cloth';
  return null;
}

/** bare by right, and see-through for `Sight` (they hang in front of other parts in the rest pose): head and hands */
const OPEN = new Set<number>([B.head, B.lid, B.hairA, B.hairB, B.handL, B.handR, B.fingL, B.fingR]);

/**
 * What the eye meets first along axis-aligned rays through the rest pose (hair, eyes, accessories, the face and the
 * hands are see-through here: whatever they hide must be covered anyway). Triangles are bucketed per axis on a 1 cm
 * grid.
 */
class Sight {
  private tri: Float32Array;
  private kind: Kind[] = [];
  private grids: Map<number, number[]>[] = [new Map(), new Map(), new Map()];
  private static CELL = 0.01;
  constructor(g: THREE.BufferGeometry, mats: string[]) {
    const pos = g.getAttribute('position');
    const si = g.getAttribute('skinIndex');
    const sw = g.getAttribute('skinWeight');
    const idx = g.getIndex()!;
    const list: number[] = [];
    const strongest = (v: number) => {
      let best = 0;
      for (let k = 1; k < 4; k++) if (sw.getComponent(v, k) > sw.getComponent(v, best)) best = k;
      return si.getComponent(v, best);
    };
    for (const grp of g.groups) {
      const kind = kindOf(mats[grp.materialIndex!]);
      if (!kind) continue;
      for (let i = grp.start; i < grp.start + grp.count; i += 3) {
        if (kind === 'skin' && OPEN.has(strongest(idx.getX(i)))) continue;
        for (let j = 0; j < 3; j++) {
          const v = idx.getX(i + j);
          list.push(pos.getX(v), pos.getY(v), pos.getZ(v));
        }
        this.kind.push(kind);
      }
    }
    this.tri = Float32Array.from(list);
    for (let axis = 0; axis < 3; axis++) {
      const [a, b] = [0, 1, 2].filter((x) => x !== axis);
      for (let t = 0; t < this.kind.length; t++) {
        let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
        for (let j = 0; j < 3; j++) {
          const pa = this.tri[t * 9 + j * 3 + a];
          const pb = this.tri[t * 9 + j * 3 + b];
          a0 = Math.min(a0, pa);
          a1 = Math.max(a1, pa);
          b0 = Math.min(b0, pb);
          b1 = Math.max(b1, pb);
        }
        for (let ca = Math.floor(a0 / Sight.CELL); ca <= Math.floor(a1 / Sight.CELL); ca++)
          for (let cb = Math.floor(b0 / Sight.CELL); cb <= Math.floor(b1 / Sight.CELL); cb++) {
            const key = ca * 100003 + cb;
            const cell = this.grids[axis].get(key);
            if (cell) cell.push(t);
            else this.grids[axis].set(key, [t]);
          }
      }
    }
  }
  /** Looking along `axis` from the `sign` side (+1: from +∞ towards -∞) at the point p (its other two coordinates). */
  first(axis: 0 | 1 | 2, sign: 1 | -1, p: THREE.Vector3): Kind {
    const [a, b] = [0, 1, 2].filter((x) => x !== axis);
    const q = [p.x, p.y, p.z];
    const cell = this.grids[axis].get(Math.floor(q[a] / Sight.CELL) * 100003 + Math.floor(q[b] / Sight.CELL)) ?? [];
    let best = -Infinity;
    let kind: Kind = null;
    for (const t of cell) {
      const o = t * 9;
      const ax = this.tri[o + a], ay = this.tri[o + b];
      const bx = this.tri[o + 3 + a], by = this.tri[o + 3 + b];
      const cx = this.tri[o + 6 + a], cy = this.tri[o + 6 + b];
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(d) < 1e-14) continue;
      const l1 = ((by - cy) * (q[a] - cx) + (cx - bx) * (q[b] - cy)) / d;
      const l2 = ((cy - ay) * (q[a] - cx) + (ax - cx) * (q[b] - cy)) / d;
      const l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      const depth = sign * (l1 * this.tri[o + axis] + l2 * this.tri[o + 3 + axis] + l3 * this.tri[o + 6 + axis]);
      if (depth > best) {
        best = depth;
        kind = this.kind[t];
      }
    }
    return kind;
  }
}

/** Looked at from outside, the chest, the upper back, the shoulders, the midriff, the legs (and girls' and women's elbows) are clothed. */
function checkSight(look: CharacterLook, sight: Sight, m: Measure & { shoulderX: number; hipX: number; chestY: number; elbow: THREE.Vector3 }, realistic: boolean): void {
  const tag = `${realistic ? 'realistic' : 'procedural'} ${look.body} ${look.topStyle} ${look.bottomStyle}`;
  const k = m.k;
  const P = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const see = (what: string, axis: 0 | 1 | 2, sign: 1 | -1, p: THREE.Vector3) => {
    const hit = sight.first(axis, sign, p);
    // (a ray between two body parts meets nothing: fine)
    expect(hit, `${tag}: ${what} at ${p.x.toFixed(3)} ${p.y.toFixed(3)} ${p.z.toFixed(3)}`).not.toBe('skin');
  };
  // the chest up to the base of the neck, the upper back
  for (const x of [-0.07, -0.035, 0, 0.035, 0.07])
    for (const dy of [-0.16, -0.1, -0.05, -0.02, 0.005]) {
      see('chest', 2, 1, P(x * k, m.shoulderY + dy * k, 0));
      see('upper back', 2, -1, P(x * k, m.shoulderY + dy * k, 0));
    }
  // the shoulders, from above
  for (const f of [0.55, 0.75, 0.95]) for (const z of [-0.03, 0, 0.03]) for (const sx of [1, -1]) see('shoulder', 1, 1, P(sx * f * m.shoulderX, 0, z * k));
  // the midriff and the lower back (from the sides the forearms hang in the way)
  for (let y = m.hipY + 0.08 * k; y < m.chestY; y += 0.04 * k)
    for (const x of [-0.06, 0, 0.06]) {
      see('midriff', 2, 1, P(x * k, y, 0));
      see('lower back', 2, -1, P(x * k, y, 0));
    }
  // the legs, from the hips to below the knee
  const low = m.kneeY - 0.35 * (m.kneeY - m.ankleY);
  for (let y = low; y < m.hipY - 0.1 * k; y += 0.04 * k)
    for (const sx of [1, -1]) {
      see('leg', 2, 1, P(sx * m.hipX, y, 0));
      see('leg', 2, -1, P(sx * m.hipX, y, 0));
      see('leg', 0, sx as 1 | -1, P(0, y, 0));
    }
  // girls' and women's elbows (and a little above), seen from the front, the back and the side
  if (female(look.body))
    for (const sx of [1, -1])
      for (const dy of [0, 0.03]) {
        const e = P(sx * Math.abs(m.elbow.x), m.elbow.y + dy * k, m.elbow.z);
        see('elbow', 2, 1, e);
        see('elbow', 2, -1, e);
        see('elbow', 0, sx as 1 | -1, e);
      }
}

const TORSO = new Set<number>([B.hips, B.spine, B.chest, B.neck, B.clavL, B.clavR]);
const UPPER_ARM = new Set<number>([B.armL, B.armR, B.elbowL, B.elbowR]);
const ARM = new Set<number>([B.armL, B.armR, B.elbowL, B.elbowR, B.foreL, B.foreR]);
const THIGH = new Set<number>([B.thighL, B.thighR, B.kneeL, B.kneeR]);
const LEG = new Set<number>([B.thighL, B.thighR, B.kneeL, B.kneeR, B.shinL, B.shinR]);

interface Measure {
  shoulderY: number;
  neckR: number;
  neckZ: number;
  elbowY: number;
  kneeY: number;
  ankleY: number;
  hipY: number;
  k: number;
}

/** The rules on the bare skin and the garments of a body in its rest pose. */
function checkRest(look: CharacterLook, skin: Vert[], cloth: Vert[], m: Measure, realistic: boolean, sight: Sight): void {
  const tag = `${realistic ? 'realistic' : 'procedural'} ${look.body} ${look.topStyle} ${look.bottomStyle}`;
  const skirtLike = look.topStyle === 'dress' || look.bottomStyle === 'skirt';
  // neck: bare torso skin only on the neck itself, above the shoulders (no neckline, no bare shoulders or midriff).
  // (the procedural neck goes on a little under the collar: what the clothes hide there is checked below)
  if (realistic) {
    for (const v of skin) {
      // (around the pelvis the top's hem overlaps the waistband: the skin between them stays, hidden by both)
      if (!TORSO.has(v.bone) || v.p.y < m.hipY + 0.06 * m.k) continue;
      if (v.p.y <= m.shoulderY) {
        // (a sliver of skin may stay under the clothes where the top's body and sleeve parts meet: it must be hidden,
        // looked at from its own side)
        const ax = Math.abs(v.p.x) > Math.abs(v.p.z - m.neckZ) ? 0 : 2;
        const sg = ((ax === 0 ? v.p.x : v.p.z - m.neckZ) >= 0 ? 1 : -1) as 1 | -1;
        expect(sight.first(ax, sg, v.p), `${tag}: bare torso below the shoulders`).not.toBe('skin');
        continue;
      }
      // (higher up, under the jaw and the skull, the head's skin is bare by right; the skin's triangles along the
      // collar reach a little under it)
      if (v.p.y < m.shoulderY + 0.045 * m.k) expect(Math.hypot(v.p.x, v.p.z - m.neckZ), `${tag}: bare skin off the neck`).toBeLessThan(m.neckR + 0.035 * m.k);
    }
  }
  // the top rises to the base of the neck in front and at the back
  const centre = (v: Vert) => Math.abs(v.p.x) < 0.02 * m.k && TORSO.has(v.bone) && v.p.y < m.shoulderY + 0.15 * m.k;
  const front = cloth.filter((v) => centre(v) && v.p.z > m.neckZ);
  const back = cloth.filter((v) => centre(v) && v.p.z < m.neckZ);
  expect(Math.max(...front.map((v) => v.p.y)), `${tag}: neckline in front`).toBeGreaterThan(m.shoulderY + 0.03 * m.k);
  expect(Math.max(...back.map((v) => v.p.y)), `${tag}: neckline at the back`).toBeGreaterThan(m.shoulderY + 0.03 * m.k);
  // sleeves: never bare shoulders; girls and women: below the elbow
  for (const v of skin) {
    if (!ARM.has(v.bone)) continue;
    expect(v.p.y, `${tag}: bare shoulder`).toBeLessThan(m.shoulderY - 0.08 * m.k);
    if (female(look.body)) expect(v.p.y, `${tag}: bare arm above the elbow`).toBeLessThan(m.elbowY - 0.02 * m.k);
  }
  if (female(look.body)) {
    const sleeves = cloth.filter((v) => ARM.has(v.bone) && !UPPER_ARM.has(v.bone));
    expect(sleeves.length, `${tag}: sleeves over the forearm`).toBeGreaterThan(0);
  }
  // legs: trousers to the ankle; skirts and dresses to mid-calf, no thighs inside them
  // (the pelvis band under the top's hem: see above)
  const bareLegTop = Math.max(-1, ...skin.filter((v) => LEG.has(v.bone) && v.p.y < m.hipY - 0.09 * m.k).map((v) => v.p.y));
  const lowest = Math.min(...cloth.filter((v) => v.p.y < m.hipY).map((v) => v.p.y));
  if (skirtLike) {
    expect(lowest, `${tag}: skirt hem`).toBeLessThan(m.kneeY - 0.4 * (m.kneeY - m.ankleY));
    expect(bareLegTop, `${tag}: thighs under the skirt`).toBeLessThan(m.kneeY + 0.12 * m.k);
    expect(skin.some((v) => THIGH.has(v.bone) && v.p.y > m.kneeY + 0.12 * m.k), `${tag}: thighs under the skirt`).toBe(false);
    // knee socks / tights under the long skirt: no bare shins when it swings or rides up
    expect(skin.some((v) => LEG.has(v.bone) && v.p.y > m.ankleY + 0.04 * m.k && v.p.y < m.kneeY), `${tag}: bare shins under the skirt`).toBe(false);
  } else {
    expect(lowest, `${tag}: trousers`).toBeLessThan(m.ankleY + 0.06 * m.k);
    expect(bareLegTop, `${tag}: bare leg above the shoes`).toBeLessThan(m.ankleY + 0.07 * m.k);
  }
}

describe('realistic bodies: modest in the rest pose', async () => {
  const fs = await nodeModule('node:fs');
  const zlib = await nodeModule('node:zlib');
  const data = new HumanData(zlib.gunzipSync(fs.readFileSync(new URL('../public/assets/people/humans.bin', import.meta.url))));

  const measure = (h: HumanBuild): Measure => {
    const ms = h.measured;
    return {
      shoulderY: ms.shoulderY,
      neckR: ms.r.neck,
      neckZ: h.rest[B.neck * 3 + 2],
      elbowY: h.rest[B.elbowL * 3 + 1],
      kneeY: ms.kneeY,
      ankleY: ms.ankleY,
      hipY: ms.hipY,
      k: ms.H / 1.78,
    };
  };
  const check = (look: CharacterLook) => {
    const h = acquireHuman(data, look);
    const g = h.lods[0];
    const skin = verts(g, h.mats, (n) => n === 'skin');
    const cloth = verts(g, h.mats, (n) => n === 'top' || n === 'bottom');
    const m = measure(h);
    const sight = new Sight(g, h.mats);
    checkRest(look, skin, cloth, m, true, sight);
    const ms = h.measured;
    const elbow = new THREE.Vector3(h.rest[B.elbowL * 3], h.rest[B.elbowL * 3 + 1], h.rest[B.elbowL * 3 + 2]);
    checkSight(look, sight, { ...m, shoulderX: ms.shoulderX, hipX: ms.hipX, chestY: ms.chestY, elbow }, true);
    releaseHuman(h);
  };

  it('every option, every build', () => {
    const builds = ['regular', 'slim', 'heavy', 'athletic'] as const;
    optionLooks().forEach((look, i) => check({ ...look, build: builds[i % 4] }));
  });
  it('random looks', () => {
    for (const look of RANDOM.slice(0, 24)) check(look);
  });
});

describe('procedural bodies: modest in the rest pose', () => {
  const check = (look: CharacterLook) => {
    const bb = acquireBuild(look);
    const s = specOf(look.body);
    const names = [...SLOTS];
    const skin = verts(bb.geometry, names, (n) => n === 'skin');
    const cloth = verts(bb.geometry, names, (n) => n === 'top' || n === 'bottom');
    const k = s.H / 1.78;
    const m: Measure = { shoulderY: s.shoulderY, neckR: s.r.neck, neckZ: bb.rest[B.neck * 3 + 2], elbowY: bb.rest[B.elbowL * 3 + 1], kneeY: s.kneeY, ankleY: s.ankleY, hipY: s.hipY, k };
    const sight = new Sight(bb.geometry, names);
    checkRest(look, skin, cloth, m, false, sight);
    const elbow = new THREE.Vector3(bb.rest[B.elbowL * 3], bb.rest[B.elbowL * 3 + 1], bb.rest[B.elbowL * 3 + 2]);
    checkSight(look, sight, { ...m, shoulderX: s.shoulderX, hipX: s.hipX, chestY: s.chestY, elbow }, false);
    releaseBuild(bb);
  };
  it('every option and random looks', () => {
    for (const look of [...optionLooks(), ...RANDOM.slice(0, 24)]) check(look);
  });
});

// ---- poses: skirts stay over the knees ------------------------------------------------------------------------------

interface PoseCase {
  name: string;
  setup(c: Character): void;
}
const run = (c: Character, seconds: number, speed = 0, motion?: Parameters<Character['update']>[2]) => {
  for (let t = 0; t < seconds; t += 1 / 30) c.update(1 / 30, speed, motion);
};
const POSES: PoseCase[] = [
  { name: 'stand', setup: (c) => run(c, 1) },
  { name: 'walk', setup: (c) => run(c, 1.3, 1.4) },
  { name: 'walk later', setup: (c) => run(c, 1.55, 1.4) },
  { name: 'run', setup: (c) => run(c, 1.2, 3.8) },
  { name: 'sit chair', setup: (c) => (c.setPose('sit', 0.45), run(c, 1.5)) },
  { name: 'sit low', setup: (c) => (c.setPose('sit', 0.3), run(c, 1.5)) },
  { name: 'sit floor', setup: (c) => (c.setPose('sit', 0.02), run(c, 1.5)) },
  { name: 'drive', setup: (c) => (c.setPose('sit', 0.35, { grip: { x: 0.18, y: 0.75, z: 0.4 }, pegs: null }), run(c, 1.5)) },
  { name: 'bicycle', setup: (c) => (c.setPose('ride', c.stats.height < 1.5 ? 0.66 : 0.87), (c.pedalAngle = 0.6), run(c, 1.5, 4)) },
  { name: 'motorbike', setup: (c) => (c.setPose('moto', 0.75, { grip: { x: 0.3, y: 1.0, z: 0.45 }, pegs: { x: 0.2, y: 0.35, z: 0.1 } }), run(c, 1.5)) },
  { name: 'lie', setup: (c) => (c.setPose('lie', 0.5), run(c, 1.5)) },
  { name: 'jump', setup: (c) => (run(c, 0.5), run(c, 0.2, 0, { airborne: true, vy: 2.6 })) },
  { name: 'dance', setup: (c) => (c.setActivity('dance'), run(c, 1.7)) },
  { name: 'cheer', setup: (c) => (c.gesture('cheer'), run(c, 0.4)) },
];

/** the top of the skirt part of a garment at rest (above it: the bodice, the sleeves, the briefs) */
let restSkirtTop = 0;

/** For each leg: how far past the knee (m, along the thigh) the skirt reaches. */
function pastKnee(c: Character): number[] {
  c.root.updateMatrixWorld(true);
  let mesh: THREE.SkinnedMesh | null = null;
  c.root.traverse((o) => {
    if (!mesh && (o as THREE.SkinnedMesh).isSkinnedMesh && o.visible) mesh = o as THREE.SkinnedMesh;
  });
  const sm = mesh as unknown as THREE.SkinnedMesh;
  const g = sm.geometry;
  const mats = (Array.isArray(sm.material) ? sm.material : [sm.material]).map((m) => m.name);
  const skirtMat = (n: string) => /-(top|bottom)$/.test(n);
  const bones = sm.skeleton.bones;
  const w = (b: number) => bones[b].getWorldPosition(new THREE.Vector3());
  const rest = g.getAttribute('position');
  const out: number[] = [];
  for (const [thigh, shin] of [
    [B.thighL, B.shinL],
    [B.thighR, B.shinR],
  ]) {
    const H = w(thigh);
    const K = w(shin);
    const dir = K.clone().sub(H);
    const len = dir.length();
    dir.normalize();
    const side = Math.sign(bones[thigh].position.x || (thigh === B.thighL ? 1 : -1));
    let best = -Infinity;
    const idx = g.getIndex()!;
    const v = new THREE.Vector3();
    for (const grp of g.groups) {
      if (!skirtMat(mats[grp.materialIndex!])) continue;
      for (let i = grp.start; i < grp.start + grp.count; i++) {
        const vi = idx.getX(i);
        // the skirt part only (below the hips at rest), on this leg's side
        if (rest.getY(vi) > restSkirtTop || Math.sign(rest.getX(vi)) !== side) continue;
        sm.getVertexPosition(vi, v);
        v.applyMatrix4(sm.matrixWorld);
        best = Math.max(best, v.sub(H).dot(dir));
      }
    }
    out.push(best - len);
  }
  return out;
}

describe('skirts and dresses cover the knees in every pose', async () => {
  const fs = await nodeModule('node:fs');
  const zlib = await nodeModule('node:zlib');
  const data = new HumanData(zlib.gunzipSync(fs.readFileSync(new URL('../public/assets/people/humans.bin', import.meta.url))));
  installHumanData(data);
  setRealisticBuildGap(0);

  for (const realistic of [true, false])
    it(realistic ? 'realistic bodies' : 'procedural bodies', () => {
      setHumansEnabled(realistic);
      for (const look of [
        { ...DEFAULT_LOOK, body: 'woman', topStyle: 'blouse', bottomStyle: 'skirt' },
        { ...DEFAULT_LOOK, body: 'girl', topStyle: 'dress' },
        { ...DEFAULT_LOOK, body: 'woman', topStyle: 'dress', build: 'heavy' },
        { ...DEFAULT_LOOK, body: 'girl', topStyle: 'hoodie', bottomStyle: 'skirt', build: 'slim' },
      ] as CharacterLook[]) {
        const s = specOf(look.body);
        restSkirtTop = s.hipY - 0.06 * (s.H / 1.78);
        for (const pose of POSES) {
          const c = new Character(look);
          c.update(1 / 60, 0);
          expect(c.realistic).toBe(realistic);
          pose.setup(c);
          for (const d of pastKnee(c)) expect(d, `${realistic ? 'realistic' : 'procedural'} ${look.body} ${look.topStyle} ${pose.name}`).toBeGreaterThan(0.03);
          c.dispose();
        }
      }
      setHumansEnabled(true);
    });
});
