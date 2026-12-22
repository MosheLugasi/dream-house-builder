/**
 * What families wish for in a house. A wish is a rule over `HouseFacts` that says how far it is
 * fulfilled, plus what the player can do about it. Always derived from the plan, never stored.
 */
import type { RoomKind } from '../../model/home/roomKind';
import { indoors, roomsOfKind, type HouseFacts, type RoomFact } from '../../model/home/facts';
import type { ItemUse } from '../../model/home/roomKind';

/** What the "add it" button of a wish does. */
export type WishFix =
  /** pick up this catalog item, ready to place (`outside`: it belongs in the garden) */
  | { do: 'item'; id: string; outside?: boolean }
  /** furnish a room of this kind (an empty one, else the best fitting) */
  | { do: 'furnish'; kind: RoomKind }
  /** draw another room */
  | { do: 'room' }
  | { do: 'window' }
  | { do: 'door' }
  | { do: 'level' }
  | { do: 'balcony' };

export interface Wish {
  id: string;
  icon: string;
  /** what they say they want */
  text: string;
  /** a home cannot do without it */
  basic?: boolean;
  /** whose wish it is, when it is not everybody's (own families): members' ids, and their names in words */
  by?: string[];
  who?: string;
  /** how much of it is there and how much they need */
  test(h: HouseFacts): { have: number; need: number };
  fix(h: HouseFacts): WishFix;
}

export interface WishState {
  wish: Wish;
  have: number;
  need: number;
  done: boolean;
}

const has = (ok: boolean): { have: number; need: number } => ({ have: ok ? 1 : 0, need: 1 });
const sum = (n: number[]): number => n.reduce((a, b) => a + b, 0);
/** is there a room without furniture to make something of? */
const emptyRoom = (h: HouseFacts): boolean => h.rooms.some((r) => r.area >= 5 && r.items.filter((f) => !f.def.stair && !f.def.lift && !f.uses.has('ceiling-lamp')).length < 2);
const makeRoom = (h: HouseFacts, kind: RoomKind): WishFix => (emptyRoom(h) ? { do: 'furnish', kind } : { do: 'room' });
const use = (id: string, icon: string, text: string, u: ItemUse, item: string, need = 1): Wish => ({
  id,
  icon,
  text,
  test: (h) => ({ have: Math.min(need, indoors(h, u).length), need }),
  fix: () => ({ do: 'item', id: item }),
});
const garden = (id: string, icon: string, text: string, us: ItemUse[], item: string, need = 1): Wish => ({
  id,
  icon,
  text,
  test: (h) => ({ have: Math.min(need, h.garden.filter((f) => us.some((u) => f.uses.has(u))).length), need }),
  fix: () => ({ do: 'item', id: item, outside: true }),
});

// ---- what every family needs ---------------------------------------------------------------------

export const beds = (n: number): Wish => ({
  id: 'beds',
  icon: '🛏️',
  text: `מיטה לכל אחד (${n})`,
  basic: true,
  test: (h) => ({ have: Math.min(n, sum(h.rooms.map((r) => r.sleeps))), need: n }),
  fix: (h) => (emptyRoom(h) ? { do: 'furnish', kind: 'bedroom' } : { do: 'item', id: n > 3 ? 'bunk-bed' : 'bed-single' }),
});
export const kitchen: Wish = {
  id: 'kitchen',
  icon: '🍳',
  text: 'מטבח עם מקרר וכיריים',
  basic: true,
  test: (h) => ({ have: (['stove', 'fridge', 'sink'] as const).filter((u) => indoors(h, u).length).length, need: 3 }),
  fix: (h) => {
    const miss = (['fridge', 'stove', 'sink'] as const).filter((u) => !indoors(h, u).length);
    return miss.length === 3 ? makeRoom(h, 'kitchen') : { do: 'item', id: { fridge: 'fridge', stove: 'kitchen-stove', sink: 'kitchen-sink' }[miss[0] ?? 'stove'] };
  },
};
const isBath = (r: RoomFact): boolean => r.items.some((f) => f.uses.has('toilet')) && r.items.some((f) => f.uses.has('wash'));
export const bathrooms = (n: number): Wish => ({
  id: n > 1 ? 'bathrooms' : 'bathroom',
  icon: '🚿',
  text: n > 1 ? 'שני חדרי אמבטיה – בלי תורים בבוקר' : 'חדר אמבטיה עם מקלחת ואסלה',
  basic: n === 1,
  test: (h) => ({ have: Math.min(n, h.rooms.filter(isBath).length), need: n }),
  fix: (h) => makeRoom(h, 'bathroom'),
});
export const table = (n: number): Wish => ({
  id: 'table',
  icon: '🍽️',
  text: `שולחן אוכל עם ${n} כיסאות`,
  basic: true,
  test: (h) => {
    // chairs count where there is a table (or an island) to sit at
    const chairs = sum(h.rooms.filter((r) => r.items.some((f) => f.uses.has('dining-table') || f.def.id === 'kitchen-island')).map((r) => sum(r.items.filter((f) => f.uses.has('dining-chair') || (f.def.id.startsWith('kset-') && f.def.seats)).map((f) => f.def.seats?.length ?? 1))));
    return { have: Math.min(n, chairs), need: n };
  },
  fix: (h) => (indoors(h, 'dining-table').length ? { do: 'item', id: 'dining-chair' } : makeRoom(h, 'dining')),
});
export const frontDoor: Wish = {
  id: 'door',
  icon: '🚪',
  text: 'דלת כניסה לבית',
  basic: true,
  test: (h) => has(h.entrance),
  fix: () => ({ do: 'door' }),
};

