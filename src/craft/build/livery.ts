/**
 * The paint of a design: colours, patterns, symbols and words, drawn on a canvas that is wrapped round the body
 * (u = tail → nose, v = from the top line over the left side, under the belly and up the right side).
 *
 * Everything is drawn in metres on a side of the body laid flat (x from the tail to the nose, y from the top line
 * down), once for the left and once for the right, so nothing is stretched and words read the right way round on
 * both. The same drawings make the buttons of the workshop. Without a DOM (tests) there is simply no picture.
 */
import * as THREE from 'three';
import { getMaxAnisotropy } from '../../materials/textureGen';
import type { CraftDesign, PatternId, StickerDesign, WingDesign } from '../design';
import { sectionAt, sectionRing, wingGeo } from '../shape';

type Ctx = CanvasRenderingContext2D;

const hasDom = typeof document !== 'undefined';

// ---- the symbols (each in a box from −0.5 to 0.5, y down) ---------------------------------------------

const star = (c: Ctx, r: number, n = 5, inner = 0.42, x = 0, y = 0) => {
  c.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
    const k = i % 2 ? r * inner : r;
    c.lineTo(x + Math.cos(a) * k, y + Math.sin(a) * k);
  }
  c.closePath();
  c.fill();
};
const poly = (c: Ctx, ...pts: number[]) => {
  c.beginPath();
  for (let i = 0; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
  c.closePath();
  c.fill();
};
const disc = (c: Ctx, x: number, y: number, r: number, ry = r, rot = 0) => {
  c.beginPath();
  c.ellipse(x, y, r, ry, rot, 0, Math.PI * 2);
  c.fill();
};
const shade = (hex: string, k: number): string => {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
};

const flame = (c: Ctx) => {
  c.beginPath();
  c.moveTo(0, -0.5);
  c.bezierCurveTo(0.08, -0.25, 0.36, -0.12, 0.34, 0.16);
  c.bezierCurveTo(0.32, 0.38, 0.16, 0.5, 0, 0.5);
  c.bezierCurveTo(-0.18, 0.5, -0.34, 0.36, -0.34, 0.14);
  c.bezierCurveTo(-0.34, 0, -0.26, -0.1, -0.2, -0.2);
  c.bezierCurveTo(-0.16, -0.08, -0.1, -0.06, -0.08, -0.08);
  c.bezierCurveTo(-0.02, -0.2, -0.06, -0.34, 0, -0.5);
  c.fill();
};

const DRAW: Record<string, (c: Ctx, color: string) => void> = {
  star: (c) => star(c, 0.5),
  heart: (c) => {
    c.beginPath();
    c.moveTo(0, 0.44);
    c.bezierCurveTo(-0.62, 0.02, -0.5, -0.42, -0.24, -0.42);
    c.bezierCurveTo(-0.08, -0.42, 0, -0.3, 0, -0.2);
    c.bezierCurveTo(0, -0.3, 0.08, -0.42, 0.24, -0.42);
    c.bezierCurveTo(0.5, -0.42, 0.62, 0.02, 0, 0.44);
    c.fill();
  },
  bolt: (c) => poly(c, 0.12, -0.5, -0.3, 0.08, -0.04, 0.08, -0.14, 0.5, 0.3, -0.12, 0.04, -0.12),
  flame: (c, color) => {
    flame(c);
    c.save();
    c.translate(0, 0.16);
    c.scale(0.56, 0.6);
    c.fillStyle = shade(color, 0.55);
    flame(c);
    c.restore();
  },
  crown: (c, color) => {
    poly(c, -0.46, 0.32, -0.48, -0.26, -0.22, 0.02, 0, -0.4, 0.22, 0.02, 0.48, -0.26, 0.46, 0.32);
    c.fillStyle = shade(color, -0.35);
    c.fillRect(-0.46, 0.2, 0.92, 0.07);
    c.fillStyle = shade(color, 0.6);
    for (const x of [-0.48, 0, 0.48]) disc(c, x * 0.95, x ? -0.27 : -0.41, 0.055);
  },
  flower: (c, color) => {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      disc(c, Math.cos(a) * 0.28, Math.sin(a) * 0.28, 0.2, 0.15, a);
    }
    c.fillStyle = shade(color, color.toLowerCase() === '#ffd21a' ? -0.45 : 0.75);
    disc(c, 0, 0, 0.15);
  },
  sun: (c) => {
    star(c, 0.5, 12, 0.66);
  },
  moon: (c) => {
    c.beginPath();
    c.arc(0, 0, 0.46, 0.35 * Math.PI, 1.65 * Math.PI);
    c.bezierCurveTo(-0.14, -0.3, -0.14, 0.3, 0.209, 0.41);
    c.fill();
  },
  drop: (c) => {
    c.beginPath();
    c.moveTo(0, -0.5);
    c.bezierCurveTo(0.12, -0.18, 0.34, 0, 0.34, 0.2);
    c.arc(0, 0.17, 0.34, 0.08, Math.PI - 0.08);
    c.bezierCurveTo(-0.34, 0, -0.12, -0.18, 0, -0.5);
    c.fill();
  },
  paw: (c) => {
    disc(c, 0, 0.2, 0.25, 0.21);
    disc(c, -0.33, -0.04, 0.1, 0.14, -0.4);
    disc(c, -0.13, -0.27, 0.11, 0.15, -0.1);
    disc(c, 0.13, -0.27, 0.11, 0.15, 0.1);
    disc(c, 0.33, -0.04, 0.1, 0.14, 0.4);
  },
  shark: (c, color) => {
    // an open mouth with teeth
    c.fillStyle = '#6d1420';
    c.beginPath();
    c.moveTo(-0.5, 0.05);
    c.quadraticCurveTo(-0.05, -0.42, 0.5, -0.3);
    c.quadraticCurveTo(0.2, 0.36, -0.5, 0.05);
    c.fill();
    c.fillStyle = '#ffffff';
    for (let i = 0; i < 6; i++) {
      const t = (i + 0.4) / 6.4;
      const x = -0.42 + t * 0.84;
      const y0 = 0.02 - 0.32 * Math.sin(Math.min(1, t * 1.25) * 1.57);
      poly(c, x - 0.07, y0, x + 0.075, y0 - 0.02, x + 0.01, y0 + 0.15);
      const y1 = 0.09 + 0.07 * Math.sin(t * 3.14) - Math.max(0, t - 0.55) * 0.75;
      if (t < 0.93) poly(c, x - 0.06, y1, x + 0.065, y1 - 0.02, x + 0.02, y1 - 0.13);
    }
    c.lineWidth = 0.035;
    c.strokeStyle = color;
    c.beginPath();
    c.moveTo(-0.5, 0.05);
    c.quadraticCurveTo(-0.05, -0.42, 0.5, -0.3);
    c.quadraticCurveTo(0.2, 0.36, -0.5, 0.05);
    c.stroke();
  },
  eye: (c, color) => {
    c.fillStyle = '#ffffff';
    disc(c, 0, 0, 0.48, 0.36);
    c.fillStyle = color;
    disc(c, 0.08, 0.02, 0.24);
    c.fillStyle = '#15171c';
    disc(c, 0.1, 0.02, 0.13);
    c.fillStyle = '#ffffff';
    disc(c, 0.15, -0.05, 0.05);
  },
  circle: (c) => disc(c, 0, 0, 0.5),
  ring: (c) => {
    c.beginPath();
    c.arc(0, 0, 0.5, 0, Math.PI * 2);
    c.arc(0, 0, 0.33, 0, Math.PI * 2, true);
    c.fill();
  },
  arrow: (c) => poly(c, 0.5, 0, 0.08, -0.36, 0.08, -0.14, -0.5, -0.14, -0.5, 0.14, 0.08, 0.14, 0.08, 0.36),
  chevrons: (c) => {
    for (const x of [-0.42, -0.1, 0.22]) poly(c, x, -0.36, x + 0.14, -0.36, x + 0.3, 0, x + 0.14, 0.36, x, 0.36, x + 0.16, 0);
  },
  check: (c, color) => {
    c.fillStyle = '#ffffff';
    c.fillRect(-0.5, -0.33, 1, 0.66);
    c.fillStyle = color.toLowerCase() === '#ffffff' ? '#15171c' : color;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2 === 0) c.fillRect(-0.5 + i / 6, -0.33 + j * 0.165, 1 / 6, 0.165);
  },
  rainbow: (c) => {
    c.lineWidth = 0.075;
    ['#e8433f', '#f58a2c', '#ffd21a', '#4caf50', '#2f7fd1', '#8e4ec6'].forEach((col, i) => {
      c.strokeStyle = col;
      c.beginPath();
      c.arc(0, 0.26, 0.46 - i * 0.07, Math.PI, 0);
      c.stroke();
    });
  },
  note: (c) => {
    disc(c, -0.24, 0.3, 0.16, 0.12, -0.4);
    disc(c, 0.26, 0.2, 0.16, 0.12, -0.4);
    poly(c, -0.14, 0.3, -0.14, -0.36, 0.4, -0.48, 0.4, 0.2, 0.33, 0.2, 0.33, -0.28, -0.07, -0.19, -0.07, 0.3);
  },
  rocket: (c, color) => {
    c.fillStyle = shade(color, -0.35);
    poly(c, -0.08, -0.2, -0.36, -0.42, -0.42, -0.1);
    poly(c, -0.08, 0.2, -0.36, 0.42, -0.42, 0.1);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(0.5, 0);
    c.quadraticCurveTo(0.2, -0.24, -0.32, -0.17);
    c.lineTo(-0.32, 0.17);
    c.quadraticCurveTo(0.2, 0.24, 0.5, 0);
    c.fill();
    c.fillStyle = '#dff1fa';
    disc(c, 0.1, 0, 0.08);
    c.fillStyle = '#ff9a1f';
    poly(c, -0.33, -0.11, -0.5, 0, -0.33, 0.11);
  },
  wings: (c) => {
    for (const s of [1, -1]) {
      c.beginPath();
      c.moveTo(s * 0.06, 0.02);
      c.quadraticCurveTo(s * 0.2, -0.22, s * 0.5, -0.2);
      c.lineTo(s * 0.42, -0.08);
      c.lineTo(s * 0.45, -0.04);
      c.lineTo(s * 0.34, 0.04);
      c.lineTo(s * 0.35, 0.09);
      c.lineTo(s * 0.2, 0.12);
      c.quadraticCurveTo(s * 0.12, 0.13, s * 0.06, 0.12);
      c.fill();
    }
    star(c, 0.13, 5, 0.42, 0, 0.05);
  },
  gear: (c) => {
    c.beginPath();
    const n = 9;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const w = Math.PI / n;
      for (const [r, o] of [[0.38, -0.62], [0.5, -0.36], [0.5, 0.36], [0.38, 0.62]] as const) c.lineTo(Math.cos(a + w * o) * r, Math.sin(a + w * o) * r);
    }
    c.closePath();
    c.arc(0, 0, 0.17, 0, Math.PI * 2, true);
    c.fill();
  },
};

