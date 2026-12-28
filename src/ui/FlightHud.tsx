import { useFlight } from '../store/flight';
import { Gauge, gaugeScale } from './Gauge';

/**
 * The cockpit read-outs while an aircraft is flown (walk mode): the airspeed dial, an attitude indicator
 * and the altimeter (the round dials of the driving dashboard, ui/Gauge.tsx), climb, heading, the power
 * level (clickable, keys 1–5 / 0) and warnings (stall, damage, auto-landing). Fed ten times a second by
 * render3d/flight/FlightSystem.ts through `store/flight.ts`.
 */

/** the altimeter's range, m (the thin air of physics/flight.ts#airPower stops the climb below it) */
const ALT_MAX = 1000;

const COMPASS = ['צ', 'צ-מז', 'מז', 'ד-מז', 'ד', 'ד-מע', 'מע', 'צ-מע'];

function Attitude({ pitch, bank }: { pitch: number; bank: number }) {
  // the horizon moves down when the nose goes up (12 px per 10°) and turns against the bank
  const dy = Math.max(-40, Math.min(40, (pitch * 180) / Math.PI) * 1.2);
  const deg = (-bank * 180) / Math.PI;
  return (
    <svg className="fh-attitude" viewBox="-50 -50 100 100" aria-hidden="true">
      <defs>
        <clipPath id="fh-clip">
          <circle r="46" />
        </clipPath>
      </defs>
      <g clipPath="url(#fh-clip)">
        <g transform={`rotate(${deg.toFixed(1)}) translate(0 ${dy.toFixed(1)})`}>
          <rect x="-120" y="-120" width="240" height="120" fill="#4f9be0" />
          <rect x="-120" y="0" width="240" height="120" fill="#a8743f" />
          <line x1="-120" y1="0" x2="120" y2="0" stroke="#fff" strokeWidth="1.5" />
          {[-20, -10, 10, 20].map((p) => (
            <line key={p} x1={-(Math.abs(p) === 10 ? 10 : 16)} x2={Math.abs(p) === 10 ? 10 : 16} y1={-p * 1.2} y2={-p * 1.2} stroke="#fff" strokeWidth="1" opacity="0.8" />
          ))}
        </g>
      </g>
      <circle r="46" fill="none" stroke="#1d232b" strokeWidth="4" />
      <path d="M -26 0 H -9 L 0 7 L 9 0 H 26" fill="none" stroke="#ffd21a" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle r="2.5" fill="#ffd21a" />
    </svg>
  );
}

export function FlightHud() {
  const f = useFlight();
  if (!f.active) return null;
  const heli = f.kind === 'helicopter';
  // (one of the player's own designs that is driven, over land and water: no wings, no power levels)
  const ride = f.kind === 'ride';
  const headingDeg = ((((f.heading * 180) / Math.PI) % 360) + 360) % 360;
  const compass = COMPASS[Math.round(headingDeg / 45) % 8];
  const climb = Math.abs(f.climb) < 0.3 ? '—' : `${f.climb > 0 ? '▲' : '▼'} ${Math.abs(f.climb).toFixed(1)}`;
  return (
    <div className="flight-hud" dir="rtl">
      <div className="fh-dials" dir="ltr">
        <Gauge className="fh-speed" value={f.speed} max={gaugeScale(f.top * 1.1)} unit="קמ״ש" size={92} title={ride ? 'מהירות' : 'מהירות אוויר'} />
        <Attitude pitch={f.pitch} bank={f.bank} />
        {!ride && <Gauge
          className="fh-alt"
          value={Math.min(f.height, ALT_MAX)}
          max={ALT_MAX}
          step={200}
          labelDiv={100}
          caption="×100"
          readout={String(Math.round(f.height))}
          unit="מ׳ גובה"
          size={92}
          title="גובה מעל הקרקע"
        />}
      </div>
      <div className="fh-numbers">
        {!ride && <div>
          <strong className="fh-small">{climb}</strong>
          <span>מ׳/שנ׳</span>
        </div>}
        <div>
          <strong className="fh-small">
            <span className="fh-arrow" style={{ transform: `rotate(${headingDeg.toFixed(0)}deg)` }}>
              ⬆
            </span>{' '}
            {compass}
          </strong>
          <span>כיוון</span>
        </div>
      </div>
      {!ride && <div className="fh-power">
        <span className="fh-label">{heli ? 'עוצמה' : 'מנוע'}</span>
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            className={`${f.power === n ? 'on' : ''} ${heli && n === 3 ? 'hover' : ''}`}
            title={heli && n === 3 ? 'ריחוף' : n === 0 ? 'סרק' : `עוצמה ${n}`}
            onClick={() => useFlight.getState().setPower(n)}
          >
            {n}
          </button>
        ))}
      </div>}
      <div className="fh-status">
        {f.autoLand && <span className="fh-warn">{ride ? '🛑 עוצרים…' : '🛬 נחיתה אוטומטית…'}</span>}
        {f.afloat && <span>🌊 על המים</span>}
        {!f.autoLand && f.stall > 0.6 && !f.onGround && <span className="fh-warn">⚠️ איטי מדי! ↑ אף למטה ועוד מנוע</span>}
        {f.damage > 0.05 && <span className="fh-damage">🔧 נזק {Math.round(f.damage * 100)}%</span>}
        {f.gear < 0.5 && !heli && <span>⚙️ גלגלים למעלה</span>}
      </div>
    </div>
  );
}
