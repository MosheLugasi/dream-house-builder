import type * as THREE from 'three';
import { applySoon, placeOf } from '../../assets/loader';
import { PRIORITY } from '../../assets/downloads';
import { applyStudio, fetchStudio, studioPending } from '../../catalog/items/_roadModel';

/** seconds in the driver's seat before the studio model is asked for (a quick hop in and out costs nothing) */
export const STUDIO_AFTER = 4;
/** a calm moment: slower than this (m/s) … */
const CALM_SPEED = 4;
/** … for this long (s) … */
const CALM_FOR = 0.4;
/** … or, for a driver who never slows down, after this long (s) with the model ready */
const CALM_WAIT = 10;

/**
 * The studio model of the car the player drives, on the light asset tier (a slow or metered line). Road cars
 * are built there without their 2–3 MB studio models (catalog/items/_roadModel.ts), so parked and passing
 * cars cost no download; the one the player sits in still gets its detailed cockpit: fetched at low priority
 * a few seconds after mounting, swapped in through `applySoon` at a calm moment (slow, no crash being shown),
 * never as a hitch. A car that is dented keeps its own geometry until it is repaired (its damage view holds
 * the meshes it bends). Play state only: nothing here is written to the project.
 */
export class StudioSwap {
  private body: THREE.Group | null = null;
  /** seconds in this car */
  private seated = 0;
  private fetching: Promise<THREE.Object3D> | null = null;
  private model: THREE.Object3D | null = null;
  /** seconds since the model was ready */
  private waited = 0;
  private calm = 0;
  private queued = false;

  /**
   * Once per tick. `body`: the built car the player drives (null: on foot or not a road car); `held`: its
   * look must not change now (dented / a crash being shown).
   */
  update(dt: number, body: THREE.Group | null, speed: number, held: () => boolean): void {
    if (body !== this.body) this.reset(body);
    if (!body || this.queued || !studioPending(body)) return;
    this.seated += dt;
    if (!this.fetching) {
      if (this.seated < STUDIO_AFTER) return;
      const p = fetchStudio(body, PRIORITY.upgrade);
      if (!p) return;
      this.fetching = p;
      p.then(
        (m) => {
          if (this.fetching === p) this.model = m;
        },
        (error) => {
          // (no studio model for this car: it keeps its own geometry, and is not asked again)
          console.warn('Using local vehicle geometry', body.name, error);
          body.userData.studio = undefined;
        },
      );
      return;
    }
    if (!this.model) return;
    this.waited += dt;
    const quiet = !held() && (this.waited > CALM_WAIT || Math.abs(speed) < CALM_SPEED);
    this.calm = quiet ? this.calm + dt : 0;
    if (this.calm < CALM_FOR) return;
    this.queued = true;
    const model = this.model;
    applySoon(() => {
      if (!held()) applyStudio(body, model);
      else if (this.body === body) this.queued = false; // (dented meanwhile: after the repair)
    }, placeOf(body));
  }

  private reset(body: THREE.Group | null): void {
    this.body = body;
    this.seated = this.waited = this.calm = 0;
    this.fetching = null;
    this.model = null;
    this.queued = false;
  }
}
