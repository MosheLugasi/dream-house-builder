import * as THREE from 'three';
import { report } from '../../progress';
import { getFurniture } from '../../../catalog';
import { DIRS, roadNet } from '../race/circuit';
import { backToSign, makeVehicle, mountPlayer, placeVehicle, setDriveSpeed, WorldHooks, type GameVehicle } from '../race/ride';
import { RoundKit, mmss, signOf, vehicleChoices, vehicleLabel } from '../gkit';
import type { MiniGameContext, MiniGameSession } from '../types';
import { GhostRecorder, REACH, centre, ghostAt, keepGhost, normalisedRally, parTime, planRally, townPace, type GhostStore, type RallyPlan } from './route';
import { paceOf } from '../../../physics/vehicleSim';

const GHOSTS_KEY = 'dhb.games.rally';
const COLORS = ['#e8433a', '#f08a24', '#e8c531', '#3aa35b', '#2a8fb5', '#2f5fd0', '#8a46d8', '#c23bb0'];

function loadGhosts(): GhostStore {
  try {
    const raw = localStorage.getItem(GHOSTS_KEY);
    return raw ? (JSON.parse(raw) as GhostStore) : {};
  } catch {
    return {};
  }
}

function saveGhosts(store: GhostStore): void {
  try {
    localStorage.setItem(GHOSTS_KEY, JSON.stringify(store));
  } catch {
    /* storage full or blocked: the ghost is a bonus */
  }
}

interface Checkpoint {
  n: number;
  x: number;
  y: number;
  done: boolean;
  beam: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  tag: THREE.Sprite;
}

