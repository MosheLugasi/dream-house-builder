import type { ImpactEvent } from '../../../physics/types';
import { roadClock } from '../../../model/roads/signals';
import type { WalkController, WalkVehicle } from '../../../render3d/WalkController';
import { useMiniGame } from '../store';
import type { Project } from '../../../model/types';
import type { StreetAccess } from '../types';
import { DriveJudge, type CarState, type Hit, type JudgeEvent } from './judge';
import { roadLocator } from './locate';
import type { RoadQuery } from '../../../model/roads/query';
import { drivingBook } from './records';
import { FAULT_TEXT, PRAISE_TEXT } from './score';
import { unseenSigns } from './sight';
import { useDrivingGame } from './store';

/** meters of good driving that win a point back */
const BACK_EVERY = 120;

/**
 * The examiner in free driving ("🎓" beside the speedometer): the same rules as in the contest, a score that
 * falls with mistakes and climbs back with every stretch of good driving. Play state only.
 */
export class FreeExam {
  private judge: DriveJudge | null = null;
  private q: RoadQuery | null = null;
  private vehicle: WalkVehicle | null = null;
  private impacts: Set<(e: ImpactEvent) => void> | null = null;
  private score = 100;
  private paid = 0;
  private me: CarState = { x: 0, y: 0, z: 0, heading: 0, speed: 0, hl: 2, hw: 0.9 };

  constructor(
    private walk: WalkController,
    private streets: StreetAccess,
    private project: () => Project,
  ) {
    useDrivingGame.setState({ free: 100 });
  }

  /** Judge the player's car: called every tick while no mini-game runs. */
  update(dt: number): void {
    const v = this.walk.currentVehicle;
    const spec = v?.def.vehicle;
    if (!v || !spec || spec.aircraft || spec.boat) {
      this.vehicle = null;
      return;
    }
    const q = this.streets.query();
    if (v !== this.vehicle || q !== this.q || !this.judge) {
      this.vehicle = v;
      this.q = q;
      this.me.hl = v.def.size.d / 2;
      this.me.hw = v.def.size.w / 2;
      // (whoever has no licence yet is only reminded of the signals at first)
      const loc = roadLocator(q);
      this.judge = new DriveJudge(loc, this.streets.life(0), this.onEvent, drivingBook().licence ? 'full' : 'gentle', unseenSigns(loc, this.project()));
      this.judge.jump();
      this.paid = 0;
    }
    const impacts = this.walk.physics?.impacts ?? null;
    if (impacts !== this.impacts) {
      this.impacts?.delete(this.onImpact);
      this.impacts = impacts;
      impacts?.add(this.onImpact);
    }
    const h = v.holder;
    const me = this.me;
    me.x = h.position.x;
    me.y = h.position.z;
    me.z = this.walk.y;
    me.heading = h.rotation.y;
    me.speed = this.walk.vehicleSpeed;
    me.signal = this.walk.signalling;
    this.streets.life(dt);
    this.judge.tick(dt, me, roadClock.t);
    if (this.judge.streak < this.paid) this.paid = 0;
    if (this.judge.streak - this.paid > BACK_EVERY) {
      this.paid = this.judge.streak;
      this.change(1);
    }
  }

  private change(by: number): void {
    const score = Math.max(0, Math.min(100, this.score + by));
    if (score === this.score) return;
    this.score = score;
    useDrivingGame.setState({ free: score });
  }

  private onEvent = (e: JudgeEvent): void => {
    // (away from the streets nobody is examined)
    if (e.kind === 'fault' && this.judge && !this.judge.place.surface && !this.judge.limit) return;
    const popup = useMiniGame.getState().popup;
    if (e.kind === 'fault') popup(`${e.points ? `−${e.points} · ` : ''}${FAULT_TEXT[e.code].now}`, e.points ? '#ff8a7a' : '#ffe08a');
    else popup(`${e.points ? '⭐ ' : ''}${PRAISE_TEXT[e.code]}`, '#a8f0a0');
    this.change(e.kind === 'fault' ? -e.points : e.points);
  };

  private onImpact = (e: ImpactEvent): void => {
    const v = this.vehicle;
    if (!v || !this.judge || e.id !== v.id || e.otherKind === null || this.walk.currentVehicle !== v) return;
    this.judge.hit(this.me, hitOf(e, v.holder, this.streets));
  };

  dispose(): void {
    this.impacts?.delete(this.onImpact);
    this.impacts = null;
    this.judge = null;
    useDrivingGame.setState({ free: null });
  }
}

/** a contact below this height over the road is the kerb, m */
const KERB_TOP = 0.3;
const hit: Hit = { dv: 0, other: 'thing', forward: 0, side: 0 };

/** A physics hit as the examiner wants it: where on the car, and by whom (reused object). */
export function hitOf(e: ImpactEvent, holder: { position: { x: number; y: number; z: number }; rotation: { y: number } }, streets: StreetAccess): Hit {
  const dx = e.x - holder.position.x;
  const dy = e.z - holder.position.z;
  const s = Math.sin(holder.rotation.y);
  const c = Math.cos(holder.rotation.y);
  hit.dv = e.dv;
  hit.other = e.otherKind === 'traffic' ? 'traffic' : 'thing';
  hit.forward = dx * s + dy * c;
  hit.side = dx * c - dy * s;
  hit.heading = hit.speed = undefined;
  hit.waits = false;
  hit.low = e.otherKind === 'static' && e.y < holder.position.y + KERB_TOP;
  hit.astray = e.otherKind === 'prop' && streets.query().onAsphalt(e.x, e.z);
  if (hit.other === 'traffic') {
    // the traffic car at the place of the hit
    const life = streets.life(0);
    let near = 8;
    for (let i = 0; i < life.nCars; i++) {
      const d = Math.hypot(life.cars[i].x - e.x, life.cars[i].y - e.z);
      if (d < near) {
        near = d;
        hit.heading = life.cars[i].heading;
        // (as he was before the hit, or a moment after it)
        hit.waits = Math.abs(life.cars[i].speed) < 1.5;
        hit.speed = life.cars[i].speed;
      }
    }
  }
  return hit;
}