const FONT = "800 1px 'Heebo', 'Rubik', 'Assistant', Arial, sans-serif";

/** A sticker at the origin, `size` high, y down, reading from left to right (words: from right to left as written). */
export function drawSticker(c: Ctx, s: Pick<StickerDesign, 'kind' | 'text' | 'color'>, size: number): void {
  c.save();
  c.scale(size, size);
  c.fillStyle = s.color;
  c.lineJoin = 'round';
  if (s.kind === 'text') {
    // (canvas fonts below a few pixels are drawn badly: a large font, scaled down)
    c.scale(1 / 64, 1 / 64);
    c.font = FONT.replace('1px', '64px');
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.direction = /[\u0590-\u05ff]/.test(s.text) ? 'rtl' : 'ltr';
    c.lineWidth = 7;
    const dark = lightness(s.color) > 0.5;
    c.strokeStyle = dark ? 'rgba(20,22,28,0.75)' : 'rgba(255,255,255,0.85)';
    c.strokeText(s.text, 0, 3);
    c.fillText(s.text, 0, 3);
  } else (DRAW[s.kind] ?? DRAW.star)(c, s.color);
  c.restore();
}

const lightness = (hex: string): number => {
  const n = parseInt(hex.slice(1), 16);
  return (0.3 * ((n >> 16) & 255) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255;
};

// ---- patterns: one side laid flat, L long (x from the tail) and H high (y from the top line down) ---------

const rnd = (seed: number) => {
  let a = seed;
  return () => {
    a = (a * 16807) % 2147483647;
    return (a - 1) / 2147483646;
  };
};

export function drawPattern(c: Ctx, id: PatternId, color: string, k: number, L: number, H: number): void {
  c.save();
  c.fillStyle = color;
  c.strokeStyle = color;
  switch (id) {
    case 'none':
      break;
    case 'stripe':
      c.fillRect(-1, 0, L + 2, 0.13 * k);
      break;
    case 'stripes':
      c.fillRect(-1, 0.05 * k, L + 2, 0.13 * k);
      c.fillRect(-1, 0.21 * k, L + 2, 0.025 * k);
      break;
    case 'side': {
      const y = H * 0.44;
      const h = 0.1 * k;
      c.beginPath();
      c.moveTo(-1, y - h * 0.3);
      c.lineTo(L * 0.86, y + h * 0.25);
      c.lineTo(L * 0.98, y + h * 0.55);
      c.lineTo(L * 0.84, y + h);
      c.lineTo(-1, y + h * 1.4);
      c.fill();
      c.fillRect(-1, y + h * 1.75, L * 0.72 + 1, h * 0.28);
      break;
    }
    case 'twotone':
      c.fillRect(-1, H * (0.62 - 0.17 * k), L + 2, H);
      break;
    case 'fade': {
      const g = c.createLinearGradient(L * 0.05, 0, L * Math.min(0.98, 0.5 + 0.3 * k), 0);
      g.addColorStop(0, color);
      g.addColorStop(1, color + '00');
      c.fillStyle = g;
      c.fillRect(-1, 0, L + 2, H);
      break;
    }
    case 'flames': {
      // tongues from the nose back along the side
      for (const [col, f] of [[color, 1], [shade(color, 0.45), 0.62]] as const) {
        c.fillStyle = col;
        const len = L * 0.62 * Math.min(1.25, 0.55 + 0.45 * k) * f;
        c.beginPath();
        c.moveTo(L + 1, 0);
        c.lineTo(L - 0.1 * len, 0);
        const n = 5;
        for (let i = 0; i < n; i++) {
          const y0 = (i / n) * H * 0.62;
          const y1 = ((i + 1) / n) * H * 0.62;
          const m = (y0 + y1) / 2;
          const reach = len * [0.72, 1, 0.8, 0.95, 0.55][i];
          c.bezierCurveTo(L - len * 0.3, y0, L - reach * 0.6, m + (y1 - y0) * 0.45, L - reach, m);
          c.bezierCurveTo(L - reach * 0.5, m + (y1 - y0) * 0.7, L - len * 0.22, y1 + 0.02, L - len * 0.13, y1);
        }
        c.lineTo(L + 1, H * 0.62);
        c.fill();
      }
      break;
    }
    case 'checker': {
      const s = 0.16 * k;
      for (let i = 0; i * s < L * 0.42; i++) for (let j = 0; j * s < H; j++) if ((i + j) % 2 === 0 && i * s < L * (0.42 - 0.1 * ((j * s) / H))) c.fillRect(i * s, j * s, s * 1.01, s * 1.01);
      break;
    }
    case 'zigzag': {
      const w = 0.26 * k;
      const y = H * 0.42;
      c.lineWidth = 0.1 * k;
      c.lineJoin = 'miter';
      c.beginPath();
      for (let i = -1; i * w < L + w; i++) c.lineTo(i * w, y + (i % 2 ? -0.09 : 0.09) * k);
      c.stroke();
      break;
    }
    case 'waves': {
      c.lineWidth = 0.06 * k;
      for (let j = 0; j < 3; j++) {
        c.beginPath();
        for (let x = -0.1; x < L + 0.1; x += 0.04) c.lineTo(x, H * 0.36 + j * 0.13 * k + Math.sin((x / (0.5 * k)) * Math.PI * 2 + j * 0.8) * 0.045 * k);
        c.stroke();
      }
      break;
    }
    case 'dots': {
      const s = 0.24 * k;
      for (let j = 0; j * s * 0.86 < H; j++) for (let i = 0; i * s < L + s; i++) disc(c, (i + (j % 2) / 2) * s, (j + 0.35) * s * 0.86, s * 0.23);
      break;
    }
    case 'stars': {
      const s = 0.34 * k;
      const r = rnd(7);
      for (let j = 0; j * s < H; j++)
        for (let i = 0; i * s < L + s; i++) star(c, s * (0.18 + r() * 0.14), 5, 0.42, (i + (j % 2) / 2 + (r() - 0.5) * 0.3) * s, (j + 0.4 + (r() - 0.5) * 0.25) * s);
      break;
    }
    case 'tiger': {
      const r = rnd(11);
      const s = 0.24 * k;
      for (let x = 0; x < L; x += s) {
        const len = H * (0.34 + r() * 0.26);
        const w = s * (0.3 + r() * 0.2);
        const lean = (r() - 0.35) * 0.18;
        c.beginPath();
        c.moveTo(x - w * 0.5, -0.01);
        c.quadraticCurveTo(x - w * 0.7 + lean, len * 0.55, x + lean * 1.6, len);
        c.quadraticCurveTo(x + w * 0.5 + lean, len * 0.45, x + w * 0.5, -0.01);
        c.fill();
        if (r() > 0.45) {
          const y = H * (0.62 + r() * 0.12);
          c.beginPath();
          c.moveTo(x + s * 0.4, y + H * 0.2);
          c.quadraticCurveTo(x + s * 0.3, y + 0.05, x + s * 0.55, y - H * 0.1);
          c.quadraticCurveTo(x + s * 0.7, y + 0.06, x + s * 0.62, y + H * 0.2);
          c.fill();
        }
      }
      break;
    }
    case 'camo': {
      const r = rnd(23);
      for (const [col, n] of [[color, 1], [shade(color, 0.22), 0.7], [shade(color, -0.35), 0.5]] as const) {
        c.fillStyle = col;
        const count = Math.min(90, Math.round(((L * H) / (0.16 * k * k)) * 0.55 * n));
        for (let i = 0; i < count; i++) {
          const x = r() * L;
          const y = r() * H;
          const s = (0.13 + r() * 0.13) * k;
          c.beginPath();
          for (let q = 0; q < 9; q++) {
            const a = (q / 9) * Math.PI * 2;
            const d = s * (0.65 + r() * 0.7);
            c.lineTo(x + Math.cos(a) * d * 1.5, y + Math.sin(a) * d * 0.8);
          }
          c.closePath();
          c.fill();
        }
      }
      break;
    }
  }
  c.restore();
}

// ---- the textures ---------------------------------------------------------------------------------------

export const BODY_TEX = { w: 1024, h: 512 };

function canvas(w: number, h: number): { cv: HTMLCanvasElement; c: Ctx } | null {
  if (!hasDom) return null;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const c = cv.getContext('2d');
  return c ? { cv, c } : null;
}

function finish(cv: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(cv);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = getMaxAnisotropy();
  return t;
}

/** the body's skin; `ground` = the colour under the pattern (the paint, or the bare material) */
export function bodyTexture(d: CraftDesign, ground: string): THREE.CanvasTexture | null {
  const made = canvas(BODY_TEX.w, BODY_TEX.h);
  if (!made) return null;
  const { cv, c } = made;
  const { w, h } = BODY_TEX;
  const L = d.body.len;
  c.fillStyle = ground;
  c.fillRect(0, 0, w, h);
  // the ring's length differs along the body: patterns use the mean, stickers the ring where they sit
  let mean = 0;
  for (let i = 1; i < 10; i++) mean += sectionRing(sectionAt(d.body.st, i / 10), d.body.round) / 9;
  const side = (right: boolean, ring: number, fn: () => void) => {
    c.save();
    // x: tail → nose in metres; y: top line → belly in metres
    if (right) c.setTransform(w / L, 0, 0, -h / ring, 0, h);
    else c.setTransform(w / L, 0, 0, h / ring, 0, 0);
    c.beginPath();
    c.rect(-1, 0, L + 2, ring / 2);
    c.clip();
    fn();
    c.restore();
  };
  if (d.paint.pattern !== 'none') for (const right of [false, true]) side(right, mean, () => drawPattern(c, d.paint.pattern, d.paint.second, d.paint.scale, L, mean / 2));
  for (const s of d.stickers) {
    if (s.on !== 'body') continue;
    const ring = Math.max(0.3, sectionRing(sectionAt(d.body.st, s.u), d.body.round));
    const spots = s.both ? [s.v, 1 - s.v] : [s.v];
    // near the top line one sticker is enough
    if (s.both && Math.min(s.v, 1 - s.v) * ring < s.size * 0.4) spots.pop();
    for (const v of spots) {
      const right = v > 0.5;
      c.save();
      // seen from its own side the nose is on the left of the left flank and on the right of the right one
      c.setTransform((right ? w : -w) / L, 0, 0, (right ? -h : h) / ring, s.u * w, v * h);
      c.rotate((s.rot * Math.PI) / 180);
      drawSticker(c, s, s.size);
      c.restore();
    }
  }
  return finish(cv);
}

/** a wing with something on it: u = across the span (0 = right tip … 1 = left tip; fins: root … tip), v = leading … trailing edge */
export function wingTexture(d: CraftDesign, wing: WingDesign, ground: string): THREE.CanvasTexture | null {
  const on = d.stickers.filter((s) => s.on === wing.id);
  const trim = d.paint.pattern !== 'none';
  if (!on.length && !trim) return null;
  const made = canvas(wing.up ? 256 : 512, wing.up ? 256 : 128);
  if (!made) return null;
  const { cv, c } = made;
  const { width: w, height: h } = cv;
  c.fillStyle = ground;
  c.fillRect(0, 0, w, h);
  const span = wing.span;
  const chord = wingGeo(wing).mac;
  c.setTransform(w / span, 0, 0, h / chord, 0, 0);
  if (trim) {
    // the tips in the second colour
    c.fillStyle = d.paint.second;
    const band = Math.min(span * 0.12, 0.5 + 0.2 * d.paint.scale);
    c.fillRect(span - band, 0, band, chord);
    if (!wing.up) c.fillRect(0, 0, band, chord);
    if (d.paint.pattern === 'stripes' || d.paint.pattern === 'checker') {
      c.fillRect(span - band * 1.5, 0, band * 0.22, chord);
      if (!wing.up) c.fillRect(band * 1.28, 0, band * 0.22, chord);
    }
  }
  for (const s of on)
    for (const u of s.both && !wing.up ? [s.u, 1 - s.u] : [s.u]) {
      c.save();
      c.translate(u * span, s.v * chord);
      // seen from above with the nose away from us, the right tip is on the right
      if (wing.up) c.rotate(Math.PI / 2);
      else c.scale(-1, 1);
      c.rotate((s.rot * Math.PI) / 180);
      drawSticker(c, s, s.size);
      c.restore();
    }
  return finish(cv);
}
