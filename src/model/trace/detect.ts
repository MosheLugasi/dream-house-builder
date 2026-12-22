/**
 * Reading the walls out of a picture of a floor plan (a scan, a photo of a drawing, a screenshot). Pure.
 * With the scale known, walls are what is dark, straight, 7–45 cm thick and long; dimension lines, text and
 * furniture symbols are thinner or shorter and fall away. Gaps in a wall become doors, or windows when thin
 * lines run through them. Works for plans whose walls are filled (walls drawn as two thin lines look just like
 * cupboards and shelves: those plans are drawn over by hand).
 */

export interface GrayImage {
  w: number;
  h: number;
  /** 0 black … 255 white, row by row */
  data: Uint8Array | Uint8ClampedArray;
}

export interface FoundWall {
  /** picture pixels */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** pixels */
  thickness: number;
  openings: Array<{ type: 'door' | 'window'; /** middle, from `a` */ offset: number; width: number }>;
}

/** The working resolution, meters per pixel: a wall of 10 cm is 4 pixels thick. */
export const WORK = 0.025;

/** The brightness that separates ink from paper (Otsu), kept in a sane range. */
export function inkThreshold(img: GrayImage): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < img.data.length; i++) hist[img.data[i]]++;
  const n = img.data.length;
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v];
  let wb = 0;
  let sb = 0;
  let best = 0;
  let at = 128;
  for (let v = 0; v < 256; v++) {
    wb += hist[v];
    if (!wb) continue;
    const wf = n - wb;
    if (!wf) break;
    sb += v * hist[v];
    const d = sb / wb - (sum - sb) / wf;
    const between = wb * wf * d * d;
    if (between > best) {
      best = between;
      at = v;
    }
  }
  return Math.max(50, Math.min(190, at + 1));
}

/**
 * How far a scan is from level, radians (positive: its lines run down to the right). Turned level, the ink
 * gathers in few rows and columns; the turn with the sharpest rows and columns within ±`max` wins.
 */
export function skewOf(img: GrayImage, max = 0.09, threshold = inkThreshold(img)): number {
  const { w, h, data } = img;
  const pts: number[] = [];
  let n = 0;
  for (let i = 0; i < data.length; i++) if (data[i] < threshold) n++;
  if (n < 200) return 0;
  const every = Math.max(1, Math.floor(n / 24000));
  let k = 0;
  for (let i = 0; i < data.length; i++) if (data[i] < threshold && k++ % every === 0) pts.push(i % w, Math.floor(i / w));
  const size = Math.ceil(Math.hypot(w, h)) * 2 + 4;
  const rows = new Float64Array(size);
  const cols = new Float64Array(size);
  const sharp = (a: number): number => {
    rows.fill(0);
    cols.fill(0);
    const c = Math.cos(a);
    const s = Math.sin(a);
    for (let i = 0; i < pts.length; i += 2) {
      rows[Math.round(pts[i + 1] * c - pts[i] * s + size / 2)]++;
      cols[Math.round(pts[i] * c + pts[i + 1] * s + size / 2)]++;
    }
    let sum = 0;
    for (let i = 0; i < size; i++) sum += rows[i] * rows[i] + cols[i] * cols[i];
    return sum;
  };
  let best = 0;
  // (level already unless another turn is clearly better)
  let top = sharp(0) * 1.02;
  const search = (from: number, to: number, step: number) => {
    for (let a = from; a <= to; a += step) {
      const v = sharp(a);
      if (v > top) [top, best] = [v, a];
    }
  };
  search(-max, max, 0.005);
  search(best - 0.005, best + 0.005, 0.001);
  return best;
}

/** Lengths of the dark run each pixel belongs to, along rows (`horizontal`) or columns. */
function runs(mask: Uint8Array, w: number, h: number, horizontal: boolean): Uint16Array {
  const out = new Uint16Array(w * h);
  const outer = horizontal ? h : w;
  const inner = horizontal ? w : h;
  const at = (o: number, i: number) => (horizontal ? o * w + i : i * w + o);
  for (let o = 0; o < outer; o++) {
    let start = -1;
    for (let i = 0; i <= inner; i++) {
      const on = i < inner && mask[at(o, i)] === 1;
      if (on && start < 0) start = i;
      else if (!on && start >= 0) {
        const len = Math.min(65535, i - start);
        for (let k = start; k < i; k++) out[at(o, k)] = len;
        start = -1;
      }
    }
  }
  return out;
}

interface Band {
  /** middle across the wall, and its extent along it */
  c: number;
  t: number;
  from: number;
  to: number;
  openings: FoundWall['openings'];
}

