import { lazy, Suspense, useEffect, useState } from 'react';
import { loadPart } from '../assets/loadPart';
import { useProgress } from '../game/progress';
import { isPhotoFrame } from '../model/frames';
import type { FurnitureItem } from '../model/types';
import type { Engine } from '../render3d/Engine';
import { hangPhoto, type Standing } from '../store/hangPhoto';
import { downloadPhoto, loadAlbum, photoIn, putInFrame, usePhotos } from '../store/photos';
import { useStore } from '../store/store';
import { Optional } from './Optional';
import './photos.css';

const PhotoAlbum = lazy(() => loadPart(() => import('./PhotoAlbum')));

/** Where the player stands on a tour (null while planning). */
export const standing = (): Standing | null => (window as unknown as { __engine?: Engine }).__engine?.standing() ?? null;
export const openAlbum = (): void => usePhotos.setState({ album: {} });

/** An object URL for as long as the component shows the picture. */
export function useBlobUrl(blob: Blob | null | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return setUrl(undefined);
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

/** The photo that was just taken, the photo in the hand, and the album when it is open. */
export function PhotoHud() {
  const fresh = usePhotos((s) => s.fresh);
  const album = usePhotos((s) => s.album);
  const holding = usePhotos((s) => s.holding);
  const walking = useStore((s) => s.mode === 'walk');
  return (
    <>
      {fresh && !album && <FreshCard key={fresh.info.id} />}
      {holding && walking && !album && <InHand photo={holding} />}
      {album && (
        <Optional onFail={noAlbum}>
          <Suspense fallback={null}>
            <PhotoAlbum />
          </Suspense>
        </Optional>
      )}
    </>
  );
}

function noAlbum(): void {
  usePhotos.setState({ album: null });
  useProgress.getState().setFlash('האלבום לא נפתח – אולי אין חיבור לאינטרנט. התמונות שמורות');
}

const SHOWN = 9000;

function FreshCard() {
  const fresh = usePhotos((s) => s.fresh)!;
  const url = useBlobUrl(fresh.info.thumb);
  const [over, setOver] = useState(false);
  const id = fresh.info.id;
  useEffect(() => {
    // (a photo that is not kept yet waits for an answer)
    if (over || !fresh.kept) return;
    const t = setTimeout(() => usePhotos.setState((s) => (s.fresh?.info.id === id ? { fresh: null } : s)), SHOWN);
    return () => clearTimeout(t);
  }, [over, fresh.kept, id]);
  return (
    <div className="photo-card" role="status" onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      <button className="photo-print" onClick={() => usePhotos.setState({ album: fresh.kept ? { photo: id } : {} })} aria-label="לראות את התמונה">
        <img src={url} alt="" width={fresh.info.w} height={fresh.info.h} />
      </button>
      {!fresh.kept && <p>האלבום מלא. מוחקים תמונה ישנה – והחדשה נכנסת</p>}
      <div className="photo-card-acts">
        {fresh.kept && (
          <button className="primary" onClick={() => hangPhoto(id, standing())}>
            🖼️ לתלות
          </button>
        )}
        <button onClick={openAlbum}>📖 אלבום</button>
        <button onClick={() => void downloadPhoto(id)} title="לשמור את התמונה כקובץ במחשב">
          💾 קובץ
        </button>
      </div>
      <button className="photo-x" onClick={() => usePhotos.setState({ fresh: null })} aria-label="סגירה">
        ×
      </button>
    </div>
  );
}

/** Walking with a photo in the hand, looking for a wall. */
function InHand({ photo }: { photo: string }) {
  const info = usePhotos((s) => s.list?.find((p) => p.id === photo));
  const url = useBlobUrl(info?.thumb);
  useEffect(() => () => usePhotos.setState((s) => (s.holding === photo ? { holding: null } : s)), [photo]);
  return (
    <div className="photo-hand" role="status">
      <img src={url} alt="" />
      <span>עומדים מול קיר בבית</span>
      <button className="primary" onClick={() => hangPhoto(photo, standing())}>
        🖼️ לתלות כאן
      </button>
      <button onClick={() => usePhotos.setState({ holding: null })}>ביטול</button>
    </div>
  );
}

/** The photo of a frame that is selected in the plan or in 3D. */
export function FramePhoto({ item }: { item: FurnitureItem }) {
  const photo = usePhotos((s) => photoIn(s.hung, item.id));
  const list = usePhotos((s) => s.list);
  const info = list?.find((p) => p.id === photo);
  const url = useBlobUrl(info?.thumb);
  useEffect(() => {
    if (photo && !list) void loadAlbum();
  }, [photo, list]);
  if (!isPhotoFrame(item.catalogId)) return null;
  return (
    <div className="frame-photo">
      {url && <img src={url} alt="התמונה שבמסגרת" />}
      <button className="btn primary block" onClick={() => usePhotos.setState({ album: { frame: item.id } })}>
        📷 {url ? 'להחליף תמונה' : 'לבחור תמונה שלי'}
      </button>
      {photo && (
        <button className="link" onClick={() => putInFrame(item.id, null)}>
          בלי תמונה
        </button>
      )}
      <small className="note">תמונות שמצלמים בסיור (📸). הן נשארות רק במחשב הזה, גם כשנותנים את הבית לחבר</small>
    </div>
  );
}

