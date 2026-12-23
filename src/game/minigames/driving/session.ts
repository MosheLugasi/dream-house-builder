import * as THREE from 'three';
import { getFurniture } from '../../../catalog';
import type { ImpactEvent } from '../../../physics/types';
import { roadClock, signalState } from '../../../model/roads/signals';
import type { WalkVehicle } from '../../../render3d/WalkController';
import { report } from '../../progress';
import { RoundKit } from '../gkit';
import { useMiniGame } from '../store';
import type { MiniGameContext, MiniGameSession } from '../types';
import { DRIVE_CARS, encodeChallenge, MAX_SEED, RULES_NOW } from './challenge';
import { RouteGuide } from './guide';
import { hitOf } from './free';
import { DriveJudge, type CarState, type JudgeEvent } from './judge';
import { roadLocator, type RoadLocator } from './locate';
import { routeMap } from './map';
import { drivingBook, keepDrive, raiseLicence, recordKey, rememberNames } from './records';
import { lineAt, networkFingerprint, planRoute, project, wayBack, type Line, type RoutePlan, type RouteStep, type SignalCue } from './route';
import { DriveTally, FAULT_TEXT, licenceFor, MEDALS, PRAISE_TEXT } from './score';
import { unseenSigns } from './sight';
import { useDrivingGame, type DrivingLive, type DrivingSetup } from './store';

/**
 * A round of the driving contest: planning the route, the turns of the players (each on the same route with a
 * new car, the same traffic and the same lights), the guidance and the examiner while driving, and what is
 * remembered at the end. The screens are in `ui/DrivingHud.tsx`.
 */

/** this far off the line for OFF_TIME seconds = another way was taken */
const OFF_LINE = 8;
const OFF_TIME = 1.6;
const FINISH_REACH = 3;

