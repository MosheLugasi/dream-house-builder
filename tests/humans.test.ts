import { describe, expect, it } from 'vitest';
import { HumanData } from '../src/render3d/character/human/data';
import { acquireHuman, releaseHuman } from '../src/render3d/character/human/build';
import { DEFAULT_LOOK, type CharacterLook } from '../src/render3d/characterTypes';

// node modules without @types/node: import them by a computed name
const nodeModule = (name: string): Promise<any> => import(/* @vite-ignore */ name);
const load = async () => {
  const fs = await nodeModule('node:fs');
  const zlib = await nodeModule('node:zlib');
  return new HumanData(zlib.gunzipSync(fs.readFileSync(new URL('../public/assets/people/humans.bin', import.meta.url))));
};

describe('realistic humans', async () => {
  const data = await load();

  it('parses the asset', () => {
    expect(data.poolSize).toBeGreaterThan(10000);
    expect(data.parts.body.lods.length).toBe(4);
    const s = data.spec('woman', 'regular');
    expect(s.H).toBeCloseTo(1.66, 2);
    expect(s.hipY).toBeGreaterThan(0.8);
  });

  it('builds every body, build and style without a DOM', () => {
    const looks: CharacterLook[] = [];
    for (const body of ['girl', 'boy', 'woman', 'man'] as const)
      for (const topStyle of ['tshirt', 'longsleeve', 'hoodie', 'dress'] as const)
        for (const bottomStyle of ['pants', 'shorts', 'skirt'] as const)
          looks.push({ ...DEFAULT_LOOK, body, topStyle, bottomStyle, build: (['regular', 'slim', 'heavy', 'athletic'] as const)[looks.length % 4], hairStyle: (['ponytail', 'short', 'long', 'bun', 'curly', 'braids', 'bald'] as const)[looks.length % 7], accessory: (['none', 'glasses', 'cap', 'backpack', 'bow'] as const)[looks.length % 5] });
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
