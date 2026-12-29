/**
 * The family of a house, at home: they cook, read, play the piano, water the garden, go to bed – with the
 * furniture the player put there. Walk mode only, one house at a time (the nearest inhabited one), all of it
 * play state. Loaded when a project first has a family (Engine). What they do comes from game/residents/.
 */
import * as THREE from 'three';
import { audio } from '../../audio';
import { sound } from '../../audio/sound';
import { itemSize } from '../../catalog';
import { asleepAt, choose, DOINGS, saying, wants, type Doing } from '../../game/residents/day';
import type { Family, Member } from '../../game/residents/families';
import { familyById } from '../../game/residents/find';
import { heightOf } from '../../game/residents/own';
import { gather, type GatherPlace } from '../../game/residents/gather';
import { NavGrid, stairPath, type NavFloorInput, type NavStep } from '../../game/residents/nav';
import { useFamily } from '../../game/residents/store';
import { happiness, type Happiness } from '../../game/residents/wishes';
import { pointInPolygon } from '../../model/geom';
import { holidayInfo } from '../../model/calendar/holidays';
import { houseFacts, type HouseFacts, type ItemFact } from '../../model/home/facts';
import { levelElevation, toLocal, toSite, type Building, type Vec2 } from '../../model/types';
import { useFestive } from '../../store/festive';
import { useStore } from '../../store/store';
import type { RideRuntime } from '../../catalog/types';
import { shoulder } from '../drive/nerves';
import { Character } from '../Character';
import type { Activity, Pose, Prop } from '../characterTypes';
import { budget } from '../render/budget';
import type { SeatInstance, WalkController, WalkDoor, WalkWorld } from '../WalkController';

export interface ResidentsHost {
  scene: THREE.Scene;
  walk: WalkController;
  hour(): number;
  /** the 3D object of a placed item (its pet / swing runtime, where it stands now) */
  holder(itemId: string): THREE.Object3D | undefined;
  /** switch a TV / computer screen (silently) */
  screen(itemId: string, kind: 'tv' | 'computer', on: boolean): void;
  /** street or water: nobody strolls there */
  closed(x: number, y: number): boolean;
  /** the world is still being prepared and is not seen yet: a welcome waits */
  unseen(): boolean;
  emit(kind: 'confetti' | 'heart' | 'note' | 'steam', at: THREE.Vector3, count: number, spread: number): void;
}

/** they appear when the player is this close to the house, and go when farther than `FAR` */
const NEAR = 24;
const FAR = 34;
const TALK = 1.7;
const GARDEN = 8;
const PACE = { child: 1.25, adult: 1.1, senior: 0.75 } as const;

interface Spot {
  doing: Doing;
  /** item and seat: one person at a time */
  key: string;
  fact: ItemFact;
  floor: number;
  cell: number;
  p: Vec2;
  facing: number;
  pose: Pose;
  /** above the floor */
  seatHeight: number;
  activity: Activity;
  prop: Prop;
  seat?: SeatInstance;
  /** glued to a swing's seat */
  ride?: { rt: RideRuntime; index: number };
}

interface Person {
  m: Member;
  ch: Character;
  /** 'move' along the path, 'settle' onto / 'rise' from the spot, 'do' it, 'greet' the player */
  state: 'move' | 'settle' | 'do' | 'rise' | 'greet';
  x: number;
  y: number;
  h: number;
  floor: number;
  facing: number;
  speed: number;
  path: NavStep[];
  leg: number;
  spot: Spot | null;
  doing: Doing | null;
  left: number;
  /** 0..1 of settling / rising */
  k: number;
  cell: number;
  waited: number;
  note: number;
  greeted: number;
  bubble: Bubble | null;
  icon: THREE.Sprite;
  /** sleeps a bit longer between animation updates when far away */
  lag: number;
  /** has decided on something and looks for the way there */
  goal: Spot | 'about' | null;
  /** there is room for raised arms where they welcome the player */
  roomy: boolean;
  /** the place they are getting up from */
  home: { x: number; y: number; facing: number } | null;
}

interface Bubble {
  sprite: THREE.Sprite;
  left: number;
}

interface Home {
  building: Building;
  family: Family;
  facts: HouseFacts;
  mood: Happiness;
  nav: NavGrid;
  part: number;
  spots: Map<Doing, Spot[]>;
  doors: WalkDoor[];
  world: WalkWorld;
  rooms: Vec2[][];
}

const v3 = new THREE.Vector3();
const v3b = new THREE.Vector3();
const quat = new THREE.Quaternion();
const turnTo = (a: number, b: number, k: number): number => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * Math.min(1, k);
};
/** what preparing the house and finding ways may take of a frame, ms */
const SLICE = 1.5;
/** a little tune: any order of these notes sounds right */
const TUNE = [60, 62, 64, 67, 69, 72, 74, 76];

export class Residents {
  private group = new THREE.Group();
  private home: Home | null = null;
  private people: Person[] = [];
  /** the house being prepared, a step per frame */
  private job: Generator<void, void> | null = null;
  private jobFor = '';
  /** the job has done enough for this frame */
  private pause = false;
  /** who is working out a way right now, a slice per frame (one at a time, see nav.ts) */
  private plan: { p: Person; way: Generator<void, NavStep[] | null>; spot: Spot | null; cell: number } | null = null;
  private timer = 0;
  private icons = new Map<string, THREE.SpriteMaterial>();
  private held: WalkDoor[] = [];
  /** screens we switched on → people watching */
  private screens = new Map<string, number>();
  private coasting = new Set<RideRuntime>();
  private failed = '';
  private visits = 0;
  /** the family is in its places and welcomes the player as soon as they can be seen */
  private welcoming = false;

  constructor(private host: ResidentsHost) {
    this.group.name = 'residents';
    host.scene.add(this.group);
  }

