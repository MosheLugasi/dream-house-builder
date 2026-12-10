/**
 * "מטבח השף" – pure rules (no three.js): kitchen stations, recipes, the order queue and how the
 * judges rate a dish. Nothing is ever "wrong": a dish that took long or got a bit too brown still
 * gets at least one star.
 */

export type StationId = 'fridge' | 'board' | 'bowl' | 'stove' | 'oven' | 'blender' | 'serve';

export interface Station {
  id: StationId;
  name: string;
  icon: string;
  /** the verb on the action button */
  verb: string;
  /** catalog items that can be this station (the first one is built when the venue lost it) */
  catalogIds: string[];
  /** seconds the action takes (cooking stations use `cook` instead) */
  seconds: number;
  /** cooking: the dish is ready inside a window and the player takes it out */
  cook?: boolean;
  /** plot-local default (venue) position and plan rotation */
  at: [number, number, number];
  /** stands on another item (mixer and blender on a counter) */
  elevation?: number;
}

export const STATIONS: Station[] = [
  { id: 'fridge', name: 'מקרר', icon: '🧊', verb: 'להוציא מצרכים', catalogIds: ['fridge'], seconds: 0.8, at: [4, 10, 0] },
  { id: 'board', name: 'קרש חיתוך', icon: '🔪', verb: 'לחתוך', catalogIds: ['kitchen-island'], seconds: 2.0, at: [8, 14, 0] },
  { id: 'bowl', name: 'מיקסר', icon: '🥣', verb: 'לערבב', catalogIds: ['appl-stand-mixer'], seconds: 2.0, at: [12, 10, 0], elevation: 0.9 },
  { id: 'stove', name: 'כיריים', icon: '🍳', verb: 'לטגן', catalogIds: ['kitchen-stove'], seconds: 0, cook: true, at: [15.5, 10, 0] },
  { id: 'blender', name: 'בלנדר', icon: '🥤', verb: 'לטחון', catalogIds: ['appl-blender'], seconds: 1.8, at: [19, 10, 0], elevation: 0.9 },
  { id: 'oven', name: 'טאבון', icon: '🔥', verb: 'לאפות', catalogIds: ['fire-pizza-oven'], seconds: 0, cook: true, at: [21.6, 14.5, Math.PI / 2] },
  { id: 'serve', name: 'דלפק הגשה', icon: '🔔', verb: 'להגיש לשופטים', catalogIds: ['cafe-counter'], seconds: 0.6, at: [12, 19.5, Math.PI] },
];

export const station = (id: StationId): Station => STATIONS.find((s) => s.id === id)!;

export interface Recipe {
  id: string;
  name: string;
  icon: string;
  /** what comes out of the fridge */
  ingredients: string;
  /** the stations in order (the last one is always 'serve') */
  steps: StationId[];
  /** first orders are the easy ones */
  level: 1 | 2 | 3;
}

export const RECIPES: Recipe[] = [
  { id: 'salad', name: 'סלט ירקות', icon: '🥗', ingredients: '🥒🍅', steps: ['fridge', 'board', 'serve'], level: 1 },
  { id: 'lemonade', name: 'לימונדה', icon: '🍋', ingredients: '🍋🧊', steps: ['fridge', 'blender', 'serve'], level: 1 },
  { id: 'omelet', name: 'חביתה', icon: '🍳', ingredients: '🥚', steps: ['fridge', 'bowl', 'stove', 'serve'], level: 2 },
  { id: 'pancakes', name: 'פנקייקים', icon: '🥞', ingredients: '🥚🥛', steps: ['fridge', 'bowl', 'stove', 'serve'], level: 2 },
  { id: 'pizza', name: 'פיצה', icon: '🍕', ingredients: '🧀🍅', steps: ['fridge', 'bowl', 'oven', 'serve'], level: 2 },
  { id: 'smoothie', name: 'שייק פירות', icon: '🍓', ingredients: '🍓🍌', steps: ['fridge', 'board', 'blender', 'serve'], level: 2 },
  { id: 'cookies', name: 'עוגיות', icon: '🍪', ingredients: '🧈🥚', steps: ['fridge', 'bowl', 'oven', 'serve'], level: 3 },
  { id: 'veggie-pizza', name: 'פיצה ירקות', icon: '🫑', ingredients: '🧀🫑🍅', steps: ['fridge', 'board', 'bowl', 'oven', 'serve'], level: 3 },
];

export const recipe = (id: string): Recipe => RECIPES.find((r) => r.id === id)!;

/** The n-th order of a round (0-based): easy ones first, never the same dish twice in a row. */
export function nextOrder(n: number, last: string | null, rand: () => number): Recipe {
  const level = n < 2 ? 1 : n < 4 ? 2 : 3;
  let pool = RECIPES.filter((r) => r.level <= level && r.level >= Math.min(level, 2) - 1 && r.id !== last);
  if (!pool.length) pool = RECIPES.filter((r) => r.id !== last);
  return pool[Math.floor(rand() * pool.length) % pool.length];
}

/** Cooking on the stove / in the oven: 0…1 of the way; golden in [GOLD_FROM, GOLD_TO]. */
export const COOK_SECONDS = 6;
export const GOLD_FROM = 0.55;
export const GOLD_TO = 0.85;
export type Doneness = 'raw' | 'golden' | 'brown';

export function doneness(f: number): Doneness {
  return f < GOLD_FROM ? 'raw' : f <= GOLD_TO ? 'golden' : 'brown';
}

/** a reasonable time for a recipe (walking between stations included) */
export function parTime(r: Recipe): number {
  return 9 + r.steps.length * 5;
}

export interface DishRating {
  /** 1…3 stars from each of the three judges, summed (3…9) */
  stars: number;
  /** per judge */
  judges: [number, number, number];
  points: number;
  speedBonus: number;
}

/**
 * The judges: taste (golden = 3, a bit brown = 2, not cooked = 3 for cold dishes), speed (within par = 3,
 * up to twice par = 2, slower = 1), and presentation (3, minus one for every wrong-station try beyond
 * two, at least 1). Points: 40 per star + up to 100 for speed.
 */
export function rateDish(r: Recipe, seconds: number, cooked: Doneness | null, wrongTries: number): DishRating {
  const taste = cooked === null || cooked === 'golden' ? 3 : 2;
  const par = parTime(r);
  const speed = seconds <= par ? 3 : seconds <= par * 2 ? 2 : 1;
  const show = Math.max(1, 3 - Math.max(0, wrongTries - 2));
  const stars = taste + speed + show;
  const speedBonus = Math.round(Math.max(0, Math.min(100, (par - seconds) * 6)));
  return { stars, judges: [taste, speed, show], points: stars * 40 + speedBonus + r.steps.length * 10, speedBonus };
}

export const ROUND_SECONDS = 180;

/** The station the order needs now (null when done). */
export function nextStep(r: Recipe, done: number): StationId | null {
  return done < r.steps.length ? r.steps[done] : null;
}
