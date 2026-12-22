import { afterEach, describe, expect, it, vi } from 'vitest';
import { inlinedWasm, openWasm } from '../src/physics/wasm';

// node modules without @types/node: import them by a computed name
const nodeModule = (name: string): Promise<any> => import(/* @vite-ignore */ name);
const { readFileSync } = await nodeModule('node:fs');
const { gzipSync } = await nodeModule('node:zlib');

describe('Rapier as a file of its own', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('finds the WebAssembly inside the package the game uses', () => {
    const code: string = readFileSync(new URL('../node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs', import.meta.url), 'utf8');
    const w = inlinedWasm(code)!;
    expect(w).not.toBeNull();
    const wasm = Uint8Array.from(atob(w.base64), (c) => c.charCodeAt(0));
    expect([...wasm.subarray(0, 4)]).toEqual([0, 0x61, 0x73, 0x6d]);
    // what is left is the small script around it, and the hole sits where the start-up hands the bytes over
    expect(code.length - (w.end - w.start)).toBeLessThan(400_000);
    expect(code.slice(w.start - 16, w.start)).toBe('{module_or_path:');
    // well below the text it replaces
    expect(gzipSync(wasm).length).toBeLessThan(0.78 * gzipSync(code).length);
  });

  it('says so when a new version of the package looks different', () => {
    expect(inlinedWasm('init({ module_or_path: fetch("x.wasm") })')).toBeNull();
  });

  it.each([true, false])('unpacks the file (browser with a decompressor: %s)', async (native) => {
    // an empty module
    const wasm = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]);
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array(gzipSync(wasm))));
    if (!native) vi.stubGlobal('DecompressionStream', undefined);
    const res = await openWasm('rapier.bin');
    expect(res.headers.get('content-type')).toBe('application/wasm');
    const { instance } = await WebAssembly.instantiateStreaming(res);
    expect(instance).toBeInstanceOf(WebAssembly.Instance);
  });

  it('fails clearly when the file cannot be had', async () => {
    vi.stubGlobal('fetch', async () => new Response('gone', { status: 404 }));
    await expect(openWasm('rapier.bin')).rejects.toThrow('404');
  });
});
