import { create } from 'zustand';

/** What the family's chip, panel and walk-mode runtime tell each other. Session state only. */
interface FamilyState {
  /** the panel is open */
  open: boolean;
  /** a wish is being fulfilled right now, by something for indoors / outdoors (the panel stepped aside and comes back afterwards) */
  granting: 'in' | 'out' | 'other' | null;
  /** the player's own family that is being made or changed (its dialog is open) */
  editing: string | null;
  /** building whose new family still has to say hello (the next visit) */
  welcome: string | null;
  /** wishes and dream homes already celebrated: `building:family:wish` */
  celebrated: Set<string>;
  set(patch: Partial<Pick<FamilyState, 'open' | 'granting' | 'editing' | 'welcome'>>): void;
}

export const useFamily = create<FamilyState>((set) => ({
  open: false,
  granting: null,
  editing: null,
  welcome: null,
  celebrated: new Set(),
  set: (patch) => set(patch),
}));
