/**
 * Who is on the streets right now, as the rules of the road see them: refreshed in place by the traffic
 * (`render3d/Traffic.ts#life`), read by the driving game. Reused objects: only the first `nCars` /
 * `nWalkers` entries are current.
 */
export interface RoadUser {
  x: number;
  y: number;
  /** height of the road under it */
  z: number;
  /** atan2(dx, dy) */
  heading: number;
  /** m/s along the heading */
  speed: number;
  /** half length / half width */
  hl: number;
  hw: number;
  /** it stands in its lane for no reason the traffic knows (a crash, a driver who got out) */
  blocking: boolean;
}

export interface Pedestrian {
  x: number;
  y: number;
  z: number;
  /** on the carriageway of a crossing */
  crossing: boolean;
}

export interface StreetLife {
  cars: RoadUser[];
  nCars: number;
  walkers: Pedestrian[];
  nWalkers: number;
}

export const newStreetLife = (): StreetLife => ({ cars: [], nCars: 0, walkers: [], nWalkers: 0 });
