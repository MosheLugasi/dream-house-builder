/**
 * "תחרות עיצוב" – pure rules (no three.js): the themes, the room's slots with their options (real
 * catalog items in theme colours) and the three judges' clear, kind scoring rules.
 */

export type ThemeId = 'princess' | 'jungle' | 'space' | 'reading' | 'ocean' | 'party';
/** the colour family of an option (the colour judge looks at these) */
export type Tone = 'pink' | 'green' | 'dark' | 'warm' | 'blue' | 'bright';

export interface DecorTheme {
  id: ThemeId;
  name: string;
  icon: string;
  /** what the client asked for, in one sentence */
  brief: string;
  /** the colour families that suit the theme (first = the main one) */
  tones: Tone[];
}

export const THEMES: DecorTheme[] = [
  { id: 'princess', name: 'חדר של נסיכה', icon: '👑', brief: 'מאיה רוצה חדר רך, ורוד ונוצץ כמו בארמון', tones: ['pink', 'bright'] },
  { id: 'jungle', name: 'פינת ג׳ונגל', icon: '🌴', brief: 'יואב אוהב חיות וצמחים – חדר ירוק כמו ביער', tones: ['green', 'warm'] },
  { id: 'space', name: 'חדר חלל', icon: '🚀', brief: 'נועה חולמת להיות אסטרונאוטית – כוכבים ושמיים כהים', tones: ['dark', 'blue'] },
  { id: 'reading', name: 'פינת קריאה נעימה', icon: '📚', brief: 'סבא רוצה מקום חמים ושקט לקרוא בו ספרים', tones: ['warm', 'green'] },
  { id: 'ocean', name: 'חדר ים', icon: '🌊', brief: 'דני גולש על הגלים – חדר תכלת ורענן כמו חוף ים', tones: ['blue', 'bright'] },
  { id: 'party', name: 'חדר מסיבות', icon: '🎉', brief: 'מסיבת יום הולדת! צבעים שמחים, מוזיקה ואורות', tones: ['bright', 'pink'] },
];

export type SlotId = 'wall' | 'bed' | 'seat' | 'lamp' | 'deco' | 'rug' | 'art';

export interface DecorOption {
  id: string;
  name: string;
  /** catalog item placed in the room (absent for the wall paint) */
  catalogId?: string;
  colors?: Record<string, string>;
  /** the wall colour (wall slot only) */
  paint?: string;
  /** the themes this option belongs to */
  themes: ThemeId[];
  tone: Tone;
}

export interface DecorSlot {
  id: SlotId;
  name: string;
  icon: string;
  /** room-local meters: x east (0…ROOM.w), y south from the back wall (0…ROOM.d); the open side is south */
  x: number;
  y: number;
  /** plan rotation of the item placed there */
  rotation: number;
  /** wall items hang this high */
  elevation?: number;
  options: DecorOption[];
}

/** the room: an open-fronted set, 7 × 5 m, back wall to the north */
export const ROOM = { w: 7, d: 5, wallH: 2.7 };

const FACE_S = 0;
const FACE_E = -Math.PI / 2;
const FACE_W = Math.PI / 2;

