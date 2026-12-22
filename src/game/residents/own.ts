/**
 * Families the player makes: who is in them, how they look and what they love. What they wish for follows from
 * that. Kept in this browser only (localStorage `dhb.families`): a project, its backup file and a house given
 * to a friend carry at most the family's id, never a name or a look.
 */
import { create } from 'zustand';
import {
  ACCESSORY_OPTIONS,
  BODY_OPTIONS,
  BUILD_OPTIONS,
  DEFAULT_LOOK,
  FACE_OPTIONS,
  HAIR_COLORS,
  HAIR_STYLE_OPTIONS,
  SHOE_STYLE_OPTIONS,
  SKIN_TONES,
  TOP_COLORS,
  BOTTOM_COLORS,
  modestLook,
  type BodyType,
  type CharacterLook,
} from '../../render3d/characterTypes';
import type { Family, Hobby, Member } from './families';
import * as W from './wishes';
import type { Wish } from './wishes';

export interface OwnMember {
  id: string;
  /** '' = called by who they are (אמא, ילד…) */
  name: string;
  /** a grandparent */
  senior?: true;
  /** the player: counts for beds and wishes, wears the avatar's look and is not met at home (it is the one who visits) */
  me?: true;
  look: CharacterLook;
  hobbies: Hobby[];
}

export interface OwnFamily {
  id: string;
  name: string;
  icon: string;
  members: OwnMember[];
  /** last change (ms): the newer version wins between two tabs */
  at: number;
}

export const FAMILY_ICONS = ['🏡', '💛', '🌈', '⭐', '🦄', '🐾', '🎵', '⚽', '🌻', '🚀'];
export const MAX_FAMILIES = 6;
export const MAX_MEMBERS = 8;
export const MAX_HOBBIES = 3;
const NAME = 14;

export const HOBBIES: Array<{ id: Hobby; icon: string; label: string; adult?: true }> = [
  { id: 'play', icon: '🧸', label: 'לשחק' },
  { id: 'read', icon: '📚', label: 'לקרוא' },
  { id: 'music', icon: '🎸', label: 'לנגן בגיטרה' },
  { id: 'piano', icon: '🎹', label: 'פסנתר' },
  { id: 'pets', icon: '🐶', label: 'חיות' },
  { id: 'cook', icon: '🍳', label: 'לבשל' },
  { id: 'garden', icon: '🌷', label: 'גינה' },
  { id: 'swim', icon: '🏊', label: 'לשחות' },
  { id: 'sport', icon: '🏋️', label: 'ספורט' },
  { id: 'tv', icon: '📺', label: 'סרטים' },
  { id: 'work', icon: '💻', label: 'לעבוד מהבית', adult: true },
  { id: 'coffee', icon: '☕', label: 'קפה בשמש', adult: true },
];

// ---- who is who ------------------------------------------------------------------------------------

export type Role = 'mother' | 'father' | 'girl' | 'boy' | 'grandmother' | 'grandfather' | 'me';
export const ROLES: Array<{ id: Role; icon: string; label: string }> = [
  { id: 'mother', icon: '👩', label: 'אמא' },
  { id: 'father', icon: '👨', label: 'אבא' },
  { id: 'girl', icon: '👧', label: 'ילדה' },
  { id: 'boy', icon: '👦', label: 'ילד' },
  { id: 'grandmother', icon: '👵', label: 'סבתא' },
  { id: 'grandfather', icon: '👴', label: 'סבא' },
  { id: 'me', icon: '🙋', label: 'אני' },
];

export const isChild = (m: Pick<OwnMember, 'look'>): boolean => m.look.body === 'girl' || m.look.body === 'boy';
export const roleOf = (m: OwnMember): Role => {
  if (m.me) return 'me';
  const { body } = m.look;
  if (body === 'girl' || body === 'boy') return body;
  return body === 'woman' ? (m.senior ? 'grandmother' : 'mother') : m.senior ? 'grandfather' : 'father';
};
export const calledOf = (m: OwnMember): string => m.name.trim() || ROLES.find((r) => r.id === roleOf(m))!.label;
/** how tall they may be, m */
export const heightRange = (m: Pick<OwnMember, 'look'>): [number, number] => (isChild(m) ? [1, 1.62] : [1.5, 1.95]);
const STATURE: Record<BodyType, number> = { girl: 1.4, boy: 1.4, woman: 1.66, man: 1.78 };
export const heightOf = (m: Pick<OwnMember, 'look'>): number => m.look.height ?? STATURE[m.look.body];

