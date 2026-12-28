/**
 * The part of the program that turns a design into a vehicle of the game (its physics, its 3D model) is loaded on
 * first use. Whoever is about to ask the catalog for a `craft-…` id waits for this first.
 */
import { loadPart } from '../assets/loadPart';
import { provideFurniture } from '../catalog';

let ready: Promise<void> | null = null;

export function craftReady(): Promise<void> {
  ready ??= loadPart(() => import('./def')).then(
    (m) => provideFurniture(m.findCraft),
    (error) => {
      ready = null;
      throw error;
    },
  );
  return ready;
}
