import { FAULTS, TOPICS, type FaultCode, type JudgeEvent, type PraiseCode, type Topic } from './judge';

/**
 * From what the examiner saw to a score out of 100, a medal, a breakdown per topic and one or two pieces of
 * advice. Pure; the texts are in Hebrew for the player.
 */

export type Medal = 'bronze' | 'silver' | 'gold';

export interface TopicResult {
  topic: Topic;
  /** how many mistakes, and the points they cost */
  faults: number;
  points: number;
}

export interface DriveScore {
  /** 0–100 */
  score: number;
  medal: Medal | null;
  /** 0–3 */
  stars: number;
  topics: TopicResult[];
  /** good deeds: all of them, and the points they gave back */
  praise: number;
  back: number;
  /** points for dawdling / for leaving out part of the route */
  late: number;
  skipped: number;
  /** seconds */
  time: number;
  /** the mistakes that cost most first */
  tips: FaultCode[];
  codes: Partial<Record<FaultCode, number>>;
}

/** good driving gives back at most this much */
export const MAX_BACK = 10;
/** … and only for slips: from the third time on the same mistake is a habit, and its points stay lost */
export const SLIPS = 2;
export const MEDALS: ReadonlyArray<{ medal: Medal; from: number }> = [
  { medal: 'gold', from: 90 },
  { medal: 'silver', from: 75 },
  { medal: 'bronze', from: 55 },
];
export const medalFor = (score: number): Medal | null => MEDALS.find((m) => score >= m.from)?.medal ?? null;

export const TOPIC_NAME: Readonly<Record<Topic, { icon: string; name: string }>> = {
  speed: { icon: '⏱️', name: 'מהירות' },
  lane: { icon: '🛣️', name: 'נתיב ואיתות' },
  signs: { icon: '🛑', name: 'תמרורים' },
  lights: { icon: '🚦', name: 'רמזורים' },
  safety: { icon: '🛡️', name: 'בטיחות' },
  smooth: { icon: '🌊', name: 'נסיעה חלקה' },
};

/** What the driver reads the moment it happens, and the advice at the end. */
export const FAULT_TEXT: Readonly<Record<FaultCode, { now: string; tip: string }>> = {
  fast: { now: 'קצת מהר מדי', tip: 'הביטו בעיגול האדום ליד מד המהירות: זו המהירות המותרת כאן.' },
  faster: { now: 'מהר מדי!', tip: 'שחררו את הגז כשהמספר במד המהירות נצבע באדום.' },
  fastest: { now: 'הרבה מעל המותר!', tip: 'במהירות כזו אי אפשר לעצור בזמן. שמרו על המהירות שבתמרור.' },
  slow: { now: 'לאט מדי בלי סיבה', tip: 'כשהדרך פנויה, סעו קרוב למהירות המותרת כדי לא לעכב אחרים.' },
  'wrong-side': { now: 'עברתם לצד הנגדי', tip: 'נשארים מימין לקו האמצע, גם בסוף הפנייה.' },
  'wrong-way': { now: 'נגד כיוון התנועה!', tip: 'בכביש עם אי תנועה נוסעים תמיד בצד הימני שלו.' },
  'ring-way': { now: 'בכיכר נוסעים בכיוון השני!', tip: 'נכנסים לכיכר ימינה, והאי נשאר תמיד משמאלכם.' },
  'off-road': { now: 'ירדתם מהכביש', tip: 'האטו לפני פניות, כך הרכב נשאר על הכביש.' },
  wheels: { now: 'גלגלים על המדרכה', tip: 'השאירו קצת מקום בין הרכב למדרכה.' },
  straddle: { now: 'נסיעה על הקו בין הנתיבים', tip: 'בחרו נתיב אחד ונסעו באמצע שלו.' },
  'no-stop': { now: 'לא עצרתם בתמרור עצור', tip: 'בתמרור עצור עוצרים עד הסוף לפני הקו הלבן, גם כשאין אף אחד.' },
  rolling: { now: 'כמעט עצרתם. צריך עד הסוף', tip: 'בתמרור עצור הגלגלים צריכים לעמוד לגמרי, גם לרגע קצר.' },
  'no-entry': { now: 'אין כניסה! רחוב חד־סטרי', tip: 'עיגול אדום עם פס לבן: מכאן לא נכנסים.' },
  'ring-yield': { now: 'לא נתתם זכות קדימה בכיכר', tip: 'לפני הכיכר מביטים שמאלה, ונותנים למי שכבר בפנים לעבור.' },
  'give-way': { now: 'לא נתתם זכות קדימה', tip: 'אחרי העצירה מביטים שמאלה וימינה, ויוצאים רק כשהדרך פנויה.' },
  red: { now: 'עברתם באור אדום!', tip: 'כשהרמזור מתחלף לצהוב, האטו והתכוננו לעצור לפני הקו.' },
  'over-line': { now: 'עצרתם אחרי הקו', tip: 'ברמזור עוצרים לפני הקו הלבן, כדי להשאיר את מעבר החציה פנוי.' },
  bump: { now: 'נגיעה!', tip: 'השאירו מרחק ממה שלפניכם, והאטו במקומות צרים.' },
  crash: { now: 'תאונה!', tip: 'האטו מוקדם יותר. עדיף להגיע לאט ובשלום.' },
  pedestrian: { now: 'הולך רגל על המעבר!', tip: 'לפני מעבר חציה מאטים, ונותנים להולכי רגל לסיים לעבור.' },
  gap: { now: 'קרוב מדי לרכב שלפניכם', tip: 'שמרו מרחק: ספרו שתי שניות אחרי הרכב שלפניכם.' },
  brake: { now: 'בלימה חזקה', tip: 'שחררו את הגז מוקדם, ואז מספיקה בלימה קלה.' },
  swerve: { now: 'פנייה חדה מדי', tip: 'האטו לפני הפנייה, לא באמצע שלה.' },
  'no-signal': { now: 'שכחתם לאותת לפני הפנייה', tip: 'לפני כל פנייה מאותתים: בחצים שליד מד המהירות, או במקשים ת (שמאלה) ו־ץ (ימינה).' },
  'ring-signal': { now: 'יוצאים מהכיכר? מאותתים ימינה', tip: 'לפני שיוצאים מכיכר מאותתים ימינה, כך כולם יודעים לאן אתם נוסעים.' },
  'lane-signal': { now: 'עוברים נתיב? קודם מאותתים', tip: 'לפני שעוברים לנתיב אחר מאותתים לצד שאליו עוברים.' },
};
export const PRAISE_TEXT: Readonly<Record<PraiseCode, string>> = {
  stop: 'עצירה מצוינת',
  wait: 'חיכיתם יפה לירוק',
  ring: 'כיכר מושלמת',
  clean: '300 מטר בלי טעות!',
  blameless: 'לא באשמתכם, ממשיכים',
};

