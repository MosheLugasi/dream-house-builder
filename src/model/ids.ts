import type { Building, Project } from './types';

function claimId(o: { id: string }, taken: Set<string>): void {
  if (taken.has(o.id)) {
    const id = o.id.replace(/~\d+$/, '');
    let n = 2;
    while (taken.has(`${id}~${n}`)) n++;
    o.id = `${id}~${n}`;
  }
  taken.add(o.id);
}

/**
 * Every item, wall and room style of a project has an id of its own: the walk world, its physics and what a
 * lamp or a door does are kept by id. What carries an id that is taken gets a new one (the same one every time,
 * so that a project that is only opened does not look edited).
 */
export function claimIds(b: Building, taken: Set<string>): void {
  const claim = (o: { id: string }) => claimId(o, taken);
  claim(b);
  for (const l of b.levels) {
    claim(l);
    const walls = new Map<string, string>();
    for (const w of l.walls) {
      const was = w.id;
      claim(w);
      if (!walls.has(was)) walls.set(was, w.id);
    }
    // what hangs on a wall goes with it
    for (const o of [...l.openings, ...(l.balconies ?? [])]) {
      o.wallId = walls.get(o.wallId) ?? o.wallId;
      claim(o);
    }
    for (const f of l.furniture) claim(f);
    for (const s of l.roomStyles) claim(s);
  }
}

/** Two things with one id (projects saved before copies of a building got ids of their own). */
export function separateIds(p: Pick<Project, 'site' | 'buildings'>): void {
  const taken = new Set<string>();
  for (const b of p.buildings) claimIds(b, taken);
  for (const f of p.site.props) claimId(f, taken);
}

/** All the ids in use. */
export function projectIds(p: Pick<Project, 'site' | 'buildings'>): Set<string> {
  const out = new Set<string>(p.site.props.map((f) => f.id));
  for (const b of p.buildings) {
    out.add(b.id);
    for (const l of b.levels) {
      out.add(l.id);
      for (const list of [l.walls, l.openings, l.furniture, l.roomStyles, l.balconies ?? []]) for (const o of list) out.add(o.id);
    }
  }
  return out;
}
