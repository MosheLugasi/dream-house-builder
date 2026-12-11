import { describe, expect, it } from 'vitest';
import { HumanData } from '../src/render3d/character/human/data';
import { acquireHuman, releaseHuman } from '../src/render3d/character/human/build';
import { HairData } from '../src/render3d/character/human/hairData';
import { FACE_COUNT } from '../src/render3d/character/options';
import { DEFAULT_LOOK, type CharacterLook } from '../src/render3d/characterTypes';

// node modules without @types/node: import them by a computed name
const nodeModule = (name: string): Promise<any> => import(/* @vite-ignore */ name);
const read = async (file: string): Promise<Uint8Array> => {
  const fs = await nodeModule('node:fs');
  const zlib = await nodeModule('node:zlib');
  return zlib.gunzipSync(fs.readFileSync(new URL('../public/assets/people/' + file, import.meta.url)));
};
const load = async () => new HumanData(await read('humans.bin'));

describe('realistic humans', async () => {
  const data = await load();

  it('parses the asset', () => {
    expect(data.poolSize).toBeGreaterThan(10000);
    expect(data.parts.body.lods.length).toBe(4);
    const s = data.spec('woman', 'regular');
    expect(s.H).toBeCloseTo(1.66, 2);
    expect(s.hipY).toBeGreaterThan(0.8);
  });

  it('has distinct face shapes that only change the head', () => {
    expect(data.faces).toBe(FACE_COUNT);
    for (const body of ['girl', 'boy', 'woman', 'man'] as const) {
      const j = data.joints(body, 'regular');
      const headY = j[4 * 3 + 1];
      const chestY = j[2 * 3 + 1];
      const p0 = data.pool(body, 'regular', 0);
      for (let f = 1; f < FACE_COUNT; f++) {
        const p = data.pool(body, 'regular', f);
        let head = 0;
        let below = 0;
        for (let i = 0; i < p.length; i += 3) {
          const d = Math.hypot(p[i] - p0[i], p[i + 1] - p0[i + 1], p[i + 2] - p0[i + 2]);
          if (p0[i + 1] > headY) head = Math.max(head, d);
          else if (p0[i + 1] < chestY) below = Math.max(below, d);
        }
        // a few millimetres of the face move; nothing below the chest does (the head stays on the neck)
        expect(head, `${body} face ${f}`).toBeGreaterThan(0.002);
        expect(below, `${body} face ${f}`).toBeLessThan(1e-4);
      }
    }
  });

  it('parses the hair cards and binds them to the pool', async () => {
    const hair = new HairData(await read('hair.bin'));
    expect(hair.styles.size).toBeGreaterThanOrEqual(9);
    for (const s of hair.styles.values()) {
      expect(s.ref.every((r) => r < data.poolSize), s.name).toBe(true);
      expect(s.src.every((v) => v < s.proxyVerts), s.name).toBe(true);
      expect(s.lods.length, s.name).toBe(3);
      for (const l of s.lods) expect(l.every((v) => v < s.verts), s.name).toBe(true);
    }
  });

  it('builds every body, build and style without a DOM', () => {
    const looks: CharacterLook[] = [];
    for (const body of ['girl', 'boy', 'woman', 'man'] as const)
      for (const topStyle of ['tshirt', 'longsleeve', 'hoodie', 'dress'] as const)
        for (const bottomStyle of ['pants', 'shorts', 'skirt'] as const)
          looks.push({ ...DEFAULT_LOOK, body, topStyle, bottomStyle, build: (['regular', 'slim', 'heavy', 'athletic'] as const)[looks.length % 4], hairStyle: (['ponytail', 'short', 'long', 'bun', 'curly', 'braids', 'bald'] as const)[looks.length % 7], accessory: (['none', 'glasses', 'cap', 'backpack', 'bow', 'headscarf', 'kippah', 'hat'] as const)[looks.length % 8], shoeStyle: (['sneakers', 'flats', 'sandals'] as const)[looks.length % 3] });
    const t0 = performance.now();
    for (const look of looks) {
      const h = acquireHuman(data, look);
      expect(h.lods.length).toBe(3);
      expect(h.mats).toContain('skin');
      expect(h.triangles[0]).toBeGreaterThan(h.triangles[2] * 3);
      const pos = h.lods[0].getAttribute('position').array as Float32Array;
      expect(pos.every((x) => Number.isFinite(x))).toBe(true);
      const sw = h.lods[0].getAttribute('skinWeight').array as Uint8Array;
      for (let i = 0; i < sw.length; i += 4) expect(sw[i] + sw[i + 1] + sw[i + 2] + sw[i + 3]).toBe(255);
      for (const g of h.lods) for (const grp of g.groups) expect(grp.materialIndex!).toBeLessThan(h.mats.length);
      releaseHuman(h);
    }
    console.log('per look ms', ((performance.now() - t0) / looks.length).toFixed(1));
  });
});