const newKey = (prefix: string, random: () => number = Math.random): string => prefix + Array.from({ length: 9 }, () => Math.floor(random() * 36).toString(36)).join('');

/** Somebody new, dressed modestly in colours of their own and with the family's skin. */
export function newMember(role: Role, family: readonly OwnMember[], me?: CharacterLook, random: () => number = Math.random): OwnMember {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const kin = family.find((m) => !m.me) ?? family[0];
  const taken = new Set(family.map((m) => m.look.top));
  const tops = TOP_COLORS.filter((c) => !taken.has(c) && c !== '#ffffff');
  const body: BodyType = role === 'me' ? (me?.body ?? 'girl') : role === 'girl' || role === 'boy' ? role : role === 'mother' || role === 'grandmother' ? 'woman' : 'man';
  const senior = role === 'grandmother' || role === 'grandfather';
  const she = body === 'girl' || body === 'woman';
  const kids = family.filter((m) => isChild(m) && !m.me).length;
  const look: CharacterLook =
    role === 'me' && me
      ? me
      : {
          ...DEFAULT_LOOK,
          body,
          skin: kin?.look.skin ?? SKIN_TONES[2],
          hair: senior ? pick(HAIR_COLORS.slice(8, 10)) : pick(HAIR_COLORS.slice(0, 5)),
          hairStyle: she ? pick(senior ? (['bun', 'short'] as const) : (['ponytail', 'long', 'curly', 'braids'] as const)) : 'short',
          top: pick(tops.length ? tops : TOP_COLORS),
          topStyle: she ? pick(['blouse', 'longsleeve'] as const) : body === 'boy' ? 'tshirt' : 'longsleeve',
          bottom: pick(BOTTOM_COLORS.slice(0, 5)),
          bottomStyle: she ? 'skirt' : 'pants',
          accessory: 'none',
          // (brothers and sisters are of different heights)
          ...(role === 'girl' || role === 'boy' ? { height: [1.42, 1.24, 1.1, 1.52, 1.33, 1.18][kids % 6] } : {}),
        };
  const loves: Record<Role, Hobby[]> = { mother: ['read', 'garden'], father: ['cook', 'tv'], girl: ['play', 'music'], boy: ['play', 'pets'], grandmother: ['cook', 'garden'], grandfather: ['read', 'coffee'], me: ['play'] };
  return { id: newKey('m-', random), name: '', ...(senior ? { senior: true } : {}), ...(role === 'me' ? { me: true } : {}), look: modestLook(look), hobbies: loves[role] };
}

// ---- what is kept, checked -------------------------------------------------------------------------

