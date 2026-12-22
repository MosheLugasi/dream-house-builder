import { create } from 'zustand';

/** What the family's chip, panel and walk-mode runtime tell each other. Session state only. */
interface FamilyState {
  /** the panel is open */
  open: boolean;
  /** building whose new family still has to say hello (the next visit) */
  welcome: string | null;
  /** wishes and dream homes already celebrated: `building:family:wish` */
  celebrated: Set<string>;
  set(patch: Partial<Pick<FamilyState, 'open' | 'welcome'>>): void;
}

export const useFamily = create<FamilyState>((set) => ({
  open: false,
  welcome: null,
  celebrated: new Set(),
  set: (patch) => set(patch),
}));
