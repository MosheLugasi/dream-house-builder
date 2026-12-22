import { useEffect, useState } from 'react';
import type { RoadLocator, Place } from '../game/minigames/driving/locate';
import type { Engine } from '../render3d/Engine';

/** loaded with the first drive (the road rules are not needed on foot) */
let rules: typeof import('../game/minigames/driving/locate') | null = null;
let loading = false;

/**
 * The permitted speed of the street being driven, as the round sign beside the speedometer; red all over while
 * the driver is clearly above it. Away from the streets there is none.
 */
export function SpeedLimit({ engine }: { engine: Engine | null }) {
  const [shown, setShown] = useState({ limit: 0, over: false });
  useEffect(() => {
    let place: Place | null = null;
    let locator: RoadLocator | null = null;
    let limit = 0;
    let away = 0;
    if (!rules && !loading) {
      loading = true;
      import('../game/minigames/driving/locate').then(
        (m) => (rules = m),
        () => (loading = false),
      );
    }
    const t = setInterval(() => {
      const walk = engine?.walk;
      const mover = walk?.vehicleMover;
      if (!rules || !engine || !mover || !walk) return;
      if (locator?.q !== engine.streets) locator = rules.roadLocator(engine.streets);
      place ??= rules.newPlace();
      const h = mover.heading;
      locator.at(mover.x, mover.y, walk.y, Math.sin(h), Math.cos(h), place);
      if (place.limit) {
        limit = place.limit;
        away = 0;
      } else if (place.junction) away = 0;
      else if (++away > 10) limit = 0;
      const kmh = Math.abs(mover.speed) * 3.6;
      const over = limit > 0 && kmh > limit + Math.max(5, limit * 0.1);
      setShown((s) => (s.limit === limit && s.over === over ? s : { limit, over }));
    }, 160);
    return () => clearInterval(t);
  }, [engine]);
  if (!shown.limit) return null;
  return (
    <div className={`speed-limit ${shown.over ? 'over' : ''}`} title="המהירות המותרת כאן" aria-label={`המהירות המותרת: ${shown.limit} קמ״ש`}>
      {shown.limit}
    </div>
  );
}
