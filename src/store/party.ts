/** The neighbours' party on a tour (render3d/holidays/Party.ts): play state, nothing of it is kept. */
import { create } from 'zustand';

export type PartyPhase = 'off' | 'starting' | 'on' | 'over';

export const useParty = create<{ phase: PartyPhase; /** the cake has been cut */ cake: boolean }>(() => ({ phase: 'off', cake: false }));
