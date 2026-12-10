import * as THREE from 'three';
import { report } from '../../progress';
import { getFurniture, itemSize } from '../../../catalog';
import { Character } from '../../../render3d/Character';
import { randomLook } from '../../../render3d/characterTypes';
import { RoundKit, mmss, signOf, yawOf } from '../gkit';
import type { MiniGameContext, MiniGameSession } from '../types';
import { FIND_DIST, KIDS, REACH_E, giggleEvery, hideSpots, hintLevel, type Cover, type HideSpot } from './logic';
import { BASE } from './venue';

const COUNT_SECONDS = 5;
const KID_SCALE = 0.8;
/** the garden plot is 50 × 50 m */
const GARDEN = 50;

interface Kid {
  name: string;
  ch: Character;
  spot: HideSpot;
  found: boolean;
  /** walking back to the base after being found */
  home: { x: number; y: number } | null;
  tag: THREE.Sprite | null;
  tagT: number;
}

export function startHideSeek(ctx: MiniGameContext): MiniGameSession {
  const kit = new RoundKit(ctx);
  const walk = ctx.walk;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));

  // the base: the garden's tree (or wherever the sign stands when the garden was rebuilt)
  const base = ctx.plotToSite(BASE.x, BASE.y);
  const sign = signOf(ctx);
  const baseAt = sign && Math.hypot(sign.x - base.x, sign.y - base.y) > 20 ? { x: sign.x, y: sign.y } : base;
  const g0 = ctx.plotToSite(0, 0);
  const g1 = ctx.plotToSite(GARDEN, GARDEN);
  const inGarden = (p: { x: number; y: number }, m: number) => p.x >= g0.x + m && p.x <= g1.x - m && p.y >= g0.y + m && p.y <= g1.y - m;
  const clampToGarden = (p: { x: number; y: number }) => ({ x: Math.min(g1.x - 1, Math.max(g0.x + 1, p.x)), y: Math.min(g1.y - 1, Math.max(g0.y + 1, p.y)) });
  const covers: Cover[] = ctx
    .props((f, def) => {
      if (def.vehicle || f.catalogId.startsWith('game-sign')) return false;
      const s = itemSize(def, f);
      return s.h >= 0.45 && Math.hypot(f.x - baseAt.x, f.y - baseAt.y) < 30;
    })
    .map((p) => {
      const s = itemSize(getFurniture(p.item.catalogId)!, p.item);
      return { x: p.item.x, y: p.item.y, r: Math.max(s.w, s.d) / 2 };
    })
    // never inside the base tree itself, nor behind a thin lamp post on the pavement
    .filter((c) => c.r >= 0.3 && Math.hypot(c.x - baseAt.x, c.y - baseAt.y) > 3 && inGarden(c, 0));
  const spots = hideSpots(covers, baseAt, KIDS.length, ctx.random).map((s) => (inGarden(s, 0.8) ? s : { ...s, ...clampToGarden(s) }));

  type Phase = 'count' | 'seek' | 'done';
  let phase: Phase = 'count';
  let t0 = 0;
  let lastFind = 0;
  let giggleT = 3;
  let sparkT = 0;
  let longest = 0;
  let hintsUsed = 0;
  let hintedFor = -1;
  let finished = false;

  const kids: Kid[] = KIDS.map((k, i) => {
    const ch = new Character({ ...randomLook(k.seed), top: k.top });
    ch.root.scale.setScalar(KID_SCALE);
    ch.root.visible = false;
    ctx.root.add(ch.root);
    return { name: k.name, ch, spot: spots[i], found: false, home: null, tag: null, tagT: 0 };
  });

  const placeHidden = (k: Kid) => {
    const s = k.spot;
    k.ch.root.position.set(s.x, ctx.groundAt(s.x, s.y), s.y);
    // crouched, peeking towards the base
    k.ch.root.rotation.y = yawOf(baseAt.x - s.x, baseAt.y - s.y);
    k.ch.setPose('sit', 0.22);
    k.ch.root.visible = true;
  };

  const say = (k: Kid, text: string, secs = 1.6) => {
    if (k.tag) k.tag.removeFromParent();
    k.tag = kit.label(text, { bg: 'rgba(255,255,255,0.92)', color: '#2a2630', height: 0.36, font: 52 });
    const h = k.ch.headWorld();
    k.tag.position.set(h.x, h.y + 0.55, h.z);
    ctx.root.add(k.tag);
    k.tagT = secs;
  };

  // ---- counting at the tree --------------------------------------------------------------------------
  const facing = yawOf(baseAt.x - walk.pos.x, baseAt.y - walk.pos.y);
  const standAt = { x: baseAt.x - Math.sin(facing) * 1.6, y: baseAt.y - Math.cos(facing) * 1.6 };
  walk.teleport(standAt, facing + Math.PI, ctx.groundAt(standAt.x, standAt.y));
  walk.occupy({
    activity: 'none',
    label: 'סופרים עד 10…',
    lockMovement: true,
    frame: () => (phase === 'count' ? { x: standAt.x, y: standAt.y, floor: ctx.groundAt(standAt.x, standAt.y), facing, pose: 'stand' } : null),
  });
  walk.character.gesture('wave');
  ctx.ui.set({
    lines: ['🙈 מחבואים', 'עוצמים עיניים וסופרים…'],
    card: { icon: '🙈', title: 'מחבואים', lines: KIDS.map((k) => `◻ ${k.name}`), color: '#2bb3a3' },
    score: `0/${KIDS.length}`,
    scoreLabel: 'נמצאו',
    timer: null,
    hint: '🙈 סופרים… הילדים רצים להתחבא!',
  });
  ctx.root.userData.hideseek = {
    base: baseAt,
    kids: () => kids.map((k) => ({ name: k.name, x: k.spot.x, y: k.spot.y, found: k.found, cover: !!k.spot.cover })),
    state: () => ({ phase, found: kids.filter((k) => k.found).length, t: phase === 'seek' ? ctx.elapsed() - t0 : 0 }),
  };
  for (let i = 1; i <= 10; i++) later(((i - 1) * COUNT_SECONDS * 1000) / 10, () => {
    if (phase !== 'count') return;
    ctx.ui.banner(i < 10 ? `${i}…` : '10! מוכנים או לא – אני בא! 👀', i < 10 ? 450 : 1600);
    ctx.note(60 + i * 2, 0.35);
  });
  later(COUNT_SECONDS * 1000 + 200, () => {
    if (finished) return;
    for (const k of kids) placeHidden(k);
    phase = 'seek';
    t0 = ctx.elapsed();
    lastFind = t0;
    if (walk.occupation) walk.release();
    ctx.sfx('whoosh', 0.5);
  });

  const find = (k: Kid) => {
    if (k.found) return;
    k.found = true;
    report('kid-found');
    const t = ctx.elapsed();
    longest = Math.max(longest, t - lastFind);
    lastFind = t;
    k.ch.setPose('stand');
    k.ch.gesture('cheer');
    const left = kids.filter((x) => !x.found).length;
    say(k, `😄 ${k.name}! מצאת אותי`, 2);
    ctx.sfx(left ? 'success' : 'fanfare', 0.7);
    ctx.emit('confetti', new THREE.Vector3(k.spot.x, ctx.groundAt(k.spot.x, k.spot.y) + 1.6, k.spot.y), 24, 0.8);
    ctx.ui.popup(left ? `👀 מצאת את ${k.name}! עוד ${left}` : '🎉 מצאת את כולם!', '#ffe066');
    // back to the tree, on a little circle around it
    const i = kids.indexOf(k);
    const a = (i / kids.length) * Math.PI * 2;
    later(900, () => {
      k.home = { x: baseAt.x + Math.cos(a) * 2.6, y: baseAt.y + Math.sin(a) * 2.6 };
    });
    if (!left) later(1600, end);
  };

  const end = () => {
    if (finished) return;
    finished = true;
    phase = 'done';
    const secs = Math.round((lastFind - t0) * 10) / 10;
    ctx.finish({
      score: secs,
      detail: hintsUsed ? `מצאת את כל ${kids.length} הילדים – כל הכבוד!` : `מצאת את כולם בלי שום רמז – בלשית אמיתית! 🕵️`,
      stats: [
        ['⏱ זמן', mmss(secs)],
        ['👀 נמצאו', `${kids.length}/${kids.length}`],
        ['⌛ החיפוש הכי ארוך', mmss(longest)],
        ['💡 רמזים', String(hintsUsed)],
      ],
    });
  };

  const nearestHidden = (): { k: Kid; d: number } | null => {
    let best: { k: Kid; d: number } | null = null;
    for (const k of kids) {
      if (k.found) continue;
      const d = Math.hypot(walk.pos.x - k.spot.x, walk.pos.y - k.spot.y);
      if (!best || d < best.d) best = { k, d };
    }
    return best;
  };

  return {
    update(dt) {
      const t = ctx.elapsed();
      for (const k of kids) {
        if (k.home) {
          const dx = k.home.x - k.ch.root.position.x;
          const dz = k.home.y - k.ch.root.position.z;
          const d = Math.hypot(dx, dz);
          if (d > 0.1) {
            const step = Math.min(d, 2.6 * dt);
            const x = k.ch.root.position.x + (dx / d) * step;
            const z = k.ch.root.position.z + (dz / d) * step;
            k.ch.root.position.set(x, ctx.groundAt(x, z), z);
            k.ch.root.rotation.y = yawOf(dx, dz);
            k.ch.update(dt, 2.6);
          } else {
            k.home = null;
            k.ch.root.rotation.y = yawOf(baseAt.x - k.ch.root.position.x, baseAt.y - k.ch.root.position.z) + Math.PI;
            k.ch.gesture('wave');
          }
        } else k.ch.update(dt, 0);
        if (k.tag) {
          k.tagT -= dt;
          k.tag.position.y += dt * 0.25;
          if (k.tagT <= 0) {
            k.tag.removeFromParent();
            k.tag = null;
          }
        }
      }
      if (phase !== 'seek') return;
      const run = t - t0;
      const near = nearestHidden();
      if (near && near.d < FIND_DIST) find(near.k);
      // giggles from a hidden kid, sparkles and then the arrow when the search takes long
      const level = hintLevel(t - lastFind);
      giggleT -= dt;
      if (near && giggleT <= 0) {
        giggleT = giggleEvery(near.d);
        const hidden = kids.filter((k) => !k.found);
        const k = near.d < 12 || ctx.random() < 0.5 ? near.k : hidden[Math.floor(ctx.random() * hidden.length)];
        say(k, ctx.random() < 0.5 ? '🤭 הִי הִי' : '🙊 שששש…', 1.4);
        ctx.note(84, 0.25);
        later(140, () => ctx.note(88, 0.25));
      }
      if (near && level >= 1) {
        sparkT -= dt;
        if (sparkT <= 0) {
          sparkT = 0.8;
          ctx.emit('spark', new THREE.Vector3(near.k.spot.x, ctx.groundAt(near.k.spot.x, near.k.spot.y) + 1.6, near.k.spot.y), 6, 0.4);
        }
      }
      const found = kids.filter((k) => k.found).length;
      if (level >= 1 && hintedFor !== found) {
        hintedFor = found;
        hintsUsed++;
      }
      ctx.ui.set({
        lines: ['🙈 מחבואים', `מצאת ${found} מתוך ${kids.length}`],
        card: { icon: '🙈', title: 'מי מתחבא?', lines: kids.map((k) => `${k.found ? '✔' : '◻'} ${k.name}`), color: '#2bb3a3' },
        score: `${found}/${kids.length}`,
        timer: run,
        hint: level === 2 ? '💡 החץ מראה איפה מישהו מתחבא' : level === 1 ? '✨ ניצוצות מעל מקום המחבוא…' : 'מקשיבים לצחקוקים 🤭 · מתקרבים כדי למצוא · E – "מצאתי!"',
        target: level === 2 && near ? { x: near.k.spot.x, y: near.k.spot.y, label: '🙈' } : null,
        choices: near && near.d < REACH_E ? [{ code: 'KeyE', key: 'E', label: '👀 מצאתי!' }] : null,
      });
    },
    key(code, down) {
      if (phase === 'done') return false;
      if (code === 'KeyE' || code === 'Enter') {
        if (down && phase === 'seek') {
          const near = nearestHidden();
          if (near && near.d < REACH_E) find(near.k);
          else ctx.ui.popup('אין פה אף אחד… 🤔', '#ffffff');
        }
        return true;
      }
      if (code === 'KeyF' || code === 'KeyG' || code === 'KeyT') return true;
      return false;
    },
    dispose() {
      finished = true;
      for (const h of timers) clearTimeout(h);
      if (walk.occupation) walk.release();
      for (const k of kids) {
        k.ch.root.removeFromParent();
        k.ch.dispose();
      }
      kit.dispose();
    },
  };
}
