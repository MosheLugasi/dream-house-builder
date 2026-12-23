import { useEffect, useState } from 'react';
import { topSpeedOf } from '../physics/vehicleParams';
import type { Engine } from '../render3d/Engine';
import { Gauge, gaugeScale } from './Gauge';
import { SignalArrows } from './SignalArrows';
import { SpeedLimit } from './SpeedLimit';
import type { Signal } from '../physics/turnSignal';
import { useDrivingGame } from '../game/minigames/driving/store';
import { useMiniGame } from '../game/minigames/store';

/** What the dashboard shows (polled from the walk controller, never stored). */
interface Dash {
  /** km/h */
  kmh: number;
  /** dial range, km/h */
  scale: number;
  /** motor vehicles: revs (thousands), the tachometer's range and redline, the gear ("R", "1"…, "D") */
  rpm?: number;
  tach?: number;
  red?: number;
  gear?: string;
  /** turn signals (null = none) and whether their lamps are lit right now */
  signal: Signal | null;
  lit: boolean;
}

function read(engine: Engine | null): Dash | null {
  const walk = engine?.walk;
  const v = walk?.driving ? walk.currentVehicle : null;
  if (!walk || !v?.def.vehicle) return null;
  const kmh = Math.abs(walk.vehicleSpeed) * 3.6;
  const scale = gaugeScale(topSpeedOf(v.def) * 3.6);
  const motor = walk.motorDriver;
  const signal = walk.signalling;
  const lit = signal !== null && walk.indicator.lit;
  if (!motor) return { kmh, scale, signal, lit };
  const p = motor.p;
  const sim = motor.sim;
  const tach = Math.ceil(p.redline / 1000 + 0.3);
  const gear = sim.gear < 0 ? 'R' : p.transmission === 'gears' ? String(sim.gear) : 'D';
  return { kmh, scale, rpm: sim.rpm / 1000, tach, red: (p.redline * 0.9) / 1000, gear, signal, lit };
}

/** whether the player drives (polled: the walk controller is not a store) */
export function useDriving(engine: Engine | null): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setOn(!!engine?.walk.driving), 200);
    return () => clearInterval(t);
  }, [engine]);
  return on;
}

/** "🎓": a live driving score while driving around freely (the contest has its own) */
function ExamButton({ engine }: { engine: Engine | null }) {
  const free = useDrivingGame((s) => s.free);
  const playing = useMiniGame((s) => s.active !== null);
  if (playing) return null;
  return (
    <button
      className={`exam-chip ${free === null ? '' : free >= 90 ? 'good' : free >= 70 ? 'fair' : 'poor'}`}
      onClick={(e) => {
        e.currentTarget.blur();
        engine?.games.toggleExam();
      }}
      title={free === null ? 'לקבל ציון על הנהיגה בזמן נסיעה חופשית' : 'לכבות את ציון הנהיגה'}
    >
      🎓 {free === null ? 'ציון נהיגה' : <b>{free}</b>}
    </button>
  );
}

/**
 * The driving dashboard: a speedometer in km/h scaled to the vehicle (0–40 for a bicycle … 0–320 for a
 * formula car) and, in motor vehicles, a tachometer with the gear. Bottom corner, where the emote bar
 * is on foot.
 */
export function DriveGauges({ engine }: { engine: Engine | null }) {
  const [dash, setDash] = useState<Dash | null>(() => read(engine));
  useEffect(() => {
    const t = setInterval(() => {
      const next = read(engine);
      setDash((prev) =>
        prev && next && Math.abs(prev.kmh - next.kmh) < 0.3 && Math.abs((prev.rpm ?? 0) - (next.rpm ?? 0)) < 0.05 && prev.gear === next.gear && prev.scale === next.scale && prev.signal === next.signal && prev.lit === next.lit
          ? prev
          : next,
      );
    }, 90);
    return () => clearInterval(t);
  }, [engine]);
  if (!dash) return null;
  const motor = dash.rpm !== undefined;
  return (
    <div className={`drive-gauges ${motor ? 'motor' : 'simple'}`}>
      {motor && (
        <Gauge
          className="tach"
          value={dash.rpm!}
          max={dash.tach!}
          redFrom={dash.red}
          caption="×1000 סל״ד"
          readout={dash.gear}
          unit="הילוך"
          size={108}
          title="סיבובי מנוע והילוך"
        />
      )}
      {dash.signal !== null && <SignalArrows engine={engine} on={dash.signal} lit={dash.lit} />}
      <Gauge className="speedo" value={dash.kmh} max={dash.scale} unit="קמ״ש" size={motor ? 150 : 124} title="מהירות" />
      <SpeedLimit engine={engine} />
      {motor && <ExamButton engine={engine} />}
    </div>
  );
}
