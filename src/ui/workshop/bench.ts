/**
 * The workbench: the design that is being worked on, with undo. Every change is made on a copy and checked
 * (`cleanDesign`), and a drag or a slider is one undo step: while a gesture goes on, each change starts again from
 * the design as it was when the gesture began. The garage keeps it by itself, a moment after every change.
 */
import { create } from 'zustand';
import { cleanDesign, type CraftDesign } from '../../craft/design';
import { newCraftId, useGarage } from '../../craft/garage';

export type StepId = 'start' | 'body' | 'wheels' | 'engine' | 'wings' | 'paint' | 'check';
export type ViewId = 'free' | 'side' | 'top' | 'front';

const PAST = 80;
const ADV = 'dhb.workshop';

interface Bench {
  d: CraftDesign | null;
  past: CraftDesign[];
  future: CraftDesign[];
  /** selected part (or station: 'st-3') */
  sel: string | null;
  step: StepId;
  view: ViewId;
  /** more controls */
  adv: boolean;
  /** the gesture that is going on, and the design it began with */
  gesture: string | null;
  base: CraftDesign | null;
  /** something was changed since it was taken from the shelf */
  touched: boolean;
  /** the garage could not keep it */
  unsaved: boolean;
  /** put a design on the bench (`fresh`: a new one, kept in the garage only once it is changed or tried) */
  begin(d: CraftDesign, fresh: boolean): void;
  edit(fn: (d: CraftDesign) => void, gesture?: string): void;
  endGesture(): void;
  undo(): void;
  redo(): void;
  select(id: string | null): void;
  go(step: StepId): void;
  setView(v: ViewId): void;
  setAdv(on: boolean): void;
  /** keep it now */
  save(): boolean;
}

let timer: ReturnType<typeof setTimeout> | undefined;

const loadAdv = (): boolean => {
  try {
    return localStorage.getItem(ADV) === '1';
  } catch {
    return false;
  }
};

export const useBench = create<Bench>((set, get) => {
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => get().save(), 900);
  };
  return {
    d: null,
    past: [],
    future: [],
    sel: null,
    step: 'start',
    view: 'free',
    adv: loadAdv(),
    gesture: null,
    base: null,
    touched: false,
    unsaved: false,
    begin: (d, fresh) => {
      if (get().touched) get().save();
      clearTimeout(timer);
      set({ d: fresh ? { ...d, id: newCraftId() } : d, past: [], future: [], sel: null, gesture: null, base: null, touched: false, unsaved: false });
    },
    edit: (fn, gesture) => {
      const s = get();
      if (!s.d) return;
      const going = !!gesture && s.gesture === gesture && !!s.base;
      const from = going ? s.base! : s.d;
      const copy = cleanDesign(from)!;
      fn(copy);
      const d = cleanDesign(copy)!;
      d.at = Math.max(from.at, s.d.at);
      set({
        d,
        past: going ? s.past : [...s.past, s.d].slice(-PAST),
        future: [],
        gesture: gesture ?? null,
        base: gesture ? from : null,
        touched: true,
      });
      later();
    },
    endGesture: () => set({ gesture: null, base: null }),
    undo: () => {
      const { d, past, future } = get();
      const last = past[past.length - 1];
      if (!d || !last) return;
      set({ d: last, past: past.slice(0, -1), future: [d, ...future], gesture: null, base: null, touched: true });
      later();
    },
    redo: () => {
      const { d, past, future } = get();
      if (!d || !future.length) return;
      set({ d: future[0], past: [...past, d], future: future.slice(1), gesture: null, base: null, touched: true });
      later();
    },
    select: (sel) => set({ sel }),
    go: (step) => set({ step, sel: null, gesture: null, base: null, ...(step === 'paint' || step === 'start' || step === 'check' ? { view: 'free' as const } : {}) }),
    setView: (view) => set({ view }),
    setAdv: (adv) => {
      set({ adv });
      try {
        localStorage.setItem(ADV, adv ? '1' : '0');
      } catch {
        // only for this visit
      }
    },
    save: () => {
      clearTimeout(timer);
      const { d } = get();
      if (!d) return false;
      const name = d.name.trim() || 'הכלי שלי';
      const ok = useGarage.getState().put({ ...d, name });
      set({ unsaved: !ok, touched: !ok });
      return ok;
    },
  };
});
