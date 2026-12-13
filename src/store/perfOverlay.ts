import { create } from 'zustand';

/**
 * Is the performance overlay ("📊 ביצועים", F8) open? A device preference (localStorage `dhb.perf`):
 * opened once on the kids' computer, it stays open after a reload until it is closed.
 */
const KEY = 'dhb.perf';

function stored(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

interface PerfOverlayState {
  open: boolean;
  setOpen(open: boolean): void;
  toggle(): void;
}

export const usePerfOverlay = create<PerfOverlayState>((set, get) => ({
  open: stored(),
  setOpen(open) {
    try {
      localStorage.setItem(KEY, open ? '1' : '0');
    } catch {
      /* storage unavailable: open for this session only */
    }
    set({ open });
  },
  toggle() {
    get().setOpen(!get().open);
  },
}));
