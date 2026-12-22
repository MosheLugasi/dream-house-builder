import type { DriveScore } from './score';
import type { RouteSize } from './route';

/**
 * A challenge for players on other computers, without any server: a short code (also as a link, "#drive=…")
 * that names the streets, the route, the car and the result to beat. Whatever arrives is untrusted text: it is
 * matched against a strict pattern, every value is checked, and nothing in it is ever run, fetched or put on the
 * page as HTML. The result inside is only a claim – fine among friends.
 */
export interface Challenge {
  /** fingerprint of the road network it was driven on */
  net: number;
  size: RouteSize;
  seed: number;
  /** catalog id of the car */
  car: string;
  name: string;
  score: number;
  praise: number;
  /** seconds */
  time: number;
  /**
   * The rules it was driven by: 1 = before turn signals were judged (and any
   * mistake could be made good), 2 = with them. A challenge is always
   * answered by its own rules, so that an old result stays a fair one to beat.
   */
  rules: 1 | 2;
}
export const RULES_NOW = 2;

/** the cars of the game; the code names a car by its place here, so new ones go at the end */
export const DRIVE_CARS: readonly string[] = ['car-compact', 'car-family', 'car-mx5-2019', 'car-fiat500-2016', 'car-defender110-2020', 'car-taxi', 'car-pickup', 'minibus', 'moto-vespa'];

export const NAME_MAX = 14;
/** A nickname as it may be shown: no control or direction characters, no angle brackets, at most NAME_MAX long. */
export function cleanName(text: unknown): string {
  if (typeof text !== 'string') return '';
  const plain = text
    .normalize('NFC')
    .replace(/[\p{C}\p{Zl}\p{Zp}<>&"'`\\]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...plain].slice(0, NAME_MAX).join('').trim();
}

const SIZES: readonly RouteSize[] = ['short', 'medium', 'long'];
const SHAPE = /^([12])\.([0-9a-z]{1,7})\.([0-2])\.([0-9a-z]{1,6})\.(\d{1,2})\.(\d{1,3})\.(\d{1,3})\.(\d{1,5})\.([A-Za-z0-9_-]{0,120})\.([0-9a-z]{1,4})$/;
export const MAX_SEED = 36 ** 4 - 1;

/** catches a letter lost while copying (it proves nothing about who wrote it) */
function check(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0;
  return (h % 1679616).toString(36);
}

function toBase64(text: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromBase64(text: string): string {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function encodeChallenge(c: Challenge): string {
  const body = [c.rules, c.net.toString(36), SIZES.indexOf(c.size), c.seed.toString(36), Math.max(0, DRIVE_CARS.indexOf(c.car)), Math.round(c.score), Math.min(999, c.praise), Math.min(99999, Math.round(c.time)), toBase64(cleanName(c.name))].join('.');
  return `${body}.${check(body)}`;
}

/** Read a code or a whole link; null for anything that is not exactly a challenge. */
export function decodeChallenge(text: unknown): Challenge | null {
  if (typeof text !== 'string' || text.length > 2000) return null;
  const at = text.lastIndexOf('#drive=');
  const code = (at >= 0 ? text.slice(at + 7) : text).trim();
  const m = SHAPE.exec(code);
  if (!m || check(code.slice(0, code.lastIndexOf('.'))) !== m[10]) return null;
  const net = parseInt(m[2], 36);
  const seed = parseInt(m[4], 36);
  const car = DRIVE_CARS[Number(m[5])];
  const score = Number(m[6]);
  if (net > 0xffffffff || seed < 1 || seed > MAX_SEED || !car || score > 100) return null;
  let name = '';
  try {
    name = cleanName(fromBase64(m[9]));
  } catch {
    return null;
  }
  return { net, size: SIZES[Number(m[3])], seed, car, name: name || 'שחקן אחר', score, praise: Number(m[7]), time: Number(m[8]), rules: m[1] === '1' ? 1 : 2 };
}

/** The link that opens the challenge in this installation of the game. */
export function challengeLink(code: string, page: { origin: string; pathname: string }): string {
  return `${page.origin}${page.pathname}#drive=${code}`;
}

/** 1 = the challenge was beaten, 0 = the very same, −1 = not yet (score, then good deeds, then time) */
export function against(c: Pick<Challenge, 'score' | 'praise' | 'time'>, mine: Pick<DriveScore, 'score' | 'praise' | 'time'>): 1 | 0 | -1 {
  const d = mine.score - c.score || mine.praise - c.praise || Math.round(c.time) - Math.round(mine.time);
  return d > 0 ? 1 : d < 0 ? -1 : 0;
}
