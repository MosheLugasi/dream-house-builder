import { lazy, Suspense, useEffect, useState } from 'react';
import { getGraph, roomAt, styleOfRoom } from '../model/graph';
import { useFurnish } from '../store/furnish';
import { currentLevel, useStore } from '../store/store';
import { tracePicture } from './tracePicture';
import './home.css';

const FurnishPanel = lazy(() => import('./FurnishPanel'));
const FamilyDock = lazy(() => import('./FamilyDock'));
const TracePanel = lazy(() => import('./TracePanel'));

/** A picture dropped on the plan or pasted (Ctrl+V) is traced. True once there is one in this browser. */
function useTracing(): boolean {
  const [used, setUsed] = useState(() => {
    try {
      return localStorage.getItem('dhb.trace') === '1';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const take = (e: Event, files: FileList | undefined) => {
      const f = [...(files ?? [])].find((x) => x.type.startsWith('image/') || x.type === 'application/pdf');
      if (!f) return;
      e.preventDefault();
      void tracePicture(f);
    };
    const paste = (e: ClipboardEvent) => take(e, e.clipboardData?.files);
    const drop = (e: DragEvent) => take(e, e.dataTransfer?.files);
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    const on = () => setUsed(true);
    window.addEventListener('paste', paste);
    window.addEventListener('drop', drop);
    window.addEventListener('dragover', over);
    window.addEventListener('dhb-trace', on);
    return () => {
      window.removeEventListener('paste', paste);
      window.removeEventListener('drop', drop);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dhb-trace', on);
    };
  }, []);
  return used;
}

/**
 * What the home itself offers, on the plan and in the 3D view: the magic wand for the selected room
 * and the family that lives here. (The heavier parts load when they are first used.)
 */
export function HomeDock() {
  const furnishing = useFurnish((s) => !!s.session);
  const busy = useFurnish((s) => s.busy);
  const tracing = useTracing();
  const plan = useStore((s) => s.mode === 'plan');
  const room = useStore((s) => {
    if (s.selection?.kind !== 'room') return null;
    const lvl = currentLevel(s.project, s.levelIndex);
    const g = getGraph(lvl.walls);
    const r = roomAt(g, s.selection.point);
    return r ? (styleOfRoom(g, r, lvl.roomStyles)?.name ?? 'החדר') : null;
  });
  return (
    <>
      {tracing && plan && !furnishing && (
        <Suspense fallback={null}>
          <TracePanel />
        </Suspense>
      )}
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
