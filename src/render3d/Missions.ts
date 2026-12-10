import * as THREE from 'three';
import { audio } from '../audio';
import { getFurniture } from '../catalog';
import { MISSIONS, NPCS, missionById } from '../game/missions/list';
import { activeMissionId, advance, availableMissions, isDone, pauseMission, skipStep, startMission, stepNeed } from '../game/missions/machine';
import { anywhere, resolvePlace, spotsFor, type Place } from '../game/missions/places';
import { useMissions } from '../game/missions/store';
import type { MissionDef, MissionSave, MissionSaves, NpcId, StepDef } from '../game/missions/types';
import { report, useProgress } from '../game/progress';
import type { Project, Vec2 } from '../model/types';
import { useStore } from '../store/store';
import { Character } from './Character';
import { randomLook } from './characterTypes';
import type { MiniGameHost } from './MiniGames';

/** E works this close to a neighbour / a door */
const TALK = 2.6;
/** things to collect are taken this close */
const PICK = 1.9;
/** a vehicle "arrives" this close */
const ARRIVE = 8;
/** a photo counts this close to the place */
const PHOTO = 30;
/** neighbours further than this are not drawn */
const SHOW = 70;

interface NpcFx {
  ch: Character;
  at: Place;
  mark: THREE.Sprite;
  markText: string;
}

interface Target {
  at: Vec2;
  done: boolean;
  obj: THREE.Object3D | null;
}

/**
 * Walk-mode runtime of the neighbourhood missions: the neighbours standing at their places with a "!"
 * when they need help, the things to collect / doors to visit of the followed mission, the teal arrow
 * to the next target, and the E action. Owned by `MiniGames` (hidden while a round runs). Progress is
 * saved through `useProgress().setMissions` – never in the project.
 */
export class MissionRuntime {
  private group = new THREE.Group();
  private npcs = new Map<NpcId, NpcFx>();
  private targets: Target[] = [];
  /** mission:step:project the targets were made for */
  private targetsKey = '';
  private project: Project | null = null;
  private sprites = new Map<string, THREE.SpriteMaterial>();
  private owned: Array<{ dispose(): void }> = [];
  private arrow: THREE.Group;
  private beacon: THREE.Mesh;
  private t = 0;
  private photos = 0;
  private action: (() => void) | null = null;
  private passenger: THREE.Sprite | null = null;
  private unsub: Array<() => void> = [];
  private shown = false;
  private uiTimer = 0;
  /** where the arrow points right now */
  private lastTarget: Vec2 | null = null;

  constructor(private host: MiniGameHost) {
    this.group.name = 'missions';
    host.scene.add(this.group);
    const mat = this.own(new THREE.MeshBasicMaterial({ color: '#2bd4c0', depthTest: false, transparent: true, opacity: 0.95 }));
    this.arrow = new THREE.Group();
    const head = new THREE.Mesh(this.own(new THREE.ConeGeometry(0.15, 0.34, 4)), mat);
    head.rotation.x = Math.PI / 2;
    head.position.z = 0.26;
    const tail = new THREE.Mesh(this.own(new THREE.BoxGeometry(0.09, 0.05, 0.3)), mat);
    this.arrow.add(head, tail);
    this.arrow.renderOrder = 20;
    this.beacon = new THREE.Mesh(
      this.own(new THREE.CylinderGeometry(0.45, 0.45, 30, 16, 1, true)),
      this.own(new THREE.MeshBasicMaterial({ color: '#2bd4c0', transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending })),
    );
    this.group.add(this.arrow, this.beacon);
    this.group.visible = false;
    this.photos = useProgress.getState().counters['photo-taken'] ?? 0;
    // the P photo of walk mode: count it for photo missions
    this.unsub.push(
      useProgress.subscribe((s) => {
        const n = s.counters['photo-taken'] ?? 0;
        if (n > this.photos) {
          this.photos = n;
          this.onPhoto();
        }
      }),
    );
    // leaving walk mode hides everything (the runtime is only updated in walk mode)
    this.unsub.push(
      useStore.subscribe((s) => {
        if (s.mode !== 'walk' && this.shown) this.hide();
      }),
    );
  }

  // ---- small helpers ---------------------------------------------------------------------------------

