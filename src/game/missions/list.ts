import type { MissionDef, Npc, NpcId, PlaceRef } from './types';

/**
 * The neighbours and their 13 missions: the story of the neighbourhood party. Chapter 1 is open from
 * the start; each later mission opens when the ones it comes after are done; the party (chapter 4)
 * opens when everyone has been helped.
 */

const house = (nth: number): PlaceRef => ({ kind: 'building', of: ['house'], nth });
const COMMUNITY: PlaceRef = { kind: 'building', of: ['community'] };
const CLINIC: PlaceRef = { kind: 'building', of: ['clinic'] };
const SCHOOL: PlaceRef = { kind: 'building', of: ['school'] };
const SHOP: PlaceRef = { kind: 'building', of: ['shop'] };

export const NPCS: Record<NpcId, Npc> = {
  rina: { id: 'rina', name: 'רינה', icon: '👩‍🦰', seed: 701, top: '#e05a8a', home: house(1) },
  yossi: { id: 'yossi', name: 'יוסי הדוור', icon: '📮', seed: 702, top: '#2f6fd6', home: { kind: 'prop', of: ['mailbox'] } },
  moshe: { id: 'moshe', name: 'סבא משה', icon: '👴', seed: 703, top: '#5c9b4a', home: house(2) },
  dana: { id: 'dana', name: 'המורה דנה', icon: '👩‍🏫', seed: 704, top: '#f08a24', home: SCHOOL },
  shoshana: { id: 'shoshana', name: 'סבתא שושנה', icon: '👵', seed: 705, top: '#a77ce8', home: house(3) },
  avi: { id: 'avi', name: 'אבי החשמלאי', icon: '👷', seed: 706, top: '#f2c230', home: SHOP },
  eli: { id: 'eli', name: 'אלי הנהג', icon: '🚌', seed: 707, top: '#3b9bd6', home: { kind: 'prop', of: ['bus-stop'] } },
  farmer: { id: 'farmer', name: 'האיכר עמוס', icon: '👨‍🌾', seed: 708, top: '#9c6b3e', home: { kind: 'sign', game: 'farm' } },
  shira: { id: 'shira', name: 'שירה המוזיקאית', icon: '🎸', seed: 709, top: '#e8433a', home: COMMUNITY },
  gali: { id: 'gali', name: 'גלי הצלמת', icon: '📷', seed: 710, top: '#2bb3a3', home: { kind: 'building', of: ['cafe'] } },
};

