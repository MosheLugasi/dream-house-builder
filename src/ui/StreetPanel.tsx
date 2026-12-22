import { useEffect, useState } from 'react';
import { ROAD_KINDS, ROAD_SPECS, type StreetEdge } from '../model/roads/types';
import { hasCity } from '../model/city/install';
import { hasAirfields } from '../model/airfields';
import { buildCity, deleteStreet, flipStreet, makeWay, renameStreet, roadObstacles, setNodeHeight, setStreetKind } from '../store/streetActions';
import { useStore } from '../store/store';
import { Icon } from './icons';

/** Properties of the selected street (site editor): kind, name, bridge heights, direction, delete. */
export function StreetInspector({ edge }: { edge: StreetEdge }) {
  const nodes = useStore((s) => s.project.site.streets?.nodes);
  const checkpoint = useStore((s) => s.checkpoint);
  const ends = [edge.a, edge.b].map((id) => nodes?.find((n) => n.id === id));
  return (
    <>
      <label className="field">
        <span>סוג הדרך</span>
        <select value={edge.kind} onChange={(e) => setStreetKind(edge.id, e.target.value as StreetEdge['kind'])}>
          {ROAD_KINDS.map((k) => (
            <option key={k} value={k}>
              {ROAD_SPECS[k].name}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>שם הרחוב</span>
        <input type="text" value={edge.name ?? ''} placeholder="למשל: רחוב הזית" onFocus={() => checkpoint()} onChange={(e) => renameStreet(edge.id, e.target.value, true)} />
      </label>
      {ends.map((n, i) =>
        n ? (
          <label className="field" key={n.id}>
            <span>{i === 0 ? 'גובה בהתחלה (גשר)' : 'גובה בסוף (גשר)'}</span>
            <span className="field-input">
              <input type="number" min={0} max={12} step={0.5} value={n.z ?? 0} onChange={(e) => setNodeHeight(n.id, parseFloat(e.target.value) || 0)} />
              <em>מ'</em>
            </span>
          </label>
        ) : null,
      )}
      <p className="note">גררו את הנקודה הכתומה באמצע הרחוב כדי לעקל אותו, ואת הנקודות הלבנות כדי להזיז את קצותיו. גובה של 6–8 מ' יוצר גשר שאפשר לעבור מתחתיו.</p>
      <div className="row">
        {ROAD_SPECS[edge.kind].oneWay && (
          <button className="btn" onClick={() => flipStreet(edge.id)}>
            ⇄ הפיכת כיוון
          </button>
        )}
        <button className="btn danger" onClick={() => deleteStreet(edge.id)}>
          <Icon name="erase" size={16} /> מחיקת הקטע
        </button>
      </div>
    </>
  );
}

/** Site tab: the kind of street the street tool draws, and growing the neighbourhood into a city. */
export function StreetKinds() {
  const tool = useStore((s) => s.tool);
  const setTool = useStore((s) => s.setTool);
  const city = useStore((s) => hasCity(s.project) && hasAirfields(s.project));
  return (
    <>
      {tool.type === 'street' && (
        <>
          <h4>איזה רחוב לסלול?</h4>
          <div className="grid">
            {ROAD_KINDS.map((k) => (
              <button key={k} className={`card ${tool.kind === k ? 'active' : ''}`} onClick={() => setTool({ type: 'street', kind: k })}>
                <span>{ROAD_SPECS[k].name}</span>
              </button>
            ))}
          </div>
        </>
      )}
      <BlockedRoads />
      {!city && (
        <button className="btn block" onClick={() => buildCity()}>
          🏙️ להרחיב לעיר: כביש טבעת, שדרות, כיכרות, מחלף, שכונות ושדות תעופה
        </button>
      )}
    </>
  );
}

/** Site tab: something stands on a road (roads of an older project, or put there since): offer to clear it. */
function BlockedRoads() {
  const site = useStore((s) => s.project.site);
  const buildings = useStore((s) => s.project.buildings);
  const [n, setN] = useState(0);
  // (a look at the whole map: once things have been still for a moment, not at every step of a drag)
  useEffect(() => {
    const t = setTimeout(() => {
      const c = roadObstacles();
      setN(c.plants.length + c.aside.length);
    }, 500);
    return () => clearTimeout(t);
  }, [site.props, site.roads, site.streets, buildings]);
  if (!n) return null;
  return (
    <button className="btn block" onClick={() => makeWay(undefined, true)}>
      🧹 {n === 1 ? 'משהו עומד על כביש – לפנות אותו' : `${n} דברים עומדים על הכבישים – לפנות אותם`}
    </button>
  );
}
