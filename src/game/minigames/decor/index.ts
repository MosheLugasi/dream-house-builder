import type { MiniGameDef } from '../types';
import { startDecor } from './session';
import { buildDesignStudio } from './venue';

/**
 * "תחרות עיצוב": a TV-style design contest. Every round brings a client with a theme (a princess
 * room, a jungle corner, a space room…); the player walks around an open-fronted set and chooses
 * what goes in each of its seven places (wall colour, bed, seat, lamp, a big decoration, rug, wall
 * art), then three kind judges give stars by rules shown in advance.
 */
export const GAME: MiniGameDef = {
  id: 'decor',
  howTo: [
    'בכל סיבוב מגיע לקוח עם נושא: חדר נסיכה, פינת ג׳ונגל, חדר חלל…',
    'בחדר יש 7 מקומות מסומנים – הולכים לכל אחד ובוחרים (1–6, E או לחיצה על הכפתורים)',
    'השופטת הראשונה בודקת התאמה לנושא, השני את הצבעים, וסבתא שושנה – שהחדר שלם ונעים',
    'כשהחדר מוכן – J או "📣 לשופטים!" (יש 3 דקות, זמן שנשאר = בונוס קטן)',
    'כל כוכב = 100 נקודות · אין טעויות – רק רעיונות!',
  ],
  medals: { bronze: 900, silver: 1200, gold: 1500, unit: 'points' },
  venue: { plot: 'w-south', build: buildDesignStudio },
  start: (ctx) => startDecor(ctx),
};
