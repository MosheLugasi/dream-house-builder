/** What the mechanic says once the test pilot is back: the written check and the flight together. Pure. */
import type { Analysis, Finding } from './analyse';
import type { FlightReport } from './pilot';

export interface Check {
  findings: Finding[];
  verdict: Analysis['verdict'];
}

/** does this design need a pilot's word (it flies, hovers or swims)? */
export const needsPilot = (a: Analysis): boolean => a.kind !== 'road' && a.kind !== 'bike' && a.kind !== 'still';

const n = (v: number) => Math.round(v);

export function pilotSays(a: Analysis, r: FlightReport): Finding {
  const bad = (title: string, text: string, level: Finding['level'] = 'bad'): Finding => ({ id: 'pilot', level, title, text });
  const water = a.kind === 'boat' || a.kind === 'amphibian';
  switch (r.verdict) {
    case 'works':
      return a.kind === 'hover'
        ? bad('הטייס: מרחף מצוין', `התרומם לגובה ${n(r.height)} מ׳ ונשאר שם.`, 'good')
        : water
          ? bad('בניסוי: מפליג', `הגיע ל־${n(r.top)} קמ״ש על המים.`, 'good')
          : bad('הטייס: טס מצוין', `המריא אחרי ${n(r.run)} מ׳ במהירות ${n(r.speed)} קמ״ש, טיפס, פנה, ואפילו עזב את ההגה לרגע.`, 'good');
    case 'hops':
      return bad('הטייס: רק קופץ', a.kind === 'hover' ? 'מתרומם וחוזר לקרקע. צריך עוד כוח הרמה או פחות משקל.' : 'עוזב את הקרקע, אבל לא מצליח לטפס. צריך עוד מנוע או עוד כנף.', 'warn');
    case 'stays':
      return bad(water ? 'בניסוי: לא זז' : 'הטייס: לא המריא', water ? 'שום דבר לא דוחף אותו במים.' : a.kind === 'hover' ? 'הרוטור לא מצליח להרים אותו.' : `רץ על המסלול עד ${n(r.top)} קמ״ש ולא התרומם.`);
    case 'crashes':
      return bad(water ? 'בניסוי: התהפך' : 'הטייס: התרסק (הוא בסדר!)', water ? 'התהפך במים. משקל נמוך וגוף רחב יעזרו.' : 'התהפך באוויר. בודקים איפה נקודת האיזון, ואם יש זנב וסנפיר.');
    case 'unsteady':
      return bad('הטייס: קשה לשלוט בו', 'טס, אבל כשעוזבים את ההגה הוא מתהפך. זנב וסנפיר גדולים יותר מייצבים.', 'warn');
    case 'spins':
      return bad('הטייס: מסתחרר', 'הגוף מסתובב סביב עצמו, כי שום דבר לא עוצר את הסיבוב של הרוטור.');
    case 'sinks':
      return bad('בניסוי: שקע', 'המים נכנסו פנימה. גוף אטום וגדול יותר יצוף.');
  }
}

export function withFlight(a: Analysis, r: FlightReport | null): Check {
  if (!r) return { findings: a.findings, verdict: a.verdict };
  const said = pilotSays(a, r);
  const order = { bad: 0, warn: 1, good: 2 };
  // (the repairs come from the written check: they stay above what the pilot only felt)
  const findings = [...a.findings, said].sort((x, y) => order[x.level] - order[y.level] || Number(!!y.fix) - Number(!!x.fix));
  const verdict = findings[0].level === 'bad' ? 'no' : findings[0].level === 'warn' ? 'maybe' : 'ready';
  return { findings, verdict };
}