export const MISSIONS: MissionDef[] = [
  // ---- chapter 1: getting to know the neighbours ----------------------------------------------------
  {
    id: 'lost-cat',
    chapter: 1,
    giver: 'rina',
    icon: '🐱',
    title: 'החתולה האבודה',
    intro: ['אוי, מיצי החתולה שלי נעלמה! 😿', 'היא אוהבת להתחבא בין השיחים והעצים. תעזרי לי למצוא אותה?'],
    thanks: 'מיצי! איזה כיף! תודה רבה, את גיבורה! 🐱💛',
    steps: [
      { kind: 'collect', text: 'מחפשים את מיצי ליד השיחים והעצים', icon: '🐱', count: 1, spots: { props: ['bush', 'hedge', 'tree', 'flower-bed'], near: house(1), radius: 40 }, done: 'מצאת את מיצי! 🐱' },
      { kind: 'talk', npc: 'rina', text: 'מחזירים את מיצי לרינה', say: 'מיאו! 🐱' },
    ],
    reward: { hearts: 2, sticker: '🐱' },
  },
  {
    id: 'letters',
    chapter: 1,
    giver: 'yossi',
    icon: '✉️',
    title: 'מכתבים לשכנים',
    intro: ['שלום! התיק שלי מלא מכתבים והרגל שלי כואבת 🦶', 'תחלקי 5 מכתבים לבתים בשכונה? כל מכתב – לדלת של בית אחר.'],
    thanks: 'כל המכתבים הגיעו! את הדוורית הכי מהירה בשכונה 📮',
    steps: [
      { kind: 'visit', text: 'מחלקים מכתב לכל בית (E ליד הדלת)', icon: '✉️', places: [house(0), house(1), house(2), house(3), COMMUNITY], done: 'המכתב נמסר! ✉️' },
      { kind: 'talk', npc: 'yossi', text: 'חוזרים ליוסי הדוור', say: 'סיימתי לחלק!' },
    ],
    reward: { hearts: 2, sticker: '✉️' },
  },
  {
    id: 'water-garden',
    chapter: 1,
    giver: 'moshe',
    icon: '🌷',
    title: 'הגינה הצמאה',
    intro: ['חם היום, והפרחים צמאים 🥵🌷', 'תשקי בשבילי 4 ערוגות? פשוט עוברים ליד כל אחת עם המזלף.'],
    thanks: 'תראי איך הפרחים מחייכים! תודה, גננית קטנה 🌸',
    steps: [
      { kind: 'collect', text: 'משקים 4 ערוגות פרחים', icon: '💧', count: 4, spots: { props: ['flower-bed', 'planter'], near: house(2), radius: 45 }, done: 'הפרחים שתו! 💧🌷' },
      { kind: 'talk', npc: 'moshe', text: 'מספרים לסבא משה', say: 'כל הפרחים קיבלו מים!' },
    ],
    reward: { hearts: 2, sticker: '🌷' },
  },
  {
    id: 'litter',
    chapter: 1,
    giver: 'dana',
    icon: '♻️',
    title: 'שכונה נקייה',
    intro: ['הרוח פיזרה בקבוקים וניירות ליד בית הספר 🍃', 'תאספי 6 חתיכות ותביאי אותן לפח המיחזור?'],
    thanks: 'איזו שכונה נקייה ויפה! כל הכבוד ♻️💚',
    steps: [
      { kind: 'collect', text: 'אוספים 6 חתיכות לכלוך', icon: '🥤', count: 6, spots: { near: SCHOOL, radius: 28 }, done: 'נאסף! 🧺' },
      { kind: 'visit', text: 'זורקים לפח המיחזור (E)', icon: '♻️', places: [{ kind: 'prop', of: ['recycling-bins', 'trash-bin'] }], done: 'למיחזור! ♻️' },
      { kind: 'talk', npc: 'dana', text: 'חוזרים למורה דנה', say: 'השכונה נקייה!' },
    ],
    reward: { hearts: 3, sticker: '♻️' },
  },
  // ---- chapter 2: the neighbours need a hand --------------------------------------------------------
  {
    id: 'groceries',
    chapter: 2,
    giver: 'shoshana',
    icon: '🛒',
    title: 'קניות לסבתא',
    intro: ['מתוקה, נגמר לי החלב והלחם 🥛🍞', 'תקפצי בשבילי למרכול? אני מחכה כאן.'],
    thanks: 'תודה חמודה! עכשיו אפשר לאפות עוגה למסיבה 🎂',
    after: ['letters'],
    steps: [
      { kind: 'visit', text: 'קונים חלב ולחם במרכול (E ליד הדלת)', icon: '🛒', places: [SHOP], done: 'קנית! 🥛🍞' },
      { kind: 'talk', npc: 'shoshana', text: 'מביאים את הקניות לסבתא שושנה', say: 'הבאתי חלב ולחם!' },
    ],
    reward: { hearts: 2, sticker: '🛒' },
  },
  {
    id: 'street-lamps',
    chapter: 2,
    giver: 'avi',
    icon: '💡',
    title: 'פנסי הרחוב',
    intro: ['כמה פנסי רחוב התקלקלו 🔧', 'תעזרי לי לתקן 4 פנסים לפני שיחשיך? עוברים ליד כל פנס.'],
    thanks: 'עכשיו כל הרחוב מואר בלילה! תודה, חשמלאית 💡',
    after: ['water-garden'],
    steps: [
      { kind: 'collect', text: 'מתקנים 4 פנסי רחוב (לפני הלילה!)', icon: '🔧', count: 4, spots: { props: ['street-lamp'], near: SHOP, radius: 40 }, done: 'הפנס תוקן! 💡' },
      { kind: 'talk', npc: 'avi', text: 'מספרים לאבי החשמלאי', say: 'כל הפנסים דולקים!' },
    ],
    reward: { hearts: 2, sticker: '💡' },
  },
  {
    id: 'grandma-clinic',
    chapter: 2,
    giver: 'shoshana',
    icon: '🏥',
    title: 'סבתא למרפאה',
    intro: ['יש לי תור לרופאה במרפאת השכונה 🩺', 'תסיעי אותי? צריך מכונית – יש כמה חונות ברחוב.'],
    thanks: 'הגענו בזמן! איזו נהגת זהירה 🚗💜',
    after: ['groceries'],
    steps: [
      { kind: 'ride', text: 'נוהגים במכונית עד סבתא שושנה', to: house(3), vehicles: ['car', 'bus'] },
      { kind: 'ride', text: 'מסיעים את סבתא למרפאה', to: CLINIC, vehicles: ['car', 'bus'], passenger: 'shoshana' },
    ],
    reward: { hearts: 3, sticker: '🏥' },
  },
  {
    id: 'school-bus',
    chapter: 2,
    giver: 'eli',
    icon: '🚌',
    title: 'אוטובוס בית הספר',
    intro: ['אני חולה היום 🤧 והילדים מחכים בתחנות!', 'תנהגי במיניבוס, תאספי אותם משתי התחנות ותביאי לבית הספר?'],
    thanks: 'כל הילדים הגיעו לבית הספר! נהגת אוטובוס אלופה 🚌',
    after: ['litter'],
    steps: [
      { kind: 'ride', text: 'עוצרים במיניבוס בשתי תחנות האוטובוס', to: SCHOOL, vehicles: ['bus'], stops: [{ kind: 'prop', of: ['bus-stop'], nth: 0 }, { kind: 'prop', of: ['bus-stop'], nth: 1 }] },
    ],
    reward: { hearts: 3, sticker: '🚌' },
  },
  // ---- chapter 3: getting ready for the party -------------------------------------------------------
  {
    id: 'eggs',
    chapter: 3,
    giver: 'farmer',
    icon: '🥚',
    title: 'ביצים בחווה',
    intro: ['התרנגולות הטילו ביצים בכל מקום! 🐔', 'תאספי 6 ביצים? צריך אותן לעוגה של המסיבה.'],
    thanks: 'שש ביצים שלמות! איזה עדינה את 🥚',
    after: ['lost-cat', 'street-lamps'],
    steps: [
      { kind: 'collect', text: 'אוספים 6 ביצים בחווה', icon: '🥚', count: 6, spots: { props: ['farm-hay-bale', 'farm-crates', 'farm-coop', 'farm-bed'], near: { kind: 'sign', game: 'farm' }, radius: 25 }, done: 'ביצה! 🥚' },
      { kind: 'talk', npc: 'farmer', text: 'מביאים את הביצים לעמוס', say: 'הנה הביצים!' },
    ],
    reward: { hearts: 2, sticker: '🥚' },
  },
  {
    id: 'decorate',
    chapter: 3,
    giver: 'dana',
    icon: '🎈',
    title: 'מקשטים את המרכז הקהילתי',
    intro: ['המסיבה תהיה ליד המרכז הקהילתי! 🎉', 'תתלי 5 קישוטים ברחבה? יש סימנים איפה לתלות.'],
    thanks: 'איזה יופי! הרחבה נראית כמו יום הולדת 🎈',
    after: ['school-bus'],
    steps: [
      {
        kind: 'visit',
        text: 'תולים 5 קישוטים ברחבה (E)',
        icon: '🎈',
        places: [0, 1, 2, 3, 4].map((i): PlaceRef => ({ kind: 'plot', plot: 'n-mid', x: [8, 16, 24, 32, 40][i], y: [34, 36, 37, 36, 34][i] })),
        done: 'קישוט נתלה! 🎈',
      },
    ],
    reward: { hearts: 2, sticker: '🎈' },
  },
  {
    id: 'music-notes',
    chapter: 3,
    giver: 'shira',
    icon: '🎵',
    title: 'התווים שהתפזרו',
    intro: ['הרוח העיפה את דפי השיר של המסיבה! 🎶', 'תמצאי 7 תווים מוזיקליים שהתפזרו בשכונה?'],
    thanks: 'עכשיו אפשר לנגן את השיר במסיבה! 🎸🎵',
    after: ['grandma-clinic'],
    steps: [
      { kind: 'collect', text: 'מוצאים 7 תווים בשכונה', icon: '🎵', count: 7, spots: { near: COMMUNITY, radius: 70 }, done: 'תו! 🎵' },
      { kind: 'talk', npc: 'shira', text: 'מביאים את התווים לשירה', say: 'מצאתי את כל התווים!' },
    ],
    reward: { hearts: 2, sticker: '🎵' },
  },
  {
    id: 'photo-hunt',
    chapter: 3,
    giver: 'gali',
    icon: '📸',
    title: 'אלבום השכונה',
    intro: ['אני מכינה אלבום תמונות למסיבה 📸', 'תצלמי (P) ארבעה מקומות: גלגל הענק, בית הספר, החווה והאגם?'],
    thanks: 'תמונות מהממות! האלבום מוכן 🖼️',
    after: ['decorate'],
    steps: [
      { kind: 'photo', text: 'מצלמים (P) ליד כל מקום', places: [{ kind: 'sign', game: 'amusement' }, SCHOOL, { kind: 'sign', game: 'farm' }, { kind: 'sign', game: 'fishing' }] },
      { kind: 'talk', npc: 'gali', text: 'מראים את התמונות לגלי', say: 'הנה התמונות!' },
    ],
    reward: { hearts: 2, sticker: '📸' },
  },
  // ---- chapter 4: the party ---------------------------------------------------------------------------
  {
    id: 'party',
    chapter: 4,
    giver: 'shira',
    icon: '🎉',
    title: 'מסיבת השכונה!',
    intro: ['עזרת לכל השכונה – והכול מוכן! 🥳', 'בואי למסיבה ברחבת המרכז הקהילתי – כולם מחכים לך!'],
    thanks: 'הידד! זו המסיבה הכי שמחה שהייתה פה – והכול בזכותך! 🎉💛',
    after: ['lost-cat', 'letters', 'water-garden', 'litter', 'groceries', 'street-lamps', 'grandma-clinic', 'school-bus', 'eggs', 'decorate', 'music-notes', 'photo-hunt'],
    steps: [{ kind: 'visit', text: 'באים לרחבת המסיבה (E)', icon: '🎉', places: [{ kind: 'plot', plot: 'n-mid', x: 24, y: 35 }], done: '🎉 הפתעה!' }],
    reward: { hearts: 5, sticker: '🎉' },
  },
];

export const missionById = (id: string): MissionDef | undefined => MISSIONS.find((m) => m.id === id);