  // ---- which house -------------------------------------------------------------------------------------

  private gap(b: Building): number {
    // from the walker to the outline of the ground floor (its walls' box)
    const p = toLocal(b, this.host.walk.pos);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const w of b.levels[0]?.walls ?? []) {
      x0 = Math.min(x0, w.a.x, w.b.x);
      y0 = Math.min(y0, w.a.y, w.b.y);
      x1 = Math.max(x1, w.a.x, w.b.x);
      y1 = Math.max(y1, w.a.y, w.b.y);
    }
    if (x0 === Infinity) return Infinity;
    return Math.hypot(Math.max(x0 - p.x, 0, p.x - x1), Math.max(y0 - p.y, 0, p.y - y1));
  }

  private pickHouse(): void {
    const { project } = useStore.getState();
    const world = this.host.walk.world;
    let best: Building | null = null;
    let bd = NEAR;
    for (const b of project.buildings) {
      if (!familyById(b.family)) continue;
      const d = this.gap(b);
      if (d < bd) {
        bd = d;
        best = b;
      }
    }
    const h = this.home;
    if (h && (!best || best.id !== h.building.id)) {
      const now = project.buildings.find((b) => b.id === h.building.id);
      // (they stay while the player is still about, unless another family is nearer)
      if (!best && now && now.family === h.family.id && this.gap(now) < FAR && h.world === world) return;
    }
    const key = best ? `${best.id}:${best.family}` : '';
    if (h && best && h.building === best && h.world === world) return;
    if (this.job && this.jobFor === key && this.jobWorld === world) return;
    if (!best) {
      this.clear();
      return;
    }
    if (this.failed === key && this.jobWorld === world) return;
    this.clear();
    this.jobFor = key;
    this.jobWorld = world;
    this.job = this.prepare(best, familyById(best.family)!, world);
  }
  private jobWorld: WalkWorld | null = null;

  /** Map the house, find what there is to do in it and let the family in – a slice per frame. */
  private *prepare(b: Building, family: Family, world: WalkWorld): Generator<void, void> {
    const facts = houseFacts(b, useStore.getState().project.site);
    const mood = happiness(facts, family.wishes);
    yield;
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    const rooms = b.levels.map((_, i) => facts.rooms.filter((r) => r.level === i).map((r) => r.room.polygon.map((p) => toSite(b, p))));
    for (const lvl of rooms) {
      for (const poly of lvl) {
        for (const p of poly) {
          box.x0 = Math.min(box.x0, p.x - GARDEN);
          box.y0 = Math.min(box.y0, p.y - GARDEN);
          box.x1 = Math.max(box.x1, p.x + GARDEN);
          box.y1 = Math.max(box.y1, p.y + GARDEN);
        }
      }
    }
    if (box.x0 === Infinity) {
      this.failed = this.jobFor;
      return;
    }
    // the walk world holds the whole city: only what is near
    const walls = world.walls.filter((w) => Math.max(w.a.x, w.b.x) > box.x0 && Math.min(w.a.x, w.b.x) < box.x1 && Math.max(w.a.y, w.b.y) > box.y0 && Math.min(w.a.y, w.b.y) < box.y1);
    const boxes = world.boxes.filter((q) => q.x + q.hw + q.hd > box.x0 && q.x - q.hw - q.hd < box.x1 && q.y + q.hw + q.hd > box.y0 && q.y - q.hw - q.hd < box.y1);
    const near = (p: Vec2): boolean => p.x > box.x0 && p.x < box.x1 && p.y > box.y0 && p.y < box.y1;
    const stairs = world.stairs.filter(near);
    const wf = world.floors.find((f) => f.levels.length === b.levels.length && Math.abs((f.levels[0]?.rooms[0]?.[0]?.x ?? 1e9) - (rooms[0]?.[0]?.[0]?.x ?? 0)) < 1e-6);
    yield;
    const floors: NavFloorInput[] = b.levels.map((_, i) => {
      const y = levelElevation(b, i);
      const own = rooms[i];
      const decks = wf?.levels[i]?.decks ?? [];
      const inside = (x: number, z: number): boolean => {
        const q = { x, y: z };
        return own.some((poly) => pointInPolygon(q, poly)) || decks.some((poly) => pointInPolygon(q, poly));
      };
      return {
        y,
        walls: walls.filter((w) => y > w.y0 - 0.15 && y < w.y1 - 0.5),
        boxes: [
          ...boxes.filter((q) => y < q.y1 - 0.1 && y + 1.4 > q.y0),
          // the flights of stairs are walked along their middle, never across
          ...stairs.filter((s) => y > s.y0 - 0.5 && y < s.y1 + 0.5).map((s) => ({ x: s.x, y: s.y, hw: s.w / 2, hd: s.d / 2, rotation: s.rotation })),
        ],
        open: i === 0 ? (x, z) => inside(x, z) || !this.host.closed(x, z) : inside,
      };
    });
    const nav = new NavGrid(box, floors);
    for (let i = 0; i < floors.length; i++) yield* nav.filling(i);
    yield* nav.finishing(
      stairs
        .map((s) => ({ from: floors.findIndex((f) => Math.abs(f.y - s.y0) < 0.3), to: floors.findIndex((f) => Math.abs(f.y - s.y1) < 0.3), path: stairPath(s) }))
        .filter((l) => l.from >= 0 && l.to >= 0),
    );
    yield;
    // the part of the house most of its things can be reached in
    const votes = new Map<number, number>();
    for (const r of facts.rooms) {
      const part = nav.partOf(nav.nearest(r.level, toSite(b, r.room.labelPoint), 1.6));
      if (part) votes.set(part, (votes.get(part) ?? 0) + 1 + r.items.length);
    }
    const part = [...votes].sort((p, q) => q[1] - p[1])[0]?.[0] ?? 0;
    if (!part) {
      this.failed = this.jobFor;
      return;
    }
    const home: Home = { building: b, family, facts, mood, nav, part, spots: new Map(), doors: world.doors.filter((d) => near(d.center)), world, rooms: rooms[0] };
    yield* this.findSpots(home);
    this.home = home;
    // on a struggling machine only some of a big family is at home (others at the next visit)
    const all = family.members.filter((m) => !m.me);
    const count = Math.min(all.length, budget.sim < 0.5 ? 3 : budget.sim < 0.8 ? 5 : 8);
    const from = count < all.length ? this.visits++ : 0;
    const welcome = useFamily.getState().welcome === b.id;
    // everybody comes to the door – that is, to the player
    const places = welcome ? this.gathering(home, count) : [];
    for (let i = 0; i < count; i++) {
      this.enter(home, all[(from + i) % all.length], i, places[i] ?? null);
      // (a body a frame)
      this.pause = true;
      yield;
    }
    this.welcoming = welcome;
  }

  private *findSpots(home: Home): Generator<void, void> {
    const { facts, building: b, nav, part, world } = home;
    const seats = new Map<string, SeatInstance[]>();
    for (const s of world.seats) {
      if (!s.itemId) continue;
      const list = seats.get(s.itemId);
      if (list) list.push(s);
      else seats.set(s.itemId, [s]);
    }
    const put = (s: Spot) => {
      const list = home.spots.get(s.doing);
      if (list) list.push(s);
      else home.spots.set(s.doing, [s]);
    };
    const all = [...facts.rooms.flatMap((r) => r.items), ...facts.garden];
    for (const f of all) {
      yield;
      const room = f.room >= 0 ? facts.rooms[f.room] : null;
      const poly = room?.room.polygon.map((p) => toSite(b, p));
      // never through a wall: the place to stand is in the thing's own room (or outdoors)
      const same = (x: number, y: number): boolean => (poly ? pointInPolygon({ x, y }, poly) : !home.rooms.some((r) => pointInPolygon({ x, y }, r)));
      const at = toSite(b, f.p);
      const rot = f.rotation + b.rotation;
      const front = { x: -Math.sin(rot), y: Math.cos(rot) };
      const size = itemSize(f.def, f.item);
      for (const doing of Object.keys(DOINGS) as Doing[]) {
        const info = DOINGS[doing];
        if (!info.uses.some((u) => f.uses.has(u))) continue;
        if (info.seated !== 'stand') {
          const mine = seats.get(f.item.id) ?? [];
          mine.forEach((s, i) => {
            if (info.seated === 'lie' ? s.kind !== 'lie' : s.kind === 'lie') return;
            const cell = nav.nearest(f.level, { x: s.pos.x + s.dir.x * 0.35, y: s.pos.y + s.dir.y * 0.35 }, 1.4, part, same);
            if (cell < 0) return;
            put({ doing, key: `${f.item.id}:${i}`, fact: f, floor: f.level, cell, p: s.pos, facing: Math.atan2(s.dir.x, s.dir.y), pose: s.kind === 'lie' ? 'lie' : 'sit', seatHeight: s.height - s.floorY, seat: s, ...SEATED[doing] ?? { activity: 'none', prop: 'none' } });
          });
          if (mine.length || info.seated !== 'either') continue;
        }
        const ride = f.uses.has('swing') && f.def.ride ? this.rideOf(f.item.id) : null;
        const reach = Math.max(size.w, size.d) / 2 + 0.8;
        let cell = f.uses.has('rug') ? nav.nearest(f.level, at, 1, part, same) : nav.nearest(f.level, { x: at.x + front.x * (size.d / 2 + 0.3), y: at.y + front.y * (size.d / 2 + 0.3) }, 0.7, part, same);
        if (cell < 0) cell = nav.nearest(f.level, at, reach, part, same);
        if (cell < 0) continue;
        const p = nav.at(cell);
        const act = standing(doing, f);
        const spot: Spot = { doing, key: f.item.id, fact: f, floor: f.level, cell, p, facing: f.uses.has('rug') ? rot : Math.atan2(at.x - p.x, at.y - p.y), pose: 'stand', seatHeight: 0, ...act };
        if (ride && doing === 'play') {
          ride.seatNodes.slice(0, 2).forEach((_, index) => put({ ...spot, key: `${f.item.id}:${index}`, pose: 'sit', seatHeight: 0.45, activity: 'swing', prop: 'none', ride: { rt: ride, index } }));
        } else put(spot);
      }
    }
  }

  private rideOf(id: string): RideRuntime | null {
    const o = this.host.holder(id);
    const rt = (o?.userData.ride ?? (o?.userData.body as THREE.Object3D | undefined)?.userData.ride) as RideRuntime | undefined;
    return rt?.seatNodes?.length ? rt : null;
  }

  // ---- people ------------------------------------------------------------------------------------------

  /** Somebody else is there (or on the way there), or the player sits on it. */
  private taken(s: Spot, by?: Person): boolean {
    for (const p of this.people) {
      if (p === by) continue;
      for (const q of [p.spot, p.goal]) if (q && q !== 'about' && (q.key === s.key || (q.floor === s.floor && Math.abs(q.seatHeight - s.seatHeight) < 0.6 && Math.hypot(q.p.x - s.p.x, q.p.y - s.p.y) < 0.45))) return true;
    }
    return !!s.seat && this.host.walk.seat === s.seat;
  }

  /** What this person does next, and where. */
  private decide(p: Person): Spot | null {
    const home = this.home!;
    const w = wants(p.m, this.host.hour());
    const free = (d: Doing): Spot[] => (home.spots.get(d) ?? []).filter((s) => !this.taken(s, p) && s.key !== p.spot?.key);
    const doing = choose(w, (d) => free(d).length > 0, Math.random, p.doing ?? undefined);
    if (!doing) return null;
    const open = free(doing);
    const uses = DOINGS[doing].uses;
    // the best kind of place first (the piano before the desk), then rather one on this floor
    // (and everybody to a bed of their own size)
    const own = (s: Spot): number => (doing === 'sleep' && s.fact.uses.has(p.m.age === 'child' ? 'double-bed' : 'kids-bed') ? 4 : 0);
    const rank = (s: Spot): number => uses.findIndex((u) => s.fact.uses.has(u)) * 3 + own(s) + (s.floor === p.floor ? 0 : 1) + Math.random() * 2;
    return open.map((s) => ({ s, r: rank(s) })).sort((a, b) => a.r - b.r)[0].s;
  }

  /** Places to welcome the player at: in the open part of the room, in sight (somebody finds a place in any case). */
  private gathering(home: Home, n: number): GatherPlace[] {
    const me = this.host.walk;
    const floor = Math.max(0, home.nav.floors.findIndex((f) => Math.abs(f.y - me.feetY) < 1));
    const places = gather(home.nav, floor, home.part, { x: me.pos.x, y: me.pos.y, facing: me.facing }, n, home.doors);
    if (!places.length) {
      const cell = this.freeCell(home, floor, { x: me.pos.x + Math.sin(me.facing) * 1.6, y: me.pos.y + Math.cos(me.facing) * 1.6 }, 1.4);
      if (cell >= 0) places.push({ cell, roomy: false });
    }
    return places;
  }

  private enter(home: Home, m: Member, index: number, place: GatherPlace | null): void {
    const ch = new Character(m.look);
    const p: Person = { m, ch, state: 'do', x: 0, y: 0, h: 0, floor: 0, facing: 0, speed: 0, path: [], leg: 0, spot: null, doing: null, left: 0, k: 0, cell: -1, waited: 0, note: 0, greeted: 0, bubble: null, icon: this.icon('💬'), lag: 0, goal: null, roomy: false, home: null };
    p.icon.visible = false;
    if (place) {
      this.stand(p, home.nav.at(place.cell), place.cell);
      p.state = 'greet';
      p.left = 6.5 + index * 0.6;
      // (raised arms reach a third higher than the head)
      p.roomy = place.roomy && home.building.levels[p.floor].height > heightOf(m) * 1.4;
      p.facing = Math.atan2(this.host.walk.pos.x - p.x, this.host.walk.pos.y - p.y);
    }
    if (p.state !== 'greet') {
      const spot = this.decide(p);
      if (spot) {
        p.spot = spot;
        p.doing = spot.doing;
        p.cell = spot.cell;
        p.floor = spot.floor;
        this.begin(p);
        // (the visit starts in the middle of whatever they do)
        p.left *= 0.3 + Math.random() * 0.7;
      } else {
        const r = home.facts.rooms[index % Math.max(1, home.facts.rooms.length)];
        const cell = r ? this.freeCell(home, r.level, toSite(home.building, r.room.labelPoint), 2) : -1;
        if (cell < 0) {
          ch.dispose();
          return;
        }
        this.stand(p, home.nav.at(cell), cell);
        p.left = 4 + Math.random() * 6;
      }
    }
    this.group.add(ch.root, p.icon);
    this.people.push(p);
    this.place(p, 0);
  }

  private freeCell(home: Home, floor: number, at: Vec2, reach: number): number {
    return home.nav.nearest(floor, at, reach, home.part, (x, y) => !this.people.some((q) => q.floor === floor && Math.hypot(q.x - x, q.y - y) < 0.55));
  }

  private stand(p: Person, at: NavStep, cell: number): void {
    p.x = at.x;
    p.y = at.y;
    p.floor = at.floor;
    p.cell = cell;
    p.h = this.height(at);
    p.ch.setPose('stand');
    p.ch.setActivity('none');
  }

  /** the ground, or the floor inside the house */
  private height(p: { x: number; y: number; floor: number; h?: number }): number {
    if (p.h !== undefined) return p.h;
    const home = this.home;
    if (!home) return 0;
    if (p.floor > 0) return home.nav.floors[p.floor].y;
    for (const r of home.rooms) if (pointInPolygon(p, r)) return home.nav.floors[0].y;
    return home.world.groundAt(p.x, p.y);
  }

  private welcome(home: Home): void {
    useFamily.getState().set({ welcome: null });
    // the one the player looks at speaks (its bubble is not cut off by a door frame)
    const me = this.host.walk;
    const aside = (p: Person) => (p.state === 'greet' ? 0 : 9) - Math.cos(Math.atan2(p.x - me.pos.x, p.y - me.pos.y) - me.facing);
    const first = this.people.slice().sort((p, q) => aside(p) - aside(q))[0];
    if (!first) return;
    this.say(first, home.family.hello, 6);
    this.people.forEach((p, i) => p.state === 'greet' && setTimeout(() => this.people.includes(p) && p.ch.gesture(i % 2 && p.roomy ? 'cheer' : 'wave'), 300 + i * 250));
    audio.play('fanfare', { volume: 0.7 });
    this.host.emit('confetti', first.ch.headWorld(v3).add(v3b.set(0, 0.6, 0)), 46, 1.3);
  }

  /** The person has arrived at the spot: take it. */
  private begin(p: Person): void {
    const s = p.spot!;
    const info = DOINGS[s.doing];
    p.state = 'do';
    p.k = 1;
    p.left = info.time[0] + Math.random() * (info.time[1] - info.time[0]);
    p.floor = s.floor;
    p.h = s.seat ? s.seat.floorY : this.height({ ...s.p, floor: s.floor });
    p.x = s.p.x;
    p.y = s.p.y;
    p.facing = s.facing;
    p.speed = 0;
    p.ch.setPose(s.pose, s.seatHeight || 0.45);
    p.ch.setActivity(s.activity);
    p.ch.setProp(s.prop);
    p.icon.material = this.iconMaterial(info.icon);
    this.watch(p, 1);
  }

  /** The TV of the room goes on for the first who sits down to watch, and off after the last. */
  private watch(p: Person, by: 1 | -1): void {
    const s = p.spot;
    if (!s || (s.doing !== 'tv' && s.doing !== 'work')) return;
    const kind = s.doing === 'tv' ? 'tv' : 'computer';
    const room = this.home?.facts.rooms[s.fact.room];
    const items = room?.items.filter((f) => f.uses.has(kind)) ?? [];
    const near = items.sort((a, b) => Math.hypot(a.p.x - s.fact.p.x, a.p.y - s.fact.p.y) - Math.hypot(b.p.x - s.fact.p.x, b.p.y - s.fact.p.y))[0];
    if (!near || (kind === 'computer' && Math.hypot(near.p.x - s.fact.p.x, near.p.y - s.fact.p.y) > 1.6)) return;
    const n = Math.max(0, (this.screens.get(near.item.id) ?? 0) + by);
    if (n) this.screens.set(near.item.id, n);
    else this.screens.delete(near.item.id);
    if (n === 1 && by === 1) this.host.screen(near.item.id, kind, true);
    if (n === 0) this.host.screen(near.item.id, kind, false);
  }

  private leave(p: Person): void {
    this.watch(p, -1);
    if (p.spot?.ride) this.coasting.add(p.spot.ride.rt);
    p.ch.setActivity('none');
    p.ch.setProp('none');
    p.icon.visible = false;
  }

  /** On to the next thing: decide, find the way (which takes a few frames), then get up and go. */
  private next(p: Person): void {
    if (p.goal) return;
    const spot = this.decide(p);
    // asleep already and still sleepy: stay in bed
    if (p.spot && p.doing === 'sleep' && spot?.doing === 'sleep') {
      p.left = 60;
      return;
    }
    p.goal = spot ?? 'about';
    this.think();
  }

  /** A slice of the search for a way; when it is found, off they go. False when nobody is looking for one. */
  private think(): boolean {
    const home = this.home;
    if (!home) return false;
    if (!this.plan) {
      const p = this.people.find((q) => q.goal);
      if (!p) return false;
      const spot = p.goal === 'about' ? null : p.goal;
      // (nothing to do in this house: stroll about)
      const cell = spot ? spot.cell : home.nav.around(p.floor, p, 3, Math.random, home.part);
      this.plan = { p, way: home.nav.route(p.cell, cell), spot, cell };
    }
    const { p, way, spot, cell } = this.plan;
    const r = way.next();
    if (!r.done) return true;
    this.plan = null;
    p.goal = null;
    if (!r.value && spot) {
      p.left = 6;
      return true;
    }
    p.home = p.spot ? { x: p.x, y: p.y, facing: p.facing } : null;
    this.leave(p);
    p.path = r.value ?? [];
    p.leg = 0;
    p.state = p.home ? 'rise' : 'move';
    p.spot = spot;
    p.doing = spot?.doing ?? null;
    if (cell >= 0) p.cell = cell;
    return true;
  }

  // ---- talking -----------------------------------------------------------------------------------------

  private say(p: Person, text: string, seconds: number): void {
    this.hush(p);
    const sprite = bubbleSprite(text);
    this.group.add(sprite);
    p.bubble = { sprite, left: seconds };
  }

  private hush(p: Person): void {
    if (!p.bubble) return;
    p.bubble.sprite.removeFromParent();
    p.bubble.sprite.material.map?.dispose();
    p.bubble.sprite.material.dispose();
    p.bubble = null;
  }

  private near(p: Person, d: number): boolean {
    const w = this.host.walk;
    return Math.abs(p.h - w.feetY) < 1.2 && Math.hypot(p.x - w.pos.x, p.y - w.pos.y) < d;
  }

  /** E next to somebody: a word with them. */
  choices(busy: boolean): Array<{ id: string; label: string; icon: string; run: () => void }> | null {
    if (busy || !this.home) return null;
    let best: Person | null = null;
    let bd = TALK;
    for (const p of this.people) {
      const w = this.host.walk;
      if (!this.near(p, TALK)) continue;
      const d = Math.hypot(p.x - w.pos.x, p.y - w.pos.y);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    if (!best || best.bubble) return null;
    const p = best;
    return [{ id: `resident:${p.m.id}`, label: `לדבר עם ${p.m.name}`, icon: '💬', run: () => this.talk(p) }];
  }

  private talk(p: Person): void {
    const home = this.home;
    if (!home) return;
    const { states, dream } = home.mood;
    // (rather about what they themselves dream of)
    const mine = states.filter((s) => s.wish.by?.includes(p.m.id));
    const list = mine.length && Math.random() < 0.6 ? mine : states;
    const open = list.filter((s) => !s.done);
    const pool = open.length && Math.random() < 0.7 ? open : list.filter((s) => s.done);
    const pick = pool[Math.floor(Math.random() * pool.length)];
    this.say(p, saying(p.m, p.state === 'do' ? p.doing : null, pick ? { text: pick.wish.text, done: pick.done } : null, dream, Math.random), 5);
    if (p.doing !== 'sleep') {
      p.ch.gesture('wave');
      if (p.ch.getPose() === 'stand' && p.state === 'do') p.facing = Math.atan2(this.host.walk.pos.x - p.x, this.host.walk.pos.y - p.y);
      if (home.mood.hearts >= 4) this.host.emit('heart', p.ch.headWorld(v3).add(v3b.set(0, 0.25, 0)), 5, 0.25);
    }
    audio.play('star', { volume: 0.4, pitch: p.m.age === 'child' ? 1.3 : 0.9 });
  }

  // ---- per frame ---------------------------------------------------------------------------------------

  update(dt: number): void {
    for (const d of this.held) d.held = false;
    this.held.length = 0;
    this.timer -= dt;
    if (this.timer <= 0 || (this.home && this.home.world !== this.host.walk.world)) {
      this.timer = 0.6;
      this.pickHouse();
    }
    const until = performance.now() + SLICE;
    this.pause = false;
    while (this.job && !this.pause) {
      if (this.job.next().done) this.job = null;
      if (performance.now() > until) break;
    }
    while (this.think() && performance.now() < until);
    for (const rt of this.coasting) {
      if (this.people.some((p) => p.state === 'do' && p.spot?.ride?.rt === rt) || !rt.update(dt, 0, [])) this.coasting.delete(rt);
    }
    if (!this.home) return;
    if (this.welcoming) {
      if (this.host.unseen()) return;
      this.welcoming = false;
      this.welcome(this.home);
    }
    for (const p of this.people) this.live(p, dt);
  }

  private live(p: Person, dt: number): void {
    const home = this.home!;
    const w = this.host.walk;
    p.greeted -= dt;
    if (p.bubble && (p.bubble.left -= dt) <= 0) this.hush(p);
    switch (p.state) {
      case 'greet': {
        p.facing = turnTo(p.facing, Math.atan2(w.pos.x - p.x, w.pos.y - p.y), dt * 6);
        if ((p.left -= dt) <= 0) this.next(p);
        break;
      }
      case 'do': {
        // somebody sat down on it, or is on the swing: it is theirs
        if (p.spot?.seat && w.seat === p.spot.seat && !p.goal) {
          this.say(p, 'בבקשה, המקום שלך 🙂', 3);
          this.next(p);
          break;
        }
        if (p.spot?.ride) this.swing(p, dt);
        this.making(p, dt);
        p.left -= dt;
        // bedtime and getting up do not wait
        const sleepy = asleepAt(p.m, this.host.hour());
        if (p.doing === 'sleep' ? !sleepy : sleepy && p.left > 12 && !!home.spots.get('sleep')) p.left = Math.min(p.left, 2 + Math.random() * 10);
        if (p.left <= 0) this.next(p);
        break;
      }
      case 'rise': {
        p.k = Math.max(0, p.k - dt / 0.5);
        const at = p.path[0] ?? home.nav.at(p.cell);
        const s = p.home ?? { x: p.x, y: p.y, facing: p.facing };
        p.x = at.x + (s.x - at.x) * p.k;
        p.y = at.y + (s.y - at.y) * p.k;
        if (p.k < 0.6 && p.ch.getPose() !== 'stand') p.ch.setPose('stand');
        if (p.k <= 0) {
          p.state = 'move';
          p.floor = at.floor;
        }
        break;
      }
      case 'settle': {
        const s = p.spot!;
        p.k = Math.min(1, p.k + dt / 0.5);
        const at = home.nav.at(s.cell);
        p.x = at.x + (s.p.x - at.x) * p.k;
        p.y = at.y + (s.p.y - at.y) * p.k;
        p.facing = turnTo(p.facing, s.facing, dt * 9);
        p.speed = 0;
        if (p.k > 0.45 && p.ch.getPose() !== s.pose) p.ch.setPose(s.pose, s.seatHeight || 0.45);
        if (p.k >= 1) this.begin(p);
        break;
      }
      case 'move':
        this.move(p, dt);
        break;
    }
    // hello!
    if (p.greeted <= 0 && p.state !== 'greet' && p.doing !== 'sleep' && this.near(p, 3.2)) {
      p.greeted = 150;
      if (!this.people.some((q) => q.bubble)) {
        const holiday = useFestive.getState().now?.holiday;
        this.say(p, holiday ? `${holidayInfo(holiday).greeting} ${holidayInfo(holiday).icon}` : HELLOS[Math.floor(Math.random() * HELLOS.length)], 2.2);
        p.ch.gesture('wave');
      }
    }
    this.place(p, dt);
  }

  private move(p: Person, dt: number): void {
    const w = this.host.walk;
    let step = PACE[p.m.age] * dt;
    // somebody in the way: wait a moment, then squeeze past
    const ahead = { x: w.pos.x - p.x, y: w.pos.y - p.y };
    const d = Math.hypot(ahead.x, ahead.y);
    if (!w.occupation && !w.seat && Math.abs(w.feetY - p.h) < 1 && d < 0.8 && (ahead.x * Math.sin(p.facing) + ahead.y * Math.cos(p.facing)) / (d || 1) > 0.5 && p.waited < 2.5) {
      p.waited += dt;
      step = 0;
    } else if (step > 0 && d > 1.2) p.waited = 0;
    p.speed += ((step > 0 ? PACE[p.m.age] : 0) - p.speed) * Math.min(1, dt * 8);
    while (step > 0 && p.leg < p.path.length) {
      const to = p.path[p.leg];
      const dx = to.x - p.x;
      const dy = to.y - p.y;
      const l = Math.hypot(dx, dy);
      const from = p.path[p.leg - 1];
      const climbing = to.h !== undefined && from?.h !== undefined;
      if (l > 1e-4) p.facing = turnTo(p.facing, Math.atan2(dx, dy), dt * 9);
      if (l <= step) {
        step -= l;
        p.x = to.x;
        p.y = to.y;
        p.floor = to.floor;
        if (to.h !== undefined) p.h = to.h;
        p.leg++;
        continue;
      }
      p.x += (dx / l) * step;
      p.y += (dy / l) * step;
      if (climbing) {
        const whole = Math.hypot(to.x - from!.x, to.y - from!.y) || 1;
        p.h = from!.h! + (to.h! - from!.h!) * (1 - (l - step) / whole);
      }
      step = 0;
    }
    if (p.path[p.leg]?.h === undefined || p.path[p.leg - 1]?.h === undefined) {
      const h = this.height({ x: p.x, y: p.y, floor: p.floor });
      p.h += (h - p.h) * Math.min(1, dt * 14);
    }
    for (const door of this.home!.doors) {
      if (Math.abs(door.y - p.h) < 1.5 && Math.hypot(door.center.x - p.x, door.center.y - p.y) < 1.15) {
        door.held = true;
        this.held.push(door);
      }
    }
    if (p.leg >= p.path.length) {
      p.speed = 0;
      if (p.spot) {
        // the place may have been taken on the way
        if (this.host.walk.seat && this.host.walk.seat === p.spot.seat) {
          p.spot = null;
          p.k = 0;
          this.next(p);
          return;
        }
        p.state = 'settle';
        p.k = 0;
      } else {
        p.state = 'do';
        p.k = 0;
        p.left = 3 + Math.random() * 5;
      }
    }
  }

  /** the sounds and steam of what they do, close by */
  private making(p: Person, dt: number): void {
    p.note -= dt;
    if (p.note > 0) return;
    const w = this.host.walk;
    const d = Math.hypot(p.x - w.pos.x, p.y - w.pos.y) + Math.abs(p.h - w.feetY) * 2;
    if (d > 11) {
      p.note = 1;
      return;
    }
    const vol = Math.max(0.05, 1 - d / 11);
    if (p.spot?.activity === 'piano') {
      const m = TUNE[Math.floor(Math.random() * TUNE.length)] - (Math.random() < 0.25 ? 12 : 0);
      sound.piano(m, 0.5 * vol);
      p.ch.strike(m < 67 ? 1 : -1);
      p.note = Math.random() < 0.2 ? 0.9 : Math.random() < 0.5 ? 0.45 : 0.22;
      if (Math.random() < 0.2) this.host.emit('note', p.ch.headWorld(v3).add(v3b.set(0, 0.25, 0)), 1, 0.1);
    } else if (p.doing === 'music') {
      p.ch.strike(-1);
      if (Math.random() < 0.5) this.host.emit('note', p.ch.headWorld(v3).add(v3b.set(0, 0.25, 0)), 1, 0.1);
      p.note = 0.9;
    } else if (p.doing === 'cook') {
      this.host.emit('steam', v3.set(p.x + Math.sin(p.facing) * 0.55, p.h + 1.05, p.y + Math.cos(p.facing) * 0.55), 1, 0.12);
      p.note = 0.25;
    } else p.note = 1;
  }

  private swing(p: Person, dt: number): void {
    const { rt, index } = p.spot!.ride!;
    const w = this.host.walk;
    const node = rt.seatNodes[index];
    node.getWorldPosition(v3);
    // the player wants a go: off we get
    if (w.occupation && Math.hypot(w.pos.x - v3.x, w.pos.y - v3.z) < 2.5) {
      this.next(p);
      return;
    }
    if (this.people.find((q) => q.state === 'do' && q.spot?.ride?.rt === rt) === p) rt.update(dt, 0.45, this.people.filter((q) => q.state === 'do' && q.spot?.ride?.rt === rt).map((q) => q.spot!.ride!.index));
    node.updateWorldMatrix(true, false);
    node.getWorldPosition(v3);
    node.getWorldQuaternion(quat);
    v3b.set(0, 0, 1).applyQuaternion(quat);
    p.x = v3.x;
    p.y = v3.z;
    p.facing = Math.atan2(v3b.x, v3b.z);
    p.ch.lift = v3.y - p.h - 0.45;
    p.ch.root.rotation.x = -Math.asin(Math.max(-1, Math.min(1, v3b.y)));
  }

  /** put the body (and what floats above it) where the person is */
  private place(p: Person, dt: number): void {
    const w = this.host.walk;
    const root = p.ch.root;
    root.position.set(p.x, p.h, p.y);
    root.rotation.order = 'YXZ';
    root.rotation.y = p.facing;
    if (!p.spot?.ride || p.state !== 'do') {
      p.ch.lift = 0;
      root.rotation.x = 0;
    }
    const d = Math.hypot(p.x - w.pos.x, p.y - w.pos.y);
    const storey = Math.abs(p.h - w.feetY) > 2;
    root.visible = d < FAR && !(storey && w.indoors && d > 6);
    if (root.visible) {
      // far away (or on a weak machine) the body moves at half the rate
      p.lag += dt;
      if (d < 12 * budget.sim || p.lag > 0.045) {
        p.ch.update(p.lag, p.state === 'move' ? p.speed : 0);
        p.lag = 0;
      }
    }
    // (nobody walks through them: a soft shoulder, see nerves.ts)
    if (d < 0.5 && !w.busy && !storey && Math.abs(p.h - w.feetY) < 1 && p.ch.getPose() === 'stand') {
      const back = shoulder(p, w.pos, dt);
      if (back) w.nudge(back.x, back.y);
    }
    const head = p.h + (p.ch.getPose() === 'lie' ? p.spot?.seatHeight ?? 0.5 : p.ch.getPose() === 'sit' ? (p.spot?.seatHeight ?? 0.45) + p.ch.stats.height * 0.55 : p.ch.stats.height) + p.ch.lift;
    p.icon.visible = root.visible && p.state === 'do' && !!p.spot && !p.bubble && !storey && d < 9;
    if (p.icon.visible) p.icon.position.set(p.x, head + 0.3, p.y);
    if (p.bubble) {
      p.bubble.sprite.visible = root.visible && !storey;
      p.bubble.sprite.position.set(p.x, head + 0.18 + p.bubble.sprite.scale.y / 2, p.y);
    }
  }

  // ---- sprites -----------------------------------------------------------------------------------------

  private iconMaterial(text: string): THREE.SpriteMaterial {
    let m = this.icons.get(text);
    if (!m) {
      const c = document.createElement('canvas');
      c.width = c.height = 96;
      const g = c.getContext('2d')!;
      g.fillStyle = 'rgba(255,255,255,0.88)';
      g.beginPath();
      g.arc(48, 48, 46, 0, Math.PI * 2);
      g.fill();
      g.font = '54px "Segoe UI Emoji", "Noto Color Emoji", "Apple Color Emoji", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = '#333';
      g.fillText(text, 48, 52);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
      this.icons.set(text, m);
    }
    return m;
  }

  private icon(text: string): THREE.Sprite {
    const s = new THREE.Sprite(this.iconMaterial(text));
    s.scale.set(0.24, 0.24, 1);
    s.renderOrder = 7;
    return s;
  }

  // ---- end ---------------------------------------------------------------------------------------------

  private clear(): void {
    this.job = null;
    this.plan = null;
    this.failed = '';
    for (const p of this.people) {
      this.hush(p);
      this.watch(p, -1);
      p.icon.removeFromParent();
      p.ch.root.removeFromParent();
      p.ch.dispose();
    }
    this.people = [];
    this.home = null;
    this.screens.clear();
    this.coasting.clear();
  }

  /** walk mode ends: nobody is kept */
  stop(): void {
    for (const d of this.held) d.held = false;
    this.held.length = 0;
    this.clear();
    this.jobWorld = null;
    this.timer = 0;
  }

  dispose(): void {
    this.stop();
    for (const m of this.icons.values()) {
      m.map?.dispose();
      m.dispose();
    }
    this.icons.clear();
    this.group.removeFromParent();
  }

  /** (scripted checks) who does what, where */
  debug(): { family: string | null; people: Array<{ id: string; state: string; doing: string | null; x: number; y: number; h: number; floor: number; up: number }>; spots: Record<string, number> } {
    return {
      family: this.home?.family.id ?? null,
      people: this.people.map((p) => ({ id: p.m.id, state: p.state, doing: p.doing, x: p.x, y: p.y, h: p.h, floor: p.floor, up: p.spot?.seatHeight ?? 0 })),
      spots: Object.fromEntries([...(this.home?.spots ?? [])].map(([k, v]) => [k, v.length])),
    };
  }
}

