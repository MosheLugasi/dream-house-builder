import { sound } from '../audio/sound';
import { useLift } from '../store/lift';

/** Walk mode: the floor picker of the lift the character stands in (render3d/Lifts.ts fills it). */
export function LiftPanel() {
  const id = useLift((s) => s.id);
  const title = useLift((s) => s.title);
  const buttons = useLift((s) => s.buttons);
  const at = useLift((s) => s.at);
  const dir = useLift((s) => s.dir);
  const lit = useLift((s) => s.lit);
  const riding = useLift((s) => s.riding);
  if (!id || !buttons.length) return null;
  const shown = buttons[Math.max(0, Math.min(buttons.length - 1, at))];
  return (
    <div className="lift-panel" onPointerDown={() => sound.unlock()}>
      <div className="lift-title">🛗 {title}</div>
      <div className="lift-display" dir="ltr">
        <span className={`arrow ${dir > 0 ? 'on' : ''}`}>▲</span>
        <strong>{shown.level}</strong>
        <span className={`arrow ${dir < 0 ? 'on' : ''}`}>▼</span>
      </div>
      <div className="lift-floors">
        {buttons
          .map((b, k) => ({ ...b, k }))
          .reverse()
          .map((b) => (
            <button
              key={b.k}
              className={`${lit.includes(b.k) ? 'lit' : ''} ${b.k === at && dir === 0 ? 'here' : ''}`}
              title={b.name}
              onClick={() => useLift.getState().request(b.k)}
            >
              <kbd>{b.level}</kbd>
              <span>
                קומה {b.level}
                {b.name && <small>{b.name}</small>}
              </span>
            </button>
          ))}
      </div>
      {!riding && (
        <button className="lift-open" onClick={() => useLift.getState().open()}>
          ◀▶ לפתוח דלת
        </button>
      )}
      <p>{riding ? 'נוסעים…' : 'בחרו קומה (או מקש המספר)'}</p>
    </div>
  );
}
