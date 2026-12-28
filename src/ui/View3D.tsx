import { useEffect, useRef, useState } from 'react';
import type { Engine } from '../render3d/Engine';
import { useStore } from '../store/store';
import { saveQuality, useQualityInfo, type QualityChoice } from '../store/quality';
import { ASSET_TIER_LABEL } from '../assets/tiers';
import { holdDownloadsFor } from '../assets/loader';
import { Icon } from './icons';
import { TimeOfDayChips, WalkHUD } from './WalkHUD';
import { VehiclesButton } from './VehiclePicker';
import { WorkshopButton } from './WorkshopHost';
import { useWorkshop } from '../store/workshop';
import { PerfChip, PerfOverlay } from './PerfOverlay';
import { usePerfOverlay } from '../store/perfOverlay';

const clock = (h: number) => `${String(Math.floor(h) % 24).padStart(2, '0')}:${String(Math.round((h % 1) * 60) % 60).padStart(2, '0')}`;

/** Time of day: slider, clock and a "let time run" switch. */
function TimeControl() {
  const time = useStore((s) => s.view.timeOfDay);
  const auto = useStore((s) => s.view.autoTime);
  const setView = useStore((s) => s.setView);
  const icon = time >= 6 && time < 18.5 ? '☀' : '☾';
  return (
    <div className="time-control" title="שעה ביום">
      <span className="time-icon">{icon}</span>
      <input
        type="range"
        min={0}
        max={24}
        step={0.25}
        value={time}
        aria-label="שעה ביום"
        onChange={(e) => setView({ timeOfDay: parseFloat(e.target.value) })}
      />
      <span className="time-label">{clock(time)}</span>
      <button className={`time-auto ${auto ? 'on' : ''}`} onClick={() => setView({ autoTime: !auto })} title="הזמן רץ מעצמו">
        {auto ? '❚❚' : '▶'}
      </button>
    </div>
  );
}

const QUALITY_CHOICES: { id: QualityChoice; label: string; title: string }[] = [
  { id: 'auto', label: 'אוטומטי', title: 'המחשב בוחר לפי המכשיר והחיבור: יפה כמה שאפשר, ומתאים את האיכות לבד לפי מהירות התצוגה' },
  { id: 'low', label: 'רגיל', title: 'מהיר: בלי אפקטים (למחשבים חלשים)' },
  { id: 'high', label: 'גבוה', title: 'צללים, הצללת סביבה, אור מהחלונות' },
  { id: 'ultra', label: 'אולטרה', title: 'הכי מציאותי: צללים חדים, דשא, החלקת קצוות כשהמצלמה עומדת (דורש כרטיס מסך חזק)' },
];

/** Rendering quality: אוטומטי / רגיל / גבוה / אולטרה (remembered on this device). */
function QualityChips() {
  const quality = useStore((s) => s.view.quality);
  const auto = useStore((s) => s.view.autoQuality);
  const setView = useStore((s) => s.setView);
  const current: QualityChoice = auto ? 'auto' : quality;
  const info = useQualityInfo();
  // automatic: what it chose now and which downloads the connection gets
  const autoNote = [
    info.preset ? `כרגע: ${QUALITY_CHOICES.find((c) => c.id === info.preset)?.label}` : '',
    info.assets ? ASSET_TIER_LABEL[info.assets] : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="chip-group" role="group" aria-label="איכות תצוגה">
      {QUALITY_CHOICES.map((q) => (
        <button
          key={q.id}
          className={`chip ${current === q.id ? 'on' : ''}`}
          title={q.id === 'auto' && auto && autoNote ? `${q.title}\n${autoNote}` : q.title}
          aria-pressed={current === q.id}
          onClick={() => {
            saveQuality(q.id);
            setView(q.id === 'auto' ? { quality: 'high', autoQuality: true } : { quality: q.id, autoQuality: false });
          }}
        >
          {q.label}
        </button>
      ))}
    </div>
  );
}

export function View3D({ active, onAvatar }: { active: boolean; onAvatar: () => void }) {
  const covered = useWorkshop((w) => w.open);
  const hostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mode = useStore((s) => s.mode);
  const view = useStore((s) => s.view);
  const hint = useStore((s) => s.hint);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [preparing, setPreparing] = useState(false);
  const setView = useStore((s) => s.setView);
  const scope = useStore((s) => s.scope);

  // create the engine the first time the 3D view is shown
  useEffect(() => {
    if (!active || engineRef.current || error) return;
    let disposed = false;
    const code = import('../render3d/Engine');
    // (no asset download starts while the engine's code is on its way)
    holdDownloadsFor(code);
    code
      .then(({ Engine }) => {
        if (disposed || !hostRef.current) return;
        const engine = new Engine(hostRef.current);
        engine.onPreparing = setPreparing;
        engineRef.current = engine;
        setEngine(engine);
        (window as unknown as { __engine?: Engine }).__engine = engine;
        engine.start();
      })
      .catch((err) => {
        console.error(err);
        setError('לא הצלחנו להפעיל תצוגת תלת־ממד בדפדפן הזה.');
      });
    return () => {
      disposed = true;
    };
  }, [active, error]);

  // follow the size of the view for as long as the engine lives (not only until the view is first hidden:
  // the effect above is cleaned up whenever `active` changes)
  useEffect(() => {
    const host = hostRef.current;
    if (!engine || !host) return;
    const ro = new ResizeObserver(([entry]) => engine.resize(entry.contentRect.width, entry.contentRect.height));
    ro.observe(host);
    return () => ro.disconnect();
  }, [engine]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    // (the workshop covers it: its picture stands still, and the computer works for the workshop alone)
    if (active && !covered) engine.start();
    else engine.stop();
  }, [active, covered]);

  useEffect(
    () => () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    },
    [],
  );

  // F8: the performance overlay
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'F8' || e.repeat) return;
      e.preventDefault();
      usePerfOverlay.getState().toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  return (
    <div className="viewport" style={{ display: active ? 'block' : 'none' }}>
      <div ref={hostRef} className="three-host" />
      {error && <div className="viewport-error">{error}</div>}
      {!error && (preparing || (active && !engine)) && (
        <div className="viewport-preparing" role="status">
          <span className="spinner" aria-hidden="true" />
          רגע, מכינים את העולם…
        </div>
      )}
      {!error && <TimeControl />}
      {mode === 'view3d' && (
        <div className="view-controls">
          <button className="chip" onClick={() => engineRef.current?.frameAll()} title="מרכוז המבט">
            <Icon name="fit" size={16} />
          </button>
          {scope === 'building' && (
            <>
              <label className={`chip toggle ${view.wallsLow ? 'on' : ''}`}>
                <input type="checkbox" checked={view.wallsLow} onChange={(e) => setView({ wallsLow: e.target.checked })} />
                קירות נמוכים
              </label>
              <label className={`chip toggle ${view.showRoof ? 'on' : ''}`}>
                <input type="checkbox" checked={view.showRoof} onChange={(e) => setView({ showRoof: e.target.checked })} />
                כל הבניין עם הגג
              </label>
            </>
          )}
          {scope === 'site' && <VehiclesButton />}
          {scope === 'site' && <WorkshopButton />}
          <TimeOfDayChips />
          <QualityChips />
          <PerfChip />
        </div>
      )}
      {active && <PerfOverlay engine={engine} />}
      {mode === 'walk' && (
        <>
          <WalkHUD engine={engine} onAvatar={onAvatar} />
          {hint && <div className="walk-hint">{hint}</div>}
        </>
      )}
    </div>
  );
}
