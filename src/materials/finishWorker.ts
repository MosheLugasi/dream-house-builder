/**
 * Generates full resolution finish textures off the main thread (a module worker, see `finishes.ts`):
 * each request names a catalog finish and a resolution; the reply carries the colour, normal and
 * roughness images with their buffers transferred. Generators that draw vector shapes use an
 * OffscreenCanvas here (`textureGen.createCanvas`).
 */
import { CATALOG } from './catalog';
import { surfaceImages, type SurfaceImages } from './textureGen';

export type FinishRequest = { id: string; n: number };
export type FinishReply = { id: string; images: SurfaceImages } | { id: string; error: string };

const scope = self as unknown as Worker;
const specs = new Map(CATALOG.map((s) => [s.id, s]));

scope.onmessage = (e: MessageEvent<FinishRequest>) => {
  const { id, n } = e.data;
  const spec = specs.get(id);
  try {
    if (!spec) throw new Error('unknown finish');
    const images = surfaceImages(spec.gen(n, spec.tile[0], spec.tile[1]), spec.normalStrength ?? 1);
    const transfer: Transferable[] = [images.rgba.buffer, images.normal.buffer];
    if (images.rough) transfer.push(images.rough.data.buffer);
    scope.postMessage({ id, images } satisfies FinishReply, transfer);
  } catch (err) {
    scope.postMessage({ id, error: String(err) } satisfies FinishReply);
  }
};