/** One line of plain text (no control or direction marks), at most `max` letters. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return [...v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').replace(/\s+/g, ' ').trimStart()].slice(0, max).join('');
}

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const COLOR = /^#[0-9a-f]{6}$/i;

function cleanLook(raw: unknown): CharacterLook {
  const r = isRec(raw) ? raw : {};
  const one = <T extends string>(v: unknown, list: ReadonlyArray<{ id: T }>, fallback: T): T => (list.some((o) => o.id === v) ? (v as T) : fallback);
  const color = (v: unknown, fallback: string): string => (typeof v === 'string' && COLOR.test(v) ? v : fallback);
  const D = DEFAULT_LOOK;
  const look: CharacterLook = {
    body: one(r.body, BODY_OPTIONS, D.body),
    skin: color(r.skin, D.skin),
    hair: color(r.hair, D.hair),
    hairStyle: one(r.hairStyle, HAIR_STYLE_OPTIONS, D.hairStyle),
    top: color(r.top, D.top),
    topStyle: typeof r.topStyle === 'string' ? (r.topStyle as CharacterLook['topStyle']) : D.topStyle,
    bottom: color(r.bottom, D.bottom),
    bottomStyle: typeof r.bottomStyle === 'string' ? (r.bottomStyle as CharacterLook['bottomStyle']) : D.bottomStyle,
    shoes: color(r.shoes, D.shoes),
    accessory: one(r.accessory, ACCESSORY_OPTIONS, D.accessory),
  };
  if (typeof r.eyes === 'string' && COLOR.test(r.eyes)) look.eyes = r.eyes;
  if (typeof r.accessoryColor === 'string' && COLOR.test(r.accessoryColor)) look.accessoryColor = r.accessoryColor;
  if (BUILD_OPTIONS.some((o) => o.id === r.build)) look.build = r.build as CharacterLook['build'];
  if (SHOE_STYLE_OPTIONS.some((o) => o.id === r.shoeStyle)) look.shoeStyle = r.shoeStyle as CharacterLook['shoeStyle'];
  if (FACE_OPTIONS.some((o) => o.id === String(r.face))) look.face = Number(r.face);
  if (typeof r.height === 'number' && Number.isFinite(r.height)) {
    const [lo, hi] = heightRange({ look });
    look.height = Math.round(Math.max(lo, Math.min(hi, r.height)) * 100) / 100;
  }
  // (unknown tops and bottoms become the modest ones)
  return modestLook(look);
}

function cleanMember(raw: unknown): OwnMember | null {
  if (!isRec(raw) || typeof raw.id !== 'string' || !/^m-[a-z0-9]{1,20}$/.test(raw.id)) return null;
  const look = cleanLook(raw.look);
  const hobbies = [...new Set(Array.isArray(raw.hobbies) ? raw.hobbies : [])].filter((h): h is Hobby => HOBBIES.some((x) => x.id === h)).slice(0, MAX_HOBBIES);
  return {
    id: raw.id,
    name: cleanText(raw.name, NAME),
    ...(raw.senior === true && !isChild({ look }) ? { senior: true as const } : {}),
    ...(raw.me === true ? { me: true as const } : {}),
    look,
    hobbies,
  };
}

export function cleanFamily(raw: unknown): OwnFamily | null {
  if (!isRec(raw) || typeof raw.id !== 'string' || !/^own-[a-z0-9]{1,20}$/.test(raw.id)) return null;
  const members: OwnMember[] = [];
  for (const m of Array.isArray(raw.members) ? raw.members : []) {
    const c = cleanMember(m);
    // (one player, and nobody twice)
    if (c && !members.some((x) => x.id === c.id || (x.me && c.me)) && members.length < MAX_MEMBERS) members.push(c);
  }
  return {
    id: raw.id,
    name: cleanText(raw.name, 22),
    icon: FAMILY_ICONS.includes(raw.icon as string) ? (raw.icon as string) : FAMILY_ICONS[0],
    members,
    at: typeof raw.at === 'number' && Number.isFinite(raw.at) ? raw.at : 0,
  };
}

export interface OwnSaved {
  families: OwnFamily[];
  /** deleted families (id → when), so that another tab does not bring them back */
  gone: Record<string, number>;
}

export function cleanSaved(raw: unknown): OwnSaved {
  const r = isRec(raw) ? raw : {};
  const gone: OwnSaved['gone'] = {};
  if (isRec(r.gone)) for (const [k, v] of Object.entries(r.gone)) if (/^own-[a-z0-9]{1,20}$/.test(k) && typeof v === 'number') gone[k] = v;
  const families: OwnFamily[] = [];
  for (const f of Array.isArray(r.families) ? r.families : []) {
    const c = cleanFamily(f);
    if (c && !families.some((x) => x.id === c.id) && !(gone[c.id] >= c.at)) families.push(c);
  }
  return { families, gone };
}

/** Two tabs: of each family the newer version, minus what was deleted later than it was changed. */
export function mergeOwn(mine: OwnSaved, theirs: OwnSaved): OwnSaved {
  const gone = { ...theirs.gone };
  for (const [k, v] of Object.entries(mine.gone)) gone[k] = Math.max(v, gone[k] ?? 0);
  const families: OwnFamily[] = [];
  for (const f of [...mine.families, ...theirs.families]) {
    if (gone[f.id] >= f.at) continue;
    const i = families.findIndex((x) => x.id === f.id);
    if (i < 0) families.push(f);
    else if (f.at > families[i].at) families[i] = f;
  }
  return { families, gone };
}

const KEY = 'dhb.families';
function read(): OwnSaved {
  try {
    return cleanSaved(typeof localStorage === 'undefined' ? null : JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return { families: [], gone: {} };
  }
}

interface OwnState extends OwnSaved {
  /** a new, still empty family; its id (null: there are enough) */
  create(): string | null;
  change(id: string, patch: Partial<Pick<OwnFamily, 'name' | 'icon' | 'members'>>): void;
  remove(id: string): void;
}

export const useOwn = create<OwnState>((set, get) => {
  const put = (next: OwnSaved) => {
    const all = mergeOwn(next, read());
    set(all);
    try {
      localStorage.setItem(KEY, JSON.stringify(all));
    } catch {
      /* storage unavailable: they stay until the page is closed */
    }
  };
  return {
    ...read(),
    create: () => {
      const { families, gone } = get();
      if (families.length >= MAX_FAMILIES) return null;
      const f: OwnFamily = { id: newKey('own-'), name: '', icon: FAMILY_ICONS[families.length % FAMILY_ICONS.length], members: [], at: Date.now() };
      put({ families: [...families, f], gone });
      return f.id;
    },
    change: (id, patch) => {
      const { families, gone } = get();
      put({ gone, families: families.map((f) => (f.id === id ? (cleanFamily({ ...f, ...patch, at: Math.max(Date.now(), f.at + 1) }) ?? f) : f)) });
    },
    remove: (id) => {
      const { families, gone } = get();
      const f = families.find((x) => x.id === id);
      if (f) put({ families: families.filter((x) => x !== f), gone: { ...gone, [id]: Math.max(Date.now(), f.at) } });
    },
  };
});

if (typeof window !== 'undefined') {
  // another tab changed a family (the browser reports only other tabs' writes)
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) useOwn.setState(mergeOwn(useOwn.getState(), read()));
  });
}