const HELLOS = ['שלום! 👋', 'היי, איזה כיף שבאת!', 'ברוכים הבאים 😊', 'או, אורחים! 👋'];

const SEATED: Partial<Record<Doing, { activity: Activity; prop: Prop }>> = {
  sleep: { activity: 'sleep', prop: 'none' },
  eat: { activity: 'eat', prop: 'spoon' },
  read: { activity: 'read', prop: 'book' },
  work: { activity: 'type', prop: 'none' },
  piano: { activity: 'piano', prop: 'none' },
  coffee: { activity: 'drink', prop: 'cup' },
};

/** the animation of something done on one's feet */
function standing(doing: Doing, f: ItemFact): { activity: Activity; prop: Prop } {
  const id = f.def.id;
  switch (doing) {
    case 'cook':
      return { activity: 'cook', prop: 'spoon' };
    case 'wash':
      return { activity: 'play', prop: 'none' };
    case 'work':
      return { activity: 'type', prop: 'none' };
    case 'piano':
      return { activity: 'piano', prop: 'none' };
    case 'music':
      return /guitar/.test(id) ? { activity: 'guitar', prop: 'guitar' } : /drum/.test(id) ? { activity: 'drums', prop: 'none' } : { activity: 'dance', prop: 'none' };
    case 'play':
      return f.uses.has('ball-game') ? { activity: 'game', prop: 'none' } : f.uses.has('rug') ? { activity: 'dance', prop: 'none' } : { activity: 'play', prop: 'none' };
    case 'sport':
      return /yoga|mat/.test(id) ? { activity: 'yoga', prop: 'none' } : /dumbbell|kettlebell|weight/.test(id) ? { activity: 'lift', prop: 'dumbbells' } : /bag/.test(id) ? { activity: 'punch', prop: 'none' } : { activity: 'stretch', prop: 'none' };
    case 'garden':
      return { activity: 'feed', prop: 'none' };
    case 'pets':
      return { activity: 'pet', prop: 'none' };
    case 'swim':
      return { activity: 'cheer', prop: 'none' };
    default:
      return { activity: 'none', prop: 'none' };
  }
}

