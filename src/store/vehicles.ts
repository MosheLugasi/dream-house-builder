import { create } from 'zustand';
import type { Vec2 } from '../model/types';

/**
 * UI state of the vehicle picker (not part of the project / undo history).
 *
 * - In walk mode, choosing a vehicle sends a `request` without a place: the engine summons it next to
 *   the walker and puts the player in the driver's seat.
 * - Outside walk mode (2D map / 3D site view) choosing one starts `placing`: the next click on the
 *   map sends a `request` with the clicked site point and walk mode starts there, already driving.
 */
export interface VehicleRequest {
  catalogId: string;
  colors?: Record<string, string>;
  /** site point to start from (null = where the walker stands) */
  at: Vec2 | null;
  /** plan heading the vehicle should face (null = the walker's / camera's) */
  heading: number | null;
  /** fresh from the workshop: it starts where there is room to try it (render3d/testGround.ts) */
  test?: boolean;
  /** increases with every request (the engine handles each one once) */
  seq: number;
}

interface VehicleMenuState {
  /** the picker is shown */
  open: boolean;
  /** a vehicle chosen outside walk mode, waiting for a click on the map */
  placing: string | null;
  request: VehicleRequest | null;
  paints: Record<string, string>;
  setPaint(id: string, color: string): void;
  setOpen(open: boolean): void;
  setPlacing(catalogId: string | null): void;
  /** ask for a vehicle (closes the picker, ends placing) */
  summon(catalogId: string, at?: Vec2 | null, heading?: number | null): void;
  /** try a vehicle from the workshop */
  test(catalogId: string): void;
  /** the engine took the request */
  done(seq: number): void;
}

let seq = 0;

export const useVehicles = create<VehicleMenuState>((set, get) => ({
  open: false,
  placing: null,
  request: null,
  paints: {},
  setPaint: (id, color) => set((s) => ({ paints: { ...s.paints, [id]: color } })),
  setOpen: (open) => set({ open }),
  setPlacing: (placing) => set({ placing, open: false }),
  summon: (catalogId, at = null, heading = null) => {
    const body = get().paints[catalogId];
    set({ request: { catalogId, at, heading, seq: ++seq, ...(body && { colors: { body } }) }, open: false, placing: null });
  },
  test: (catalogId) => set({ request: { catalogId, at: null, heading: null, seq: ++seq, test: true }, open: false, placing: null }),
  done: (s) => {
    if (get().request?.seq === s) set({ request: null });
  },
}));
