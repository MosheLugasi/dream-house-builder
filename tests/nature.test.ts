import { describe, expect, it } from 'vitest';
import { FURNITURE, resolveColors } from '../src/catalog';
import { modelPath, usedPlantFiles } from '../src/catalog/items/_modelPlants';
import { CATALOG } from '../src/materials/catalog';
import { SKY_PHOTOS } from '../src/render3d/render/PhotoSky';
import { tieredPath } from '../src/assets/loader';

// the committed files (names only: nothing is loaded) and the credits
const FILES = new Set(Object.keys(import.meta.glob('../public/assets/{plants,furniture,sky,textures}/**/*.{glb,webp}', { query: '?url' })).map((k) => k.replace('../public/assets/', '')));
const credits = Object.values(import.meta.glob<string>('../public/assets/CREDITS.md', { query: '?raw', import: 'default', eager: true }))[0];
const existsSync = (p: string) => FILES.has(p);
const asset = (p: string) => p;

describe('nature assets', () => {
  it('every plant model the catalog uses is committed with its lite copy and credited', () => {
    expect(FILES.size).toBeGreaterThan(40);
    expect(credits).toContain('## Generated plants');
    for (const def of FURNITURE) def.build({ colors: resolveColors(def) });
    const files = usedPlantFiles();
    expect(files).toEqual(expect.arrayContaining(['oak', 'bush', 'olive', 'lemon', 'ficus', 'pine', 'cypress', 'hedge', 'flowers']));
    for (const f of files) {
      expect(existsSync(asset(modelPath(f))), f).toBe(true);
      expect(existsSync(asset(tieredPath(modelPath(f), 'lite'))), `${f}-lo`).toBe(true);
      expect(credits.includes(`\`${modelPath(f).split('/').pop()}\``), `${f} in CREDITS.md`).toBe(true);
    }
  });

  it('every sky panorama and ground photo set has its lite copy', () => {
    for (const name of Object.keys(SKY_PHOTOS)) {
      expect(existsSync(asset(`sky/${name}.webp`)), name).toBe(true);
      expect(existsSync(asset(tieredPath(`sky/${name}.webp`, 'lite'))), `${name}-lo`).toBe(true);
    }
    const sets = new Set(CATALOG.flatMap((f) => (f.photo ? [f.photo.set] : [])));
    for (const set of sets) {
      for (const map of ['color', 'normal', 'rough']) {
        expect(existsSync(asset(`textures/${set}/${map}.webp`)), `${set}/${map}`).toBe(true);
        expect(existsSync(asset(`textures/${set}/${map}-lo.webp`)), `${set}/${map}-lo`).toBe(true);
      }
    }
  });
});