export const SLOTS: DecorSlot[] = [
  {
    id: 'wall',
    name: 'צבע הקירות',
    icon: '🎨',
    x: 0.9,
    y: 4.3,
    rotation: FACE_S,
    options: [
      { id: 'wall-pink', name: 'ורוד סוכרייה', paint: '#f5bfd2', themes: ['princess'], tone: 'pink' },
      { id: 'wall-leaf', name: 'ירוק עלים', paint: '#9fcf8f', themes: ['jungle'], tone: 'green' },
      { id: 'wall-night', name: 'כחול לילה', paint: '#27305a', themes: ['space'], tone: 'dark' },
      { id: 'wall-cream', name: 'קרם חמים', paint: '#ecd6b4', themes: ['reading'], tone: 'warm' },
      { id: 'wall-sky', name: 'תכלת ים', paint: '#98d0ec', themes: ['ocean'], tone: 'blue' },
      { id: 'wall-sun', name: 'צהוב שמש', paint: '#ffd660', themes: ['party'], tone: 'bright' },
    ],
  },
  {
    id: 'bed',
    name: 'מיטה או ספה',
    icon: '🛏️',
    x: 4.3,
    y: 1.3,
    rotation: FACE_S,
    options: [
      { id: 'bed-canopy', name: 'מיטת אפריון', catalogId: 'bed2-canopy-king', colors: { frame: '#f3eef2', bedding: '#f7c3d6', throw: '#e98bb0', sheer: '#fde3ee' }, themes: ['princess'], tone: 'pink' },
      { id: 'bed-house', name: 'מיטת בית עץ', catalogId: 'bed2-house-single', colors: { frame: '#b58a5a', bedding: '#7fae6a', throw: '#e6c46a', flags: '#e2734a' }, themes: ['jungle'], tone: 'green' },
      { id: 'bed-round', name: 'מיטה עגולה כמו כוכב לכת', catalogId: 'bed2-round', colors: { fabric: '#2e3a6e', bedding: '#3c4c8c', throw: '#ffd24a' }, themes: ['space'], tone: 'dark' },
      { id: 'bed-sofa', name: 'ספת קטיפה רכה', catalogId: 'sofa-chesterfield-velvet', colors: { fabric: '#8a4b2a' }, themes: ['reading'], tone: 'warm' },
      { id: 'bed-day', name: 'מיטת יום חופית', catalogId: 'bed2-daybed', colors: { frame: '#efe4cc', bedding: '#bfe3f0', sheet: '#f5fbfd', throw: '#3a8fc0' }, themes: ['ocean'], tone: 'blue' },
      { id: 'bed-race', name: 'מיטת מכונית מרוץ', catalogId: 'bed2-racecar', colors: { frame: '#ff4f9a', stripe: '#ffe14d', bedding: '#5ec8f2' }, themes: ['party'], tone: 'bright' },
    ],
  },
  {
    id: 'seat',
    name: 'מקום לשבת',
    icon: '🪑',
    x: 5.9,
    y: 3.4,
    rotation: FACE_W + 0.5,
    options: [
      { id: 'seat-bean-pink', name: 'פוף שק ורוד', catalogId: 'bean-bag', colors: { fabric: '#f28bb5' }, themes: ['princess'], tone: 'pink' },
      { id: 'seat-egg', name: 'כיסא ביצה תלוי', catalogId: 'play-hanging-egg-chair', colors: { cushion: '#8fbf6a' }, themes: ['jungle'], tone: 'green' },
      { id: 'seat-swivel', name: 'כורסת חללית מסתובבת', catalogId: 'armchair-swivel', colors: { fabric: '#3b4f9a', legs: '#d9dde2' }, themes: ['space'], tone: 'dark' },
      { id: 'seat-wing', name: 'כורסת קריאה', catalogId: 'armchair-wingback', colors: { fabric: '#7a4a2e' }, themes: ['reading'], tone: 'warm' },
      { id: 'seat-wave', name: 'כיסא גלים', catalogId: 'chair-shell-pad', colors: { shell: '#f4fbff', seat: '#3aa6d8', base: '#d9c7a0' }, themes: ['ocean'], tone: 'blue' },
      { id: 'seat-pillows', name: 'ערימת כריות צבעונית', catalogId: 'cushion-pillow-pile', colors: { base: '#ff5fa2', top: '#ffd24a', accent: '#4fc3f7', accent2: '#7bd389' }, themes: ['party'], tone: 'bright' },
    ],
  },
  {
    id: 'lamp',
    name: 'מנורה',
    icon: '💡',
    x: 6.4,
    y: 0.6,
    rotation: FACE_S,
    options: [
      { id: 'lamp-pink', name: 'מנורה ורודה מוזהבת', catalogId: 'floor-lamp', colors: { shade: '#f7b8cc', metal: '#e8c46a' }, themes: ['princess'], tone: 'pink' },
      { id: 'lamp-tripod', name: 'מנורת חצובה מעץ', catalogId: 'lamp-tripod', colors: { shade: '#e9f2df' }, themes: ['jungle'], tone: 'green' },
      { id: 'lamp-moon', name: 'מנורת ירח', catalogId: 'lamp-globe-floor', colors: { metal: '#c9ccce', base: '#1f2340' }, themes: ['space'], tone: 'dark' },
      { id: 'lamp-reading', name: 'מנורת קריאה', catalogId: 'lamp-reading-swing', colors: { shade: '#6b3f22', metal: '#c9a35a' }, themes: ['reading'], tone: 'warm' },
      { id: 'lamp-lighthouse', name: 'מנורת מגדלור', catalogId: 'lamp-torchiere', colors: { metal: '#2a7fc0' }, themes: ['ocean'], tone: 'blue' },
      { id: 'lamp-party', name: 'מנורה צבעונית', catalogId: 'floor-lamp', colors: { shade: '#ff5fa2', metal: '#4fc3f7' }, themes: ['party'], tone: 'bright' },
    ],
  },
  {
    id: 'deco',
    name: 'קישוט גדול',
    icon: '🪴',
    x: 0.8,
    y: 2.3,
    rotation: FACE_E,
    options: [
      { id: 'deco-dollhouse', name: 'בית בובות', catalogId: 'dollhouse', colors: { walls: '#f7c6d6', roof: '#e98bb0', trim: '#ffffff' }, themes: ['princess'], tone: 'pink' },
      { id: 'deco-monstera', name: 'מונסטרה ענקית', catalogId: 'plant-monstera', colors: { pot: '#b58a5a' }, themes: ['jungle'], tone: 'green' },
      { id: 'deco-tent', name: 'אוהל אסטרונאוטים', catalogId: 'play-tent', colors: { fabric: '#27305a', accent: '#ffd24a' }, themes: ['space'], tone: 'dark' },
      { id: 'deco-books', name: 'כוננית ספרים', catalogId: 'bookshelf', colors: { wood: '#7b5538', back: '#ecd6b4' }, themes: ['reading'], tone: 'warm' },
      { id: 'deco-aquarium', name: 'אקווריום', catalogId: 'aquarium-column', themes: ['ocean'], tone: 'blue' },
      { id: 'deco-jukebox', name: 'ג׳וקבוקס', catalogId: 'music-jukebox', themes: ['party'], tone: 'bright' },
    ],
  },
  {
    id: 'rug',
    name: 'שטיח',
    icon: '🟫',
    x: 3.6,
    y: 3.6,
    rotation: FACE_S,
    options: [
      { id: 'rug-shag', name: 'שטיח שאגי ורוד', catalogId: 'rug-shag-round', colors: { main: '#f7c3d6' }, themes: ['princess'], tone: 'pink' },
      { id: 'rug-jute', name: 'שטיח קש עגול', catalogId: 'rug-jute-round', colors: { jute: '#a9c27a' }, themes: ['jungle'], tone: 'green' },
      { id: 'rug-night', name: 'שטיח שמי לילה', catalogId: 'rug', colors: { main: '#27305a', border: '#ffd24a' }, themes: ['space'], tone: 'dark' },
      { id: 'rug-persian', name: 'שטיח פרסי', catalogId: 'rug-persian-large', themes: ['reading'], tone: 'warm' },
      { id: 'rug-stripes', name: 'שטיח פסים ימי', catalogId: 'rug-striped-flatweave', colors: { base: '#eaf6fb', stripe: '#2a7fc0', accent: '#f4d35e' }, themes: ['ocean'], tone: 'blue' },
      { id: 'rug-play', name: 'שטיח משחק צבעוני', catalogId: 'rug-kids-play', themes: ['party'], tone: 'bright' },
    ],
  },
  {
    id: 'art',
    name: 'תמונה לקיר',
    icon: '🖼️',
    x: 1.6,
    y: 0,
    rotation: FACE_S,
    elevation: 1.35,
    options: [
      { id: 'art-mirror', name: 'מראה מוזהבת', catalogId: 'wall-mirror', colors: { frame: '#e8c46a' }, themes: ['princess'], tone: 'pink' },
      { id: 'art-leaves', name: 'ציור עלים', catalogId: 'wall-painting', colors: { frame: '#6b4a2e', accent: '#3f8f4f' }, themes: ['jungle'], tone: 'green' },
      { id: 'art-stars', name: 'ציור כוכבים', catalogId: 'wall-painting', colors: { frame: '#1a1d33', accent: '#ffd24a' }, themes: ['space'], tone: 'dark' },
      { id: 'art-clock', name: 'שעון קיר עתיק', catalogId: 'wall-clock', colors: { rim: '#7b5538', face: '#f3ead8' }, themes: ['reading'], tone: 'warm' },
      { id: 'art-waves', name: 'ציור גלים', catalogId: 'wall-painting', colors: { frame: '#f4fbff', accent: '#2a7fc0' }, themes: ['ocean'], tone: 'blue' },
      { id: 'art-neon', name: 'שלט ניאון', catalogId: 'lamp-neon-sign', themes: ['party'], tone: 'bright' },
    ],
  },
];

