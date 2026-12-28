import { useEffect, useMemo, useState } from 'react';
import { FURNITURE, getFurniture } from '../catalog';
import { isRoadCar } from '../catalog/items/roadCarIds';
import type { FurnitureDef } from '../catalog/types';
import { vehicleMenu } from '../game/vehicleMenu';
import { useMiniGame } from '../game/minigames/store';
import { useStore } from '../store/store';
import { useVehicles } from '../store/vehicles';
import { useDriveSettings } from '../store/driveSettings';
import { Modal } from './Dialogs';
import { MyVehicles } from './WorkshopHost';
import { requestThumbnail } from './thumbnails';
import './vehicle-picker.css';

/** A catalog thumbnail (rendered once, cached). */
const paints = [
  ['#b51e34', 'אדום'],
  ['#244664', 'כחול'],
  ['#f1f2f3', 'לבן'],
  ['#212227', 'שחור'],
  ['#9ca4af', 'כסף'],
  ['#155848', 'ירוק'],
  ['#ef9a19', 'כתום'],
];

function Thumb({ def, paint }: { def: FurnitureDef; paint?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => requestThumbnail(paint ? def.id + '|paint=' + paint : def.id, setUrl), [def.id, paint]);
  return url ? <img src={url} alt="" draggable={false} /> : <span className="vp-thumb-wait" aria-hidden="true" />;
}

/** Choose a vehicle: in walk mode it appears next to you and you drive; elsewhere you click where to start. */
const choose = (def: FurnitureDef): void => pick(def.id);
function pick(id: string): void {
  const st = useStore.getState();
  const vehicles = useVehicles.getState();
  if (st.mode === 'walk') {
    vehicles.summon(id);
    return;
  }
  // on the neighborhood map (2D or 3D): click a place to start driving from
  if (st.mode !== 'site' && !(st.mode === 'view3d' && st.scope === 'site')) st.setMode('site');
  vehicles.setPlacing(id);
}

/** "🚗 כלי רכב": every vehicle of the catalog, grouped, as big thumbnails (mouse and touch). */
export function VehiclePicker() {
  const chosen = useVehicles((s) => s.paints);
  const open = useVehicles((s) => s.open);
  const placing = useVehicles((s) => s.placing);
  const mode = useStore((s) => s.mode);
  const gameOn = useMiniGame((s) => !!s.active);
  const sections = useMemo(() => vehicleMenu(FURNITURE), []);
  const assist = useDriveSettings((s) => s.assist);

  useEffect(() => {
    if (!open && !placing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      useVehicles.getState().setOpen(false);
      useVehicles.getState().setPlacing(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, placing]);

  // placing only makes sense on the map
  useEffect(() => {
    if (placing && mode !== 'site' && mode !== 'view3d') useVehicles.getState().setPlacing(null);
  }, [mode, placing]);

  const placingDef = placing ? getFurniture(placing) : undefined;
  return (
    <>
      {placingDef && (
        <div className="vp-placing" role="status">
          <span className="vp-placing-icon">📍</span>
          <span>
            <b>{placingDef.name}</b> – לחצו על המפה במקום שממנו יוצאים לנסיעה
          </span>
          <button className="btn" onClick={() => useVehicles.getState().setPlacing(null)}>
            ביטול
          </button>
        </div>
      )}
      {open && (
        <Modal title="🚗 בוחרים כלי רכב" onClose={() => useVehicles.getState().setOpen(false)} className="vp-modal">
          <p className="note">
            {mode === 'walk'
              ? gameOn
                ? 'אפשר לבחור כלי רכב אחרי שהמשחק נגמר.'
                : 'בחרו כלי רכב – הוא יופיע לידכם ואתם כבר יושבים בו! (E – לרדת, H – צופר)'
              : 'בחרו כלי רכב ואז לחצו על המפה במקום שממנו רוצים לצאת לדרך.'}
          </p>
          <div className="vp-assist">
            <span>סגנון נהיגה:</span>
            <div className="segmented" role="group" aria-label="סגנון נהיגה">
              <button
                className={assist === 'easy' ? 'active' : ''}
                aria-pressed={assist === 'easy'}
                onClick={() => useDriveSettings.getState().setAssist('easy')}
                title="יותר אחיזה, הרכב לא מסתחרר ונזקים כמעט לא מאטים אותו"
              >
                🙂 קלה
              </button>
              <button
                className={assist === 'realistic' ? 'active' : ''}
                aria-pressed={assist === 'realistic'}
                onClick={() => useDriveSettings.getState().setAssist('realistic')}
                title="החלקות, סחרור עם בלם יד (רווח) ונזק שמשפיע על הנסיעה"
              >
                🏎️ מציאותית
              </button>
            </div>
          </div>
          <MyVehicles disabled={mode === 'walk' && gameOn} onPick={(id) => pick(id)} />
          {sections.map((s) => (
            <section key={s.id} className="vp-section">
              <h3>
                <span aria-hidden="true">{s.icon}</span> {s.label}
              </h3>
              <div className="vp-grid">
                {s.items.map((def) => (
                  <div key={def.id} className="vp-choice">
                    <button className="vp-tile" onClick={() => choose(def)} disabled={mode === 'walk' && gameOn} title={def.name}>
                      <Thumb def={def} paint={chosen[def.id]} />
                      <span className="vp-name">{def.name}</span>
                    </button>
                    {isRoadCar(def.id) && (
                      <div className="vp-paints" role="group" aria-label={'צבע הרכב ' + def.name}>
                        {paints.map(([color, name]) => (
                          <button
                            key={color}
                            aria-label={name}
                            title={name}
                            aria-pressed={(chosen[def.id] ?? def.colors?.[0].default) === color}
                            onClick={() => useVehicles.getState().setPaint(def.id, color)}
                            style={{ backgroundColor: color }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </Modal>
      )}
    </>
  );
}

/** The button that opens the picker. */
export function VehiclesButton({ className = 'chip', compact = false }: { className?: string; compact?: boolean }) {
  return (
    <button className={className} onClick={() => useVehicles.getState().setOpen(true)} title="כלי רכב (B)">
      🚗{compact ? '' : ' כלי רכב'}
    </button>
  );
}