/** Collects the events of one drive; the running score is cheap to ask for at any time. */
export class DriveTally {
  readonly points: Record<Topic, number> = { speed: 0, lane: 0, signs: 0, lights: 0, safety: 0, smooth: 0 };
  readonly faults: Record<Topic, number> = { speed: 0, lane: 0, signs: 0, lights: 0, safety: 0, smooth: 0 };
  readonly codes: Partial<Record<FaultCode, number>> = {};
  praise = 0;
  private lost = 0;
  private given = 0;
  /** the part of `lost` that good driving can win back */
  private slips = 0;

  /** `habits`: repeated mistakes stay lost (false = as it was for challenges with the rules of 1) */
  constructor(private habits = true) {}

  add(e: JudgeEvent): void {
    if (e.kind === 'fault' && !e.points) {
      // (only a reminder; it is worth a tip at the end)
      this.codes[e.code] = this.codes[e.code] ?? 0;
    } else if (e.kind === 'fault') {
      this.points[e.topic] += e.points;
      this.faults[e.topic]++;
      const times = (this.codes[e.code] ?? 0) + 1;
      this.codes[e.code] = times;
      this.lost += e.points;
      if (!this.habits || times <= SLIPS) this.slips += e.points;
    } else if (e.points) {
      this.praise++;
      this.given += e.points;
    }
  }

  get back(): number {
    return Math.min(MAX_BACK, this.given, this.slips);
  }
  /** the score so far */
  get score(): number {
    return Math.max(0, 100 - this.lost + this.back);
  }

  /**
   * The result. `par` is what a tidy driver needs for the route (s), `skipped` the share of the route (0–1)
   * that was left out by a short cut, `held` the time spent standing at lights and behind others (s).
   */
  result(time: number, par: number, skipped = 0, held = 0): DriveScore {
    const late = Math.min(15, Math.max(0, Math.round(((time - held) / par - 1.6) * 20)));
    const cut = Math.round(Math.max(0, skipped - 0.03) * 60);
    const score = Math.max(0, Math.round(100 - this.lost + this.back - late - cut));
    const medal = medalFor(score);
    const codes = (Object.keys(this.codes) as FaultCode[]).sort((a, b) => FAULTS[b].points * this.codes[b]! - FAULTS[a].points * this.codes[a]! || (a < b ? -1 : 1));
    // (one tip per topic: two sentences about the same thing teach less)
    const tips: FaultCode[] = [];
    for (const c of codes) if (tips.length < 2 && !tips.some((t) => FAULTS[t].topic === FAULTS[c].topic)) tips.push(c);
    return {
      score,
      medal,
      stars: medal === 'gold' ? 3 : medal === 'silver' ? 2 : medal === 'bronze' ? 1 : 0,
      topics: TOPICS.map((topic) => ({ topic, faults: this.faults[topic], points: this.points[topic] })),
      praise: this.praise,
      back: this.back,
      late,
      skipped: cut,
      time,
      tips,
      codes: { ...this.codes },
    };
  }
}

/** Best first: the score, then the good deeds, then the time (whole seconds). Equal = 0. */
export function compareDrives(a: DriveScore, b: DriveScore): number {
  return b.score - a.score || b.praise - a.praise || Math.round(a.time) - Math.round(b.time);
}

/** The place of every result (1 = first); equal drives share a place. */
export function ranks(list: readonly DriveScore[]): number[] {
  return list.map((r) => 1 + list.filter((o) => compareDrives(o, r) < 0).length);
}

/** The driving licence: grows with good drives, never shrinks. */
export const LICENCE: ReadonlyArray<{ icon: string; name: string; need: string }> = [
  { icon: '🔰', name: 'תלמידי נהיגה', need: 'סיימו מסלול עם 55 נקודות ומעלה כדי לקבל רישיון.' },
  { icon: '🪪', name: 'נהגים חדשים', need: 'לדרגה הבאה: 75 נקודות במסלול בינוני או ארוך.' },
  { icon: '🥈', name: 'נהגים מנוסים', need: 'לדרגה הבאה: 90 נקודות במסלול בינוני או ארוך.' },
  { icon: '🥇', name: 'נהגים מצטיינים', need: 'לדרגה הבאה: 97 נקודות במסלול ארוך.' },
  { icon: '👑', name: 'אלופי הכביש', need: 'הדרגה הגבוהה ביותר. כל הכבוד!' },
];
export function licenceFor(score: number, size: 'short' | 'medium' | 'long'): number {
  if (score >= 97 && size === 'long') return 4;
  if (score >= 90 && size !== 'short') return 3;
  if (score >= 75 && size !== 'short') return 2;
  return score >= 55 ? 1 : 0;
}