export const slotById = (id: SlotId): DecorSlot => SLOTS.find((s) => s.id === id)!;
export const optionById = (slot: SlotId, id: string): DecorOption | undefined => slotById(slot).options.find((o) => o.id === id);

/** the room as the player left it: slot → chosen option id */
export type Picks = Partial<Record<SlotId, string>>;

export interface JudgeVerdict {
  judge: string;
  icon: string;
  /** what the judge looks at, in one line (shown before judging, so the rules are clear) */
  rule: string;
  stars: number;
  /** a kind sentence about the room */
  say: string;
}

export const JUDGES = [
  { name: 'נועה המעצבת', icon: '👩‍🎨', rule: 'מתאים לנושא?', look: { seed: 501, top: '#9b5de5' } },
  { name: 'רון הצבעוני', icon: '🎨', rule: 'הצבעים מתאימים זה לזה ולנושא?', look: { seed: 502, top: '#f2b33d' } },
  { name: 'סבתא שושנה', icon: '👵', rule: 'החדר שלם ונעים?', look: { seed: 503, top: '#2bb3a3' } },
] as const;

const chosen = (picks: Picks): Array<{ slot: DecorSlot; option: DecorOption }> =>
  SLOTS.flatMap((slot) => {
    const id = picks[slot.id];
    const option = id ? slot.options.find((o) => o.id === id) : undefined;
    return option ? [{ slot, option }] : [];
  });