// ---- as a family like the others --------------------------------------------------------------------

/** "אמא, אבא ונועה" */
export function listOf(names: readonly string[], max = 4): string {
  const n = names.length > max ? [...names.slice(0, max - 1), `עוד ${names.length - max + 1}`] : [...names];
  const last = n.pop();
  if (last === undefined) return '';
  return n.length ? `${n.join(', ')} ${/^[א-ת]/.test(last) ? 'ו' : 'ו־'}${last}` : last;
}

const HOBBY_WISH: Record<Hobby, (n: number) => Wish> = {
  play: () => W.toys(2),
  read: () => W.books,
  music: () => W.instruments(2),
  piano: () => W.piano,
  pets: () => W.pet('pet', 'כלב, חתול או חיה אחרת', '🐶', 'pet-dog'),
  cook: () => W.grill,
  garden: () => W.trees(3),
  swim: () => W.pool,
  sport: () => W.workout,
  tv: () => W.sofa,
  work: (n) => W.homeOffice(Math.min(2, n)),
  coffee: () => W.gardenSeat,
};
const MOST = 12;

/** What this family needs, and what each of them dreams of. */
export function wishesOf(members: readonly OwnMember[]): Wish[] {
  const n = Math.max(1, members.length);
  const kids = members.filter(isChild);
  const seniors = members.filter((m) => m.senior);
  const out: Wish[] = [W.frontDoor, W.beds(n), W.kitchen, W.bathrooms(1), W.table(Math.max(2, Math.min(8, n)))];
  const add = (w: Wish, by: readonly OwnMember[] = []) => {
    if (out.length < MOST && !out.some((x) => x.id === w.id)) out.push(by.length ? { ...w, by: by.map((m) => m.id), who: listOf(by.map(calledOf), 3) } : w);
  };
  if (seniors.length) add(W.groundBed, seniors);
  if (kids.length && members.length - kids.length - seniors.length >= 2) add(W.parentsRoom);
  if (kids.length && kids.length < members.length) add(W.kidsRooms(kids.length > 2 ? 2 : 1, kids.length > 2 ? 'שני חדרי ילדים' : 'חדר ילדים'));
  if (n >= 6) add(W.bathrooms(2));
  // everybody's first love, then the second ones
  for (let k = 0; k < MAX_HOBBIES; k++) {
    for (const m of members) {
      const h = m.hobbies[k];
      if (!h) continue;
      const by = members.filter((x) => x.hobbies.includes(h));
      add(HOBBY_WISH[h](by.length), by);
    }
  }
  if (kids.length) add(W.swing, kids);
  for (const w of [W.quietSofa, W.plants(3), W.art(2)]) if (out.length < 8 && !(w === W.quietSofa && out.includes(W.sofa))) add(w);
  return out;
}

const made = new WeakMap<OwnFamily, Family>();

export function asFamily(f: OwnFamily): Family {
  let out = made.get(f);
  if (!out) {
    const members: Member[] = f.members.map((m) => ({ id: m.id, name: calledOf(m), age: isChild(m) ? 'child' : m.senior ? 'senior' : 'adult', look: m.look, hobbies: m.hobbies, ...(m.me ? { me: true } : {}) }));
    out = {
      id: f.id,
      name: f.name.trim() || 'המשפחה שלי',
      icon: f.icon,
      about: listOf(members.map((m) => m.name)),
      hello: members.length > 1 ? 'איזה בית יפה בנית לנו! תיכנסו, תיכנסו 🏡' : 'איזה בית יפה בנית לי! 🏡',
      members,
      wishes: wishesOf(f.members),
    };
    made.set(f, out);
  }
  return out;
}
