import { describe, expect, it } from 'vitest';
import { OFFLINE_LIST, bytesOf, offlineManifest, serviceWorkerSource, shortHash, type BuiltFile } from '../src/pwa/precache';
import { tierFiles } from '../src/assets/tiers';

const f = (path: string, hash = 'h-' + path, size = 100): BuiltFile => ({ path, size, hash });

describe('offline shell (precache list)', () => {
  const files = [f('index.html', 'a1'), f('assets/index-AbCd1234.js'), f('assets/Engine-XyZ_9876.js'), f('assets/index-AbCd1234.js.map'), f('manifest.webmanifest'), f('icons/icon-192.png'), f('.DS_Store'), f('notes.md')];
  const assets = [f('plants/oak.glb', 'p1', 2000), f('textures/grass/color.webp', 't1', 500), f('textures/grass/color-lo.webp', 't2', 150), f('CREDITS.md', 'c', 10)];

  it('lists the page, the built code and the public files, not maps, notes or the worker itself', () => {
    const m = offlineManifest([...files, f('sw.js'), f(OFFLINE_LIST)], assets);
    expect(m.shell[0]).toBe('./');
    expect(m.shell).toContain('index.html');
    expect(m.shell).toContain('assets/index-AbCd1234.js');
    expect(m.shell).toContain('assets/Engine-XyZ_9876.js');
    expect(m.shell).toContain('manifest.webmanifest');
    expect(m.shell).toContain('icons/icon-192.png');
    expect(m.shell).toContain(OFFLINE_LIST);
    expect(m.shell.some((p) => p.endsWith('.map') || p.endsWith('.md') || p === '.DS_Store' || p === 'sw.js')).toBe(false);
    expect(Object.keys(m.assets).sort()).toEqual(['plants/oak.glb', 'textures/grass/color-lo.webp', 'textures/grass/color.webp']);
    expect(m.assets['plants/oak.glb']).toEqual([2000, 'p1']);
  });

  it('gets a new version when any file changes, the same one otherwise', () => {
    const a = offlineManifest(files, assets);
    expect(offlineManifest([...files].reverse(), [...assets].reverse()).version).toBe(a.version);
    expect(offlineManifest(files, [...assets.slice(1), f('plants/oak.glb', 'p2', 2000)]).version).not.toBe(a.version);
    expect(offlineManifest([f('index.html', 'a2'), ...files.slice(1)], assets).version).not.toBe(a.version);
    expect(a.version).toMatch(/^[0-9a-f]{8}$/);
    expect(shortHash('x')).not.toBe(shortHash('y'));
  });

  it('writes the worker with its lists in front of the template', () => {
    const m = offlineManifest(files, assets);
    const src = serviceWorkerSource(m, '/* template */');
    expect(src).toContain(`const VERSION = "${m.version}";`);
    expect(src).toContain('"assets/Engine-XyZ_9876.js"');
    expect(src).toContain('"plants/oak.glb":"p1"');
    expect(src.trim().endsWith('/* template */')).toBe(true);
  });

  it('counts the bytes of a tier for the offline download', () => {
    const m = offlineManifest(files, assets);
    const names = Object.keys(m.assets);
    expect(bytesOf(m, tierFiles(names, 'standard'))).toBe(2500);
    expect(bytesOf(m, tierFiles(names, 'lite'))).toBe(2150);
  });
});