  private own<T extends { dispose(): void }>(o: T): T {
    this.owned.push(o);
    return o;
  }

  /** an emoji / text sprite (materials are cached per text) */
  private sprite(text: string, height: number, bg?: string): THREE.Sprite {
    const key = `${text}|${bg ?? ''}`;
    let mat = this.sprites.get(key);
    if (!mat) {
      const font = 64;
      const c = document.createElement('canvas');
      const g0 = c.getContext('2d')!;
      const css = `800 ${font}px system-ui, "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
      g0.font = css;
      const w = Math.ceil(g0.measureText(text).width) + (bg ? font : 12);
      c.width = w;
      c.height = Math.round(font * 1.35);
      const g = c.getContext('2d')!;
      if (bg) {
        g.fillStyle = bg;
        const r = c.height / 2;
        g.beginPath();
        g.arc(r, r, r, Math.PI / 2, (Math.PI * 3) / 2);
        g.arc(w - r, r, r, -Math.PI / 2, Math.PI / 2);
        g.fill();
      }
      g.font = css;
      g.direction = 'rtl';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#ffffff';
      g.fillText(text, w / 2, c.height / 2);
      const tex = this.own(new THREE.CanvasTexture(c));
      tex.colorSpace = THREE.SRGBColorSpace;
      mat = this.own(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      this.sprites.set(key, mat);
    }
    const s = new THREE.Sprite(mat);
    const img = mat.map!.image as HTMLCanvasElement;
    s.scale.set((height * img.width) / img.height, height, 1);
    s.renderOrder = 7;
    return s;
  }

  private saves(): MissionSaves {
    return useProgress.getState().missions ?? {};
  }

  private save(next: MissionSaves): void {
    useProgress.getState().setMissions(next);
  }

  private toast(text: string): void {
    useMissions.getState().set({ toast: { text, id: Date.now() } });
  }

  private ground(p: Vec2): number {
    return this.host.groundAt(p.x, p.y);
  }

  // ---- the neighbours ----------------------------------------------------------------------------------

  private npcAt(id: NpcId): Place {
    const p = this.project!;
    const at = resolvePlace(p, NPCS[id].home) ?? anywhere(p);
    // a step aside, so nobody blocks a door
    return { ...at, x: at.x + 1.1, y: at.y + 0.4 };
  }

  private rebuild(project: Project): void {
    this.project = project;
    for (const [id, n] of this.npcs) {
      const at = this.npcAt(id);
      n.at = at;
      n.ch.root.position.set(at.x, this.ground(at), at.y);
    }
    this.targetsKey = '';
  }

  private ensureNpc(id: NpcId): NpcFx {
    let n = this.npcs.get(id);
    if (n) return n;
    const npc = NPCS[id];
    const ch = new Character({ ...randomLook(npc.seed), top: npc.top });
    const at = this.npcAt(id);
    ch.root.position.set(at.x, this.ground(at), at.y);
    this.group.add(ch.root);
    const mark = this.sprite('❗', 0.7);
    mark.visible = false;
    this.group.add(mark);
    n = { ch, at, mark, markText: '❗' };
    this.npcs.set(id, n);
    return n;
  }

  // ---- the followed mission ------------------------------------------------------------------------------

  private current(): { def: MissionDef; save: MissionSave; step: StepDef } | null {
    const saves = this.saves();
    const id = activeMissionId(saves);
    const def = id ? missionById(id) : undefined;
    const save = id ? saves[id] : undefined;
    if (!def || !save || save.state !== 'active') return null;
    const step = def.steps[save.step];
    return step ? { def, save, step } : null;
  }

  private clearTargets(): void {
    for (const t of this.targets) t.obj?.removeFromParent();
    this.targets = [];
    if (this.passenger) {
      this.passenger.removeFromParent();
      this.passenger = null;
    }
  }

  /** the places / things of the current step (made again after a reload or a project change) */
  private makeTargets(def: MissionDef, save: MissionSave, step: StepDef): void {
    this.clearTargets();
    const p = this.project!;
    let points: Vec2[] = [];
    let icon = '⭐';
    if (step.kind === 'collect') {
      points = spotsFor(p, step.spots, step.count, `${def.id}:${save.step}`);
      icon = step.icon;
    } else if (step.kind === 'visit' || step.kind === 'photo') {
      points = step.places.map((r) => resolvePlace(p, r)).filter((x): x is Place => !!x);
      icon = step.kind === 'visit' ? step.icon : '📸';
    } else if (step.kind === 'ride') {
      points = (step.stops ?? []).map((r) => resolvePlace(p, r)).filter((x): x is Place => !!x);
      icon = '🚏';
    }
    this.targets = points.map((at, i) => {
      // after a reload the first `count` of them are the ones already done
      const done = i < save.count;
      let obj: THREE.Object3D | null = null;
      if (!done) {
        obj = this.sprite(icon, step.kind === 'collect' ? 0.75 : 0.9);
        obj.position.set(at.x, this.ground(at) + 1.1, at.y);
        this.group.add(obj);
      }
      return { at, done, obj };
    });
    if (step.kind === 'ride' && step.passenger && save.step > 0) this.attachPassenger(step.passenger);
  }

  private attachPassenger(id: NpcId): void {
    this.passenger = this.sprite(`${NPCS[id].icon} ${NPCS[id].name} איתך`, 0.42, 'rgba(120,80,190,0.85)');
    this.group.add(this.passenger);
  }

  /** count one more thing of the current step; finishing the mission gives the rewards */
  private progress(def: MissionDef, need: number, message?: string): void {
    const saves = this.saves();
    const save = saves[def.id];
    if (!save) return;
    const r = advance(def, save, need, Date.now());
    this.save({ ...saves, [def.id]: r.save });
    if (message) this.toast(message);
    audio.play(r.missionDone ? 'fanfare' : r.stepDone ? 'success' : 'star');
    if (r.stepDone) this.targetsKey = '';
    if (r.missionDone) this.complete(def);
  }

  private complete(def: MissionDef): void {
    report('mission-done');
    report('help-heart', def.reward.hearts);
    const w = this.host.walk;
    this.host.emit('confetti', new THREE.Vector3(w.pos.x, w.y + 2.2, w.pos.y), 50, 1.2);
    w.character.gesture('cheer');
    this.clearTargets();
    useMissions.getState().set({ dialog: { npc: def.giver, kind: 'thanks', lines: [def.thanks], mission: def.id, reward: def.reward } });
    if (def.id === 'party') this.party();
  }

  /** the finale: every neighbour comes to the plaza and cheers */
  private party(): void {
    const w = this.host.walk;
    const ids = Object.keys(NPCS) as NpcId[];
    ids.forEach((id, i) => {
      const n = this.ensureNpc(id);
      const a = (i / ids.length) * Math.PI * 2;
      const p = { x: w.pos.x + Math.cos(a) * 4, y: w.pos.y + Math.sin(a) * 4 };
      n.ch.root.position.set(p.x, this.ground(p), p.y);
      n.ch.root.rotation.y = Math.atan2(w.pos.x - p.x, w.pos.y - p.y);
      n.ch.gesture('cheer');
      n.at = { ...p, label: n.at.label };
    });
    for (let k = 0; k < 6; k++) setTimeout(() => this.host.emit('confetti', new THREE.Vector3(w.pos.x + (Math.random() - 0.5) * 8, w.y + 3, w.pos.y + (Math.random() - 0.5) * 8), 40, 1.5), k * 400);
  }

  private skip(def: MissionDef, why: string): void {
    const saves = this.saves();
    const save = saves[def.id];
    if (!save) return;
    const r = skipStep(def, save, Date.now());
    this.save({ ...saves, [def.id]: r.save });
    this.toast(why);
    this.targetsKey = '';
    if (r.missionDone) this.complete(def);
  }

  private onPhoto(): void {
    const cur = this.current();
    if (!cur || cur.step.kind !== 'photo' || !this.shown) return;
    const w = this.host.walk.pos;
    const i = this.targets.findIndex((t) => !t.done && Math.hypot(t.at.x - w.x, t.at.y - w.y) < PHOTO);
    if (i < 0) {
      this.toast('📸 תמונה יפה! אבל צריך לצלם ליד אחד המקומות של גלי');
      return;
    }
    this.take(i);
    this.progress(cur.def, stepNeed(cur.step, this.targets.length), '📸 תמונה לאלבום!');
  }

  private take(i: number): void {
    const t = this.targets[i];
    t.done = true;
    if (t.obj) {
      this.host.emit('spark', t.obj.position.clone(), 12, 0.4);
      t.obj.removeFromParent();
      t.obj = null;
    }
  }

  // ---- public API (MiniGames, UI) --------------------------------------------------------------------

  /** accept a mission offered by a neighbour (or resume a paused one) */
  accept(id: string): void {
    const def = missionById(id);
    if (!def || isDone(this.saves(), id)) return;
    this.save(startMission(this.saves(), id, Date.now()));
    this.targetsKey = '';
    useMissions.getState().set({ dialog: null });
    audio.play('success');
    this.toast(`${def.icon} ${def.title} – יוצאים לדרך!`);
  }

  pause(id: string): void {
    this.save(pauseMission(this.saves(), id, Date.now()));
    this.targetsKey = '';
    this.clearTargets();
  }

  toggleJournal(): void {
    const s = useMissions.getState();
    s.set({ journalOpen: !s.journalOpen, dialog: null });
  }

  /** E: talk / deliver / hand over. Returns whether a mission used the key. */
  key(code: string, down: boolean): boolean {
    if (!this.shown) return false;
    const ui = useMissions.getState();
    if (code === 'Escape' && (ui.dialog || ui.journalOpen)) {
      if (down) ui.set({ dialog: null, journalOpen: false });
      return true;
    }
    if (code === 'KeyJ' && !this.host.walk.occupation) {
      if (down) this.toggleJournal();
      return true;
    }
    if ((code === 'KeyE' || code === 'Enter') && this.action && !this.host.walk.driving) {
      if (down) this.act();
      return true;
    }
    return false;
  }

  /** run the E action (also the on-screen button) */
  act(): void {
    const a = this.action;
    this.action = null;
    a?.();
  }

  hide(): void {
    this.shown = false;
    this.group.visible = false;
    this.action = null;
    useMissions.getState().set({ prompt: null, tracker: null, dialog: null, journalOpen: false });
  }

  /** per frame in walk mode; `paused` while a mini-game round runs */
  update(dt: number, paused: boolean): void {
    if (paused) {
      if (this.shown) this.hide();
      return;
    }
    this.shown = true;
    this.group.visible = true;
    this.t += dt;
    const project = useStore.getState().project;
    if (project !== this.project) this.rebuild(project);
    const walk = this.host.walk;
    const me = walk.pos;
    const saves = this.saves();
    const offers = availableMissions(MISSIONS, saves);
    const cur = this.current();

    // which neighbours wait with a "!" (or a speech bubble for the one to talk to)
    const wanted = new Map<NpcId, string>();
    for (const d of offers) if (!saves[d.id] || saves[d.id].state !== 'active') if (!wanted.has(d.giver)) wanted.set(d.giver, saves[d.id]?.state === 'paused' ? '⏸️' : '❗');
    if (cur?.step.kind === 'talk') wanted.set(cur.step.npc, '💬');
    if (cur) wanted.set(cur.def.giver, wanted.get(cur.def.giver) ?? '');
    for (const id of wanted.keys()) this.ensureNpc(id);
    // E: the followed mission first (talk / deliver), then a neighbour's offer
    let action: { label: string; run: () => void } | null = null;
    let offerAction: { label: string; run: () => void } | null = null;
    for (const [id, n] of this.npcs) {
      const d = Math.hypot(n.at.x - me.x, n.at.y - me.y);
      const show = d < SHOW && (wanted.has(id) || isDone(saves, 'party'));
      n.ch.root.visible = show;
      const text = wanted.get(id) ?? '';
      n.mark.visible = show && !!text;
      if (!show) continue;
      if (text && text !== n.markText) {
        n.mark.material = this.sprite(text, 0.7).material;
        n.markText = text;
      }
      n.mark.position.set(n.at.x, this.ground(n.at) + 2.35 + Math.sin(this.t * 3) * 0.08, n.at.y);
      // look at the player when near
      if (d < 7) n.ch.root.rotation.y = Math.atan2(me.x - n.at.x, me.y - n.at.y);
      n.ch.update(dt, 0);
      if (d < TALK && !action) {
        const npc = NPCS[id];
        if (cur?.step.kind === 'talk' && cur.step.npc === id) {
          const step = cur.step;
          const def = cur.def;
          action = { label: `💬 ${step.say}`, run: () => this.progress(def, 1) };
        } else {
          const offer = offers.find((o) => o.giver === id && saves[o.id]?.state !== 'active');
          if (offer && !offerAction) offerAction = { label: `💬 לדבר עם ${npc.name}`, run: () => useMissions.getState().set({ dialog: { npc: id, kind: 'offer', lines: offer.intro, mission: offer.id }, journalOpen: false }) };
        }
      }
    }

    // the followed mission's step
    let target: Vec2 | null = null;
    let note: string | undefined;
    let progressText: string | undefined;
    if (cur) {
      const { def, save, step } = cur;
      const key = `${def.id}:${save.step}`;
      if (key !== this.targetsKey) {
        this.targetsKey = key;
        this.makeTargets(def, save, step);
        const resolvable = step.kind === 'collect' || step.kind === 'visit' || step.kind === 'photo';
        if (resolvable && !this.targets.length) {
          this.skip(def, 'המקום הזה כבר לא בשכונה – דילגנו עליו 🙂');
          return;
        }
      }
      const need = stepNeed(step, step.kind === 'ride' ? undefined : this.targets.length);
      const open = this.targets.filter((t) => !t.done);
      const nearest = (list: Target[]) => list.reduce<Target | null>((b, t) => (!b || Math.hypot(t.at.x - me.x, t.at.y - me.y) < Math.hypot(b.at.x - me.x, b.at.y - me.y) ? t : b), null);
      for (const t of open) if (t.obj) t.obj.position.y = this.ground(t.at) + 1.1 + Math.sin(this.t * 3 + t.at.x) * 0.12;
      if (step.kind === 'collect') {
        const n = nearest(open);
        if (n && Math.hypot(n.at.x - me.x, n.at.y - me.y) < PICK) {
          this.take(this.targets.indexOf(n));
          this.progress(def, need, step.done);
          return;
        }
        target = n?.at ?? null;
        progressText = `${save.count}/${need}`;
      } else if (step.kind === 'visit') {
        const n = nearest(open);
        target = n?.at ?? null;
        progressText = need > 1 ? `${save.count}/${need}` : undefined;
        if (n && Math.hypot(n.at.x - me.x, n.at.y - me.y) < TALK + 0.6 && !action) {
          const i = this.targets.indexOf(n);
          action = { label: `${step.icon} ${step.text.replace(/\s*\(E.*\)\s*/, '')}`, run: () => {
            this.take(i);
            this.progress(def, need, step.done);
          } };
        }
      } else if (step.kind === 'photo') {
        const n = nearest(open);
        target = n?.at ?? null;
        progressText = `${save.count}/${need}`;
        if (n && Math.hypot(n.at.x - me.x, n.at.y - me.y) < PHOTO) note = '📸 כאן! לוחצים P לצילום';
      } else if (step.kind === 'talk') {
        const n = this.npcs.get(step.npc);
        target = n ? n.at : this.npcAt(step.npc);
      } else if (step.kind === 'ride') {
        const v = walk.currentVehicle;
        const kinds = step.vehicles;
        const ok = !!v && (!kinds || kinds.includes(v.def.vehicle?.kind ?? 'other'));
        const dest = resolvePlace(this.project!, step.to);
        if (!dest) {
          this.skip(def, 'המקום הזה כבר לא בשכונה – דילגנו עליו 🙂');
          return;
        }
        const stopsNeed = this.targets.length;
        progressText = stopsNeed ? `${save.count}/${stopsNeed + 1}` : undefined;
        if (!ok) {
          // find a suitable vehicle on the site; with none at all, walking will do
          const vehicles = this.project!.site.props.filter((f) => {
            const k = getFurniture(f.catalogId)?.vehicle?.kind;
            return !!k && (!kinds || kinds.includes(k));
          });
          if (vehicles.length) {
            const nv = vehicles.reduce((b, f) => (Math.hypot(f.x - me.x, f.y - me.y) < Math.hypot(b.x - me.x, b.y - me.y) ? f : b));
            target = { x: nv.x, y: nv.y };
            note = kinds?.includes('bus') && !kinds.includes('car') ? '🚌 צריך לנהוג במיניבוס – החץ מראה אותו (E לעלות)' : '🚗 צריך מכונית – החץ מראה אחת (E לעלות)';
          } else {
            note = 'אין רכב מתאים בשכונה – אפשר גם ברגל 🙂';
            target = dest;
            if (Math.hypot(dest.x - me.x, dest.y - me.y) < ARRIVE * 0.6) {
              this.progress(def, 1, '🏁 הגעת!');
              return;
            }
          }
        } else {
          const stop = nearest(open);
          if (stop) {
            target = stop.at;
            if (Math.hypot(stop.at.x - me.x, stop.at.y - me.y) < ARRIVE) {
              this.take(this.targets.indexOf(stop));
              this.progress(def, stopsNeed + 1, '🧒🧒 ילדים עלו לאוטובוס!');
              return;
            }
          } else {
            target = dest;
            if (Math.hypot(dest.x - me.x, dest.y - me.y) < ARRIVE) {
              this.progress(def, stopsNeed + 1, step.passenger ? `${NPCS[step.passenger].icon} הגענו!` : '🏁 הגעת!');
              return;
            }
          }
          if (step.passenger && !this.passenger) this.attachPassenger(step.passenger);
          if (save.step === 0 && step.to.kind === 'building' && def.steps[1]?.kind === 'ride') note = `${NPCS[def.giver].icon} ${NPCS[def.giver].name} מחכה ליד הבית`;
        }
        if (this.passenger) this.passenger.position.set(me.x, walk.y + 3.1, me.y);
      }
    } else if (this.targets.length) this.clearTargets();

    action ??= offerAction;
    this.action = action?.run ?? null;
    this.lastTarget = target;
    this.updateNav(target, dt);
    // the UI (a few times a second is enough)
    this.uiTimer -= dt;
    if (this.uiTimer > 0) return;
    this.uiTimer = 0.2;
    const ui = useMissions.getState();
    const tracker = cur
      ? {
          mission: cur.def.id,
          icon: cur.def.icon,
          title: cur.def.title,
          step: cur.step.text,
          progress: progressText,
          note,
          meters: target ? Math.round(Math.hypot(target.x - me.x, target.y - me.y)) : undefined,
        }
      : null;
    const label = action?.label ?? null;
    if (label !== ui.prompt || JSON.stringify(tracker) !== JSON.stringify(ui.tracker)) ui.set({ prompt: label, tracker });
  }

  private updateNav(target: Vec2 | null, dt: number): void {
    void dt;
    const walk = this.host.walk;
    if (!target) {
      this.arrow.visible = false;
      this.beacon.visible = false;
      return;
    }
    const dx = target.x - walk.pos.x;
    const dy = target.y - walk.pos.y;
    const dist = Math.hypot(dx, dy);
    this.arrow.visible = dist > 2.5;
    this.arrow.position.set(walk.pos.x, walk.y + (walk.driving ? 2.9 : 2.5) + Math.sin(this.t * 3) * 0.06, walk.pos.y);
    this.arrow.rotation.y = Math.atan2(dx, dy);
    this.beacon.visible = dist > 5;
    this.beacon.position.set(target.x, this.ground(target) + 15, target.y);
  }

  /** tests: a mission's definition and where the arrow points */
  def(id: string): MissionDef | undefined {
    return missionById(id);
  }

  rideTarget(): Vec2 | null {
    return this.lastTarget;
  }

  /** for tests and the journal: the mission targets right now */
  peek(): { mission: string | null; targets: Array<{ x: number; y: number; done: boolean }>; npcs: Array<{ id: NpcId; x: number; y: number; visible: boolean }> } {
    return {
      mission: activeMissionId(this.saves()),
      targets: this.targets.map((t) => ({ x: t.at.x, y: t.at.y, done: t.done })),
      npcs: [...this.npcs].map(([id, n]) => ({ id, x: n.at.x, y: n.at.y, visible: n.ch.root.visible })),
    };
  }

  dispose(): void {
    for (const u of this.unsub) u();
    this.clearTargets();
    for (const n of this.npcs.values()) {
      n.ch.root.removeFromParent();
      n.ch.dispose();
    }
    this.npcs.clear();
    this.host.scene.remove(this.group);
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.sprites.clear();
  }
}
