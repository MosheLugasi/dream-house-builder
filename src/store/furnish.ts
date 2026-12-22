/**
 * "✨ לרהט לי את החדר": the open furnishing session. Every change of style, purpose or shuffle is laid
 * out afresh from the room as it was when the session opened, and all of it together is one undo step.
 * The engine (model/furnish) is loaded when the panel first opens.
 */
import { create } from 'zustand';
import { loadPart } from '../assets/loadPart';
import { audio } from '../audio';
import { report, useProgress } from '../game/progress';
import { getGraph, roomAt, styleOfRoom } from '../model/graph';
import type { RoomKind } from '../model/home/roomKind';
import { newId, type Building, type Project, type Vec2 } from '../model/types';
import { currentBuilding, useStore } from './store';

type Engine = typeof import('../model/furnish');
let engine: Engine | null = null;
const loadEngine = async (): Promise<Engine> => (engine ??= await loadPart(() => import('../model/furnish')));

const STYLE_KEY = 'dhb.furnishStyle';
const lastStyle = (): string => {
  try {
    return localStorage.getItem(STYLE_KEY) ?? 'scandi';
  } catch {
    return 'scandi';
  }
};

export interface FurnishSession {
  buildingId: string;
  level: number;
  point: Vec2;
  /** the project as it was: every arrangement starts from here */
  base: Project;
  /** furniture of the room's own was there when the session opened */
  had: number;
  kinds: RoomKind[];
  style: string;
  seed: number;
  keep: boolean;
  /** also lay the floor and paint the walls in the style */
  finishes: boolean;
  count: number;
  missing: string[];
  /** the whole house was furnished in this session */
  house: boolean;
}

interface FurnishState {
  session: FurnishSession | null;
  busy: boolean;
  /** open for a room (default: the selected one, else the emptiest) and lay it out at once */
  open(point?: Vec2): Promise<void>;
  change(patch: Partial<Pick<FurnishSession, 'kinds' | 'style' | 'keep' | 'finishes'>>): void;
  shuffle(): void;
  clear(): void;
  /** every room of the building in this style */
  wholeHouse(): Promise<void>;
  /** on to the next room of the house (this one stays as it is) */
  next(): void;
  done(): void;
  cancel(): void;
}

/** the project this module wrote last: any other change means the player moved on */
let written: Project | null = null;
let writing = false;

function write(fn: (d: Project) => void): void {
  writing = true;
  try {
    useStore.getState().update(fn, { transient: true });
  } finally {
    writing = false;
  }
  written = useStore.getState().project;
}

/** the floor being edited */
const place = (): string => {
  const { project, levelIndex } = useStore.getState();
  return `${project.id}/${currentBuilding(project).id}/${levelIndex}`;
};

const buildingOf = (p: Project, id: string): Building | undefined => p.buildings.find((b) => b.id === id);

