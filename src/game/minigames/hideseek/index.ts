import type { MiniGameDef } from '../types';
import { startHideSeek } from './session';
import { buildHideGarden } from './venue';

export const GAME: MiniGameDef = {
  id: 'hideseek',
  howTo: [
    'סופרים עד 10 ליד העץ – חמישה ילדים רצים להתחבא',
    'מחפשים מאחורי שיחים, גדרות, בתי משחק ואוהלים',
    'מתקרבים לילד (או E) – מצאת אותו!',
    'מקשיבים לצחקוקים 🤭; אחרי זמן מה יש ניצוצות ✨ וחץ 💡',
    'כמה שפחות זמן – יותר טוב',
  ],
  medals: { bronze: 170, silver: 110, gold: 75, lowerIsBetter: true, unit: 'seconds' },
  venue: { plot: 'w-far', build: buildHideGarden },
  start: (ctx) => startHideSeek(ctx),
};
