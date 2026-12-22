import { afterAll, describe, expect, it, vi } from 'vitest';

class MemoryStorage {
  private m = new Map<string, string>();
  getItem = (k: string) => this.m.get(k) ?? null;
  setItem = (k: string, v: string) => void this.m.set(k, String(v));
  removeItem = (k: string) => void this.m.delete(k);
}
vi.stubGlobal('localStorage', new MemoryStorage());
vi.stubGlobal('sessionStorage', new MemoryStorage());
const { newProject, useStore, flushSave } = await import('../src/store/store');
const { loadProject } = await import('../src/io/storage');

describe('undo and the autosave', () => {
  afterAll(() => vi.unstubAllGlobals());

  it('what was undone after it had been saved is saved undone', () => {
    const S = useStore.getState;
    newProject('sample');
    const id = S().project.id;
    const onDisk = () => loadProjectRaw(id).buildings.length;
    S().update((d) => void (d.name = 'house'));
    flushSave();
    const n = S().project.buildings.length;
    expect(onDisk()).toBe(n);
    // a house deleted by mistake, saved, and brought back with undo just before the page is closed
    S().update((d) => void d.buildings.pop());
    flushSave();
    expect(onDisk()).toBe(n - 1);
    S().undo();
    flushSave();
    expect(onDisk()).toBe(n);
    S().redo();
    flushSave();
    expect(onDisk()).toBe(n - 1);
    expect(loadProject(id)!.buildings).toHaveLength(n - 1);
  });
});

const loadProjectRaw = (id: string) => JSON.parse(localStorage.getItem(`dhb.project.${id}`)!) as { buildings: unknown[] };
