import type { FurnitureItem, Vec2 } from '../../model/types';
import { getFurniture, itemSize } from '../../catalog';
import { HELIDECK_ID, HELIPAD_SIGN_ID } from '../../model/airfields';
import { HELIDECK_NET, HELIDECK_RAIL } from '../../catalog/items/airfield';
import type { WalkWorld } from '../WalkController';
import { addSurfaces, addWalkWorldDecorator, type WalkSurface } from '../walkSurfaces';

/**
 * Helidecks in walk mode: every placed `helideck` is a standable deck (a walk surface, so the walker,
 * the helicopters and the flight model's ground all find it) with an invisible railing round it, and
 * the street sign of a roof helipad (`helipad-sign`, id = the deck's id + "-sign") is the lift up to it:
 * near the sign "🚁 לעלות למנחת" puts the walker on the deck, on the deck "⬇️ לרדת לרחוב" brings them
 * back down to the sign.
 */

export interface Deck {
  id: string;
  x: number;
  y: number;
  rotation: number;
  hw: number;
  hd: number;
  /** the deck's bottom (the roof) and its top */
  y0: number;
  top: number;
  /** the sign in the street below (absent: a deck without a lift) */
  sign?: { x: number; y: number; rotation: number; ground: number };
}

/** The helidecks of a site (site coordinates). */
export function siteDecks(props: readonly FurnitureItem[], groundAt: (x: number, y: number) => number): Deck[] {
  const signs = new Map<string, FurnitureItem>();
  for (const f of props) if (f.catalogId === HELIPAD_SIGN_ID) signs.set(f.id, f);
  const out: Deck[] = [];
  for (const f of props) {
    if (f.catalogId !== HELIDECK_ID) continue;
    const def = getFurniture(f.catalogId);
    if (!def) continue;
    const s = itemSize(def, f);
    const y0 = groundAt(f.x, f.y) + f.elevation;
    const sign = signs.get(`${f.id}-sign`);
    out.push({
      id: f.id,
      x: f.x,
      y: f.y,
      rotation: f.rotation,
      hw: s.w / 2 - HELIDECK_NET,
      hd: s.d / 2 - HELIDECK_NET,
      y0,
      top: y0 + s.h - HELIDECK_RAIL,
      ...(sign ? { sign: { x: sign.x, y: sign.y, rotation: sign.rotation, ground: groundAt(sign.x, sign.y) } } : {}),
    });
  }
  return out;
}

/** a point of a deck in its local frame → site */
export function deckPoint(d: Deck, lx: number, lz: number): Vec2 {
  const c = Math.cos(d.rotation);
  const s = Math.sin(d.rotation);
  return { x: d.x + lx * c - lz * s, y: d.y + lx * s + lz * c };
}

/** Is a site point (feet at height y) on a deck? */
export function onDeck(d: Deck, p: Vec2, y: number): boolean {
  const c = Math.cos(d.rotation);
  const s = Math.sin(d.rotation);
  const dx = p.x - d.x;
  const dy = p.y - d.y;
  const lx = dx * c + dy * s;
  const lz = -dx * s + dy * c;
  return Math.abs(lx) <= d.hw + 0.3 && Math.abs(lz) <= d.hd + 0.3 && Math.abs(y - d.top) < 1.2;
}

/** walk surfaces and railings of the decks */
export function decorateDecks(world: WalkWorld, decks: readonly Deck[]): void {
  const surfaces: WalkSurface[] = [];
  for (const d of decks) {
    surfaces.push({ id: d.id, x: d.x, y: d.y, rotation: d.rotation, hw: d.hw, hd: d.hd, y0: d.y0, top: d.top - d.y0, tag: 'platform', data: { catalogId: HELIDECK_ID } });
    const corners = [
      deckPoint(d, -d.hw, -d.hd),
      deckPoint(d, d.hw, -d.hd),
      deckPoint(d, d.hw, d.hd),
      deckPoint(d, -d.hw, d.hd),
    ];
    for (let i = 0; i < 4; i++) world.walls.push({ a: corners[i], b: corners[(i + 1) % 4], half: 0.1, y0: d.top - 0.2, y1: d.top + 1.2 });
  }
  if (surfaces.length) addSurfaces(world, surfaces);
}

interface Hooks {
  props: () => readonly FurnitureItem[];
}

const state: { hooks: Hooks | null; decks: Deck[] } = { hooks: null, decks: [] };

/** Register the walk-world decorator (once; it reads the site's props through `props`). */
export function installHelipads(props: () => readonly FurnitureItem[]): void {
  if (!state.hooks) {
    addWalkWorldDecorator((world) => {
      state.decks = siteDecks(state.hooks?.props() ?? [], world.groundAt);
      decorateDecks(world, state.decks);
    });
  }
  state.hooks = { props };
}

/** The lift's choices for a walker at `p` (feet at `y`): up from a sign, down from a deck. */
export function liftChoices(
  p: Vec2,
  y: number,
  teleport: (to: Vec2, lookYaw: number, y: number) => void,
): Array<{ id: string; label: string; icon: string; run: () => void }> {
  const out: Array<{ id: string; label: string; icon: string; run: () => void }> = [];
  for (const d of state.decks) {
    const sign = d.sign;
    if (!sign) continue;
    if (Math.hypot(p.x - sign.x, p.y - sign.y) < 3.2 && Math.abs(y - sign.ground) < 1.5) {
      out.push({
        id: `lift-up:${d.id}`,
        label: 'לעלות למנחת על הגג',
        icon: '🚁',
        run: () => {
          // step out of the lift at a corner of the deck, looking at its middle (the helicopter)
          const at = deckPoint(d, d.hw - 1.4, d.hd - 1.4);
          teleport(at, Math.atan2(at.x - d.x, at.y - d.y), d.top);
        },
      });
    } else if (onDeck(d, p, y)) {
      out.push({
        id: `lift-down:${d.id}`,
        label: 'לרדת לרחוב',
        icon: '⬇️',
        run: () => {
          // in front of the sign, back to the building
          const fx = -Math.sin(sign.rotation);
          const fy = Math.cos(sign.rotation);
          const at = { x: sign.x + fx * 1.6, y: sign.y + fy * 1.6 };
          teleport(at, Math.atan2(fx, fy), sign.ground);
        },
      });
    }
  }
  return out;
}
