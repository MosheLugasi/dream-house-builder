// src/model/city/zones.ts
import type { Vec2 } from '../types';
export type ZoneKind = 'downtown' | 'commercial' | 'apartments' | 'residential' | 'industrial' | 'civic' | 'park' | 'parking';
export interface CityZone {
  id: string;
  kind: ZoneKind;
  /** counter-clockwise polygon in site coordinates (meters): the inner edge of the sidewalk – content stays inside */
  polygon: Vec2[];
  /** indices i of the polygon edges (polygon[i] -> polygon[(i+1) % n]) that face a street: fronts and entrances go there */
  frontage: number[];
  seed: number;
}
