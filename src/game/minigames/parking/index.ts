import type { MiniGameDef } from '../types';
import { startParking } from './session';
import { buildParkingLot } from './venue';

/** the vehicles offered (catalog ids, first = default): any catalog vehicle with `vehicle` works */
const VEHICLES = ['car-compact', 'car-family', 'car-taxi', 'car-pickup', 'minibus'];

export const GAME: MiniGameDef = {
  id: 'parking',
  howTo: [
    'בוחרים רכב (1–5) ונוהגים במגרש החנייה',
    '5 משימות: ישר, בין מכוניות, ברוורס, מקבילה וקונוסים',
    'עוצרים בתוך המלבן הצהוב – הוא נהיה ירוק',
    'נקודות על חנייה באמצע, ישרה ומהירה',
    'C – מבט מלמעלה',
  ],
  medals: { bronze: 450, silver: 650, gold: 820, unit: 'points' },
  vehicles: VEHICLES,
  venue: { plot: 'w-mid', build: buildParkingLot },
  start: (ctx) => startParking(ctx, GAME.vehicles ?? VEHICLES),
};