export function startRally(ctx: MiniGameContext, vehicleIds: string[]): MiniGameSession {
  const kit = new RoundKit(ctx);
  const hooks = new WorldHooks(ctx, { hideTraffic: true });
  const walk = ctx.walk;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
  const choices = vehicleChoices(vehicleIds.length ? vehicleIds : ['car-compact']);

  type Phase = 'choose' | 'ready' | 'drive' | 'done';
  let phase: Phase = 'choose';
  let plan: RallyPlan | null = null;
  let car: GameVehicle | null = null;
  let vehicleId = '';
  let startPose = { x: 0, y: 0, heading: 0 };
  let lastSafe = { x: 0, y: 0, heading: 0 };
  let t0 = 0;
  let finished = false;
  let driven = 0;
  let last: { x: number; y: number } | null = null;
  const cps: Checkpoint[] = [];
  const rec = new GhostRecorder();
  const ghosts = loadGhosts();
  let ghostId = '';
  let ghost: { points: number[]; time: number } | null = null;
  let ghostObj: THREE.Object3D | null = null;
  let finishBeam: THREE.Mesh | null = null;
  const beamGeo = kit.own(new THREE.CylinderGeometry(2.2, 2.2, 16, 24, 1, true));

  const roadHeading = (c: [number, number]): number => {
    const e = roadNet(ctx.project().site.roads).exits(c[0], c[1]);
    const d = DIRS[e[0] ?? 0];
    return Math.atan2(d[0], d[1]);
  };

  const beam = (x: number, y: number, color: string): { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } => {
    const mat = kit.basic(color, { opacity: 0.4 });
    mat.side = THREE.DoubleSide;
    const mesh = new THREE.Mesh(beamGeo, mat);
    mesh.position.set(x, ctx.groundAt(x, y) + 8, y);
    mesh.renderOrder = 3;
    ctx.root.add(mesh);
    return { mesh, mat };
  };

  const setup = (catalogId: string) => {
    const def = getFurniture(catalogId);
    if (!def?.vehicle) return;
    vehicleId = catalogId;
    const sign = signOf(ctx) ?? { x: walk.pos.x, y: walk.pos.y, rotation: 0 };
    plan = planRally(ctx.project().site.roads, sign);
    if (!plan) {
      ctx.ui.banner('אין כאן מספיק רחובות לראלי 🙁', 2500);
      later(2500, () => ctx.quit());
      phase = 'done';
      return;
    }
    // the checkpoints: a coloured beam over the street and a numbered flag on the pavement
    plan.checkpoints.forEach((c, i) => {
      const p = centre(c);
      const h = roadHeading(c);
      const color = COLORS[i % COLORS.length];
      const b = beam(p.x, p.y, color);
      const side = { x: Math.cos(h) * 4.3, y: -Math.sin(h) * 4.3 };
      kit.item(`pk-checkpoint-${(i % 8) + 1}`, { x: p.x + side.x, y: p.y + side.y }, -h);
      const tag = kit.label(`🚩 ${i + 1}`, { bg: color, height: 1.3, font: 64 });
      tag.position.set(p.x, ctx.groundAt(p.x, p.y) + 5.5, p.y);
      ctx.root.add(tag);
      cps.push({ n: i + 1, x: p.x, y: p.y, done: false, beam: b.mesh, mat: b.mat, tag });
    });
    const s = centre(plan.start);
    startPose = { ...s, heading: roadHeading(plan.start) };
    lastSafe = { ...startPose };
    car = makeVehicle(ctx, 'mg-rally-car', catalogId, { body: '#e8590c', frame: '#e8590c' });
    if (!car) return;
    hooks.addVehicle(car);
    hooks.sync();
    placeVehicle(ctx, car, s, startPose.heading);
    if (!mountPlayer(ctx, car)) later(150, () => car && mountPlayer(ctx, car));
    // the ghost of the best run on this route with this vehicle
    ghostId = `${plan.id}|${catalogId}`;
    ghost = ghosts[ghostId] ?? null;
    if (ghost) {
      const g = new THREE.Group();
      const ball = new THREE.Mesh(kit.own(new THREE.SphereGeometry(0.7, 16, 12)), kit.basic('#bfe3ff', { opacity: 0.45, additive: true }));
      ball.position.y = 1;
      g.add(ball);
      const tag = kit.label(`👻 השיא שלך ${mmss(ghost.time)}`, { bg: 'rgba(80,110,160,0.75)', height: 0.5 });
      tag.position.y = 2.4;
      g.add(tag);
      g.visible = false;
      ctx.root.add(g);
      ghostObj = g;
    }
    ctx.root.userData.rally = { plan, cps: () => cps.map((c) => ({ n: c.n, x: c.x, y: c.y, done: c.done })), car, state: () => ({ phase, visited: cps.filter((c) => c.done).length, t: phase === 'drive' ? ctx.elapsed() - t0 : 0 }) };
    phase = 'ready';
    ctx.ui.set({ lines: ['🚩 ראלי בעיר', `${cps.length} נקודות בשכונה – באיזה סדר שרוצים`], choices: null, card: null, hint: 'מתכוננים…' });
    ctx.ui.banner(`${vehicleLabel(catalogId)} – ${cps.length} נקודות בשכונה!`, 1600);
    later(900, () => {
      void ctx.ui.countdown(3).then(() => {
        if (finished) return;
        phase = 'drive';
        t0 = ctx.elapsed();
        ctx.sfx('whoosh', 0.6);
      });
    });
  };

  const visit = (c: Checkpoint) => {
    c.done = true;
    c.beam.visible = false;
    c.tag.removeFromParent();
    const done = kit.label(`✔ ${c.n}`, { bg: '#2fa84f', height: 1.0, font: 60 });
    done.position.copy(c.tag.position);
    ctx.root.add(done);
    const left = cps.filter((k) => !k.done).length;
    ctx.sfx(left ? 'ding' : 'fanfare', 0.7);
    ctx.emit('confetti', new THREE.Vector3(c.x, ctx.groundAt(c.x, c.y) + 2.5, c.y), 26, 1.4);
    ctx.ui.popup(left ? `🚩 נקודה ${c.n}! עוד ${left}` : '🏁 כל הנקודות! חוזרים למטה', '#ffe066');
    if (car) lastSafe = { x: c.x, y: c.y, heading: car.holder.rotation.y };
    if (!left) {
      const b = beam(startPose.x, startPose.y, '#ffffff');
      finishBeam = b.mesh;
    }
  };

  const end = () => {
    if (finished || !plan || !car) return;
    finished = true;
    phase = 'done';
    const real = ctx.elapsed() - t0;
    const vdef = getFurniture(vehicleId);
    const par = parTime(plan.length, vdef?.vehicle ? townPace(paceOf(vdef)) : 6, cps.length);
    const best = keepGhost(ghosts, ghostId, real, rec.points);
    if (best) saveGhosts(ghosts);
    report('rally-finished');
    setDriveSpeed(ctx, 0);
    ctx.finish({
      score: normalisedRally(real, par),
      detail: ghost && real < ghost.time ? `ניצחת את הרוח! 👻 ${mmss(ghost.time)} → ${mmss(real)}` : `סיימת את הראלי ב־${mmss(real)} – כל הכבוד!`,
      stats: [
        ['⏱ זמן אמיתי', mmss(real)],
        ['🚩 נקודות', `${cps.length}/${cps.length}`],
        ['📏 נסעת', `${Math.round(driven)} מ׳`],
        ['🗺️ המסלול הקצר', `${Math.round(plan.length)} מ׳`],
        ['🚗 רכב', vehicleLabel(vehicleId)],
      ],
    });
  };

  // ---- choosing the vehicle ------------------------------------------------------------------------
  ctx.ui.set({
    lines: ['🚩 ראלי בעיר', 'בחרו רכב:'],
    card: { icon: '🚩', title: 'ראלי בעיר', lines: ['נוסעים לכל נקודות הראלי בשכונה – בכל סדר', 'ואז חוזרים למטה. הכי מהר שאפשר!', '👻 רוח השיא שלך נוסעת איתך', 'R – חזרה לנקודה האחרונה'], color: '#e8590c' },
    choices: choices.map((c, i) => ({ code: c.code, key: c.key, label: c.label, on: i === 0 })),
    hint: `1–${choices.length} לבחירת רכב · E – הרכב הראשון`,
    score: 0,
    timer: null,
  });
  ctx.ui.banner('🚩 ראלי בעיר!', 1600);
  const choose = (i: number) => {
    if (phase !== 'choose' || !choices[i]) return;
    setup(choices[i].id);
  };
  if (choices.length === 1) later(900, () => choose(0));

  return {
    update(dt) {
      hooks.sync();
      hooks.frame();
      if (!car || !plan || phase === 'choose') return;
      const t = ctx.elapsed();
      for (const c of cps) if (!c.done) c.mat.opacity = 0.34 + 0.12 * Math.sin(t * 3 + c.n);
      if (finishBeam) finishBeam.rotation.y += dt;
      if (phase === 'ready') {
        // engines running, brakes on
        placeVehicle(ctx, car, startPose, startPose.heading);
        setDriveSpeed(ctx, 0);
        if (walk.currentVehicle?.id !== car.id && !walk.occupation) mountPlayer(ctx, car);
        return;
      }
      if (phase !== 'drive') return;
      if (walk.currentVehicle?.id !== car.id && !walk.occupation) mountPlayer(ctx, car);
      const run = t - t0;
      const me = { x: car.holder.position.x, y: car.holder.position.z };
      if (last) driven += Math.hypot(me.x - last.x, me.y - last.y);
      last = me;
      rec.add(run, me.x, me.y);
      for (const c of cps) if (!c.done && Math.hypot(me.x - c.x, me.y - c.y) < REACH) visit(c);
      const left = cps.filter((c) => !c.done);
      if (!left.length && Math.hypot(me.x - startPose.x, me.y - startPose.y) < REACH) {
        end();
        return;
      }
      // the ghost drives its best run
      if (ghostObj && ghost) {
        const g = ghostAt(ghost.points, run);
        ghostObj.visible = !!g;
        if (g) ghostObj.position.set(g.x, ctx.groundAt(g.x, g.y), g.y);
      }
      let next: { x: number; y: number; label: string } = { ...startPose, label: '🏁 המטה' };
      let nd = Infinity;
      for (const c of left) {
        const d = Math.hypot(me.x - c.x, me.y - c.y);
        if (d < nd) {
          nd = d;
          next = { x: c.x, y: c.y, label: `🚩 ${c.n}` };
        }
      }
      ctx.ui.set({
        lines: [`🚩 נקודות: ${cps.length - left.length}/${cps.length}`, left.length ? 'החץ מראה את הנקודה הקרובה' : '🏁 חוזרים למטה!', ...(ghost ? [`👻 השיא: ${mmss(ghost.time)}`] : [])],
        timer: run,
        score: `${cps.length - left.length}/${cps.length}`,
        scoreLabel: 'נקודות',
        target: next,
        choices: [{ code: 'KeyR', key: 'R', label: '↩️ לנקודה האחרונה' }],
        hint: 'W/S נסיעה · A/D היגוי · R – חזרה לנקודה האחרונה',
      });
    },
    key(code, down) {
      if (phase === 'done') return false;
      if (phase === 'choose') {
        const i = choices.findIndex((c) => c.code === code.replace('Numpad', 'Digit'));
        if (i >= 0) {
          if (down) choose(i);
          return true;
        }
        if (code === 'KeyE' || code === 'Enter') {
          if (down) choose(0);
          return true;
        }
        return false;
      }
      if (code === 'KeyR') {
        if (down && phase === 'drive' && car) {
          placeVehicle(ctx, car, lastSafe, lastSafe.heading);
          setDriveSpeed(ctx, 0);
          ctx.sfx('whoosh', 0.4);
        }
        return true;
      }
      if (code === 'KeyE' || code === 'Enter' || code === 'KeyF' || code === 'KeyG' || code === 'KeyT') return true;
      return false;
    },
    dispose() {
      finished = true;
      for (const h of timers) clearTimeout(h);
      if (car && walk.currentVehicle?.id === car.id) walk.interact();
      backToSign(ctx, 'game-sign-rally');
      hooks.dispose();
      kit.dispose();
    },
  };
}
