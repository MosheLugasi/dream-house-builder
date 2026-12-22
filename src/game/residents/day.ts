/**
 * A resident's day: what they feel like doing at an hour, and which thing of the house serves for it.
 * Pure – the walk-mode runtime (render3d/Residents.ts) walks them there and plays the animation.
 */
import type { ItemUse } from '../../model/home/roomKind';
import type { Member } from './families';

/** what somebody does at a place */
export type Doing =
  | 'sleep'
  | 'eat'
  | 'cook'
  | 'wash'
  | 'tv'
  | 'read'
  | 'work'
  | 'piano'
  | 'music'
  | 'play'
  | 'sport'
  | 'garden'
  | 'pets'
  | 'coffee'
  | 'swim'
  | 'look'
  | 'rest';

export interface DoingInfo {
  icon: string;
  /** things it can be done at, the best first */
  uses: ItemUse[];
  /** done on the item's seat / bed (else standing in front of it) */
  seated: 'sit' | 'lie' | 'stand' | 'either';
  /** real seconds spent */
  time: [number, number];
}

export const DOINGS: Record<Doing, DoingInfo> = {
  sleep: { icon: '💤', uses: ['bed'], seated: 'lie', time: [60, 120] },
  eat: { icon: '🍽️', uses: ['dining-chair', 'dining-table'], seated: 'sit', time: [25, 45] },
  cook: { icon: '🍳', uses: ['stove', 'grill'], seated: 'stand', time: [20, 40] },
  wash: { icon: '🪥', uses: ['basin'], seated: 'stand', time: [8, 14] },
  tv: { icon: '📺', uses: ['sofa'], seated: 'sit', time: [30, 60] },
  read: { icon: '📖', uses: ['sofa', 'office-chair', 'bed'], seated: 'sit', time: [25, 50] },
  work: { icon: '💻', uses: ['office-chair', 'desk'], seated: 'either', time: [30, 60] },
  piano: { icon: '🎹', uses: ['piano'], seated: 'either', time: [20, 45] },
  music: { icon: '🎸', uses: ['music'], seated: 'stand', time: [20, 40] },
  play: { icon: '🧸', uses: ['toys', 'ball-game', 'swing', 'rug'], seated: 'stand', time: [18, 35] },
  sport: { icon: '🏋️', uses: ['workout'], seated: 'stand', time: [18, 35] },
  garden: { icon: '🌷', uses: ['flowers', 'garden', 'tree', 'plant'], seated: 'stand', time: [14, 28] },
  pets: { icon: '🐾', uses: ['pet', 'aquarium'], seated: 'stand', time: [12, 24] },
  coffee: { icon: '☕', uses: ['outdoor-seat', 'dining-chair', 'sofa'], seated: 'sit', time: [18, 35] },
  swim: { icon: '🏊', uses: ['pool'], seated: 'stand', time: [16, 30] },
  look: { icon: '🖼️', uses: ['art', 'books', 'fireplace', 'plant'], seated: 'stand', time: [7, 13] },
  rest: { icon: '😌', uses: ['sofa', 'outdoor-seat', 'dining-chair', 'office-chair'], seated: 'sit', time: [15, 30] },
};

const bedtime: Record<Member['age'], [number, number]> = { child: [20.5, 6.8], adult: [23, 6.3], senior: [22, 5.8] };

export const asleepAt = (m: Pick<Member, 'age'>, hour: number): boolean => {
  const [down, up] = bedtime[m.age];
  return hour >= down || hour < up;
};

/** What a member would like to do now, weighted (higher = rather). */
export function wants(m: Pick<Member, 'age' | 'hobbies'>, hour: number): Map<Doing, number> {
  const w = new Map<Doing, number>();
  const add = (d: Doing, n: number) => w.set(d, (w.get(d) ?? 0) + n);
  if (asleepAt(m, hour)) {
    add('sleep', 30);
    add('rest', 1);
    return w;
  }
  const meal = (hour >= 6 && hour < 9) || (hour >= 12.5 && hour < 14) || (hour >= 18.5 && hour < 20);
  if (meal) {
    add('eat', 7);
    if (m.age !== 'child') add('cook', m.hobbies.includes('cook') ? 7 : 3);
  }
  if (hour < 8.5 || (hour > 19.5 && hour < 22)) add('wash', 2);
  const dark = hour < 6.5 || hour > 19.5;
  for (const h of m.hobbies) {
    const d: Doing = h;
    // the garden and the pool are for the daytime
    add(d, dark && (h === 'garden' || h === 'swim') ? 0.2 : 4);
  }
  if (m.age === 'child') add('play', 3);
  else if (hour >= 9 && hour < 17) add('work', 1.5);
  if (hour > 18.5) add('tv', 2.5);
  add('rest', 1.2);
  add('look', 1);
  add('read', 0.6);
  return w;
}

/** Draw one of the weighted doings that the house can serve. */
export function choose(w: ReadonlyMap<Doing, number>, possible: (d: Doing) => boolean, random: () => number, not?: Doing): Doing | null {
  let total = 0;
  const open: Array<[Doing, number]> = [];
  for (const [d, n] of w) {
    // the same thing twice in a row only when there is little else (sleeping goes on)
    const k = d === not && d !== 'sleep' ? n * 0.15 : n;
    if (k <= 0 || !possible(d)) continue;
    open.push([d, k]);
    total += k;
  }
  let r = random() * total;
  for (const [d, n] of open) if ((r -= n) <= 0) return d;
  return open.length ? open[open.length - 1][0] : null;
}

/** What they say when the player talks to them: the family's state first, then their own day. */
export function saying(m: Member, doing: Doing | null, wish: { text: string; done: boolean } | null, dream: boolean, random: () => number): string {
  if (doing === 'sleep') return 'ששש… 💤';
  const lines: string[] = [];
  if (dream) lines.push('זה בית החלומות שלנו! תודה שבנית אותו 🏰', 'לא חסר פה כלום. באמת כלום! ❤️');
  if (wish && !wish.done) lines.push(`חלמתי על עוד משהו קטן: ${wish.text}`, `אם היה פה גם ${wish.text}…`);
  if (wish?.done) lines.push(`תודה על זה: ${wish.text} 😍`);
  const own: Partial<Record<Doing, string>> = {
    eat: 'רוצה לשבת איתנו? יש מספיק לכולם 🍲',
    cook: 'זה כמעט מוכן, ומריח נהדר 🍲',
    tv: 'בדיוק מתחיל הסרט הטוב!',
    read: 'רק עוד פרק אחד… 📖',
    work: 'עוד רגע נגמרת העבודה להיום',
    piano: 'רוצה לשמוע מה למדתי לנגן? 🎶',
    music: 'שלוש, ארבע ו… 🎶',
    play: 'בואו לשחק איתי!',
    sport: 'עוד עשר! תשע… 💪',
    garden: 'תראו איך הכול צומח פה 🌱',
    pets: 'מי חמוד? מי?! 🐾',
    coffee: 'אין כמו רגע של שקט עם כוס חמה ☕',
    swim: 'המים נהדרים!',
  };
  if (doing && own[doing]) lines.push(own[doing]!);
  if (!lines.length) lines.push('נעים לגור פה 🙂');
  return lines[Math.floor(random() * lines.length) % lines.length];
}