/** 1…5 stars from a 0…1 fraction (never fewer than 1: every judge finds something nice) */
export const starsOf = (fraction: number): number => Math.max(1, Math.min(5, Math.round(1 + Math.max(0, Math.min(1, fraction)) * 4)));

/**
 * The three judges:
 *  1. theme: how many of the 7 choices belong to the theme;
 *  2. colours: how many choices are in the theme's colour families (half credit for the second family);
 *  3. complete & cosy: how many of the 7 places were decorated (all 7 = 5 stars).
 */
export function judge(theme: DecorTheme, picks: Picks): JudgeVerdict[] {
  const list = chosen(picks);
  const n = SLOTS.length;
  const onTheme = list.filter((c) => c.option.themes.includes(theme.id));
  const toneScore = list.reduce((a, c) => a + (c.option.tone === theme.tones[0] ? 1 : theme.tones.includes(c.option.tone) ? 0.5 : 0), 0);
  const s1 = starsOf(onTheme.length / n);
  const s2 = starsOf(toneScore / n);
  const s3 = starsOf(list.length / n);
  const fav = onTheme.find((c) => c.slot.id === 'bed') ?? onTheme[0];
  const say1 =
    s1 >= 5
      ? `וואו! כל פרט מתאים ל${theme.name}!`
      : fav
        ? `אהבתי את ה${fav.option.name} – ממש ${theme.name}!`
        : `נסו לחפש פריטים שמתאימים ל${theme.name} – אתם בכיוון!`;
  const say2 = s2 >= 5 ? 'הצבעים משתלבים בצורה מושלמת!' : s2 >= 3 ? 'שילוב צבעים יפה ונעים לעין' : 'הצבעים קצת מתערבבים – אבל יש פה הרבה שמחה';
  const missing = SLOTS.filter((s) => !picks[s.id]);
  const say3 = missing.length === 0 ? 'חדר שלם ומזמין – הייתי רוצה לגור פה!' : `חסר רק ${missing.map((s) => s.name).join(', ')} – וזה יהיה מושלם`;
  return [
    { judge: JUDGES[0].name, icon: JUDGES[0].icon, rule: JUDGES[0].rule, stars: s1, say: say1 },
    { judge: JUDGES[1].name, icon: JUDGES[1].icon, rule: JUDGES[1].rule, stars: s2, say: say2 },
    { judge: JUDGES[2].name, icon: JUDGES[2].icon, rule: JUDGES[2].rule, stars: s3, say: say3 },
  ];
}

export const ROUND_SECONDS = 180;
/** points: 100 per star (15 at most) + a small bonus for time left (never more than 300) */
export function decorScore(verdicts: ReadonlyArray<JudgeVerdict>, timeLeft: number): { stars: number; bonus: number; total: number } {
  const stars = verdicts.reduce((a, v) => a + v.stars, 0);
  const bonus = Math.min(300, Math.max(0, Math.round(timeLeft * 2)));
  return { stars, bonus, total: stars * 100 + bonus };
}

/** room-local (x east, y south of the back wall) → plot-local, given the room's north-west corner */
export function roomToPlot(origin: { x: number; y: number }, x: number, y: number): { x: number; y: number } {
  return { x: origin.x + x, y: origin.y + y };
}