export function startDriving(ctx: MiniGameContext): MiniGameSession {
  const streets = ctx.streets;
  const walk = ctx.walk;
  const kit = new RoundKit(ctx);
  const guide = new RouteGuide();
  ctx.root.add(guide.mesh);
  const set = useDrivingGame.setState;
  const state = useDrivingGame.getState;

  let loc: RoadLocator | null = null;
  let plan: RoutePlan | null = null;
  let finish: THREE.Group | null = null;
  // ---- the drive that runs
  let phase: 'idle' | 'wait' | 'count' | 'drive' = 'idle';
  let car: WalkVehicle | null = null;
  let judge: DriveJudge | null = null;
  let tally = new DriveTally();
  /** the line being followed: the route, or the way back to it */
  let line: (Line & { steps: RouteStep[]; cues: SignalCue[] }) | null = null;
  /** place on the route where the way back reaches it */
  let join = 0;
  let s = 0;
  /** how much of the route is done (0–1) and was left out, m */
  let done = 0;
  let skipped = 0;
  let onRoute = true;
  let offT = 0;
  let rerouteT = 0;
  let time = 0;
  let waited = 0;
  let hudT = 0;
  let closed = false;
  let impacts: Set<(e: ImpactEvent) => void> | null = null;
  const me: CarState = { x: 0, y: 0, z: 0, heading: 0, speed: 0, hl: 2, hw: 0.9 };
  const at = { x: 0, y: 0, z: 0, heading: 0 };

  // ---- the setup ----------------------------------------------------------------------------------

  const replan = (): void => {
    const { setup } = state();
    finish?.removeFromParent();
    finish = null;
    const q = streets?.query();
    loc = q ? roadLocator(q) : null;
    plan = loc ? planRoute(loc, setup.size, setup.seed) : null;
    // (a small neighbourhood: a shorter course is better than none)
    if (!plan && loc && setup.size !== 'short') plan = planRoute(loc, 'short', setup.seed);
    if (!plan || !loc) {
      set({ stage: 'no-roads', route: null });
      return;
    }
    set({
      route: {
        id: plan.id,
        len: plan.len,
        minutes: Math.max(1, Math.round(plan.par / 60)),
        count: plan.count,
        map: routeMap(loc.q.geom, plan),
        best: drivingBook().best[recordKey(plan.id, setup.car)] ?? null,
      },
    });
  };

  const change = (patch: Partial<DrivingSetup>): void => {
    const before = state().setup;
    const setup = { ...before, ...patch };
    set({ setup });
    if (setup.size !== before.size || setup.seed !== before.seed) replan();
    else if (setup.car !== before.car && plan) {
      const route = state().route;
      if (route) set({ route: { ...route, best: drivingBook().best[recordKey(plan.id, setup.car)] ?? null } });
    }
  };

  const nameOf = (i: number): string => {
    const { setup } = state();
    return setup.players[i]?.trim() || (setup.players.length > 1 ? `שחקן ${i + 1}` : 'אני');
  };

  const begin = (): void => {
    if (!plan) return;
    const { setup } = state();
    rememberNames(setup.players);
    set({ turns: setup.players.map((_, i) => ({ name: nameOf(i), result: null })), turn: 0, news: null, code: null });
    if (setup.players.length > 1) set({ stage: 'turn' });
    else startTurn();
  };

  // ---- one turn -----------------------------------------------------------------------------------

  const startTurn = (): void => {
    if (!plan || !loc || !streets) return;
    const { setup } = state();
    tally = new DriveTally(rulesNow() > 1);
    judge = null;
    time = waited = s = done = skipped = offT = hudT = 0;
    onRoute = true;
    line = plan;
    guide.setLine(plan);
    lineAt(plan, 0, at);
    streets.restart(setup.seed, at);
    car = streets.summon(setup.car, { x: at.x, y: at.y }, at.heading);
    if (!car) {
      ctx.ui.banner('אין מקום פנוי לרכב בתחילת המסלול 🙁 נסו מסלול אחר', 2600);
      set({ stage: 'setup' });
      return;
    }
    const size = car.def.size;
    me.hl = size.d / 2;
    me.hw = size.w / 2;
    if (!finish) finish = finishLine(plan);
    finish.visible = true;
    set({ stage: 'drive', live: null, news: null, code: null });
    ctx.ui.set({ score: 100, scoreLabel: 'נקודות', timer: 0, lines: linesNow() });
    phase = 'wait';
  };

  /** the rules of the challenge that is being answered, or today's */
  const rulesNow = (): 1 | 2 => {
    const { challenge, mismatch } = state();
    return challenge && !mismatch ? challenge.rules : RULES_NOW;
  };

  const linesNow = (): string[] => {
    const { turns, turn, challenge } = state();
    const out: string[] = [];
    if (turns.length > 1) out.push(`👤 ${turns[turn].name} (${turn + 1}/${turns.length})`);
    if (challenge) out.push(`🎯 לנצח את ${challenge.name}: ${challenge.score}`);
    return out;
  };

  /** the car waits on its place until the physics, the shaders and the countdown are through */
  const hold = (): void => {
    if (!car || !plan) return;
    if (Math.abs(walk.vehicleSpeed) > 0.05) walk.unstick();
  };

  const go = (): void => {
    if (!loc || !plan || !streets) return;
    phase = 'drive';
    roadClock.t = plan.phase;
    // (a challenge from before the turn signals is answered without them; the short course is the learners')
    const rules = rulesNow() === 1 ? 'off' : plan.size === 'short' ? 'gentle' : 'full';
    judge = new DriveJudge(loc, streets.life(0), onEvent, rules, unseenSigns(loc, ctx.project()));
    judge.jump();
    listen();
    ctx.sfx('whoosh', 0.5);
  };

  /** hear about hits (the physics may come late, or be started anew in the middle of a drive) */
  const listen = (): void => {
    const now = walk.physics?.impacts ?? null;
    if (now === impacts) return;
    impacts?.delete(onImpact);
    impacts = now;
    impacts?.add(onImpact);
  };

  const onEvent = (e: JudgeEvent): void => {
    tally.add(e);
    if (e.kind === 'fault') {
      ctx.ui.popup(`${e.points ? `−${e.points} · ` : ''}${FAULT_TEXT[e.code].now}`, e.points ? '#ff8a7a' : '#ffe08a');
      if (e.points) {
        ctx.note(50, 0.7);
        ctx.note(45, 0.6);
      } else ctx.note(64, 0.5);
    } else {
      ctx.ui.popup(`${e.points ? '⭐ ' : ''}${PRAISE_TEXT[e.code]}`, '#a8f0a0');
      ctx.note(79, 0.5);
      ctx.note(84, 0.45);
    }
    ctx.ui.set({ score: Math.round(tally.score) });
  };

  const onImpact = (e: ImpactEvent): void => {
    if (phase !== 'drive' || !car || !judge || e.id !== car.id || e.otherKind === null) return;
    judge.hit(me, hitOf(e, car.holder, streets!));
  };

  const endTurn = (arrived: boolean): void => {
    if (phase !== 'drive' || !plan || !loc || !streets) return;
    const held = judge?.held ?? 0;
    stopDriving();
    const { setup, turns, turn } = state();
    const left = arrived ? skipped / plan.len : Math.max(0, 1 - done);
    const result = tally.result(time, plan.par, left, held);
    const name = turns[turn].name;
    const next = turns.map((t, i) => (i === turn ? { ...t, result } : t));
    const kept = arrived ? keepDrive(recordKey(plan.id, setup.car), name, result) : { before: null, best: false };
    const licence = arrived ? raiseLicence(licenceFor(result.score, plan.size)) : null;
    const medal = MEDALS.findIndex((m) => m.medal === result.medal);
    useMiniGame.getState().record('driving', result.score, medal < 0 ? 0 : 3 - medal, false, arrived);
    if (result.medal === 'gold') report('minigame-gold');
    const code = encodeChallenge({ net: networkFingerprint(loc.q), size: plan.size, seed: setup.seed, car: setup.car, name, score: result.score, praise: result.praise, time: result.time, rules: rulesNow() });
    set({ stage: 'result', turns: next, live: null, news: { best: kept.best && arrived, before: kept.before, licence }, licence: drivingBook().licence, code });
    ctx.sfx(result.medal === 'gold' ? 'fanfare' : result.medal ? 'success' : 'click', 0.9);
    if (result.medal && car) ctx.emit('confetti', new THREE.Vector3(me.x, me.z + 2.5, me.y), 40, 2);
  };

  const stopDriving = (): void => {
    phase = 'idle';
    impacts?.delete(onImpact);
    impacts = null;
    judge = null;
    guide.setLine(null);
    if (walk.driving) walk.unstick();
    ctx.ui.set({ timer: null, score: undefined, lines: [], hint: null });
  };

  /** the checkered line and its banner */
  const finishLine = (p: RoutePlan): THREE.Group => {
    const g = new THREE.Group();
    ctx.root.add(g);
    if (typeof document === 'undefined') return g;
    lineAt(p, p.len, at);
    const z = Math.max(at.z, 0) + 0.09;
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const k = c.getContext('2d')!;
    for (let i = 0; i < 16; i++)
      for (let j = 0; j < 4; j++) {
        k.fillStyle = (i + j) % 2 ? '#15171c' : '#f6f4ee';
        k.fillRect(i * 16, j * 16, 16, 16);
      }
    const tex = kit.own(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = kit.own(new THREE.MeshBasicMaterial({ map: tex, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.9), mat);
    strip.rotation.order = 'YXZ';
    strip.rotation.set(-Math.PI / 2, at.heading, 0);
    strip.position.set(at.x, z, at.y);
    g.add(strip);
    const tag = kit.label('🏁 סיום', { bg: '#1c7f47', height: 1.1, font: 60 });
    tag.position.set(at.x, z + 4.2, at.y);
    g.add(tag);
    return g;
  };

  // ---- following ----------------------------------------------------------------------------------

  const follow = (dt: number): void => {
    if (!plan || !loc || !line) return;
    const near = project(line, me.x, me.y, s - 12, s + 30);
    lineAt(line, near.s, at);
    const turned = me.speed > 1 && Math.cos(at.heading - me.heading) < -0.3;
    if (near.d < OFF_LINE) s = near.s;
    if (near.d < OFF_LINE && !turned) offT = 0;
    else offT += dt;
    rerouteT -= dt;
    if (offT > OFF_TIME && rerouteT <= 0) {
      rerouteT = 1.5;
      const way = wayBack(loc, plan, me, done * plan.len);
      if (way) {
        line = way;
        join = way.join;
        s = offT = 0;
        onRoute = false;
        guide.setLine(way);
      }
    }
    if (onRoute) done = Math.max(done, s / plan.len);
    else if (line.len - s <= plan.len - join) {
      // back on the route; what lies between the place it was left and here was not driven
      const back = plan.len - (line.len - s);
      skipped += Math.max(0, join - done * plan.len - 12);
      done = Math.max(done, back / plan.len);
      onRoute = true;
      line = plan;
      s = back;
      guide.setLine(plan);
    }
    guide.update(s);
  };

  /** "R": back into the lane, where the route was left */
  const backToLane = (): void => {
    if (phase !== 'drive' || !line || !judge || !car) return;
    lineAt(line, Math.max(0, s - 1), at);
    car.holder.position.set(at.x, at.z > 0.2 ? at.z + 0.04 : ctx.groundAt(at.x, at.y), at.y);
    car.holder.rotation.set(0, at.heading, 0);
    walk.unstick();
    judge.jump();
    offT = 0;
    ctx.sfx('whoosh', 0.4);
  };

  const hud = (): void => {
    if (!line || !judge || !plan) return;
    const step = line.steps.find((x) => x.to > s + 1) ?? line.steps[line.steps.length - 1];
    const a = judge.ahead;
    let coach: DrivingLive['coach'] = null;
    if (state().setup.coach && a && judge.toLine < 60 && judge.toLine > -3) {
      const meters = Math.max(0, Math.round(judge.toLine / 5) * 5);
      if (a.kind === 'signal') coach = { kind: signalState(a.group, roadClock.t), meters };
      else if (a.kind !== 'free') coach = { kind: a.kind, meters };
    }
    // the arrow to press: a turn is near, and the other side (or nothing) blinks
    const now = walk.signalling;
    const cue = state().setup.coach && now !== null ? line.cues.find((c) => s > c.from && s < c.to - 3) : undefined;
    const signal = cue && now !== cue.side ? cue.side : 0;
    const meters = Math.max(0, Math.round((step.s - s) / 5) * 5);
    const lost = offT > 2.5 ? 'off' : onRoute ? null : 'way';
    const old = state().live;
    // (nothing new to read: no render)
    if (!old || old.text !== step.text || old.meters !== meters || old.lost !== lost || old.coach?.kind !== coach?.kind || old.coach?.meters !== coach?.meters || old.signal !== signal)
      set({ live: { icon: step.icon, exit: step.exit, text: step.text, meters, coach, lost, signal } });
    ctx.ui.set({ timer: time, bar: { value: done, color: '#35b6ff' } });
  };

  // ---- start --------------------------------------------------------------------------------------

  // (for scripted checks in the browser)
  ctx.root.userData.driving = { plan: () => plan, line: () => line, at: () => s, judge: () => judge, tally: () => tally, phase: () => phase, clock: () => roadClock.t };
  const quit = (): void => ctx.quit();
  set({
    turns: [],
    turn: 0,
    live: null,
    news: null,
    code: null,
    licence: drivingBook().licence,
    actions: {
      change,
      begin,
      next: () => {
        const { turns, turn } = state();
        if (state().stage === 'turn') startTurn();
        else if (turn + 1 < turns.length) set({ stage: 'turn', turn: turn + 1, news: null });
        else set({ stage: 'podium' });
      },
      again: () => begin(),
      rescue: backToLane,
      back: () => {
        replan();
        if (state().stage !== 'no-roads') set({ stage: 'setup' });
      },
      quit,
    },
  });
  if (!streets) {
    set({ stage: 'no-roads', route: null });
  } else {
    const invited = state().challenge;
    const known = drivingBook().names;
    const old = state().setup;
    const q = streets.query();
    const mismatch = !!invited && networkFingerprint(q) !== invited.net;
    set({
      mismatch,
      setup: {
        ...old,
        players: old.players.some(Boolean) ? old.players : known.length ? known.slice(0, 1) : [''],
        car: getFurniture(old.car)?.vehicle ? old.car : DRIVE_CARS[0],
        ...(invited && !mismatch ? { size: invited.size, seed: invited.seed, car: invited.car } : { seed: old.seed > 1 ? old.seed : 1 + Math.floor(ctx.random() * (MAX_SEED - 1)) }),
      },
      stage: 'setup',
    });
    replan();
  }

  return {
    update(dt) {
      if (phase === 'idle' || closed) return;
      if (!car || !streets) return;
      if (walk.currentVehicle !== car && !walk.occupation) walk.drive(car);
      const h = car.holder;
      me.x = h.position.x;
      me.y = h.position.z;
      me.z = walk.y;
      me.heading = h.rotation.y;
      me.speed = walk.vehicleSpeed;
      me.signal = walk.signalling;
      if (phase === 'wait') {
        hold();
        waited += dt;
        guide.update(0);
        // the physics loads with the first drive; without it the game still works
        if (waited < 0.8 || (!walk.physics && waited < 8)) return;
        phase = 'count';
        void ctx.ui.countdown(3).then(() => {
          if (!closed && phase === 'count') go();
        });
        return;
      }
      if (phase === 'count') {
        hold();
        return;
      }
      if (!judge || !plan) return;
      listen();
      time += dt;
      streets.life(dt);
      judge.tick(dt, me, roadClock.t);
      follow(dt);
      if (phase !== 'drive') return;
      hudT -= dt;
      if (hudT <= 0) {
        hudT = 0.12;
        hud();
      }
      if (onRoute && s > plan.len - FINISH_REACH) endTurn(true);
      else if (time > plan.par * 5 + 90) endTurn(false);
    },
    key(code, down) {
      if (phase === 'idle') return code !== 'Escape' && /^(Key[BEFGTR]|Enter)$/.test(code);
      if (code === 'KeyR') {
        if (down) backToLane();
        return true;
      }
      // (nobody gets out, waves or changes cars in the middle of the course)
      return code === 'KeyE' || code === 'Enter' || code === 'KeyF' || code === 'KeyG' || code === 'KeyT' || code === 'KeyB';
    },
    dispose() {
      closed = true;
      phase = 'idle';
      impacts?.delete(onImpact);
      guide.dispose();
      streets?.dismiss();
      kit.dispose();
      set({ stage: 'off', live: null, actions: null, challenge: null, mismatch: false, route: null });
    },
  };
}