/** Straight pieces of one direction. `m` in pixels: length and thickness limits. */
function bands(mask: Uint8Array, along: Uint16Array, across: Uint16Array, w: number, h: number, horizontal: boolean, minLen: number, maxT: number, minT: number): Band[] {
  // pixels in a long run along the wall that is not thick across it
  const on = new Uint8Array(w * h);
  for (let i = 0; i < on.length; i++) on[i] = mask[i] && along[i] >= minLen && across[i] <= maxT ? 1 : 0;
  const seen = new Uint8Array(w * h);
  const out: Band[] = [];
  const stack: number[] = [];
  for (let s = 0; s < on.length; s++) {
    if (!on[s] || seen[s]) continue;
    stack.push(s);
    seen[s] = 1;
    let n = 0;
    let sumC = 0;
    let from = Infinity;
    let to = -Infinity;
    while (stack.length) {
      const c = stack.pop()!;
      const x = c % w;
      const y = (c - x) / w;
      const u = horizontal ? x : y;
      const v = horizontal ? y : x;
      n++;
      sumC += v;
      if (u < from) from = u;
      if (u > to) to = u;
      if (x > 0 && on[c - 1] && !seen[c - 1]) (seen[c - 1] = 1), stack.push(c - 1);
      if (x < w - 1 && on[c + 1] && !seen[c + 1]) (seen[c + 1] = 1), stack.push(c + 1);
      if (y > 0 && on[c - w] && !seen[c - w]) (seen[c - w] = 1), stack.push(c - w);
      if (y < h - 1 && on[c + w] && !seen[c + w]) (seen[c + w] = 1), stack.push(c + w);
    }
    const len = to - from + 1;
    const t = n / len;
    if (t < minT) continue;
    // (short stubs between two junctions count too: they are joined to their neighbours below)
    out.push({ c: sumC / n + 0.5, t, from, to: to + 1, openings: [] });
  }
  return out;
}

