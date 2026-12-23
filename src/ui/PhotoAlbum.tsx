import { useEffect, useRef, useState } from 'react';
import { getPhoto, MOST_PHOTOS, type PhotoInfo } from '../io/photos';
import { changePhoto, hangPhoto, takeDown } from '../store/hangPhoto';
import { deletePhoto, downloadPhoto, loadAlbum, photoIn, usePhotos } from '../store/photos';
import { useStore } from '../store/store';
import { Icon } from './icons';
import { standing, useBlobUrl } from './PhotoHud';

const day = (at: number) => new Date(at).toLocaleDateString('he-IL', { day: 'numeric', month: 'long' });
const close = () => usePhotos.setState({ album: null });

/** The album: all the photos, one of them large, or choosing one for a frame. */
export default function PhotoAlbum() {
  const view = usePhotos((s) => s.album)!;
  const list = usePhotos((s) => s.list);
  const inFrame = usePhotos((s) => (view.frame ? photoIn(s.hung, view.frame) : null));
  const [read, setRead] = useState(false);
  /** choosing another photo for a frame that has one */
  const [choosing, setChoosing] = useState(false);
  useEffect(() => {
    void loadAlbum().then(() => setRead(true));
  }, []);

  const frame = view.frame;
  const shownId = view.photo ?? (frame && !choosing ? inFrame : null);
  const shown = list?.find((p) => p.id === shownId);
  const back = () => {
    if (frame && !choosing && !view.photo) close();
    else if (view.photo) usePhotos.setState({ album: frame ? { frame } : {} });
    else if (choosing && inFrame) setChoosing(false);
    else close();
  };
  const step = (n: number) => {
    if (!list || !view.photo) return;
    const i = list.findIndex((p) => p.id === view.photo) + n;
    if (list[i]) usePhotos.setState({ album: { ...view, photo: list[i].id } });
  };
  // (one listener for as long as the album is open: see PrintPlan.tsx)
  const keys = useRef({ back, step });
  keys.current = { back, step };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') keys.current.back();
      // (Hebrew: the next photo is on the left)
      else if (e.key === 'ArrowLeft') keys.current.step(1);
      else if (e.key === 'ArrowRight') keys.current.step(-1);
      else return;
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal wide-modal album" role="dialog" aria-label="אלבום התמונות" dir="rtl">
        <header>
          <h2>{shown ? `📷 ${day(shown.at)}` : frame ? '📷 איזו תמונה לשים במסגרת?' : `📷 אלבום התמונות${list?.length ? ` · ${list.length}` : ''}`}</h2>
          <button className="icon-btn" onClick={close} aria-label="סגירה">
            <Icon name="close" />
          </button>
        </header>
        {shown ? (
          <Large key={shown.id} info={shown}>
            {frame && !view.photo ? (
              <>
                <button className="btn primary" onClick={() => setChoosing(true)}>
                  🔁 להחליף תמונה
                </button>
                <button className="btn" onClick={() => takeDown(frame)}>
                  ✋ להוריד את המסגרת
                </button>
                <button className="btn" onClick={() => void downloadPhoto(shown.id)}>
                  💾 לשמור כקובץ
                </button>
              </>
            ) : (
              <BrowseActs info={shown} />
            )}
            {view.photo && list && list.length > 1 && (
              <span className="album-steps">
                <button className="btn" onClick={() => step(-1)} disabled={list[0].id === shown.id} aria-label="לתמונה הקודמת">
                  ›
                </button>
                <button className="btn" onClick={() => step(1)} disabled={list[list.length - 1].id === shown.id} aria-label="לתמונה הבאה">
                  ‹
                </button>
              </span>
            )}
          </Large>
        ) : (
          <>
            {list && list.length > 0 ? (
              <div className="album-grid">
                {list.map((p) => (
                  <Thumb key={p.id} info={p} on={p.id === inFrame} onPick={() => (frame ? changePhoto(frame, p.id) : usePhotos.setState({ album: { photo: p.id } }))} />
                ))}
              </div>
            ) : (
              read && (
                <div className="album-empty">
                  <span>📸</span>
                  <p>
                    {list ? (
                      <>
                        עוד אין כאן תמונות. בסיור לוחצים על <b>📸</b> (או <kbd>P</kbd>) – וכל תמונה נכנסת לאלבום ואפשר לתלות אותה על הקיר.
                      </>
                    ) : (
                      'בחלון הזה אי אפשר לשמור תמונות (אולי זו גלישה פרטית). כל תמונה שמצלמים יורדת כקובץ.'
                    )}
                  </p>
                </div>
              )
            )}
            {!!list?.length && (
              <p className="note">
                {list.length >= MOST_PHOTOS ? 'האלבום מלא. כדי לצלם עוד מוחקים תמונות ישנות. ' : ''}
                התמונות נשארות רק במחשב הזה. תמונה חשובה כדאי לשמור כקובץ.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function BrowseActs({ info }: { info: PhotoInfo }) {
  const [sure, setSure] = useState(false);
  const walking = useStore((s) => s.mode === 'walk');
  if (sure)
    return (
      <>
        <span className="album-sure">למחוק את התמונה? אי אפשר להחזיר אותה.</span>
        <button className="btn danger" onClick={() => void deletePhoto(info.id).then(() => usePhotos.setState({ album: {} }))}>
          כן, למחוק
        </button>
        <button className="btn" onClick={() => setSure(false)}>
          לא
        </button>
      </>
    );
  return (
    <>
      <button className="btn primary" onClick={() => hangPhoto(info.id, standing())} title={walking ? 'על הקיר שמולכם' : 'ואז לוחצים על קיר'}>
        🖼️ לתלות על הקיר
      </button>
      <button className="btn" onClick={() => void downloadPhoto(info.id)}>
        💾 לשמור כקובץ
      </button>
      <button className="btn" onClick={() => setSure(true)}>
        🗑️ למחוק
      </button>
    </>
  );
}

function Thumb({ info, on, onPick }: { info: PhotoInfo; on: boolean; onPick: () => void }) {
  const url = useBlobUrl(info.thumb);
  return (
    <button className={`album-thumb ${on ? 'on' : ''}`} onClick={onPick} aria-label={`תמונה מ־${day(info.at)}`}>
      <img src={url} alt="" loading="lazy" />
      <small>{day(info.at)}</small>
    </button>
  );
}

function Large({ info, children }: { info: PhotoInfo; children: React.ReactNode }) {
  const [photo, setPhoto] = useState<Blob | null>(null);
  const small = useBlobUrl(info.thumb);
  const url = useBlobUrl(photo);
  useEffect(() => {
    let here = true;
    void getPhoto(info.id).then((b) => here && setPhoto(b));
    return () => {
      here = false;
    };
  }, [info.id]);
  return (
    <>
      <div className="album-large" style={{ aspectRatio: `${info.w} / ${info.h}` }}>
        <img src={url ?? small} alt="" />
      </div>
      <div className="album-acts">{children}</div>
    </>
  );
}
