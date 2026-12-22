import { useEffect, useState } from 'react';
import type { Challenge } from '../game/minigames/driving/challenge';
import { useDrivingGame } from '../game/minigames/driving/store';
import { flushSave, useStore } from '../store/store';
import { Modal } from './Dialogs';

interface Invite {
  challenge: Challenge;
  /** this neighborhood has the streets it was driven on / the sample neighborhood has them */
  here: boolean;
  sample: boolean;
}

/**
 * Somebody opened an invitation to the driving contest ("#drive=…", game/minigames/driving/challenge.ts). The
 * link is untrusted text: only a well-formed code gets this far, and nothing happens before the player agrees.
 */
export function DrivingInvite({ onPlay }: { onPlay: () => void }) {
  const [invite, setInvite] = useState<Invite | 'broken' | null>(null);
  useEffect(() => {
    let alive = true;
    const read = async () => {
      const { hash } = window.location;
      if (!hash.startsWith('#drive=')) return;
      history.replaceState(null, '', window.location.pathname + window.location.search);
      const [{ decodeChallenge }, { networkFingerprint }, { roadQuery }, { sampleProject }] = await Promise.all([
        import('../game/minigames/driving/challenge'),
        import('../game/minigames/driving/route'),
        import('../model/roads/query'),
        import('../model/neighborhood'),
      ]);
      const challenge = decodeChallenge(hash);
      if (!alive) return;
      if (!challenge) {
        setInvite('broken');
        return;
      }
      const here = networkFingerprint(roadQuery(useStore.getState().project.site)) === challenge.net;
      setInvite({ challenge, here, sample: !here && networkFingerprint(roadQuery(sampleProject().site)) === challenge.net });
    };
    const start = () => void read().catch((err) => console.warn('invitation', err));
    start();
    window.addEventListener('hashchange', start);
    return () => {
      alive = false;
      window.removeEventListener('hashchange', start);
    };
  }, []);
  if (!invite) return null;
  const close = () => setInvite(null);
  if (invite === 'broken')
    return (
      <Modal title="🎯 הזמנה לתחרות נהיגה" onClose={close}>
        <p style={{ fontSize: 18 }}>הקישור לא שלם. בקשו שישלחו לכם אותו שוב 🙂</p>
        <div className="row">
          <button className="btn primary" onClick={close}>
            הבנתי
          </button>
        </div>
      </Modal>
    );
  const { challenge: c, here, sample } = invite;
  const accept = async (openSample: boolean) => {
    if (openSample) {
      const { sampleProject } = await import('../model/neighborhood');
      flushSave();
      useStore.getState().loadProject(sampleProject());
    }
    useDrivingGame.setState({ challenge: c });
    close();
    onPlay();
  };
  return (
    <Modal title="🎯 הזמנה לתחרות נהיגה" onClose={close}>
      <p style={{ fontSize: 18 }}>
        הציון של <strong>{c.name}</strong> בנהיגה לפי חוקי הדרך: <strong>{c.score}</strong>. תצליחו יותר?
      </p>
      {!here && sample && <p className="note">המסלול נמצא ב״שכונה לדוגמה״. היא תיפתח כפרויקט חדש, והשכונה שלכם נשמרת.</p>}
      {!here && !sample && <p className="note">המסלול עובר ברחובות של שכונה אחרת, או שהרחובות השתנו מאז, ולכן אי אפשר לנסוע בו כאן. אפשר לנסוע במסלול משלכם ולהשוות נקודות.</p>}
      <div className="row">
        <button className="btn primary" onClick={() => void accept(!here && sample)}>
          {here || sample ? '▶ מקבלים את האתגר' : '▶ למסלול משלנו'}
        </button>
        <button className="btn" onClick={close}>
          לא עכשיו
        </button>
      </div>
    </Modal>
  );
}
