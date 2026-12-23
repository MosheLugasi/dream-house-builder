/**
 * The photos on the walls share one texture (an atlas of square tiles), so that all of them are one draw call
 * and never cost more memory than the atlas. Pure bookkeeping: which photo is on which tile, and the coordinates
 * of a picture on it. A photo is squeezed into its square tile; the frame's shape stretches it back.
 */

/** the outermost pixels of a tile repeat its edge (smaller mip levels then do not mix with the neighbours) */
export const RIM = 4;

export class Tiles {
  /** photo → tile, longest unused first */
  private at = new Map<string, number>();
  private users = new Map<string, number>();

  constructor(
    /** tiles along each side */
    public side: number,
    private readonly most: number,
  ) {}

  /** The tile of a photo that is on the atlas, else -1. */
  find(photo: string): number {
    return this.at.get(photo) ?? -1;
  }

  /** One more frame shows it. */
  use(photo: string): void {
    this.users.set(photo, (this.users.get(photo) ?? 0) + 1);
  }

  /** One frame fewer. (Its tile stays as it is until another photo needs one.) */
  free(photo: string): void {
    const n = (this.users.get(photo) ?? 0) - 1;
    if (n > 0) this.users.set(photo, n);
    else this.users.delete(photo);
  }

  used(photo: string): boolean {
    return this.users.has(photo);
  }

  /** A tile for a new photo; -1: every tile is in use. `grow`: first make the atlas larger. */
  take(photo: string): number | 'grow' {
    const has = this.at.get(photo);
    if (has !== undefined) return has;
    const all = this.side * this.side;
    const busy = new Set(this.at.values());
    let tile = -1;
    for (let i = 0; i < all && tile < 0; i++) if (!busy.has(i)) tile = i;
    if (tile < 0) {
      for (const [p, i] of this.at) {
        if (this.users.has(p)) continue;
        this.at.delete(p);
        tile = i;
        break;
      }
    }
    if (tile < 0) return this.side < this.most ? 'grow' : -1;
    this.at.set(photo, tile);
    return tile;
  }

  forget(photo: string): void {
    this.at.delete(photo);
  }

  /** Nothing is on the atlas any more (it was made anew, `side` tiles wide). */
  clear(side = this.side): void {
    this.at.clear();
    this.side = side;
  }
}

/** What part of a photo (0…1, from its top left) fills a picture of another shape: its middle. */
export function cover(photo: number, frame: number): { u: number; v: number; w: number; h: number } {
  const w = Math.min(1, frame / photo);
  const h = Math.min(1, photo / frame);
  return { u: (1 - w) / 2, v: (1 - h) / 2, w, h };
}

/**
 * Atlas coordinates of the point (x, y) of a picture (0…1 from its bottom left). The first row of the atlas is
 * its top row.
 */
export function onTile(tile: number, side: number, px: number, part: { u: number; v: number; w: number; h: number }, x: number, y: number): [number, number] {
  const size = side * px;
  const inner = px - 2 * RIM;
  const u = part.u + x * part.w;
  const v = part.v + (1 - y) * part.h;
  return [((tile % side) * px + RIM + u * inner) / size, (Math.floor(tile / side) * px + RIM + v * inner) / size];
}
