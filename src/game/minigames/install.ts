import { useStore } from '../../store/store';
import { makeWay } from '../../store/streetActions';
import { useProgress } from '../progress';
import { miniGameMeta, type MiniGameId } from './meta';
import { buildingsOnPlot, hasVenue, installVenue } from './plots';
import { miniGame } from './registry';
import { bindObstacleSiteProps } from './skatepark/surfaces';

// ramps, boxes and rails of the site become standable walk surfaces (see skatepark/surfaces.ts)
bindObstacleSiteProps(() => useStore.getState().project.site.props);

/**
 * Build the venue of a game into the current project (one undo step). Returns false if it has none.
 * Trees and loose things of the player that stand on its new streets make way; a building that stands on
 * the plot itself stays, and the player is told.
 */
export function installMiniGameVenue(id: MiniGameId): boolean {
  const def = miniGame(id);
  if (!def.venue) return false;
  const venue = def.venue;
  const before = useStore.getState().project;
  const old = new Set(before.site.roads.map((c) => c.join(',')));
  const mine = buildingsOnPlot(before, venue.plot);
  useStore.getState().update((d) => installVenue(d, id, venue.plot, venue.build));
  makeWay({ cells: new Set(useStore.getState().project.site.roads.map((c) => c.join(',')).filter((c) => !old.has(c))) });
  if (mine.length) useProgress.getState().setFlash(`🏠 המתחם של "${miniGameMeta(id).name}" נבנה במקום שכבר עומד בו ${mine.map((b) => `"${b.name}"`).join(', ')}. במצב "שכונה" אפשר להזיז את הבית, או לבטל עם Ctrl+Z`);
  return true;
}

/** Does the game still need its venue built in the current project? */
export function needsVenue(id: MiniGameId): boolean {
  const def = miniGame(id);
  return !!def.venue && !hasVenue(useStore.getState().project, id);
}
