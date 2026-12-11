import type { MiniGameDef } from '../types';
import { startRally } from './session';
import { buildRallyHq } from './venue';

/** the vehicles offered (catalog ids, first = default): any catalog vehicle with `vehicle` works */
const VEHICLES = ['car-compact', 'car-sports', 'race-gt', 'race-formula', 'moto-sport', 'go-kart', 'bicycle', 'kick-scooter'];

export const GAME: MiniGameDef = {
  id: 'rally',
  howTo: [
    'בוחרים רכב (1–8) ויוצאים מהמטה',
    'מגיעים לכל הדגלים הצבעוניים בשכונה – באיזה סדר שרוצים',
    'החץ מראה את הנקודה הקרובה; בסוף חוזרים למטה 🏁',
    '👻 רוח השיא שלך נוסעת איתך – נסו לנצח אותה!',
    'נתקעתם? R מחזיר לנקודה האחרונה',
  ],
  // seconds on one scale for every route and vehicle (see route.ts#normalisedRally)
  medals: { bronze: 165, silver: 130, gold: 105, lowerIsBetter: true, unit: 'seconds' },
  vehicles: VEHICLES,
  venue: { plot: 'n-east', build: buildRallyHq },
  start: (ctx) => startRally(ctx, GAME.vehicles ?? VEHICLES),
};
