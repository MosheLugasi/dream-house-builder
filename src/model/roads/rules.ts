import { majorEnds, groupOf, type EdgeEnd, type EdgeGeom, type JunctionGeom, type RoadGeometry } from './geometry';
import type { AnyRoadKind } from './types';

/**
 * The rules of the road, derived from the geometry: the permitted speed of every kind of street and what a
 * driver who arrives at a junction must obey, with the place of the stop line. One source for everybody: the
 * signs that are drawn (`furniture.ts`) and the driving game that judges the player read the same answers.
 */

/** permitted speed, km/h (the traffic's `RoadSpec.speed` stays just below it) */
export const SPEED_LIMIT: Readonly<Record<AnyRoadKind, number>> = {
  residential: 30,
  grid: 30,
  oneway: 30,
  lane: 20,
  ramp: 50,
  avenue: 50,
  highway: 90,
};

/** what the driver who arrives obeys: a stop sign, a give-way sign (roundabouts), traffic lights, nothing */
export type ApproachKind = 'stop' | 'yield' | 'signal' | 'free';

/** One way into a junction. */
export interface Approach {
  /** "edge|end": the edge's end at the junction */
  id: string;
  kind: ApproachKind;
  junction: JunctionGeom;
  end: EdgeEnd;
  edge: EdgeGeom;
  /** direction of travel along the edge (1 = a → b) */
  dir: 1 | -1;
  /** traffic-light group (`signals.ts#signalState`) */
  group: number;
  /** meters from the junction's mouth (the end of the edge's body) back to the near side of the stop line */
  line: number;
  /** a zebra crossing is painted at this mouth */
  zebra: boolean;
}

/** traffic drives into the node on this end / out of the node along it */
export const drivesIn = (e: EdgeEnd): boolean => e.edge.spec.lanes.some((l) => (e.end === 'a' ? l.dir === -1 : l.dir === 1));
export const drivesOut = (e: EdgeEnd): boolean => e.edge.spec.lanes.some((l) => (e.end === 'a' ? l.dir === 1 : l.dir === -1));

/** Stop line of a grid street: this far before the junction square (its zebra lies inside the square). */
export const CELL_LINE = 0.95;

/**
 * The approach at one end of an edge, or null where nobody drives in. Bends, joins, dead ends and the like are
 * `free`: there is nothing to obey.
 */
export function approachOf(j: JunctionGeom, e: EdgeEnd): Approach | null {
  if (!drivesIn(e)) return null;
  const out: Approach = { id: `${e.edge.id}|${e.end}`, kind: 'free', junction: j, end: e, edge: e.edge, dir: e.end === 'b' ? 1 : -1, group: 0, line: 0, zebra: false };
  const walk = e.edge.spec.sidewalk > 0;
  if (j.kind === 'roundabout') {
    out.kind = 'yield';
    out.zebra = walk;
    out.line = 0.95;
  } else if (j.kind === 'junction' && j.ends.length >= 3) {
    out.zebra = walk;
    out.line = walk ? 4.95 : 1.65;
    if (j.signals) {
      out.kind = 'signal';
      out.group = groupOf(j, e);
    } else if (!majorEnds(j.ends).has(e)) out.kind = 'stop';
  } else if (j.kind === 'cell' && j.ends.length >= 3) {
    out.zebra = true;
    out.line = CELL_LINE;
    if (!majorEnds(j.ends).has(e)) out.kind = 'stop';
  }
  return out;
}

/** Every approach of a road network, by "edge|end". */
export function approaches(g: RoadGeometry): Map<string, Approach> {
  const out = new Map<string, Approach>();
  for (const j of g.junctions)
    for (const e of j.ends) {
      const a = approachOf(j, e);
      if (a) out.set(a.id, a);
    }
  return out;
}

/** The limit of the road a driver comes from into this end's street (null: nothing leads into it, a dead end). */
export function limitsInto(j: JunctionGeom, e: EdgeEnd): number[] {
  return j.ends.filter((o) => o !== e && drivesIn(o)).map((o) => SPEED_LIMIT[o.edge.kind]);
}
