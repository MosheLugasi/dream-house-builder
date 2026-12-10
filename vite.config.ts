/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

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

export default defineConfig({
  base: './',
  plugins: [react(), chunkSizeCheck()],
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
