/**
 * One vehicle as a file for a friend. Written from the checked design alone (nothing about the player); the name
 * the player gave it stays, it is the vehicle's. A file that comes in goes through `cleanDesign` and gets a new id.
 */
import { MAX, cleanDesign, newKey, type CraftDesign } from './design';

export const CRAFT_FORMAT = 'dream-house-builder-vehicle';
const MOST = 200_000;

export function packCraft(d: CraftDesign): string {
  const clean = cleanDesign(d)!;
  return JSON.stringify({ format: CRAFT_FORMAT, version: 1, design: { ...clean, id: undefined, at: undefined } }, null, 1);
}

export const isCraftFile = (raw: string): boolean => new RegExp(`"format"\\s*:\\s*"${CRAFT_FORMAT}"`).test(raw.slice(0, 300));

export function readCraft(raw: string): CraftDesign {
  if (raw.length > MOST) throw new Error('הקובץ גדול מדי');
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    throw new Error('הקובץ פגום');
  }
  const r = v as { format?: unknown; version?: unknown; design?: unknown } | null;
  if (!r || typeof r !== 'object' || r.format !== CRAFT_FORMAT) throw new Error('זה לא קובץ של כלי רכב');
  if (typeof r.version === 'number' && r.version > 1) throw new Error('הקובץ נוצר בגרסה חדשה יותר של המשחק');
  const d = cleanDesign(r.design);
  if (!d) throw new Error('הקובץ פגום');
  return { ...d, id: newKey('craft-'), at: 0, name: d.name.slice(0, MAX.name) || 'כלי מחבר' };
}