export const useFurnish = create<FurnishState>((set, get) => {
  /** Lay out the session's room and show it. */
  const apply = (s: FurnishSession): FurnishSession => {
    const E = engine!;
    const b = buildingOf(s.base, s.buildingId);
    const lvl = b?.levels[s.level];
    const room = lvl && roomAt(getGraph(lvl.walls), s.point);
    if (!b || !lvl || !room) return s;
    const res = E.furnishRoom(b.levels, s.level, room, { kinds: s.kinds, style: s.style, seed: s.seed, keep: s.keep });
    if (!res) return { ...s, count: 0, missing: ['החדר קטן מדי'] };
    const removed = new Set(res.removed);
    const style = styleOfRoom(getGraph(lvl.walls), room, lvl.roomStyles);
    write((d) => {
      const to = buildingOf(d, s.buildingId)!.levels[s.level];
      to.furniture = [...lvl.furniture.filter((f) => !removed.has(f.id)), ...res.items];
      to.roomStyles = lvl.roomStyles.map((r) => ({ ...r }));
      let rs = style && to.roomStyles.find((r) => r.id === style.id);
      if (!rs) {
        rs = { id: newId('rs'), point: { ...room.labelPoint } };
        to.roomStyles.push(rs);
      }
      if (!rs.name) rs.name = E.nameFor(s.kinds, E.roomDoors(lvl, room).entrance);
      if (s.finishes) {
        rs.floor = res.floor;
        rs.wall = res.wall;
      }
    });
    return { ...s, count: res.items.length, missing: res.missing };
  };

  const begin = (point: Vec2): void => {
    const st = useStore.getState();
    const E = engine!;
    const b = currentBuilding(st.project);
    const li = Math.min(st.levelIndex, b.levels.length - 1);
    const lvl = b.levels[li];
    const room = roomAt(getGraph(lvl.walls), point);
    if (!room) return;
    const mine = E.itemsInRoom(lvl, room).filter((f) => !E.isFixtureId(f.catalogId));
    const style = styleOfRoom(getGraph(lvl.walls), room, lvl.roomStyles);
    st.checkpoint();
    st.select({ kind: 'room', point: { ...room.labelPoint } });
    const base = useStore.getState().project;
    written = base;
    const s: FurnishSession = {
      buildingId: b.id,
      level: li,
      point: { ...room.labelPoint },
      base,
      had: mine.length,
      kinds: E.guessKinds(lvl, room),
      style: lastStyle(),
      seed: Math.floor(Math.random() * 1e6),
      // a room somebody has already worked on is completed, not replaced
      keep: mine.length > 0,
      // (and its floor and walls are left alone when they were chosen)
      finishes: !style?.floor && !style?.wall,
      count: 0,
      missing: [],
      house: false,
    };
    set({ session: apply(s) });
    audio.play('place');
  };

  /** the rooms of the current level, the emptiest and largest first */
  const roomsToDo = (): Vec2[] => {
    const st = useStore.getState();
    const lvl = currentBuilding(st.project).levels[Math.min(st.levelIndex, currentBuilding(st.project).levels.length - 1)];
    return getGraph(lvl.walls)
      .rooms.filter((r) => r.area >= 1.5)
      .map((r) => ({ r, n: engine!.itemsInRoom(lvl, r).length }))
      .sort((a, b) => (a.n > 2 ? 1 : 0) - (b.n > 2 ? 1 : 0) || b.r.area - a.r.area)
      .map((x) => x.r.labelPoint);
  };

  return {
    session: null,
    busy: false,
    open: async (point) => {
      if (get().busy) return;
      set({ busy: true });
      const at0 = place();
      try {
        await loadEngine();
      } catch {
        useProgress.getState().setFlash('📶 אין כרגע חיבור טוב לרשת. נסו שוב בעוד רגע');
        return;
      } finally {
        set({ busy: false });
      }
      const st = useStore.getState();
      // (on a slow line the player may have gone for a walk meanwhile, or to another house)
      if (st.scope !== 'building' || (st.mode !== 'plan' && st.mode !== 'view3d') || at0 !== place()) return;
      if (get().session) get().done();
      if (st.tool.type !== 'select') st.setTool({ type: 'select' });
      const at = point ?? (st.selection?.kind === 'room' ? st.selection.point : roomsToDo()[0]);
      if (at) begin(at);
      else useProgress.getState().setFlash('קודם בונים חדר – ואז אפשר לרהט אותו');
    },
    change: (patch) => {
      const s = get().session;
      if (!s) return;
      if (patch.style) {
        try {
          localStorage.setItem(STYLE_KEY, patch.style);
        } catch {
          /* only a convenience */
        }
      }
      set({ session: apply({ ...s, ...patch, house: false }) });
      audio.play('click');
    },
    shuffle: () => {
      const s = get().session;
      if (!s) return;
      set({ session: apply({ ...s, seed: s.seed + 1, house: false }) });
      audio.play('whoosh', { volume: 0.5 });
    },
    clear: () => {
      const s = get().session;
      const lvl = s && buildingOf(s.base, s.buildingId)?.levels[s.level];
      const room = lvl && roomAt(getGraph(lvl.walls), s.point);
      if (!s || !lvl || !room) return;
      const gone = new Set(engine!.itemsInRoom(lvl, room).filter((f) => !engine!.isFixtureId(f.catalogId)).map((f) => f.id));
      write((d) => {
        const to = buildingOf(d, s.buildingId)!.levels[s.level];
        to.furniture = lvl.furniture.filter((f) => !gone.has(f.id));
      });
      set({ session: { ...s, count: 0, missing: [] } });
      audio.play('delete', { volume: 0.7 });
    },
    wholeHouse: async () => {
      const s = get().session;
      if (!s || get().busy) return;
      set({ busy: true });
      const E = engine!;
      const b = buildingOf(s.base, s.buildingId);
      let n = 0;
      let first: Building | null = b ?? null;
      // (room by room with a breath between them: a big house must not freeze the page)
      const levels = b ? b.levels.map((l) => ({ ...l, furniture: l.furniture.slice(), roomStyles: l.roomStyles.map((r) => ({ ...r })) })) : [];
      for (let li = 0; li < levels.length && first; li++) {
        const lvl = levels[li];
        for (const room of getGraph(lvl.walls).rooms) {
          if (room.area < 1.5) continue;
          const mine = E.itemsInRoom(lvl, room).filter((f) => !E.isFixtureId(f.catalogId));
          const kinds = E.guessKinds(lvl, room);
          const res = E.furnishRoom(levels, li, room, { kinds, style: s.style, seed: s.seed + li * 31 + room.index, keep: mine.length > 0 });
          if (res) {
            const style = styleOfRoom(getGraph(lvl.walls), room, lvl.roomStyles);
            const rs = style ?? { id: newId('rs'), point: { ...room.labelPoint } };
            if (!style) lvl.roomStyles.push(rs);
            const plain = !rs.floor && !rs.wall;
            if (!rs.name) rs.name = E.nameFor(kinds, E.roomDoors(lvl, room).entrance);
            if (plain) Object.assign(rs, { floor: res.floor, wall: res.wall });
            lvl.furniture.push(...res.items);
            n += res.items.length;
          }
          await new Promise((r) => setTimeout(r, 0));
          // the player closed the panel or changed something meanwhile
          if (get().session !== s || useStore.getState().project !== written) {
            first = null;
            break;
          }
        }
      }
      set({ busy: false });
      if (!first) return;
      write((d) => {
        const to = buildingOf(d, s.buildingId)!;
        to.levels.forEach((l, i) => {
          l.furniture = levels[i].furniture;
          l.roomStyles = levels[i].roomStyles;
        });
      });
      set({ session: { ...s, count: n, missing: [], house: true } });
      audio.play('success');
    },
    next: () => {
      const s = get().session;
      if (!s) return;
      get().done();
      const rest = roomsToDo().filter((p) => p.x !== s.point.x || p.y !== s.point.y);
      if (rest[0]) begin(rest[0]);
    },
    done: () => {
      const s = get().session;
      if (!s) return;
      set({ session: null });
      if (s.count > 0) {
        report('room-furnished', s.house ? 3 : 1);
        report('furniture-placed', Math.min(10, s.count));
      }
      dropIdleStep(s);
    },
    cancel: () => {
      const s = get().session;
      if (!s) return;
      set({ session: null });
      const st = useStore.getState();
      // (a new object: what the autosave may have written meanwhile has to be replaced)
      if (st.project !== s.base) useStore.setState({ project: { ...s.base, updatedAt: Date.now() } });
      dropIdleStep(s);
    },
  };
});

/** Nothing changed after all: no empty undo step. */
function dropIdleStep(s: FurnishSession): void {
  const st = useStore.getState();
  const same = st.project === s.base || st.project.buildings === s.base.buildings;
  if (same && st.past[st.past.length - 1] === s.base) useStore.setState({ past: st.past.slice(0, -1) });
}

// the player went on by themselves (moved a chair, undid, changed the floor or the screen): what is laid out stays
useStore.subscribe((s, p) => {
  const ses = useFurnish.getState().session;
  if (!ses) return;
  if (s.project !== p.project) {
    if (!writing) useFurnish.setState({ session: null });
    return;
  }
  if (s.mode !== p.mode && s.mode !== 'plan' && s.mode !== 'view3d') useFurnish.getState().done();
  else if (s.levelIndex !== p.levelIndex || s.buildingIndex !== p.buildingIndex || s.scope !== p.scope) useFurnish.getState().done();
});