// ---- rooms of one's own --------------------------------------------------------------------------

export const parentsRoom: Wish = {
  id: 'parents',
  icon: '💑',
  text: 'חדר שינה להורים עם מיטה זוגית',
  test: (h) => has(h.rooms.some((r) => r.items.some((f) => f.uses.has('double-bed')))),
  fix: (h) => (emptyRoom(h) ? { do: 'furnish', kind: 'bedroom' } : { do: 'item', id: 'bed-double' }),
};
/** `n` rooms where somebody can sleep, the parents' one not counted */
export const kidsRooms = (n: number, text: string): Wish => ({
  id: 'kids-rooms',
  icon: '🧸',
  text,
  test: (h) => {
    const bedrooms = h.rooms.filter((r) => r.sleeps > 0);
    const parents = bedrooms.some((r) => r.items.some((f) => f.uses.has('double-bed'))) ? 1 : 0;
    return { have: Math.max(0, Math.min(n, bedrooms.length - parents)), need: n };
  },
  fix: (h) => makeRoom(h, 'kids'),
});
export const ownRooms = (n: number): Wish => ({
  id: 'own-rooms',
  icon: '🗝️',
  text: `חדר לכל אחת (${n})`,
  test: (h) => ({ have: Math.min(n, h.rooms.filter((r) => r.sleeps > 0).length), need: n }),
  fix: (h) => makeRoom(h, 'bedroom'),
});
/** no steps between the front door and the bed */
export const groundBed: Wish = {
  id: 'ground-bed',
  icon: '🧓',
  text: 'חדר שינה בלי מדרגות (קומת קרקע או מעלית)',
  test: (h) => has(h.rooms.some((r) => r.sleeps > 0 && (r.level === 0 || h.lift))),
  fix: (h) => (h.floors > 1 && h.rooms.some((r) => r.sleeps > 0) ? { do: 'item', id: 'lift-home' } : { do: 'furnish', kind: 'bedroom' }),
};
export const homeOffice = (n = 1): Wish => ({
  id: 'office',
  icon: '💻',
  text: n > 1 ? 'שתי פינות עבודה – שנינו עובדים מהבית' : 'פינת עבודה עם שולחן',
  test: (h) => ({ have: Math.min(n, sum(h.rooms.filter((r) => !r.kinds.includes('kids')).map((r) => r.items.filter((f) => f.uses.has('desk')).length))), need: n }),
  fix: (h) => (emptyRoom(h) ? { do: 'furnish', kind: 'office' } : { do: 'item', id: 'desk-computer' }),
});

// ---- comforts ------------------------------------------------------------------------------------

export const sofa: Wish = {
  id: 'sofa',
  icon: '🛋️',
  text: 'סלון עם ספה וטלוויזיה',
  test: (h) => {
    const best = Math.max(0, ...h.rooms.map((r) => (r.items.some((f) => f.uses.has('sofa')) ? 1 : 0) + (r.items.some((f) => f.uses.has('sofa')) && r.items.some((f) => f.uses.has('tv')) ? 1 : 0)));
    return { have: best, need: 2 };
  },
  fix: (h) => (indoors(h, 'sofa').length ? { do: 'item', id: 'tv-console' } : makeRoom(h, 'living')),
};
export const quietSofa: Wish = use('quiet-sofa', '🛋️', 'ספה נוחה לכולם', 'sofa', 'sofa-3');
export const books: Wish = use('books', '📚', 'ספרייה מלאה ספרים', 'books', 'bookshelf');
export const piano: Wish = use('piano', '🎹', 'פסנתר בבית', 'piano', 'piano-upright');
export const instruments = (n: number): Wish => use('music', '🎸', `${n} כלי נגינה`, 'music', 'guitar-acoustic-stand', n);
export const fireplace: Wish = use('fireplace', '🔥', 'אח לערבי חורף', 'fireplace', 'fireplace-mantel');
export const art = (n: number): Wish => use('art', '🖼️', `${n} תמונות על הקירות`, 'art', 'art-abstract-large', n);
export const plants = (n: number): Wish => use('plants', '🪴', `${n} עציצים בבית`, 'plant', 'plant-large', n);
export const aquarium: Wish = use('aquarium', '🐠', 'אקווריום עם דגים', 'aquarium', 'aquarium-cabinet');
export const workout: Wish = use('workout', '🏋️', 'מכשיר כושר בבית', 'workout', 'fit-exercise-bike');
export const washing: Wish = use('washing', '🧺', 'מכונת כביסה', 'washing-machine', 'washing-machine');
export const toys = (n: number): Wish => use('toys', '🪀', `${n} צעצועים ופינות משחק`, 'toys', 'play-tent', n);
export const guests: Wish = {
  id: 'guests',
  icon: '👨‍👩‍👧‍👦',
  text: 'מקום ל־8 אנשים סביב השולחן – הנכדים באים!',
  test: (h) => ({ have: Math.min(8, table(8).test(h).have), need: 8 }),
  fix: (h) => (indoors(h, 'dining-table').length ? { do: 'item', id: 'dining-chair' } : makeRoom(h, 'dining')),
};
export const pet = (id: string, text: string, icon: string, item: string): Wish => ({
  id,
  icon,
  text,
  test: (h) => has(h.garden.some((f) => f.uses.has('pet')) || indoors(h, 'pet').length > 0),
  fix: () => ({ do: 'item', id: item }),
});
export const petCorner: Wish = {
  id: 'pet-corner',
  icon: '🦴',
  text: 'מיטה או מלונה לחיות',
  test: (h) => has([...h.garden, ...h.rooms.flatMap((r) => r.items)].some((f) => /^pet-(bed|doghouse|cat-tree|rabbit-hutch)/.test(f.def.id))),
  fix: () => ({ do: 'item', id: 'pet-bed-round' }),
};

