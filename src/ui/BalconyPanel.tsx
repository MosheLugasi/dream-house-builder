import { useEffect, useRef, useState } from 'react';
import { finishes } from '../materials/finishes';
import {
  BALCONY_MIN_WIDTH,
  BALCONY_STYLES,
  COVER_LABELS,
  RAILING_LABELS,
  balconyLook,
  balconyShape,
  getBalconyStyle,
} from '../model/balcony';
import type { Balcony, BalconyCover, RailingKind } from '../model/types';
import { buildArchitecture } from '../render3d/buildArchitecture';
import { buildBalconyPreview } from '../render3d/buildBalcony';
import { addBalconyDoor, hasBalconyDoor, restyleBalcony, updateBalcony } from '../store/balconyActions';
import { deleteSelection } from '../store/actions';
import { currentLevel, useStore } from '../store/store';
import { useProgress } from '../game/progress';
import { Icon } from './icons';
import { registerThumbnail, requestThumbnail } from './thumbnails';

/** Balconies in the sidebar (style picker) and in the inspector (the selected balcony). */

const RAILING_COLORS = ['#232528', '#2f3337', '#5c6068', '#c4c8cc', '#f1efea', '#8a6440', '#5a3d27', '#2f4a3f', '#7a3b2e'];

function thumbId(style: string): string {
  const id = `balcony:${style}`;
  registerThumbnail(
    id,
    () =>
      buildBalconyPreview(style, (level, building) =>
        buildArchitecture(level, building, { wallsLow: false, ceilings: true, topSlab: true, exteriorExtra: 0.3, floorHoles: [], ceilingHoles: [] }).group,
      ),
    [0.42, 0.5, 0.9],
  );
  return id;
}

function BalconyThumb({ style }: { style: string }) {
  const [url, setUrl] = useState<string | undefined>();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancel = () => {};
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        cancel = requestThumbnail(thumbId(style), setUrl);
      }
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancel();
    };
  }, [style]);
  return <div ref={ref} className="thumb">{url && <img src={url} alt="" draggable={false} />}</div>;
}

/** The balcony tool: one card per style (the tool works in the 2D plan). */
export function BalconyPicker() {
  const tool = useStore((s) => s.tool);
  const pick = (style: string) => {
    const st = useStore.getState();
    if (st.mode !== 'plan') st.setMode('plan');
    st.setTool({ type: 'balcony', style });
  };
  return (
    <>
      <h4>מרפסות</h4>
      <div className="grid">
        {BALCONY_STYLES.map((s) => (
          <button key={s.id} title={s.desc} className={`card ${tool.type === 'balcony' && tool.style === s.id ? 'active' : ''}`} onClick={() => pick(s.id)}>
            <BalconyThumb style={s.id} />
            <span>{s.name}</span>
          </button>
        ))}
      </div>
      <p className="note">בחרו סוג, ואז לחצו ליד קיר חיצוני או גררו לאורכו – בכל קומה. דלת יציאה למרפסת נוספת לבד.</p>
    </>
  );
}

function Num({ label, value, min, max, step = 0.05, unit = "מ'", onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <span className="field-input">
        <input
          type="number"
          value={Number(value.toFixed(2))}
          min={min}
          max={max}
          step={step}
          onChange={(e) => {
            const v = parseFloat(e.target.value);
            if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v)));
          }}
        />
        <em>{unit}</em>
      </span>
    </label>
  );
}

const refused = () => useProgress.getState().setFlash('✋ אין מקום לשינוי הזה');

