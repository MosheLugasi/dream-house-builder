import { useEffect, useRef, useState } from 'react';
import { assetTier } from '../assets/loader';
import { isPhone, type AssetTier } from '../assets/tiers';
import { applyUpdate, ensureWorker, promptInstall, usePwa } from '../pwa/register';
import { downloadForOffline, offlineList, offlineStatus, type OfflineStatus } from '../pwa/offline';
import type { OfflineManifest } from '../pwa/precache';
import { Modal } from './Dialogs';
import './offline.css';

const mb = (n: number): string => (n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0);

/** The top bar's "install / play offline" button, its dialog and the new-version banner. */
export function OfflineControls() {
  const [open, setOpen] = useState(false);
  const update = usePwa((s) => s.update);
  const online = usePwa((s) => s.online);
  return (
    <>
      <button className="text-btn" onClick={() => setOpen(true)} title={online ? 'התקנת המשחק ושימוש בלי אינטרנט' : 'אין חיבור לאינטרנט – משחקים מהקבצים שבמכשיר'}>
        {online ? '📲' : '📴'}
      </button>
      {open && <OfflineDialog onClose={() => setOpen(false)} />}
      {update && <UpdateBanner />}
    </>
  );
}

function UpdateBanner() {
  const [later, setLater] = useState(false);
  if (later) return null;
  return (
    <div className="update-banner" role="status">
      <span>גרסה חדשה זמינה – לעדכן?</span>
      <button className="btn primary" onClick={applyUpdate}>
        עדכון
      </button>
      <button className="btn" onClick={() => setLater(true)}>
        אחר כך
      </button>
    </div>
  );
}

function installHowTo(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'בספארי: לוחצים על כפתור השיתוף (ריבוע עם חץ) ובוחרים „הוספה למסך הבית”.';
  if (/Firefox\//.test(ua)) return 'בפיירפוקס אין התקנה, אבל אפשר להוריד את הקבצים כאן למטה ולהמשיך לשחק בדפדפן גם בלי אינטרנט.';
  if (/Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua)) return 'בספארי במק: בתפריט „קובץ” בוחרים „הוספה ל־Dock”.';
  return 'בתפריט הדפדפן (⋮ או ⋯) בוחרים „התקנת בונים חלום” (לפעמים תחת „שמירה ושיתוף” או „אפליקציות”).';
}

function OfflineDialog({ onClose }: { onClose: () => void }) {
  const { ready, canPrompt, installed, online } = usePwa();
  const [list, setList] = useState<OfflineManifest | null | undefined>(undefined);
  const [status, setStatus] = useState<OfflineStatus | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const abort = useRef<AbortController | null>(null);
  // the sharp set (and the photographed skies where those are used); phones play with the light one
  const tier: AssetTier = assetTier() === 'full' ? 'full' : isPhone() ? 'lite' : 'standard';

  useEffect(() => {
    let live = true;
    void (async () => {
      await ensureWorker();
      const m = await offlineList();
      if (!live) return;
      setList(m);
      if (m) setStatus(await offlineStatus(m, tier));
    })();
    return () => {
      live = false;
      abort.current?.abort();
    };
  }, [tier]);

  const download = async () => {
    if (!list) return;
    setError('');
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      await downloadForOffline(list, tier, (done, total) => setProgress(total ? done / total : 1), ctl.signal);
      setStatus(await offlineStatus(list, tier));
    } catch (err) {
      if (!ctl.signal.aborted) setError('ההורדה נעצרה (אולי החיבור נפל). אפשר ללחוץ שוב – היא תמשיך מאיפה שעצרה.');
      console.warn('offline download', err);
      setStatus(await offlineStatus(list, tier));
    } finally {
      setProgress(null);
      abort.current = null;
    }
  };

  const complete = status && status.missing.length === 0;
  return (
    <Modal title="התקנה ושימוש בלי אינטרנט" onClose={onClose} className="offline-dialog">
      <p className="offline-net">{online ? '🟢 מחוברים לאינטרנט' : '📴 אין חיבור לאינטרנט – משחקים מהקבצים שבמכשיר'}</p>

      <h3>התקנה למחשב</h3>
      {installed ? (
        <p>✓ המשחק מותקן במכשיר הזה ונפתח כמו תוכנה רגילה.</p>
      ) : canPrompt ? (
        <div className="row">
          <button className="btn primary" onClick={() => void promptInstall()}>
            💻 התקנה למחשב
          </button>
        </div>
      ) : (
        <p>{installHowTo()}</p>
      )}

      <h3>שימוש בלי אינטרנט</h3>
      {list === undefined ? (
        <p>בודקים…</p>
      ) : !list || !('caches' in window) ? (
        <p>אפשרי באתר המשחק עצמו (בדפדפן מעודכן) – לא בגרסת הפיתוח.</p>
      ) : (
        <>
          <p>
            המשחק עצמו נשמר במכשיר אחרי הביקור הראשון{ready ? '' : ' (עוד רגע)'}. דגמים, טקסטורות ושמיים נשמרים כשמשתמשים בהם – או כולם
            עכשיו, ואז אפשר לשחק גם בלי חיבור. כשיש אינטרנט, עדכונים יורדו לבד.
          </p>
          {progress !== null ? (
            <div className="offline-progress">
              <div className="bar">
                <span style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
              <span>מורידים… {Math.round(progress * 100)}%</span>
              <button className="btn" onClick={() => abort.current?.abort()}>
                עצירה
              </button>
            </div>
          ) : complete ? (
            <p className="offline-done">✓ כל הקבצים במכשיר ({mb(status.bytes)} מ״ב). אפשר לשחק גם בלי אינטרנט.</p>
          ) : (
            <div className="row">
              <button className="btn primary" disabled={!online || !status} onClick={() => void download()}>
                ⬇️ הורדה לשימוש בלי אינטרנט{status ? ` (כ־${mb(status.missingBytes)} מ״ב)` : ''}
              </button>
            </div>
          )}
          {error && <p className="offline-error">{error}</p>}
        </>
      )}
    </Modal>
  );
}
