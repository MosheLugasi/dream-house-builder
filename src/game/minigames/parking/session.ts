import * as THREE from 'three';
import { report } from '../../progress';
import { getFurniture } from '../../../catalog';
import type { WalkBox } from '../../../render3d/WalkController';
import { RoundKit, vehicleChoices, vehicleLabel } from '../gkit';
import { backToSign, makeVehicle, mountPlayer, placeVehicle, setDriveSpeed, WorldHooks, type GameVehicle } from '../race/ride';
import type { MiniGameContext, MiniGameSession } from '../types';
import { cornersInside, hitsCone, insideBay, layoutBays, parkScore, startFor, type Bay, type ParkScore } from './logic';

const HOLD = 1.0;
const STILL = 0.3;
const PARKED_COLORS = ['#c9cdd2', '#d6332a', '#2f6fd6', '#2fa84f', '#f2c230', '#8a46d8', '#ffffff'];

export function startParking(ctx: MiniGameContext, vehicleIds: string[]): MiniGameSession {
  const kit = new RoundKit(ctx);
  const hooks = new WorldHooks(ctx);
  const walk = ctx.walk;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
  const choices = vehicleChoices(vehicleIds.length ? vehicleIds : ['car-compact']);

  type Phase = 'choose' | 'drive' | 'parked' | 'done';
  let phase: Phase = 'choose';
  let car: GameVehicle | null = null;
  let carW = 2;
  let carD = 4;
  let bays: Bay[] = [];
  let task = 0;
  let taskStart = 0;
  let still = 0;
  let stopped = 0;
  let almostShown = -10;
  let bumps = 0;
  let total = 0;
  let topView = false;
  let finished = false;
  const scores: ParkScore[] = [];
  const cones: Array<{ obj: THREE.Object3D; x: number; y: number; down: boolean; vx: number; vy: number; spin: number; t: number; bay: number }> = [];
  const bayFx: Array<{ fill: THREE.Mesh; lines: THREE.Mesh[]; tag: THREE.Sprite }> = [];
  const lineMat = kit.basic('#ffffff');
  const fillMat = kit.basic('#ffd23a', { opacity: 0.22 });
  const dimMat = kit.basic('#ffffff', { opacity: 0.06 });
  const arrowMat = kit.basic('#ffffff', { opacity: 0.55 });

  // ---- the lot: every task's bay, parked cars and cones (plot-local → site) ----------------------------
  const toSite = (b: Bay): Bay => {
    const s = ctx.plotToSite(b.x, b.y);
    return {
      ...b,
      x: s.x,
      y: s.y,
      cars: b.cars.map((c) => ({ ...c, ...ctx.plotToSite(c.x, c.y) })),
      cones: b.cones.map((c) => ctx.plotToSite(c.x, c.y)),
    };
  };

  const paintBay = (b: Bay, i: number) => {
    const g = new THREE.Group();
    const gy = ctx.groundAt(b.x, b.y) + 0.025;
    g.position.set(b.x, gy, b.y);
    g.rotation.y = b.heading;
    const line = (w: number, d: number, x: number, z: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.01, d), lineMat);
      m.position.set(x, 0, z);
      g.add(m);
      return m;
    };
    // local frame: +Z = the bay's heading (where the car's front goes), X across
    const lines = [line(0.12, b.d, -b.w / 2, 0), line(0.12, b.d, b.w / 2, 0), line(b.w + 0.12, 0.12, 0, -b.d / 2)];
    if (b.kind === 'parallel' || b.kind === 'cones') lines.push(line(b.w + 0.12, 0.12, 0, b.d / 2));
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(b.w, b.d), dimMat);
    fill.rotation.x = -Math.PI / 2;
    g.add(fill);
    // a painted arrow: which way the car's front should point
    const tri = new THREE.Shape();
    tri.moveTo(0, 0.9);
    tri.lineTo(-0.55, 0);
    tri.lineTo(-0.2, 0);
    tri.lineTo(-0.2, -0.8);
    tri.lineTo(0.2, -0.8);
    tri.lineTo(0.2, 0);
    tri.lineTo(0.55, 0);
    tri.closePath();
    const arrow = new THREE.Mesh(new THREE.ShapeGeometry(tri), arrowMat);
    arrow.rotation.x = -Math.PI / 2;
    arrow.rotation.z = Math.PI;
    arrow.position.y = 0.005;
    g.add(arrow);
    ctx.root.add(g);
    const tag = kit.label(`${b.icon} ${i + 1}. ${b.name}`, { bg: 'rgba(59,111,214,0.9)', height: 0.42 });
    tag.position.set(b.x, gy + 2.8, b.y);
    ctx.root.add(tag);
    bayFx.push({ fill, lines, tag });
  };

  const setup = (catalogId: string) => {
    const def = getFurniture(catalogId);
    if (!def?.vehicle) return;
    carW = def.size.w;
    carD = def.size.d;
    bays = layoutBays(carW, carD).map(toSite);
    bays.forEach((b, i) => {
      paintBay(b, i);
      b.cars.forEach((c, k) => {
        const color = PARKED_COLORS[(i * 3 + k) % PARKED_COLORS.length];
        const other = carD > 4.4 ? 'car-family' : 'car-compact';
        kit.item(other, c, -c.heading, { colors: { body: color } });
        const od = getFurniture(other)!.size;
        const box: WalkBox = { id: `mg-park-car-${i}-${k}`, x: c.x, y: c.y, hw: od.w / 2 - 0.05, hd: od.d / 2 - 0.1, rotation: -c.heading, y0: 0, y1: 1.4 };
        hooks.addBox(box);
      });
      for (const c of b.cones) {
        const obj = kit.item('race-cone', c, 0);
        if (obj) cones.push({ obj, x: c.x, y: c.y, down: false, vx: 0, vy: 0, spin: 0, t: 0, bay: i });
      }
    });
    car = makeVehicle(ctx, 'mg-parking-car', catalogId, { body: '#3b6fd6' }, { limit: 7 }); // a governor: its own engine and gearbox, at most 25 km/h
    if (!car) return;
    hooks.addVehicle(car);
    hooks.sync();
    ctx.root.userData.parking = { bays, car, state: () => ({ phase, task, total, scores: scores.map((s) => s.total) }) };
    beginTask(0);
    if (!mountPlayer(ctx, car)) later(150, () => car && mountPlayer(ctx, car));
    ctx.ui.banner(`${vehicleLabel(catalogId)} – 5 חניות!`, 1800);
  };

  const beginTask = (i: number) => {
    task = i;
    const b = bays[i];
    // the plot is only translated into the site, so the start works on the placed bay as well
    const s = startFor(b, carD);
    if (car) {
      placeVehicle(ctx, car, s, s.heading);
      setDriveSpeed(ctx, 0);
    }
    taskStart = ctx.elapsed();
    still = 0;
    stopped = 0;
    bumps = 0;
    phase = 'drive';
    bayFx.forEach((f, k) => {
      f.fill.material = k === i ? fillMat : dimMat;
      f.tag.visible = k >= i;
    });
    ctx.ui.banner(`${b.icon} ${i + 1}/5 · ${b.name}`, 1700);
    ctx.sfx('whoosh', 0.5);
  };

  const parked = () => {
    if (!car) return;
    const b = bays[task];
    const h = car.holder;
    const s = parkScore(b, { x: h.position.x, y: h.position.z, heading: h.rotation.y }, ctx.elapsed() - taskStart, bumps);
    scores.push(s);
    report('car-parked');
    total += s.total;
    phase = 'parked';
    setDriveSpeed(ctx, 0);
    ctx.ui.popup(`🅿️ ${s.word} +${s.total}`, '#ffe066');
    ctx.ui.popup(`📏 ${s.offset.toFixed(2)} מ׳ מהאמצע · ${Math.round(s.angle)}°`, '#ffffff');
    ctx.sfx(s.total >= 140 ? 'fanfare' : 'success', 0.7);
    ctx.emit('confetti', new THREE.Vector3(b.x, ctx.groundAt(b.x, b.y) + 2.2, b.y), s.total >= 140 ? 40 : 18, 1.2);
    bayFx[task].fill.material = kit.basic('#4ade80', { opacity: 0.3 });
    later(1900, () => {
      if (finished) return;
      if (task + 1 < bays.length) beginTask(task + 1);
      else end();
    });
  };

  const end = () => {
    if (finished) return;
    finished = true;
    phase = 'done';
    ctx.finish({
      score: total,
      detail: scores.every((s) => s.total >= 140) ? 'כל החניות מעולות – אלופת החנייה! 🏆' : `חנית ${scores.length} פעמים – כל הכבוד!`,
      stats: bays.map((b, i): [string, string] => [`${b.icon} ${b.name}`, scores[i] ? String(scores[i].total) : '—']),
    });
  };

  // ---- choosing the vehicle ------------------------------------------------------------------------
  const choose = (i: number) => {
    if (phase !== 'choose' || !choices[i]) return;
    setup(choices[i].id);
  };
  ctx.ui.set({
    lines: ['🅿️ אלופת החנייה', 'בחרו רכב:'],
    card: { icon: '🅿️', title: 'אלופת החנייה', lines: ['5 משימות חנייה – מהקלה לקשה', 'עוצרים בתוך המלבן הצהוב, ישר ובאמצע', 'C – מצלמה מלמעלה'], color: '#3b6fd6' },
    choices: choices.map((c, i) => ({ code: c.code, key: c.key, label: c.label, on: i === 0 })),
    hint: `1–${choices.length} לבחירת רכב · E – הרכב הראשון`,
    score: 0,
    scoreLabel: 'נקודות',
    timer: null,
  });
  ctx.ui.banner('🅿️ אלופת החנייה!', 1600);
  if (choices.length === 1) later(900, () => choose(0));

  // ---- frame -------------------------------------------------------------------------------------
  const camTarget = new THREE.Vector3();
  return {
    update(dt) {
      hooks.sync();
      const t = ctx.elapsed();
      // knocked cones tumble away
      for (const c of cones) {
        if (!c.down || c.t > 1.2) continue;
        c.t += dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        c.vx *= 0.96;
        c.vy *= 0.96;
        const gy = ctx.groundAt(c.x, c.y);
        c.obj.position.set(c.x, gy + Math.max(0, Math.sin(Math.min(1, c.t / 0.5) * Math.PI) * 0.4), c.y);
        c.obj.rotation.z = Math.min(Math.PI / 2, c.t * 6) * Math.sign(c.spin || 1);
      }
      if (!car || phase === 'choose' || phase === 'done') return;
      if (walk.currentVehicle?.id !== car.id && !walk.occupation && phase === 'drive') mountPlayer(ctx, car);
      const b = bays[task];
      const h = car.holder;
      const me = { x: h.position.x, y: h.position.z, heading: h.rotation.y, w: carW, d: carD };
      const speed = Math.abs(walk.vehicleSpeed);

      if (phase === 'drive') {
        // cones knocked by the car
        for (const c of cones) {
          if (c.down || !hitsCone(me, c)) continue;
          c.down = true;
          const dx = c.x - me.x;
          const dy = c.y - me.y;
          const l = Math.hypot(dx, dy) || 1;
          c.vx = (dx / l) * (1.5 + speed);
          c.vy = (dy / l) * (1.5 + speed);
          c.spin = dx;
          if (c.bay === task) bumps++;
          ctx.sfx('boing', 0.6);
          ctx.ui.popup('🔶 אופס, קונוס! −10', '#ffb36b');
        }
        const inside = insideBay(b, me);
        still = speed < STILL ? still + dt : 0;
        if (inside && speed < STILL) {
          stopped += dt;
          if (stopped >= HOLD) parked();
        } else stopped = 0;
        const part = cornersInside(b, me);
        if (!inside && still > 1.6 && part >= 0.5 && t - almostShown > 4) {
          almostShown = t;
          ctx.ui.popup('כמעט! עוד קצת פנימה 🙂', '#ffffff');
        }
        (fillMat.color as THREE.Color).set(inside ? '#4ade80' : '#ffd23a');
        fillMat.opacity = inside ? 0.35 : 0.18 + 0.1 * Math.sin(t * 5);
      }

      // bird's-eye camera (C): above and behind the car, its front up on the screen
      if (topView) {
        const fx = Math.sin(h.rotation.y);
        const fz = Math.cos(h.rotation.y);
        ctx.camera.position.set(h.position.x - fx * 5, h.position.y + 13, h.position.z - fz * 5);
        camTarget.set(h.position.x + fx * 1.5, h.position.y, h.position.z + fz * 1.5);
        ctx.camera.lookAt(camTarget);
      }

      const dist = Math.hypot(me.x - b.x, me.y - b.y);
      ctx.ui.set({
        lines: [`🅿️ חנייה ${task + 1}/5 · ${b.name}`, b.tip, ...(scores.length ? [`אחרונה: ${scores[scores.length - 1].total}`] : [])],
        score: total,
        timer: phase === 'drive' ? t - taskStart : null,
        card: null,
        choices: [{ code: 'KeyC', key: 'C', label: topView ? '🎥 מצלמה רגילה' : '📷 מבט מלמעלה', on: topView }],
        bar: phase === 'drive' && stopped > 0 ? { value: stopped / HOLD, label: '🅿️ חונים…', color: '#4ade80' } : phase === 'drive' ? { value: Math.max(0, 1 - dist / 25), label: `📏 ${dist.toFixed(1)} מ׳ למרכז`, color: '#3b6fd6' } : null,
        hint: phase === 'parked' ? '🎉 חנית!' : 'W/S נסיעה (S גם רוורס) · A/D היגוי · עוצרים בתוך המלבן',
        target: phase === 'drive' && dist > 8 ? { x: b.x, y: b.y, label: b.name } : null,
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
      if (code === 'KeyC') {
        if (down) topView = !topView;
        return true;
      }
      // no getting out of the car in the middle of the contest
      if (code === 'KeyE' || code === 'Enter' || code === 'KeyF' || code === 'KeyG' || code === 'KeyT') return true;
      return false;
    },
    dispose() {
      finished = true;
      for (const h of timers) clearTimeout(h);
      if (car && walk.currentVehicle?.id === car.id) walk.interact();
      backToSign(ctx, 'game-sign-parking');
      hooks.dispose();
      kit.dispose();
    },
  };
}
