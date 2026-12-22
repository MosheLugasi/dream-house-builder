import { useLayoutEffect, useRef } from 'react';
import { roomKindInfo, type RoomKind } from '../model/home/roomKind';
import { getGraph, roomAt, styleOfRoom } from '../model/graph';
import { STYLES, type FurnishStyle } from '../model/furnish/styles';
import { useFurnish } from '../store/furnish';
import { useStore } from '../store/store';

/** What a room can be for, in the order of the buttons. */
const KINDS: RoomKind[] = ['living', 'kitchen', 'dining', 'bedroom', 'kids', 'bathroom', 'office', 'hall', 'play', 'gym', 'laundry', 'storage'];

function StyleCard({ style, on, onPick }: { style: FurnishStyle; on: boolean; onPick: () => void }) {
  const [floor, wall, a, b] = style.swatch;
  return (
    <button className={`fp-style ${on ? 'on' : ''}`} onClick={onPick} aria-pressed={on}>
      <svg viewBox="0 0 64 40" aria-hidden>
        <rect width="64" height="40" rx="5" fill={wall} />
        <path d="M0 27h64v8a5 5 0 0 1-5 5H5a5 5 0 0 1-5-5z" fill={floor} />
        <rect x="8" y="15" width="30" height="10" rx="4" fill={a} />
        <rect x="5" y="19" width="36" height="11" rx="4" fill={a} />
        <rect x="9" y="17" width="9" height="8" rx="2" fill={b} />
        <rect x="47" y="24" width="10" height="7" rx="1.5" fill={b} />
        <path d="M52 24v-9m-5 0h10l-2-6h-6z" stroke={b} strokeWidth="1.4" fill={b} fillOpacity=".55" />
      </svg>
      <span>{style.name}</span>
    </button>
  );
}

/** The furnishing session's panel at the bottom of the plan / the 3D view: the room above it changes live. */
export default function FurnishPanel() {
  const s = useFurnish((st) => st.session);
  const busy = useFurnish((st) => st.busy);
  const F = useFurnish.getState();
  const name = useStore((st) => {
    if (!s) return '';
    const lvl = st.project.buildings.find((b) => b.id === s.buildingId)?.levels[s.level];
    const g = lvl && getGraph(lvl.walls);
    const room = g && roomAt(g, s.point);
    return (room && styleOfRoom(g, room, lvl.roomStyles)?.name) || 'חדר';
  });
  const ref = useRef<HTMLElement>(null);
  const open = !!s;
  // the plan / the 3D view makes room for the panel, so the whole house stays in sight
  useLayoutEffect(() => {
    const el = ref.current;
    const stage = el?.closest<HTMLElement>('.stage');
    if (!el || !stage) return;
    const ro = new ResizeObserver(() => stage.style.setProperty('--dock', `${el.offsetHeight + 18}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      stage.style.removeProperty('--dock');
    };
  }, [open]);
  if (!s) return null;
  const toggle = (k: RoomKind) => {
    const has = s.kinds.includes(k);
    // one purpose is the usual thing: tapping another one switches; the parts of an open-plan space add up
    const social: RoomKind[] = ['living', 'kitchen', 'dining'];
    let kinds: RoomKind[];
    if (has) kinds = s.kinds.length > 1 ? s.kinds.filter((x) => x !== k) : s.kinds;
    else kinds = social.includes(k) && s.kinds.every((x) => social.includes(x)) ? [...s.kinds, k] : [k];
    if (kinds !== s.kinds) F.change({ kinds });
  };
  return (
    <section ref={ref} className="furnish-panel" aria-label="ריהוט החדר">
      <header>
        <h3>
          ✨ {s.house ? 'כל הבית מרוהט!' : `מרהטים: ${name}`}
          <small>{busy ? 'רגע, מסדרים…' : s.count ? `${s.count} פריטים` : 'החדר ריק'}</small>
        </h3>
        <button className="btn fp-dice" disabled={busy} onClick={F.shuffle}>
          🎲 סידור אחר
        </button>
        <button className="btn primary" disabled={busy} onClick={F.done}>
          ✓ מעולה!
        </button>
        <button className="icon-btn" title="ביטול – להחזיר את מה שהיה" aria-label="ביטול" onClick={F.cancel}>
          ✕
        </button>
      </header>
      <div className="fp-row" role="group" aria-label="סגנון">
        {STYLES.map((st) => (
          <StyleCard key={st.id} style={st} on={s.style === st.id} onPick={() => F.change({ style: st.id })} />
        ))}
      </div>
      <div className="fp-row fp-kinds" role="group" aria-label="למה החדר משמש">
        {KINDS.map((k) => (
          <button key={k} className={s.kinds.includes(k) ? 'on' : ''} aria-pressed={s.kinds.includes(k)} onClick={() => toggle(k)}>
            {roomKindInfo(k).icon} {roomKindInfo(k).name}
          </button>
        ))}
      </div>
      <footer>
        {s.had > 0 && (
          <label className={`chip toggle ${s.keep ? 'on' : ''}`} title="להשאיר את הרהיטים שכבר בחדר ולהוסיף רק מה שחסר">
            <input type="checkbox" checked={s.keep} onChange={(e) => F.change({ keep: e.target.checked })} />
            🔒 לשמור את מה שיש
          </label>
        )}
        <label className={`chip toggle ${s.finishes ? 'on' : ''}`}>
          <input type="checkbox" checked={s.finishes} onChange={(e) => F.change({ finishes: e.target.checked })} />
          🎨 גם רצפה וקירות
        </label>
        <button className="chip" disabled={busy} onClick={F.next}>
          החדר הבא ←
        </button>
        <button className="chip" disabled={busy} onClick={() => void F.wholeHouse()}>
          🏠 את כל הבית
        </button>
        {s.missing.length > 0 && <span className="fp-missing">לא נשאר מקום ל: {s.missing.join(', ')}</span>}
      </footer>
    </section>
  );
}