/** Inspector body for the selected balcony. */
export function BalconyInspector({ balcony: b }: { balcony: Balcony }) {
  const lvl = useStore((s) => currentLevel(s.project, s.levelIndex));
  const shape = balconyShape(lvl, b);
  const look = balconyLook(b);
  const style = getBalconyStyle(b.style);
  const set = (patch: Partial<Balcony>) => {
    if (!updateBalcony(b.id, patch)) refused();
  };
  const room = shape ? shape.frame.uMax - shape.frame.uMin : b.width;
  const corners = shape ? (['a', 'b'] as const).filter((e) => (e === 'a' ? shape.frame.cornerA : shape.frame.cornerB)) : [];
  const corner = shape?.wrap?.corner;
  const floors = finishes.list.filter((f) => f.kinds.includes('floor'));
  const door = hasBalconyDoor(lvl, b);
  const picking = useRef(false);
  return (
    <>
      <label className="field">
        <span>סוג</span>
        <select value={b.style} onChange={(e) => restyleBalcony(b.id, e.target.value)}>
          {BALCONY_STYLES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <p className="note">{style.desc}</p>
      <Num label="רוחב" value={shape ? shape.u1 - shape.u0 : b.width} min={BALCONY_MIN_WIDTH} max={Math.max(BALCONY_MIN_WIDTH, room)} onChange={(width) => set({ width })} />
      <Num label="עומק" value={b.depth} min={style.minDepth} max={style.maxDepth} onChange={(depth) => set({ depth })} />
      {corners.length > 0 && (
        <label className="field">
          <span>פינה</span>
          <select
            value={b.wrap && shape?.wrap ? b.wrap.end : ''}
            onChange={(e) => {
              const end = e.target.value as 'a' | 'b' | '';
              set({ wrap: end ? { end, length: b.wrap?.length ?? style.wrap ?? 2 } : undefined });
            }}
          >
            <option value="">ללא – מרפסת ישרה</option>
            {corners.map((e, i) => (
              <option key={e} value={e}>
                {`ממשיכה מעבר לפינה ${corners.length > 1 ? (i ? 'השנייה' : 'הראשונה') : ''}`}
              </option>
            ))}
          </select>
        </label>
      )}
      {b.wrap && corner && (
        <Num label="אורך אחרי הפינה" value={shape!.wrap!.length} min={BALCONY_MIN_WIDTH} max={Math.max(BALCONY_MIN_WIDTH, corner.legMax - 0.05)} onChange={(length) => set({ wrap: { end: b.wrap!.end, length } })} />
      )}
      <h4>מעקה</h4>
      <label className="field">
        <span>סוג מעקה</span>
        <select value={look.railing} onChange={(e) => set({ railing: e.target.value as RailingKind })}>
          {(Object.keys(RAILING_LABELS) as RailingKind[]).map((k) => (
            <option key={k} value={k}>
              {RAILING_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      <Num label="גובה מעקה" value={look.railingHeight} min={0.6} max={1.6} onChange={(railingHeight) => set({ railingHeight })} />
      {look.railingHeight < 1.05 && look.walkable && <p className="note">מעקה בטיחותי הוא לפחות 1.05 מ'.</p>}
      <div className="ie-color">
        <label className="field">
          <span>צבע המעקה</span>
          <input
            type="color"
            value={look.color}
            onFocus={() => {
              // the native picker fires many changes: one undo step for the whole pick
              if (!picking.current) useStore.getState().checkpoint();
              picking.current = true;
            }}
            onBlur={() => (picking.current = false)}
            onChange={(e) => updateBalcony(b.id, { color: e.target.value }, picking.current)}
          />
        </label>
        <div className="ie-swatches" role="group" aria-label="צבע המעקה">
          {RAILING_COLORS.map((c) => (
            <button key={c} className={`ie-swatch ${look.color.toLowerCase() === c ? 'on' : ''}`} style={{ background: c }} title={c} onClick={() => set({ color: c })} />
          ))}
        </div>
      </div>
      <h4>רצפה וקירוי</h4>
      <label className="field">
        <span>ריצוף</span>
        <select value={look.floor} onChange={(e) => set({ floor: e.target.value })}>
          {!floors.some((f) => f.id === look.floor) && <option value={look.floor}>{finishes.get(look.floor).name}</option>}
          {floors.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>קירוי</span>
        <select value={look.cover} onChange={(e) => set({ cover: e.target.value as BalconyCover })}>
          {(Object.keys(COVER_LABELS) as BalconyCover[]).map((k) => (
            <option key={k} value={k}>
              {COVER_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      {look.walkable && (
        <label className="ie-check">
          <input type="checkbox" checked={look.planters} onChange={(e) => set({ planters: e.target.checked })} />
          אדניות עם צמחים
        </label>
      )}
      <div className="finish-row">
        <span>יציאה</span>
        {door ? <strong>🚪 יש דלת למרפסת</strong> : <button className="btn" onClick={() => addBalconyDoor(b.id)}>הוספת דלת יציאה</button>}
      </div>
      <button className="btn danger block" onClick={() => deleteSelection()}>
        <Icon name="trash" size={16} /> מחיקת המרפסת
      </button>
      <p className="note">בתוכנית: גררו את המרפסת לאורך הקיר, ואת הידיות כדי לשנות רוחב ועומק.</p>
    </>
  );
}
