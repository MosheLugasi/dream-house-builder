import { lazy, Suspense } from 'react';
import { getGraph, roomAt, styleOfRoom } from '../model/graph';
import { useFurnish } from '../store/furnish';
import { currentLevel, useStore } from '../store/store';
import './home.css';

const FurnishPanel = lazy(() => import('./FurnishPanel'));
const FamilyDock = lazy(() => import('./FamilyDock'));

/**
 * What the home itself offers, on the plan and in the 3D view: the magic wand for the selected room
 * and the family that lives here. (The heavier parts load when they are first used.)
 */
export function HomeDock() {
  const furnishing = useFurnish((s) => !!s.session);
  const busy = useFurnish((s) => s.busy);
  const room = useStore((s) => {
    if (s.selection?.kind !== 'room') return null;
    const lvl = currentLevel(s.project, s.levelIndex);
    const g = getGraph(lvl.walls);
    const r = roomAt(g, s.selection.point);
    return r ? (styleOfRoom(g, r, lvl.roomStyles)?.name ?? 'החדר') : null;
  });
  return (
    <>
      {!furnishing && (
        <Suspense fallback={null}>
          <FamilyDock />
        </Suspense>
      )}
      {furnishing ? (
        <Suspense fallback={null}>
          <FurnishPanel />
        </Suspense>
      ) : (
        room !== null && (
          <button className="furnish-pill" disabled={busy} onClick={() => void useFurnish.getState().open()}>
            ✨ לרהט לי את {room.startsWith('ה') ? room : `״${room}״`}
          </button>
        )
      )}
    </>
  );
}
