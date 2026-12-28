import { lazy, Suspense } from 'react';
import { loadPart } from '../assets/loadPart';
import { useGarage } from '../craft/garage';
import { craftReady } from '../craft/ready';
import { useMiniGame } from '../game/minigames/store';
import { useVehicles } from '../store/vehicles';
import { useWorkshop } from '../store/workshop';
import { Optional } from './Optional';
import { CraftThumb } from './workshop/Thumb';

const Workshop = lazy(() => loadPart(() => import('./workshop/Workshop')));

/** The vehicle workshop over everything else (loaded when it is first opened). */
export function WorkshopHost() {
  const open = useWorkshop((s) => s.open);
  if (!open) return null;
  return (
    <Optional onFail={() => useWorkshop.getState().close()}>
      <Suspense
        fallback={
          <div className="modal-backdrop">
            <div className="viewport-preparing" role="status">
              <span className="spinner" aria-hidden="true" />
              פותחים את הסדנה…
            </div>
          </div>
        }
      >
        <Workshop />
      </Suspense>
    </Optional>
  );
}

/** "🛠️ סדנה": after a test drive it goes back to the vehicle that was driven. */
export function WorkshopButton() {
  const last = useWorkshop((s) => s.last);
  const gameOn = useMiniGame((s) => !!s.active);
  if (gameOn) return null;
  return (
    <button className="chip" onClick={() => useWorkshop.getState().show(last)} title="סדנת כלי הרכב: בונים כלי משלכם">
      🛠️ {last ? 'חזרה לסדנה' : 'בונים כלי'}
    </button>
  );
}

/** The player's own vehicles at the top of the picker, and the way to build one more. */
export function MyVehicles({ disabled, onPick }: { disabled: boolean; onPick: (id: string) => void }) {
  const mine = useGarage((s) => s.designs);
  const pick = (id: string) => {
    craftReady().then(
      () => onPick(id),
      () => {},
    );
  };
  const build = (id: string | null) => {
    useVehicles.getState().setOpen(false);
    useWorkshop.getState().show(id);
  };
  return (
    <section className="vp-section">
      <h3>
        <span aria-hidden="true">🛠️</span> הכלים שבניתי
      </h3>
      <div className="vp-grid">
        <div className="vp-choice">
          <button className="vp-tile vp-new" onClick={() => build(null)} disabled={disabled}>
            <span className="vp-plus" aria-hidden="true">
              ＋
            </span>
            <span className="vp-name">בונים כלי חדש</span>
          </button>
        </div>
        {mine.map((d) => (
          <div key={d.id} className="vp-choice">
            <button className="vp-tile" onClick={() => pick(d.id)} disabled={disabled} title={d.name}>
              <CraftThumb id={d.id} rev={d.at} />
              <span className="vp-name">{d.name}</span>
            </button>
            <button className="vp-edit" onClick={() => build(d.id)} disabled={disabled} aria-label={`לסדנה: ${d.name}`}>
              ✏️ לסדנה
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
