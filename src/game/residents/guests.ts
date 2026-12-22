/** Who comes to a party: neighbours, of all ages, and nobody whose home is right here (they might be seen there). Pure. */
import type { Building, Vec2 } from '../../model/types';
import { FAMILIES, type Family, type Member } from './families';
import { familyById } from './find';

/** families nearer than this are at home (Residents.ts shows them) */
const HOME = 60;

export function partyGuests(buildings: readonly Building[], at: Vec2, n: number, turn = 0): Member[] {
  const near = new Set<string>();
  const far: Family[] = [];
  for (const b of buildings) {
    const f = b.family && familyById(b.family);
    if (!f) continue;
    if (Math.hypot(b.x - at.x, b.y - at.y) < HOME) near.add(f.id);
    else if (!far.includes(f)) far.push(f);
  }
  // the families who live farther away in the neighborhood first, then others from around
  const rest = FAMILIES.map((_, i) => FAMILIES[(i + turn) % FAMILIES.length]).filter((f) => !far.includes(f));
  const list = [...far, ...rest].filter((f) => !near.has(f.id)).slice(0, 3);
  const out: Member[] = [];
  // one of each family in turn, a grown-up first
  const queues = list.map((f) => f.members.filter((m) => !m.me).sort((p, q) => Number(p.age === 'child') - Number(q.age === 'child')));
  for (let i = 0; out.length < n && queues.some((q) => q.length); i++) {
    const q = queues[i % queues.length];
    // (every second round: a child)
    const child = Math.floor(i / queues.length) % 2 === 1 ? q.findIndex((m) => m.age === 'child') : -1;
    const m = q.splice(Math.max(0, child), 1)[0];
    if (m) out.push(m);
  }
  return out;
}
