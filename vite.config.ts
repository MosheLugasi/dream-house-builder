/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { OFFLINE_LIST, offlineManifest, serviceWorkerSource, type BuiltFile } from './src/pwa/precache.ts';

// Every chunk should stay under 2 MB – except Rapier (the walk-mode physics), which ships its WebAssembly
// inlined as base64 (~4.3 MB): it gets a chunk of its own, loaded only when walk mode starts.
const CHUNK_WARN_KB = 2000;
function chunkSizeCheck(): Plugin {
  return {
    name: 'chunk-size-check',
    apply: 'build',
    generateBundle(_, bundle) {
      for (const c of Object.values(bundle)) {
        if (c.type === 'chunk' && c.name !== 'rapier' && Buffer.byteLength(c.code) > CHUNK_WARN_KB * 1000)
          this.warn(`chunk ${c.fileName} is ${Math.round(Buffer.byteLength(c.code) / 1000)} kB (more than ${CHUNK_WARN_KB} kB): split it`);
      }
    },
  };
}

// Offline play (src/pwa/): after the build, list every file with a hash of its content and write the
// service worker (sw.js) and the asset list (offline-files.json) next to the page.
function offlineShell(): Plugin {
  let outDir = 'dist';
  return {
    name: 'offline-shell',
    apply: 'build',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        const publicAssets = resolve(import.meta.dirname, 'public/assets');
        const list = (dir: string, base = ''): BuiltFile[] =>
          readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
            const rel = base ? `${base}/${e.name}` : e.name;
            if (e.isDirectory()) return list(join(dir, e.name), rel);
            const bytes = readFileSync(join(dir, e.name));
            return [{ path: rel, size: bytes.length, hash: createHash('sha256').update(bytes).digest('hex').slice(0, 12) }];
          });
        const fromPublic = new Set(list(publicAssets).map((f) => f.path));
        const files: BuiltFile[] = [];
        const assets: BuiltFile[] = [];
        for (const f of list(outDir)) {
          if (f.path === 'sw.js' || f.path === OFFLINE_LIST) continue;
          const a = f.path.startsWith('assets/') ? f.path.slice(7) : null;
          if (a !== null && fromPublic.has(a)) assets.push({ ...f, path: a });
          else files.push(f);
        }
        const m = offlineManifest(files, assets);
        writeFileSync(join(outDir, OFFLINE_LIST), JSON.stringify(m));
        writeFileSync(join(outDir, 'sw.js'), serviceWorkerSource(m, readFileSync(resolve(import.meta.dirname, 'src/pwa/sw-template.js'), 'utf8')));
      },
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), chunkSizeCheck(), offlineShell()],
  build: {
    // (the built-in check would flag the Rapier chunk: chunkSizeCheck above covers the others)
    chunkSizeWarningLimit: 5000,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // big, rarely changing parts in chunks of their own (cached across deploys, loaded in parallel)
            { name: 'rapier', test: /node_modules[\\/]@dimforge[\\/]/ },
            { name: 'three', test: /node_modules[\\/]three[\\/]build[\\/]/, priority: 2 },
            { name: 'catalog', test: /[\\/]src[\\/]catalog[\\/]/, priority: 1 },
          ],
        },
      },
    },
  },
  // the catalog tests build every one of ~700 procedural items (several times for resizable ones):
  // slow CI runners need more than the default 5 s
  test: { testTimeout: 60000 },
});
