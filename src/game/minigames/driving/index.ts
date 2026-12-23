import type { MiniGameDef, MiniGameSession } from '../types';

export const GAME: MiniGameDef = {
  id: 'driving',
  howTo: [
    'נוסעים אחרי החיצים הכחולים על הכביש, לפי כל חוקי הדרך',
    'שומרים על המהירות שבתמרור, עוצרים ב״עצור״ וברמזור אדום',
    'לפני פנייה מאותתים: החצים שליד מד המהירות, או ת (שמאלה) ו־ץ (ימינה)',
    'מתחילים עם 100 נקודות: כל טעות מורידה, נהיגה יפה מחזירה',
    '1–6 שחקנים בתורות, על אותו מסלול ובאותם תנאים 🏆',
  ],
  medals: { bronze: 55, silver: 75, gold: 90, unit: 'points' },
  // (no venue: it is driven on the player's own streets)
  start: (ctx) => {
    // the examiner, the route planner and the rest load when somebody plays
    let inner: MiniGameSession | null = null;
    let gone = false;
    void import('./session').then(
      (m) => {
        if (!gone) inner = m.startDriving(ctx);
      },
      (err) => {
        console.warn('driving contest unavailable', err);
        if (!gone) {
          ctx.ui.banner('לא הצלחנו לטעון את המשחק. נסו שוב 🙁', 2500);
          ctx.quit();
        }
      },
    );
    return {
      update: (dt) => inner?.update(dt),
      key: (code, down) => inner?.key?.(code, down) ?? false,
      dispose: () => {
        gone = true;
        inner?.dispose();
      },
    };
  },
};