/** A speech bubble: a few short Hebrew lines, always turned to the camera. */
function bubbleSprite(text: string): THREE.Sprite {
  const font = '600 34px Rubik, Heebo, Assistant, "Segoe UI", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  const c = document.createElement('canvas');
  const g0 = c.getContext('2d')!;
  g0.font = font;
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const last = lines[lines.length - 1];
    if (last !== undefined && g0.measureText(`${last} ${word}`).width < 400) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const w = Math.ceil(Math.max(...lines.map((l) => g0.measureText(l).width))) + 56;
  const h = lines.length * 44 + 34;
  c.width = w;
  c.height = h + 20;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(255,255,255,0.96)';
  g.strokeStyle = 'rgba(60,50,40,0.25)';
  g.lineWidth = 3;
  g.beginPath();
  g.roundRect(2, 2, w - 4, h - 4, 26);
  g.moveTo(w / 2 - 14, h - 3);
  g.lineTo(w / 2, h + 17);
  g.lineTo(w / 2 + 14, h - 3);
  g.fill();
  g.stroke();
  g.fillRect(w / 2 - 13, h - 8, 26, 7);
  g.font = font;
  g.direction = 'rtl';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#2f2b26';
  lines.forEach((l, i) => g.fillText(l, w / 2, 17 + 22 + i * 44));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  const k = 0.0036;
  s.scale.set(w * k, (h + 20) * k, 1);
  s.renderOrder = 8;
  return s;
}
