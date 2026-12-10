import * as THREE from 'three';
import { report } from '../../progress';
import type { FurnitureItem, Vec2 } from '../../../model/types';
import { Character } from '../../../render3d/Character';
import { randomLook } from '../../../render3d/characterTypes';
import { RoundKit, frontOf, nearestProp, yawOf } from '../gkit';
import type { MiniGameContext, MiniGameSession } from '../types';
import {
  COOK_SECONDS,
  doneness,
  GOLD_FROM,
  GOLD_TO,
  nextOrder,
  nextStep,
  rateDish,
  ROUND_SECONDS,
  STATIONS,
  type Doneness,
  type Recipe,
  type Station,
  type StationId,
} from './recipes';
import { JUDGE_SEATS } from './venue';

const REACH = 1.6;
const JUDGE_LOOKS = [
  { seed: 611, top: '#e2456b', name: 'שף אבי' },
  { seed: 612, top: '#f2b33d', name: 'מירב הטועמת' },
  { seed: 613, top: '#2bb3a3', name: 'דודה רחל' },
];

export function startCooking(ctx: MiniGameContext): MiniGameSession {
  const kit = new RoundKit(ctx);
  const walk = ctx.walk;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));

  // ---- the stations: the venue's props near their spots, or stand-ins built for the round --------
  interface StationFx {
    st: Station;
    /** where the cook stands (site) */
    at: Vec2;
    /** the thing itself (site) */
    pos: Vec2;
    ring: THREE.Mesh;
    tag: THREE.Sprite;
  }
  const fx = new Map<StationId, StationFx>();
  for (const st of STATIONS) {
    const [px, py, rot] = st.at;
    const want = ctx.plotToSite(px, py);
    let item: Pick<FurnitureItem, 'x' | 'y' | 'rotation' | 'catalogId'> | null = nearestProp(ctx, st.catalogIds, want, 9);
    if (!item) {
      kit.item(st.catalogIds[0], want, rot, { elevation: st.elevation });
      item = { x: want.x, y: want.y, rotation: rot, catalogId: st.catalogIds[0] };
    }
    const pos = { x: item.x, y: item.y };
    // small appliances on a counter: stand in front of the counter
    const at = frontOf({ ...item, catalogId: st.elevation ? 'kitchen-base' : item.catalogId }, 0.55);
    const ring = kit.ring(0.5, '#ffffff', 0.25);
    ring.position.set(at.x, ctx.groundAt(at.x, at.y) + 0.03, at.y);
    ctx.root.add(ring);
    const tag = kit.label(`${st.icon} ${st.name}`, { bg: 'rgba(226,69,107,0.88)', height: 0.34, font: 48 });
    tag.position.set(pos.x, ctx.groundAt(pos.x, pos.y) + (st.id === 'oven' ? 2.25 : 2.1), pos.y);
    ctx.root.add(tag);
    fx.set(st.id, { st, at, pos, ring, tag });
  }

  // ---- judges ---------------------------------------------------------------------------------------
  const judges = JUDGE_LOOKS.map((j, i) => {
    const ch = new Character({ ...randomLook(j.seed), top: j.top });
    const [x, y] = JUDGE_SEATS[i];
    const seat = ctx.plotToSite(x, y);
    ch.root.position.set(seat.x, ctx.groundAt(seat.x, seat.y), seat.y);
    ch.root.rotation.y = Math.PI;
    ch.setPose('sit', 0.46);
    ctx.root.add(ch.root);
    return { ch, seat, card: null as THREE.Sprite | null, cardT: 0 };
  });

  // what the cook carries: a little bubble over the head
  let carry: THREE.Sprite | null = null;
  const setCarry = (text: string | null) => {
    if (carry) carry.removeFromParent();
    carry = null;
    if (!text) return;
    carry = kit.label(text, { bg: 'rgba(255,255,255,0.9)', height: 0.42, font: 60 });
    ctx.root.add(carry);
  };

  // ---- state ---------------------------------------------------------------------------------------
  type Phase = 'intro' | 'cook' | 'work' | 'serving' | 'done';
  let phase: Phase = 'intro';
  let timeLeft = ROUND_SECONDS;
  let points = 0;
  let dishes = 0;
  let totalStars = 0;
  let goldenCount = 0;
  let order: Recipe | null = null;
  let orderNo = 0;
  let orderStart = 0;
  let stepDone = 0;
  let wrong = 0;
  let cooked: Doneness | null = null;
  let work: { st: Station; t: number; dur: number } | null = null;
  let near: StationFx | null = null;
  let finished = false;
  let tick = 11;
  let sizzleT = 0;

  ctx.root.userData.cooking = {
    stations: [...fx.values()].map((f) => ({ id: f.st.id, at: f.at, pos: f.pos })),
    state: () => ({ phase, timeLeft, points, dishes, order: order?.id ?? null, step: order ? nextStep(order, stepDone) : null, work: work ? { id: work.st.id, f: work.t / work.dur } : null }),
    /** tests: ring the bell now (the round ends as if the time were up) */
    timeUp: () => {
      timeLeft = Math.min(timeLeft, 0.01);
    },
  };

  const newOrder = () => {
    order = nextOrder(orderNo, order?.id ?? null, ctx.random);
    orderNo++;
    orderStart = ctx.elapsed();
    stepDone = 0;
    wrong = 0;
    cooked = null;
    setCarry(null);
    phase = 'cook';
    ctx.ui.banner(`🧾 הזמנה חדשה: ${order.icon} ${order.name}`, 1700);
    ctx.sfx('bell', 0.7);
    ctx.note(76, 0.5);
    later(120, () => ctx.note(81, 0.5));
  };

  const card = () => {
    if (!order) return null;
    const r = order;
    const lines = r.steps.map((id, i) => {
      const st = fx.get(id)!.st;
      const mark = i < stepDone ? '✔' : i === stepDone ? '➡' : '◻';
      return `${mark} ${st.icon} ${st.verb}${id === 'fridge' ? ` ${r.ingredients}` : ''}`;
    });
    return { icon: r.icon, title: `${r.name} · הזמנה ${orderNo}`, lines, color: '#e2456b' };
  };

  // ---- working at a station -------------------------------------------------------------------------
  const beginWork = (f: StationFx) => {
    const st = f.st;
    work = { st, t: 0, dur: st.cook ? COOK_SECONDS : st.seconds };
    phase = 'work';
    const face = f.pos;
    walk.occupy({
      activity: st.id === 'fridge' || st.id === 'serve' ? 'none' : 'cook',
      label: st.verb,
      lockMovement: true,
      key: (code) => code === 'KeyE' || code === 'Enter',
      frame: () => (phase === 'work' ? { x: f.at.x, y: f.at.y, floor: ctx.groundAt(f.at.x, f.at.y), facing: yawOf(face.x - f.at.x, face.y - f.at.y), pose: 'stand' } : null),
      onEnd: () => {
        // left early (Esc): the step simply is not done yet
        if (phase === 'work') {
          phase = 'cook';
          work = null;
        }
        walk.character.reach = false;
      },
    });
    walk.character.reach = st.id === 'fridge' || st.id === 'serve';
    ctx.sfx(st.id === 'fridge' ? 'door-open' : st.id === 'blender' ? 'whoosh' : st.cook ? 'sizzle' : 'clack', 0.6);
    if (st.cook) ctx.ui.popup('לחכות שיהיה זהוב – ואז E!', '#ffd166');
  };

  const finishWork = () => {
    if (!work || !order) return;
    const st = work.st;
    if (st.cook) {
      cooked = doneness(work.t / work.dur);
      if (cooked === 'golden') {
        goldenCount++;
        ctx.ui.popup('✨ זהוב ומושלם!', '#ffd23a');
        ctx.sfx('star', 0.6);
      } else if (cooked === 'brown') ctx.ui.popup('קצת שחום – אבל טעים! 😋', '#ffb36b');
      else ctx.ui.popup('קצת רך – אבל טעים! 😋', '#ffe9a8');
    }
    work = null;
    stepDone++;
    phase = 'cook';
    walk.release();
    ctx.note(79, 0.45);
    const done = nextStep(order, stepDone);
    if (done === 'serve') setCarry(order.icon);
    else if (stepDone === 1) setCarry(order.ingredients);
    else setCarry(`${order.ingredients}${st.icon}`);
    if (st.id === 'serve') serve();
  };

  const serve = () => {
    if (!order) return;
    const secs = ctx.elapsed() - orderStart;
    const r = rateDish(order, secs, cooked, wrong);
    points += r.points;
    totalStars += r.stars;
    dishes++;
    report('dish-served');
    setCarry(null);
    phase = 'serving';
    ctx.ui.banner(`${order.icon} ${order.name} הוגש! +${r.points}`, 1600);
    ctx.sfx('cheer', 0.6);
    r.judges.forEach((s, i) => {
      later(250 + i * 330, () => {
        const j = judges[i];
        if (!j) return;
        if (j.card) j.card.removeFromParent();
        j.card = kit.label('⭐'.repeat(s), { bg: 'rgba(255,255,255,0.92)', color: '#e8a400', height: 0.3, font: 52 });
        j.card.position.set(j.seat.x, 2.2, j.seat.y);
        ctx.root.add(j.card);
        j.cardT = 2.4;
        j.ch.gesture('cheer');
        ctx.note(72 + s * 4, 0.45);
        ctx.emit('heart', new THREE.Vector3(j.seat.x, 1.7, j.seat.y), 4, 0.3);
      });
    });
    later(1700, () => {
      if (!finished && timeLeft > 0) newOrder();
    });
  };

  const tryStation = (f: StationFx) => {
    if (!order || phase !== 'cook') return;
    const need = nextStep(order, stepDone);
    if (need === f.st.id) {
      beginWork(f);
      return;
    }
    wrong++;
    const st = need ? fx.get(need)!.st : null;
    ctx.ui.popup(st ? `עוד לא 🙂 עכשיו: ${st.icon} ${st.name}` : 'המנה מוכנה!', '#ffffff');
    ctx.sfx('click', 0.5);
  };

  const end = () => {
    if (finished) return;
    finished = true;
    phase = 'done';
    if (walk.occupation) walk.release();
    ctx.finish({
      score: points,
      detail: dishes ? `הגשת ${dishes} מנות לשופטים${goldenCount ? ` · ${goldenCount} זהובות ומושלמות ✨` : ''}` : 'עוד לא הוגשה מנה – בפעם הבאה! 🍳',
      stats: [
        ['מנות', String(dishes)],
        ['כוכבים מהשופטים', String(totalStars)],
        ['זהובות ומושלמות', String(goldenCount)],
        ['נקודות', String(points)],
      ],
    });
  };

  // ---- start --------------------------------------------------------------------------------------
  const fridge = fx.get('fridge')!;
  const serveFx = fx.get('serve')!;
  const startAt = { x: (fridge.at.x + serveFx.at.x) / 2, y: (fridge.at.y + serveFx.at.y) / 2 };
  walk.teleport(startAt, 0, 0);
  walk.faceTo(fridge.pos);
  ctx.ui.set({
    lines: ['👩‍🍳 מטבח השף', 'בשלו לפי המתכון ושלחו לשופטים'],
    score: 0,
    scoreLabel: 'נקודות',
    timer: ROUND_SECONDS,
    hint: 'החץ מוביל לתחנה הבאה · E – לעבוד בתחנה',
    card: { icon: '👩‍🍳', title: 'מטבח השף – 3 דקות', lines: ['כל הזמנה היא מתכון: עוברים בתחנות לפי הסדר', 'בכיריים ובטאבון – E כשהמנה זהובה ✨'], color: '#e2456b' },
  });
  ctx.ui.banner('👩‍🍳 מטבח השף!', 1600);
  later(1300, () => {
    void ctx.ui.countdown(3).then(() => {
      if (phase !== 'intro') return;
      newOrder();
    });
  });

  return {
    update(dt) {
      const t = ctx.elapsed();
      for (const j of judges) {
        j.ch.update(dt, 0);
        if (j.card && (j.cardT -= dt) <= 0) {
          j.card.removeFromParent();
          j.card = null;
        }
      }
      if (carry) {
        const h = walk.character.headWorld();
        carry.position.set(h.x, h.y + 0.55, h.z);
      }
      if (phase === 'intro' || phase === 'done') return;
      timeLeft -= dt;
      if (timeLeft <= 10 && Math.ceil(timeLeft) < tick) {
        tick = Math.ceil(timeLeft);
        if (tick > 0) ctx.note(tick <= 3 ? 84 : 79, 0.45);
      }
      if (timeLeft <= 0) {
        timeLeft = 0;
        ctx.ui.banner('⏰ נגמר הזמן! השופטים מסכמים…', 1600);
        end();
        return;
      }

      // working at a station
      let bar: { value: number; label?: string; color?: string } | null = null;
      if (work) {
        work.t += dt;
        const k = Math.min(1, work.t / work.dur);
        if (work.st.cook) {
          const d = doneness(k);
          bar = { value: k, label: d === 'raw' ? '⏳ מתבשל…' : d === 'golden' ? '✨ זהוב! עכשיו E!' : '🟤 משחים – מהר E!', color: d === 'golden' ? '#ffc93c' : d === 'raw' ? '#9bd36f' : '#b5651d' };
          sizzleT -= dt;
          if (sizzleT <= 0) {
            sizzleT = 0.6;
            const f = fx.get(work.st.id)!;
            ctx.emit(work.st.id === 'oven' ? 'smoke' : 'steam', new THREE.Vector3(f.pos.x, ctx.groundAt(f.pos.x, f.pos.y) + 1.1, f.pos.y), 3, 0.15);
          }
          if (k >= 1) finishWork();
        } else {
          bar = { value: k, label: `${work.st.icon} ${work.st.verb}…`, color: '#e2456b' };
          if (work.st.id === 'board' && Math.floor(work.t * 5) !== Math.floor((work.t - dt) * 5)) ctx.sfx('chomp', 0.35);
          if (k >= 1) finishWork();
        }
      }

      // which station is the cook at?
      near = null;
      let bd = REACH;
      for (const f of fx.values()) {
        const d = Math.hypot(walk.pos.x - f.at.x, walk.pos.y - f.at.y);
        if (d < bd) {
          bd = d;
          near = f;
        }
      }
      const need = order ? nextStep(order, stepDone) : null;
      for (const f of fx.values()) {
        const m = f.ring.material as THREE.MeshBasicMaterial;
        const isNext = f.st.id === need && phase === 'cook';
        m.color.set(isNext ? '#ffd23a' : '#ffffff');
        m.opacity = isNext ? 0.6 + 0.3 * Math.sin(t * 6) : 0.18;
      }
      const nextFx = need ? fx.get(need)! : null;
      let choices: Array<{ code: string; label: string; key?: string }> | null = null;
      let hint = 'החץ מוביל לתחנה הבאה';
      if (work?.st.cook) {
        choices = [{ code: 'KeyE', key: 'E', label: `${work.st.icon} להוציא!` }];
        hint = `E כשזה זהוב (${Math.round(GOLD_FROM * 100)}%–${Math.round(GOLD_TO * 100)}%)`;
      } else if (work) hint = `${work.st.icon} ${work.st.verb}…`;
      else if (near && phase === 'cook') {
        choices = [{ code: 'KeyE', key: 'E', label: `${near.st.icon} ${near.st.verb}` }];
        hint = near.st.id === need ? `E – ${near.st.verb}` : `עכשיו צריך: ${nextFx ? `${nextFx.st.icon} ${nextFx.st.name}` : ''}`;
      }
      ctx.ui.set({
        lines: ['👩‍🍳 מטבח השף', `🍽️ מנות: ${dishes}`],
        score: points,
        timer: Math.max(0, timeLeft),
        card: card(),
        bar,
        hint,
        choices,
        target: nextFx && phase === 'cook' && (!near || near !== nextFx) ? { x: nextFx.at.x, y: nextFx.at.y, label: `${nextFx.st.icon} ${nextFx.st.name}` } : null,
      });
    },
    key(code, down) {
      if (phase === 'done') return false;
      if (code === 'KeyE' || code === 'Enter') {
        if (!down) return true;
        if (work?.st.cook) finishWork();
        else if (!work && near) tryStation(near);
        else if (!work && phase === 'cook') ctx.ui.popup('לכו לתחנה שהחץ מראה 👉', '#ffffff');
        return true;
      }
      if (code === 'KeyF' || code === 'KeyG' || code === 'KeyT') return true;
      return false;
    },
    dispose() {
      finished = true;
      for (const h of timers) clearTimeout(h);
      if (walk.occupation) walk.release();
      walk.character.reach = false;
      for (const j of judges) {
        j.ch.root.removeFromParent();
        j.ch.dispose();
      }
      kit.dispose();
    },
  };
}
