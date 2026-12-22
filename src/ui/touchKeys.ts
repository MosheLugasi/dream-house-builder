import type { MiniGameId } from '../game/minigames/meta';

/** A round button beside the thumb stick: stands for a key of the keyboard, held as long as the finger is on it. */
export interface TouchKey {
  code: string;
  icon: string;
  label: string;
}

/** What the mini-games ask for besides moving (their other choices are buttons of the game panel anyway). */
export const GAME_KEYS: Partial<Record<MiniGameId, TouchKey[]>> = {
  football: [{ code: 'Space', icon: '⚽', label: 'בעיטה' }],
  fishing: [{ code: 'Space', icon: '🎣', label: 'חכה' }],
  parkour: [{ code: 'Space', icon: '🤸', label: 'קפיצה' }],
  dance: [
    { code: 'ArrowLeft', icon: '⬅️', label: 'שמאלה' },
    { code: 'ArrowDown', icon: '⬇️', label: 'למטה' },
    { code: 'ArrowUp', icon: '⬆️', label: 'למעלה' },
    { code: 'ArrowRight', icon: '➡️', label: 'ימינה' },
  ],
  treasure: [
    { code: 'KeyE', icon: '⛏️', label: 'לחפור' },
    { code: 'KeyH', icon: '💡', label: 'רמז' },
  ],
  farm: [
    { code: 'KeyE', icon: '🌱', label: 'לעבוד' },
    { code: 'KeyQ', icon: '🔄', label: 'זרע אחר' },
  ],
  skatepark: [{ code: 'ShiftLeft', icon: '🛹', label: 'מנואל' }],
  amusement: [
    { code: 'KeyE', icon: '🎢', label: 'לעלות' },
    { code: 'Space', icon: '🙌', label: 'ידיים למעלה' },
    { code: 'KeyF', icon: '📸', label: 'צילום' },
  ],
  delivery: [{ code: 'KeyE', icon: '📦', label: 'למסור' }],
  race: [{ code: 'KeyR', icon: '↩️', label: 'חזרה למסלול' }],
};

const LETTERS: Record<string, string> = { KeyE: 'E', KeyH: 'H', KeyQ: 'Q', KeyF: 'F', KeyR: 'R', ShiftLeft: 'Shift' };

/** A hint of a mini-game for somebody without a keyboard: the stick and the buttons instead of the names of keys. */
export function touchHint(text: string, game: MiniGameId | null): string {
  let out = text.replace(/(?<![A-Za-z])[WASD](?:\s*[/ ]\s*[WASD])*(?![A-Za-z])/g, '🕹️');
  for (const k of (game && GAME_KEYS[game]) || []) {
    if (k.code === 'Space') out = out.replace(/(?<![א-ת])ה?רווח(?![א-ת])/g, k.icon);
    else if (LETTERS[k.code]) out = out.replace(new RegExp(`(?<![A-Za-z])${LETTERS[k.code]}(?![A-Za-z])`, 'g'), k.icon);
  }
  // what is left of the keyboard: "(E)" goes, and so does a part that begins with a key (it has a button of its own)
  return out
    .replace(/\s*\([A-Z]\)/g, '')
    .replace(/\([A-Z] (?=[א-ת])/g, '(')
    .split(' · ')
    .filter((part) => !/^(?:[A-Z]|Shift|רווח|\d\s*[–/-]\s*\d)(?![A-Za-z])/.test(part))
    .join(' · ');
}
