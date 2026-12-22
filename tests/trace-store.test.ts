import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The picture of a real plan under a level: it must survive whatever happens to the project around it.
// The database, the picture and the canvas are stand-ins; the store is the real one.

class MemoryStorage {
  private m = new Map<string, string>();
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, String(v));
  removeItem = (k: string) => void this.m.delete(k);
}
vi.stubGlobal('localStorage', new MemoryStorage());
vi.stubGlobal('sessionStorage', new MemoryStorage());

const pictures = vi.hoisted(() => new Map<string, { blob: unknown; place: { scale: number; w: number } }>());
vi.mock('../src/io/pictures', () => ({
  getPicture: async (k: string) => pictures.get(k) ?? null,
  putPicture: async (k: string, v: never) => !!pictures.set(k, v),
  deletePicture: async (k: string) => void pictures.delete(k),
  pictureKeys: async () => [...pictures.keys()],
}));
vi.stubGlobal('createImageBitmap', async (b: { w: number }) => ({ width: b.w, height: 600, close() {} }));

const { newProject, useStore, flushSave } = await import('../src/store/store');
const { addLevel, removeLevel } = await import('../src/store/actions');
const { useTrace } = await import('../src/store/trace');
const storage = await import('../src/io/storage');

const S = () => useStore.getState();
const T = () => useTrace.getState();
const file = (w = 800) => ({ size: 1000, w }) as unknown as Blob;
const level = () => S().project.buildings[S().buildingIndex].levels[S().levelIndex].id;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('the picture under the plan', () => {
  beforeEach(() => {
    newProject('empty');
    pictures.clear();
  });
  afterAll(() => vi.unstubAllGlobals());

  it('is kept when the player goes to another floor right away, and is there on the way back', async () => {
    addLevel();
    S().setLevelIndex(0);
    await tick();
    await T().load(file());
    T().setLength(9);
    const { scale } = T().place!;
    S().setLevelIndex(1);
    await tick();
    expect(T().picture).toBeNull();
    S().setLevelIndex(0);
    await tick(5);
    expect(T().picture).not.toBeNull();
    expect(T().place!.scale).toBe(scale);
  });

  it('belongs to its floor: it goes when that floor is removed, and comes back with undo', async () => {
    addLevel();
    S().setLevelIndex(0);
    await tick();
    await T().load(file());
    await tick(450);
    const id = level();
    removeLevel(0);
    await tick(5);
    expect(level()).not.toBe(id);
    expect([T().picture, T().open]).toEqual([null, false]);
    S().undo();
    S().setLevelIndex(0);
    await tick(5);
    expect(level()).toBe(id);
    expect(T().picture).not.toBeNull();
  });

  it('goes along when the project becomes a copy (it was changed in another tab too)', async () => {
    addLevel();
    S().setLevelIndex(1);
    await tick();
    await T().load(file(700));
    S().setLevelIndex(0);
    await tick(5);
    await T().load(file());
    T().setLength(7);
    flushSave();
    const before = S().project.id;
    // another tab saves the same project, then this one is edited on
    const raw = JSON.parse(localStorage.getItem(`dhb.project.${before}`)!);
    localStorage.setItem(`dhb.project.${before}`, JSON.stringify({ ...raw, rev: 'other.1', base: raw.rev }));
    S().update((d) => void (d.name = 'x'));
    flushSave();
    expect(S().project.id).not.toBe(before);
    await tick(10);
    expect(T().picture).not.toBeNull();
    expect(T().open).toBe(true);
    S().setLevelIndex(1);
    await tick(10);
    expect(T().place!.w).toBe(700);
    // both projects have theirs
    expect(new Set([...pictures.keys()].map((k) => k.split('/')[0]))).toEqual(new Set([before, S().project.id]));
  });

  it('saves a project that was not touched yet, or the picture would have no project to come back to', async () => {
    const { id } = S().project;
    expect(storage.listProjects().some((p) => p.id === id)).toBe(false);
    await T().load(file());
    expect(storage.listProjects().some((p) => p.id === id)).toBe(true);
  });
});
