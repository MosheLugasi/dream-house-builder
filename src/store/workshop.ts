import { create } from 'zustand';

/** The vehicle workshop (`ui/workshop/`, loaded on first use): whether it is open, and on which design. */
interface WorkshopState {
  open: boolean;
  /** design to open (null = the starting page) */
  target: string | null;
  /** the design that was taken for a drive last: "back to the workshop" opens it */
  last: string | null;
  show(id?: string | null): void;
  close(): void;
  tried(id: string): void;
}

export const useWorkshop = create<WorkshopState>((set) => ({
  open: false,
  target: null,
  last: null,
  show: (id = null) => set({ open: true, target: id }),
  close: () => set({ open: false }),
  tried: (id) => set({ last: id, open: false }),
}));
