/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { OFFLINE_LIST, offlineManifest, serviceWorkerSource, type BuiltFile } from './src/pwa/precache.ts';
import { inlinedWasm } from './src/physics/wasm.ts';

// Every chunk should stay under 2 MB.
const CHUNK_WARN_KB = 2000;
function chunkSizeCheck(): Plugin {
  return {
    name: 'chunk-size-check',
    apply: 'build',
    generateBundle(_, bundle) {
      for (const c of Object.values(bundle)) {
        if (c.type === 'chunk' && Buffer.byteLength(c.code) > CHUNK_WARN_KB * 1000)
          this.warn(`chunk ${c.fileName} is ${Math.round(Buffer.byteLength(c.code) / 1000)} kB (more than ${CHUNK_WARN_KB} kB): split it`);
      }
    },
  };
}

// Rapier (the walk-mode physics) ships its WebAssembly as base64 text inside its script (4.3 MB). Builds
// take it out into a gzipped file of its own (see src/physics/wasm.ts); the dev server and the tests use
// the package as it is.
function rapierWasm(): Plugin {
  return {
    name: 'rapier-wasm',
    apply: 'build',
    transform: {
      filter: { id: /rapier3d-compat[\\/]dist[\\/]rapier\.mjs$/ },
      handler(code) {
        const w = inlinedWasm(code);
        if (!w) {
          this.warn('no inlined WebAssembly found in the Rapier package: it stays in the script');
          return null;
        }
        const ref = this.emitFile({ type: 'asset', name: 'rapier.bin', source: gzipSync(Buffer.from(w.base64, 'base64'), { level: 9 }) });
        const open = JSON.stringify(resolve(import.meta.dirname, 'src/physics/wasm.ts'));
        return {
          code: `import{openWasm as dhbOpenWasm}from${open};${code.slice(0, w.start)}dhbOpenWasm(import.meta.ROLLUP_FILE_URL_${ref})${code.slice(w.end)}`,
          map: null,
        };
      },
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
  plugins: [react(), rapierWasm(), chunkSizeCheck(), offlineShell()],
  build: {
    // (chunkSizeCheck above)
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