export function detectWalls(img: GrayImage, mPerPx: number, threshold = inkThreshold(img)): FoundWall[] {
  const { w, h } = img;
  const px = (m: number) => m / mPerPx;
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < ink.length; i++) ink[i] = img.data[i] < threshold ? 1 : 0;
  // 1. away with everything thinner than a wall: an opening with a square of about 7 cm
  const minT = Math.max(3, Math.round(px(0.065)));
  const thick = open(ink, w, h, minT);
  const H = runs(thick, w, h, true);
  const V = runs(thick, w, h, false);
  // (short stubs beside a door count here; what stays short after joining is dropped below)
  const minLen = px(0.2);
  const maxT = px(0.5);
  const hs = bands(thick, H, V, w, h, true, minLen, maxT, minT * 0.8);
  const vs = bands(thick, V, H, w, h, false, minLen, maxT, minT * 0.8);

  // 2. pieces in one line belong to one wall: over junctions, and over doors and windows
  const join = (list: Band[], horizontal: boolean): Band[] => {
    const at = (u: number, v: number): number => {
      const x = Math.round(horizontal ? u : v);
      const y = Math.round(horizontal ? v : u);
      return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x;
    };
    /** is there a crossing wall between (or a solid block)? share of thick ink along the middle of the gap */
    const solid = (b: Band, u0: number, u1: number): number => {
      let n = 0;
      for (let u = u0; u < u1; u++) if (thick[at(u, b.c)] === 1) n++;
      return u1 > u0 ? n / (u1 - u0) : 1;
    };
    /** thin lines running along the gap within the wall's thickness: a window */
    const glazed = (b: Band, u0: number, u1: number): boolean => {
      let best = 0;
      for (let v = b.c - b.t / 2 - 1; v <= b.c + b.t / 2 + 1; v++) {
        let n = 0;
        for (let u = u0; u < u1; u++) {
          const i = at(u, v);
          if (i >= 0 && ink[i]) n++;
        }
        best = Math.max(best, n / Math.max(1, u1 - u0));
      }
      return best > 0.8;
    };
    list.sort((a, b) => a.from - b.from);
    const out: Band[] = [];
    for (const b of list) {
      let host: Band | null = null;
      for (const o of out) {
        const gap = b.from - o.to;
        if (Math.abs(o.c - b.c) > Math.max(px(0.09), Math.min(o.t, b.t) * 0.5) || gap < -px(0.1)) continue;
        const thickness = Math.max(o.t, b.t);
        if (Math.abs(o.t - b.t) > thickness * 0.6) continue;
        if (gap <= px(0.55) && solid(o, o.to, b.from) > 0.9) {
          host = o;
          break;
        }
        const win = gap >= px(0.35) && gap <= px(4.2) && glazed(o, o.to, b.from);
        // a wide gap is an opening only between two pieces that really are one line
        const line = Math.abs(o.c - b.c) <= Math.max(1.5, px(0.04)) && Math.abs(o.t - b.t) <= Math.max(1.5, px(0.04));
        const door = !win && gap >= px(0.55) && gap <= (line ? px(3.3) : px(1.5));
        if (win || door) {
          o.openings.push({ type: win ? 'window' : 'door', offset: (o.to + b.from) / 2, width: gap });
          host = o;
          break;
        }
      }
      if (host) {
        const l1 = host.to - host.from;
        const l2 = b.to - b.from;
        host.c = (host.c * l1 + b.c * l2) / (l1 + l2);
        host.t = (host.t * l1 + b.t * l2) / (l1 + l2);
        host.to = Math.max(host.to, b.to);
      } else out.push({ ...b, openings: [] });
    }
    return out;
  };
  let hw = join(hs, true);
  let vw = join(vs, false);

  // 3. the ends meet the middle of the walls they touch (also a door right beside a crossing wall)
  const meet = (list: Band[], others: Band[]) => {
    for (const b of list) {
      const snap = (end: number, dir: 1 | -1): number => {
        let best = end;
        let bd = Infinity;
        let door = false;
        for (const o of others) {
          if (b.c < o.from - o.t - b.t || b.c > o.to + o.t + b.t) continue;
          // distance from the end to the other wall's middle, outwards positive
          const d = (o.c - end) * dir;
          const near = o.t / 2 + px(0.18);
          if (Math.abs(d) <= near && Math.abs(d) < bd) {
            bd = Math.abs(d);
            best = o.c;
            door = false;
          } else if (d > near && d - o.t / 2 >= px(0.55) && d - o.t / 2 <= px(1.25) && bd === Infinity) {
            best = o.c;
            bd = d;
            door = true;
          }
        }
        if (door) {
          const face = best - (dir * (others.find((o) => o.c === best)?.t ?? 0)) / 2;
          b.openings.push({ type: 'door', offset: (end + face) / 2, width: Math.abs(face - end) });
        }
        return best;
      };
      b.from = snap(b.from, -1);
      b.to = snap(b.to, 1);
    }
  };
  meet(hw, vw);
  meet(vw, hw);

  // 4. what hangs together with nothing (a black sofa, a logo) is not a wall
  const len = (b: Band) => b.to - b.from;
  hw = hw.filter((b) => len(b) >= px(0.4));
  vw = vw.filter((b) => len(b) >= px(0.4));
  const nodes = [...hw.map((b) => ({ b, h: true })), ...vw.map((b) => ({ b, h: false }))];
  const group = nodes.map((_, i) => i);
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])));
  nodes.forEach((p, i) => {
    nodes.forEach((q, j) => {
      if (j <= i || p.h === q.h) return;
      const tol = px(0.12);
      if (p.b.c >= q.b.from - tol && p.b.c <= q.b.to + tol && q.b.c >= p.b.from - tol && q.b.c <= p.b.to + tol) group[find(i)] = find(j);
    });
  });
  const total = new Map<number, number>();
  nodes.forEach((p, i) => total.set(find(i), (total.get(find(i)) ?? 0) + len(p.b)));
  const most = Math.max(0, ...total.values());
  return nodes
    .filter((_, i) => total.get(find(i))! >= Math.max(px(3), most * 0.15))
    .map(({ b, h: hor }) => ({
      ax: hor ? b.from : b.c,
      ay: hor ? b.c : b.from,
      bx: hor ? b.to : b.c,
      by: hor ? b.c : b.to,
      thickness: b.t,
      openings: b.openings.map((o) => ({ ...o, offset: o.offset - b.from })).filter((o) => o.offset > o.width / 2 - 1 && o.offset < len(b) - o.width / 2 + 1),
    }));
}

/** Morphological opening with a k×k square (two passes of running minima / maxima). */
function open(mask: Uint8Array, w: number, h: number, k: number): Uint8Array {
  const pass = (src: Uint8Array, horizontal: boolean, erode: boolean): Uint8Array => {
    const out = new Uint8Array(w * h);
    const outer = horizontal ? h : w;
    const inner = horizontal ? w : h;
    const step = horizontal ? 1 : w;
    for (let o = 0; o < outer; o++) {
      const base = horizontal ? o * w : o;
      let count = 0;
      // window [i, i + k) for the erosion, (i − k, i] for the dilation: together they put things back in place
      if (erode) {
        for (let i = 0; i < Math.min(k, inner); i++) count += src[base + i * step];
        for (let i = 0; i < inner; i++) {
          out[base + i * step] = i + k <= inner && count === k ? 1 : 0;
          count -= src[base + i * step];
          if (i + k < inner) count += src[base + (i + k) * step];
        }
      } else {
        for (let i = 0; i < inner; i++) {
          count += src[base + i * step];
          if (i >= k) count -= src[base + (i - k) * step];
          out[base + i * step] = count > 0 ? 1 : 0;
        }
      }
    }
    return out;
  };
  return pass(pass(pass(pass(mask, true, true), false, true), true, false), false, false);
}
