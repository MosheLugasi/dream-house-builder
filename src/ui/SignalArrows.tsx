import { useDrivingGame } from '../game/minigames/driving/store';
import { LEFT, RIGHT, type Signal } from '../physics/turnSignal';
import type { Engine } from '../render3d/Engine';
import './signal-arrows.css';

/**
 * The turn signals on the dashboard: two arrows that are the lamps and the lever in one (a click or a finger; the
 * keys are "," and "."). In the driving contest the arrow that should be pressed now glows until it is.
 */
export function SignalArrows({ engine, on, lit }: { engine: Engine | null; on: Signal; lit: boolean }) {
  const want = useDrivingGame((s) => (s.stage === 'drive' ? (s.live?.signal ?? 0) : 0));
  const arrow = (side: typeof LEFT | typeof RIGHT) => (
    <button
      className={`${on & side ? (lit ? 'on lit' : 'on') : ''} ${want === side ? 'want' : ''}`}
      aria-label={side === LEFT ? 'איתות שמאלה' : 'איתות ימינה'}
      aria-pressed={(on & side) !== 0}
      title={side === LEFT ? 'איתות שמאלה (מקש ת או פסיק)' : 'איתות ימינה (מקש ץ או נקודה)'}
      onPointerDown={(e) => {
        // (at once, and the keys stay with the car)
        e.preventDefault();
        engine?.walk.indicate(side);
      }}
      onClick={(e) => {
        // a click without a pointer: the keyboard or a screen reader
        if (e.detail === 0) engine?.walk.indicate(side);
        e.currentTarget.blur();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={side === LEFT ? 'M12 3 2 12l10 9v-5h10V8H12z' : 'M12 3l10 9-10 9v-5H2V8h10z'} />
      </svg>
    </button>
  );
  return (
    <div className="signal-arrows">
      {arrow(LEFT)}
      {arrow(RIGHT)}
    </div>
  );
}
