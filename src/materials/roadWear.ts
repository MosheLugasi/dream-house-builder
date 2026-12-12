/** Hairline fractures in the spare green channel of the shared noise tile.
 * Wrap splats at tile boundaries so a branch can cross the seam. */
export function bakeCracks(data: Uint8ClampedArray, n: number) {
  let seed = 6317;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 1; i < data.length; i += 4) data[i] = 0;
  function branch(x: number, y: number, angle: number, length: number, strength: number) {
    for (let i = 0; i < length; i++) {
      if (i % 6 === 0) angle += (random() - 0.5) * 0.95;
      const a = angle + (random() - 0.5) * 1.42;
      x += Math.cos(a) * 0.68;
      y += Math.sin(a) * 0.68;
      if (strength === 1 && i % 29 === 14) branch(x, y, angle + (random() > 0.5 ? 1 : -1), 10 + random() * 25, 0.58);
      const weight = strength * Math.min(1, i / 8, (length - i) / 12);
      for (let u = Math.floor(x); u <= Math.ceil(x); u++)
        for (let v = Math.floor(y); v <= Math.ceil(y); v++) {
          const j = 4 * ((((v % n) + n) % n) * n + (((u % n) + n) % n)) + 1;
          data[j] = Math.max(data[j], 255 * weight * Math.max(0, 1 - Math.hypot(x - u, y - v)));
        }
    }
  }
  for (let i = 0; i < 6; i++) branch(random() * n, random() * n, random() * Math.PI * 2, 56 + random() * 94, 1);
}
