import type { MiniGameDef } from '../types';
import { startCooking } from './session';
import { buildCookingShow } from './venue';

/**
 * "מטבח השף": a cooking show against the clock. Orders arrive one after the other (easy salads and
 * lemonade first, pizza and cookies later); each is a recipe – a sequence of kitchen stations. On
 * the stove and in the oven the dish is taken out when it is golden. Three judges taste every dish.
 */
export const GAME: MiniGameDef = {
  id: 'cooking',
  howTo: [
    'הזמנה מגיעה – המתכון מופיע למעלה: באילו תחנות לעבור ובאיזה סדר',
    'החץ מוביל לתחנה הבאה · E – לעבוד בתחנה (להוציא מהמקרר, לחתוך, לערבב…)',
    'בכיריים ובטאבון – לחכות שהמנה תהיה זהובה ✨ ואז ללחוץ E',
    'מגישים בדלפק – שלושה שופטים נותנים כוכבים: טעם, מהירות והגשה',
    '3 דקות – כמה שיותר מנות טעימות!',
  ],
  medals: { bronze: 1000, silver: 2000, gold: 3000, unit: 'points' },
  venue: { plot: 'w-south', build: buildCookingShow },
  start: (ctx) => startCooking(ctx),
};