// ---- outdoors, light and space ---------------------------------------------------------------------

export const trees = (n: number): Wish => garden('garden', '🌳', `גינה עם ${n} עצים, שיחים או ערוגות`, ['tree', 'garden', 'flowers'], 'tree-fruit', n);
export const swing: Wish = garden('swing', '🛝', 'נדנדה או מגלשה בחצר', ['swing'], 'swing-set');
export const grill: Wish = garden('grill', '🍖', 'גריל למנגל בחצר', ['grill'], 'bbq-grill');
export const pool: Wish = garden('pool', '🏊', 'בריכה או ג׳קוזי בחוץ', ['pool'], 'pool-above-ground');
export const gardenSeat: Wish = garden('garden-seat', '🪑', 'פינת ישיבה בחוץ', ['outdoor-seat'], 'garden-bench');
export const balcony: Wish = {
  id: 'balcony',
  icon: '🌇',
  text: 'מרפסת לקפה של בוקר',
  test: (h) => has(h.balconies > 0),
  fix: () => ({ do: 'balcony' }),
};
export const brightLiving: Wish = {
  id: 'bright',
  icon: '☀️',
  text: 'סלון מלא אור (הרבה חלונות)',
  test: (h) => ({ have: Math.min(4, Math.floor(Math.max(0, ...roomsOfKind(h, 'living').map((r) => r.glass)))), need: 4 }),
  fix: () => ({ do: 'window' }),
};
export const bigLiving = (m2: number): Wish => ({
  id: 'big-living',
  icon: '📐',
  text: `סלון גדול (${m2} מ"ר לפחות)`,
  test: (h) => ({ have: Math.min(m2, Math.round(Math.max(0, ...roomsOfKind(h, 'living').map((r) => r.area)))), need: m2 }),
  fix: () => ({ do: 'room' }),
});
export const secondFloor: Wish = {
  id: 'upstairs',
  icon: '🪜',
  text: 'קומה שנייה עם מדרגות',
  test: (h) => ({ have: (h.floors > 1 ? 1 : 0) + (h.floors > 1 && (h.stairs || h.lift) ? 1 : 0), need: 2 }),
  fix: (h) => (h.floors > 1 ? { do: 'item', id: 'stairs-straight' } : { do: 'level' }),
};
export const playroom: Wish = {
  id: 'playroom',
  icon: '🎮',
  text: 'משחק גדול לכל החברים (כדורגל שולחן, ארקייד…)',
  test: (h) => has(indoors(h, 'ball-game').length > 0 || h.rooms.some((r) => r.items.some((f) => f.def.group === 'משחקים'))),
  fix: () => ({ do: 'item', id: 'game-foosball' }),
};

export function wishState(h: HouseFacts, wishes: readonly Wish[]): WishState[] {
  return wishes.map((wish) => {
    const { have, need } = wish.test(h);
    return { wish, have, need, done: have >= need };
  });
}

export interface Happiness {
  states: WishState[];
  done: number;
  total: number;
  /** 0…5 hearts; the basics weigh double */
  hearts: number;
  basicsMissing: WishState[];
  /** every wish came true */
  dream: boolean;
}

export function happiness(h: HouseFacts, wishes: readonly Wish[]): Happiness {
  const states = wishState(h, wishes);
  let got = 0;
  let all = 0;
  for (const s of states) {
    const w = s.wish.basic ? 2 : 1;
    all += w;
    got += w * (s.done ? 1 : Math.min(0.5, (s.have / s.need) * 0.5));
  }
  const done = states.filter((s) => s.done).length;
  const dream = done === states.length;
  return { states, done, total: states.length, hearts: dream ? 5 : Math.min(4.5, Math.floor((got / all) * 10) / 2), basicsMissing: states.filter((s) => s.wish.basic && !s.done), dream };
}
