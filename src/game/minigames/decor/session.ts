import * as THREE from 'three';
import { report } from '../../progress';
import { getFurniture, itemSize } from '../../../catalog';
import type { Vec2 } from '../../../model/types';
import { Character } from '../../../render3d/Character';
import { randomLook } from '../../../render3d/characterTypes';
import { RoundKit, mmss, yawOf } from '../gkit';
import type { MiniGameContext, MiniGameSession } from '../types';
import { JUDGE_SEATS, ROOM_ORIGIN } from './venue';
import { decorScore, judge, JUDGES, ROOM, ROUND_SECONDS, SLOTS, THEMES, type DecorSlot, type JudgeVerdict, type Picks, type SlotId } from './themes';

const REACH = 1.7;
const DIGITS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'];

export function startDecor(ctx: MiniGameContext): MiniGameSession {
  const kit = new RoundKit(ctx);
  const walk = ctx.walk;
  const theme = THEMES[Math.floor(ctx.random() * THEMES.length)];
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));

  // ---- the set (room-local → site) -----------------------------------------------------------------
  const origin = ctx.plotToSite(ROOM_ORIGIN.x, ROOM_ORIGIN.y);
  const site = (x: number, y: number): Vec2 => ({ x: origin.x + x, y: origin.y + y });
  const centre = site(ROOM.w / 2, ROOM.d / 2);

  // wallpaper: thin painted boards on the inner faces of the three set walls (the venue's walls stay
  // as they are; if the player removed them, these stand on their own)
  const wallMat = kit.paint('#f4efe6', 0.85);
  const boards: THREE.Mesh[] = [];
  const board = (w: number, at: Vec2, rot: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, ROOM.wallH - 0.17, 0.02), wallMat);
    m.position.set(at.x, ctx.groundAt(at.x, at.y) + 0.1 + (ROOM.wallH - 0.17) / 2, at.y);
    m.rotation.y = rot;
    m.receiveShadow = true;
    ctx.root.add(m);
    boards.push(m);
  };
  board(ROOM.w, site(ROOM.w / 2, 0.012), 0);
  board(ROOM.d, site(0.012, ROOM.d / 2), Math.PI / 2);
  board(ROOM.d, site(ROOM.w - 0.012, ROOM.d / 2), Math.PI / 2);

  // ---- slots: where each thing goes and where the player stands to choose it ------------------------
  interface SlotFx {
    slot: DecorSlot;
    /** where the player chooses (site) */
    at: Vec2;
    ring: THREE.Mesh;
    tag: THREE.Sprite;
    obj: THREE.Object3D | null;
    pop: number;
  }
  const standPoint = (s: DecorSlot): Vec2 => {
    switch (s.id) {
      case 'bed':
        return site(s.x, 2.75);
      case 'art':
        return site(s.x, 0.9);
      case 'lamp':
        return site(s.x - 0.2, 1.0);
      case 'deco':
        return site(1.2, s.y);
      default:
        return site(s.x, s.y);
    }
  };
  const fx: SlotFx[] = SLOTS.map((slot) => {
    const at = standPoint(slot);
    const ring = kit.ring(0.55, '#c77dff', 0.22);
    ring.position.set(at.x, ctx.groundAt(at.x, at.y) + 0.03, at.y);
    ctx.root.add(ring);
    const tag = kit.label(`${slot.icon} ${slot.name}`, { bg: 'rgba(80,40,140,0.85)', height: 0.32, font: 48 });
    tag.position.set(at.x, 2.35, at.y);
    ctx.root.add(tag);
    return { slot, at, ring, tag, obj: null, pop: 0 };
  });
  // the paint bucket marks the wall-colour place
  const bucket = new THREE.Group();
  {
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.15, 0.3, 18), kit.paint('#d9dde2', 0.4));
    can.position.y = 0.15;
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.02, 18), wallMat);
    top.position.y = 0.3;
    bucket.add(can, top);
    const w = fx.find((f) => f.slot.id === 'wall')!.at;
    bucket.position.set(w.x + 0.45, ctx.groundAt(w.x, w.y), w.y + 0.1);
    ctx.root.add(bucket);
  }

  // ---- the judges ----------------------------------------------------------------------------------
  const judges: Array<{ ch: Character; seat: Vec2; card: THREE.Sprite | null }> = JUDGES.map((j, i) => {
    const look = { ...randomLook(j.look.seed), top: j.look.top };
    if (i === 2) Object.assign(look, { body: 'woman', hair: '#e6e2da', hairStyle: 'bun' });
    const ch = new Character(look);
    const [px, py] = JUDGE_SEATS[i];
    const seat = ctx.plotToSite(px, py);
    ch.root.position.set(seat.x, ctx.groundAt(seat.x, seat.y), seat.y);
    ch.root.rotation.y = Math.PI; // facing north, to the set
    ch.setPose('sit', 0.46);
    ctx.root.add(ch.root);
    return { ch, seat, card: null };
  });

  // ---- state ---------------------------------------------------------------------------------------
  type Phase = 'intro' | 'design' | 'judging' | 'done';
  let phase: Phase = 'intro';
  let timeLeft = ROUND_SECONDS;
  const picks: Picks = {};
  let current: SlotFx | null = null;
  let askedEarly = false;
  let verdicts: JudgeVerdict[] = [];
  let finished = false;
  let tick = 11;

  // read-only peek for automated checks
  ctx.root.userData.decor = { theme, picks, state: () => ({ phase, timeLeft, current: current?.slot.id ?? null }), slots: fx.map((f) => ({ id: f.slot.id, at: f.at })) };

  const filled = () => SLOTS.filter((s) => picks[s.id]).length;

  const place = (f: SlotFx, optionId: string) => {
    const opt = f.slot.options.find((o) => o.id === optionId);
    if (!opt) return;
    picks[f.slot.id] = opt.id;
    if (f.obj) {
      f.obj.removeFromParent();
      f.obj = null;
    }
    if (opt.paint) {
      wallMat.color.set(opt.paint);
      (bucket.children[1] as THREE.Mesh).material = wallMat;
    } else if (opt.catalogId) {
      const def = getFurniture(opt.catalogId);
      if (def) {
        const sz = itemSize(def);
        let lx = f.slot.x;
        let ly = f.slot.y;
        // against the walls: beds and wall art at the back, the big decoration on the west wall
        if (f.slot.id === 'bed') ly = sz.d / 2 + 0.08;
        if (f.slot.id === 'art') ly = sz.d / 2 + 0.035;
        if (f.slot.id === 'deco') lx = sz.d / 2 + 0.08;
        if (f.slot.id === 'lamp') ly = Math.max(ly, sz.d / 2 + 0.08);
        const p = site(lx, ly);
        f.obj = kit.item(opt.catalogId, p, f.slot.rotation, { colors: opt.colors, elevation: f.slot.elevation ?? (def.mount === 'wall' ? (def.elevation ?? 1.3) : 0) });
        f.pop = 0.3;
      }
    }
    const at = new THREE.Vector3(f.at.x, ctx.groundAt(f.at.x, f.at.y) + 1.1, f.at.y);
    ctx.emit('spark', at, 14, 0.5);
    ctx.sfx('place', 0.8);
    ctx.note(72 + f.slot.options.indexOf(opt) * 2, 0.4);
    ctx.ui.popup(`${f.slot.icon} ${opt.name}`, '#e0c3ff');
    askedEarly = false;
    if (filled() === SLOTS.length) {
      ctx.ui.banner('✨ החדר מלא! J – לשופטים', 1800);
      ctx.sfx('star', 0.7);
    }
  };

  const cycle = (f: SlotFx) => {
    const opts = f.slot.options;
    const now = opts.findIndex((o) => o.id === picks[f.slot.id]);
    place(f, opts[(now + 1) % opts.length].id);
  };

  // ---- judging -------------------------------------------------------------------------------------
  const startJudging = () => {
    if (phase !== 'design') return;
    phase = 'judging';
    verdicts = judge(theme, picks);
    for (const f of fx) {
      f.ring.visible = false;
      f.tag.visible = false;
    }
    // stand in front of the set, looking at the judges
    const stand = site(ROOM.w / 2, ROOM.d + 1.6);
    const toward = judges[1].seat;
    walk.teleport(stand, yawOf(toward.x - stand.x, toward.y - stand.y) + Math.PI, 0);
    walk.faceTo(toward);
    ctx.ui.set({ choices: null, target: null, hint: 'השופטים מתייעצים… 🤔', card: { icon: theme.icon, title: `השופטים בודקים: ${theme.name}`, lines: JUDGES.map((j) => `${j.icon} ${j.name} – ${j.rule}`), color: '#9b5de5' } });
    ctx.ui.banner('📣 לשופטים!', 1500);
    ctx.sfx('fanfare', 0.6);
    verdicts.forEach((v, i) => {
      later(1700 + i * 2300, () => {
        if (finished) return;
        const j = judges[i];
        j.ch.setPose('stand');
        j.ch.gesture('cheer');
        const card = kit.label('⭐'.repeat(v.stars) + '☆'.repeat(5 - v.stars), { bg: 'rgba(255,255,255,0.92)', color: '#e8a400', height: 0.34, font: 52 });
        card.position.set(j.seat.x, 2.35, j.seat.y);
        ctx.root.add(card);
        j.card = card;
        ctx.ui.popup(`${v.icon} ${v.judge}: ${v.say}`, '#ffe9a8');
        for (let k = 0; k < v.stars; k++) later(120 * k, () => ctx.note(72 + k * 3, 0.5));
        ctx.sfx('star', 0.6);
        ctx.emit('confetti', new THREE.Vector3(j.seat.x, 2.0, j.seat.y), 12, 0.4);
      });
    });
    later(1700 + verdicts.length * 2300 + 1200, () => end());
  };

  const end = () => {
    if (finished) return;
    finished = true;
    phase = 'done';
    const s = decorScore(verdicts, timeLeft);
    report('room-designed');
    ctx.finish({
      score: s.total,
      detail: `${theme.icon} ${theme.name}: ${s.stars} כוכבים מתוך 15${s.stars >= 13 ? ' – מעצבת אלופה! 🏆' : s.stars >= 9 ? ' – עבודה יפה מאוד!' : ' – בפעם הבאה זה יהיה עוד יותר יפה!'}`,
      stats: [
        ...verdicts.map((v): [string, string] => [`${v.icon} ${v.judge}`, '⭐'.repeat(v.stars)]),
        ['בונוס זמן', `+${s.bonus}`],
      ],
    });
  };

  // ---- intro ---------------------------------------------------------------------------------------
  const start = site(ROOM.w / 2, ROOM.d + 1.2);
  // (looking into the set: the camera is behind the player, not inside the room between the labels)
  walk.teleport(start, 0, 0);
  walk.faceTo(centre);
  ctx.ui.set({
    card: { icon: theme.icon, title: `הנושא: ${theme.name}`, lines: [theme.brief, '7 מקומות בחדר – בחרו מה מתאים לכל אחד'], color: '#9b5de5' },
    lines: ['🛋️ תחרות עיצוב', `0/${SLOTS.length} מקומות עוצבו`],
    score: 0,
    scoreLabel: 'מקומות',
    timer: ROUND_SECONDS,
    hint: 'הולכים לעיגול סגול ובוחרים 1–6 · E – הבא בתור · J – לשופטים',
  });
  ctx.ui.banner(`${theme.icon} ${theme.name}!`, 2000);
  later(1500, () => {
    void ctx.ui.countdown(3).then(() => {
      if (phase !== 'intro') return;
      phase = 'design';
      ctx.sfx('bell', 0.7);
    });
  });

  const hud = () => {
    const n = filled();
    const lines = ['🛋️ תחרות עיצוב', `${n}/${SLOTS.length} מקומות עוצבו`];
    let choices: Array<{ code: string; label: string; icon?: string; key?: string; on?: boolean }> | null = null;
    let hint: string;
    if (current) {
      const f = current;
      lines.push(`${f.slot.icon} ${f.slot.name}`);
      choices = f.slot.options.map((o, i) => ({ code: DIGITS[i], key: String(i + 1), label: o.name, on: picks[f.slot.id] === o.id }));
      hint = `${f.slot.icon} ${f.slot.name}: 1–${f.slot.options.length} לבחירה · E – הבא`;
    } else {
      const next = fx.find((f) => !picks[f.slot.id]);
      hint = next ? `לכו לעיגול הסגול: ${next.slot.icon} ${next.slot.name}` : '✨ הכול מוכן! J – לשופטים';
    }
    if (n > 0) (choices ??= []).push({ code: 'KeyJ', key: 'J', label: '📣 לשופטים!' });
    const next = !current ? fx.find((f) => !picks[f.slot.id]) : null;
    ctx.ui.set({
      lines,
      score: n,
      timer: Math.max(0, timeLeft),
      hint,
      choices,
      target: next && Math.hypot(walk.pos.x - next.at.x, walk.pos.y - next.at.y) > 6 ? { x: next.at.x, y: next.at.y, label: next.slot.name } : null,
    });
  };

  return {
    update(dt) {
      const t = ctx.elapsed();
      for (const j of judges) j.ch.update(dt, 0);
      // a little "pop" when something new is placed
      for (const f of fx) {
        if (f.obj && f.pop > 0) {
          f.pop = Math.max(0, f.pop - dt);
          const k = 1 - f.pop / 0.3;
          f.obj.scale.setScalar(0.6 + 0.4 * (1 - Math.pow(1 - k, 3)) + Math.sin(k * Math.PI) * 0.08);
        }
      }
      if (phase !== 'design') return;
      timeLeft -= dt;
      if (timeLeft <= 10 && Math.ceil(timeLeft) < tick) {
        tick = Math.ceil(timeLeft);
        if (tick > 0) ctx.note(tick <= 3 ? 84 : 79, 0.45);
      }
      if (timeLeft <= 0) {
        timeLeft = 0;
        ctx.ui.banner('⏰ הזמן נגמר – לשופטים!', 1500);
        startJudging();
        return;
      }
      // the nearest place within reach
      let best: SlotFx | null = null;
      let bd = REACH;
      for (const f of fx) {
        const d = Math.hypot(walk.pos.x - f.at.x, walk.pos.y - f.at.y);
        if (d < bd) {
          bd = d;
          best = f;
        }
      }
      if (best !== current) {
        current = best;
        if (best) ctx.sfx('click', 0.4);
      }
      for (const f of fx) {
        const mat = f.ring.material as THREE.MeshBasicMaterial;
        const on = f === current;
        mat.color.set(picks[f.slot.id] ? (on ? '#ffe066' : '#7bd389') : on ? '#ffe066' : '#c77dff');
        mat.opacity = on ? 0.85 : 0.45 + 0.2 * Math.sin(t * 4 + f.at.x);
        f.ring.scale.setScalar(on ? 1.15 : 1);
      }
      hud();
    },
    key(code, down) {
      if (phase === 'done') return false;
      const digit = DIGITS.indexOf(code.replace('Numpad', 'Digit'));
      if (digit >= 0) {
        if (down && phase === 'design' && current && digit < current.slot.options.length) place(current, current.slot.options[digit].id);
        return true;
      }
      if (code === 'KeyE' || code === 'Enter') {
        if (!down || phase !== 'design') return true;
        if (current) cycle(current);
        else ctx.ui.popup('לכו לאחד העיגולים הסגולים 💜', '#ffffff');
        return true;
      }
      if (code === 'KeyJ') {
        if (!down || phase !== 'design') return true;
        const missing = SLOTS.filter((s) => !picks[s.id as SlotId]);
        if (missing.length && !askedEarly) {
          askedEarly = true;
          ctx.ui.banner(`עוד חסר: ${missing.map((s) => s.icon).join(' ')} – J שוב כדי לשפוט בכל זאת`, 2600);
          return true;
        }
        startJudging();
        return true;
      }
      // no getting on bikes or sitting down in the middle of the show
      if (code === 'KeyF' || code === 'KeyG' || code === 'KeyT') return true;
      return false;
    },
    dispose() {
      finished = true;
      for (const h of timers) clearTimeout(h);
      for (const j of judges) {
        j.ch.root.removeFromParent();
        j.ch.dispose();
      }
      kit.dispose();
      void mmss;
    },
  };
}
