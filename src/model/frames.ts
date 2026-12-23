/** The frames for the player's own photos: catalog ids and sizes (metres). */
export const PHOTO_FRAME = 'photo-frame';
export const isPhotoFrame = (catalogId: string): boolean => catalogId === PHOTO_FRAME || catalogId === `${PHOTO_FRAME}-desk`;

/** the wood and the white mount around the photo, on every side */
export const FRAME_EDGE = 0.065;

const round = (v: number) => Math.round(v * 1000) / 1000;

/** The frame a photo of this shape hangs in: about as much wall for every shape, nothing of the photo cut off. */
export function frameSize(w: number, h: number, scale = 1): { w: number; h: number } {
  const a = Math.min(2.4, Math.max(0.45, w / h || 1));
  const pw = Math.min(0.78, Math.sqrt(0.3 * a)) * scale;
  return { w: round(pw + 2 * FRAME_EDGE), h: round(pw / a + 2 * FRAME_EDGE) };
}
