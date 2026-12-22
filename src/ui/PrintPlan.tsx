import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { A4, drawSheet, fittingScales, planBox, scaleWords, type SheetOptions } from '../editor2d/planSheet';
import type { Building } from '../model/types';
import { currentBuilding, useStore } from '../store/store';
import { Icon } from './icons';
import './print.css';

/** pixels per millimetre: on the screen, and on paper (200 dots per inch) */
const SCREEN = 3.2;
const PAPER = 7.874;

function paint(canvas: HTMLCanvasElement, px: number, b: Building, level: number, scale: number, landscape: boolean, o: SheetOptions): void {
  const box = planBox(b);
  const ctx = canvas.getContext('2d');
  if (!box || !ctx) return;
  canvas.width = Math.round((landscape ? A4.h : A4.w) * px);
  canvas.height = Math.round((landscape ? A4.w : A4.h) * px);
  drawSheet(ctx, b, level, box, scale, landscape, px, o);
}

const blobOf = (c: HTMLCanvasElement) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('no image'))), 'image/png'));

/** The plan on paper, to scale; or as a colouring page. */
export default function PrintPlan({ onClose }: { onClose(): void }) {
  const building = useStore((s) => currentBuilding(s.project));
  const here = useStore((s) => s.levelIndex);
  const [all, setAll] = useState(true);
  const [wanted, setWanted] = useState<number | null>(null);
  const [o, setO] = useState<SheetOptions>({ outline: false, furniture: true, measures: true });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [pages, setPages] = useState<string[]>([]);
  const view = useRef<HTMLDivElement>(null);
  const box = useMemo(() => planBox(building), [building]);
  const fits = useMemo(() => (box ? fittingScales(box).slice(0, 4) : []), [box]);
  const use = fits.find((f) => f.scale === wanted) ?? fits[0];
  const floors = useMemo(() => (all ? building.levels.map((_, i) => i).filter((i) => building.levels[i].walls.length) : [here]), [all, building, here]);

  // (one listener for good: Escape also changes the tool of the plan, and a listener that is replaced while the
  // key is on its way does not hear it)
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  useEffect(() => {
    if (!use) return;
    view.current?.querySelectorAll('canvas').forEach((c, i) => paint(c, SCREEN, building, floors[i], use.scale, use.landscape, o));
  }, [building, floors, use, o]);

  // the sheets are in the page: the browser's own print window does the rest
  useEffect(() => {
    if (!pages.length) return;
    let on = true;
    const done = () => {
      setPages([]);
      setBusy(false);
    };
    window.addEventListener('afterprint', done);
    void Promise.all([...document.querySelectorAll<HTMLImageElement>('.print-sheets img')].map((i) => i.decode())).then(
      () => on && window.print(),
      () => on && done(),
    );
    return () => {
      on = false;
      window.removeEventListener('afterprint', done);
      pages.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [pages]);

  const sheets = async (): Promise<Blob[]> => {
    const out: Blob[] = [];
    const c = document.createElement('canvas');
    for (const i of floors) {
      paint(c, PAPER, building, i, use.scale, use.landscape, o);
      out.push(await blobOf(c));
    }
    c.width = c.height = 0;
    return out;
  };
  const go = async (what: 'print' | 'save') => {
    setBusy(true);
    setProblem('');
    try {
      const list = await sheets();
      if (what === 'print') return setPages(list.map((b) => URL.createObjectURL(b)));
      list.forEach((b, i) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b);
        a.download = `${building.name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'תוכנית'}${list.length > 1 ? `-${floors[i] + 1}` : ''}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      });
    } catch {
      setProblem('לא הצלחנו להכין את הדף. נסו שוב');
    }
    setBusy(false);
  };
  const flip = (k: keyof SheetOptions) => setO((v) => ({ ...v, [k]: !v[k] }));

  return createPortal(
    <>
      <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className="modal pp" role="dialog" aria-label="הדפסת התוכנית" dir="rtl">
          <header>
            <h2>🖨️ התוכנית על דף</h2>
            <button className="icon-btn" onClick={onClose} aria-label="סגירה">
              <Icon name="close" />
            </button>
          </header>
          {!use ? (
            <p className="note">{box ? 'הבית גדול מדי בשביל דף אחד.' : 'עוד אין מה להדפיס: בנו קיר ראשון.'}</p>
          ) : (
            <>
              <div className="pp-row">
                <div className="segmented" role="group" aria-label="סוג הדף">
                  <button className={o.outline ? '' : 'active'} aria-pressed={!o.outline} onClick={() => setO({ ...o, outline: false })}>
                    🎨 צבעוני
                  </button>
                  <button className={o.outline ? 'active' : ''} aria-pressed={o.outline} onClick={() => setO({ ...o, outline: true })}>
                    🖍️ דף לצביעה
                  </button>
                </div>
                <label className={`chip toggle ${o.furniture ? 'on' : ''}`}>
                  <input type="checkbox" checked={o.furniture} onChange={() => flip('furniture')} />
                  רהיטים
                </label>
                <label className={`chip toggle ${o.measures ? 'on' : ''}`}>
                  <input type="checkbox" checked={o.measures} onChange={() => flip('measures')} />
                  מידות
                </label>
                {building.levels.length > 1 && (
                  <label className={`chip toggle ${all ? 'on' : ''}`}>
                    <input type="checkbox" checked={all} onChange={() => setAll(!all)} />
                    כל הקומות
                  </label>
                )}
              </div>
              <div className="pp-row">
                <span className="pp-label">קנה מידה</span>
                <div className="segmented" role="group" aria-label="קנה מידה">
                  {fits.map((f) => (
                    <button key={f.scale} className={f === use ? 'active' : ''} aria-pressed={f === use} onClick={() => setWanted(f.scale)}>
                      1:{f.scale}
                    </button>
                  ))}
                </div>
                <small>{scaleWords(use.scale)}</small>
              </div>
              <div className="pp-pages" ref={view}>
                {floors.map((i) => (
                  <canvas key={i} className={use.landscape ? 'wide' : ''} aria-label={`הדף של ${building.levels[i].name}`} role="img" />
                ))}
              </div>
              <footer>
                <small>{problem || 'בחלון ההדפסה בחרו ״גודל אמיתי״ (100%), כדי שהסרגל יתאים'}</small>
                <button className="btn" disabled={busy} onClick={() => void go('save')}>
                  <Icon name="download" size={16} /> תמונה
                </button>
                <button className="btn primary" disabled={busy} onClick={() => void go('print')}>
                  🖨️ {busy ? 'מכינים…' : 'להדפיס'}
                </button>
              </footer>
            </>
          )}
        </div>
      </div>
      {pages.length > 0 && use && (
        <div className="print-sheets">
          <style>{`@page { size: A4 ${use.landscape ? 'landscape' : 'portrait'}; margin: 0; }`}</style>
          {pages.map((u) => (
            <img key={u} src={u} alt="" style={use.landscape ? { width: '297mm', height: '209.5mm' } : { width: '210mm', height: '296.5mm' }} />
          ))}
        </div>
      )}
    </>,
    document.body,
  );
}
