/**
 * Rapier's WebAssembly as a file of its own (production builds: `rapierWasm()` in vite.config.ts takes the
 * base64 text out of the `-compat` package's script). A quarter less to download than the text, no 4 MB
 * script to parse, and the browser compiles it off the main thread while it arrives.
 *
 * The file is gzipped by the build and unpacked here, so that it is small on every static host – not all
 * of them compress WebAssembly.
 */
export async function openWasm(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`physics: ${res.status}`);
  const headers = { 'content-type': 'application/wasm' };
  if (typeof DecompressionStream !== 'undefined') return new Response(res.body.pipeThrough(new DecompressionStream('gzip')), { headers });
  // (browsers before 2023)
  const { gunzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  return new Response(gunzipSync(new Uint8Array(await res.arrayBuffer())) as Uint8Array<ArrayBuffer>, { headers });
}

/** Where the base64 text sits in the package's script: `[start, end, base64]` of the whole expression. */
export function inlinedWasm(code: string): { start: number; end: number; base64: string } | null {
  const m = /[\w$.]+\.toByteArray\("(AGFzbQ[A-Za-z0-9+/=]+)"\)\.buffer/.exec(code);
  return m ? { start: m.index, end: m.index + m[0].length, base64: m[1] } : null;
}
