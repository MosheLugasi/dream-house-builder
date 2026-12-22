import { useEffect, useState } from 'react';
import { MISSIONS, NPCS, missionById } from '../game/missions/list';
import { activeMissionId, isAvailable, pauseMission, startMission, storyProgress } from '../game/missions/machine';
import { useMissions } from '../game/missions/store';
import { useMiniGame } from '../game/minigames/store';
import { useProgress } from '../game/progress';
import type { Engine } from '../render3d/Engine';
import { useStore } from '../store/store';
import { Modal } from './Dialogs';
import { useTouch } from './TouchStick';
import { touchHint } from './touchKeys';
import './missions.css';

const engine = (): Engine | undefined => (window as unknown as { __engine?: Engine }).__engine;
const CHAPTERS = ['', 'פרק 1: מכירים את השכנים', 'פרק 2: עוזרים לשכנים', 'פרק 3: מתכוננים למסיבה', 'פרק 4: מסיבת השכונה!'];

function accept(id: string): void {
  const m = engine()?.games.missions;
  if (m) m.accept(id);
  else {
    const p = useProgress.getState();
    p.setMissions(startMission(p.missions ?? {}, id, Date.now()));
  }
  useMissions.getState().set({ dialog: null, journalOpen: false });
}

/** The 📜 button next to 🎮 (walk HUD and top bar). */
export function MissionsButton({ className = 'chip', compact = false }: { className?: string; compact?: boolean }) {
  const saves = useProgress((s) => s.missions);
  const waiting = MISSIONS.filter((d) => isAvailable(d, saves ?? {}) && saves?.[d.id]?.state !== 'active').length;
  return (
    <button className={`${className} ms-btn`} onClick={() => useMissions.getState().set({ journalOpen: true, dialog: null })} title="משימות לשכנים (J)">
      📜{compact ? '' : ' משימות'}
      {waiting > 0 && <span className="ms-badge">{waiting}</span>}
    </button>
  );
}

function Journal() {
  const open = useMissions((s) => s.journalOpen);
  const saves = useProgress((s) => s.missions) ?? {};
  if (!open) return null;
  const close = () => useMissions.getState().set({ journalOpen: false });
  const story = storyProgress(MISSIONS, saves);
  const activeId = activeMissionId(saves);
  const active = activeId ? missionById(activeId) : undefined;
  const offers = MISSIONS.filter((d) => isAvailable(d, saves) && d.id !== activeId);
  const done = MISSIONS.filter((d) => saves[d.id]?.state === 'done');
  const locked = MISSIONS.length - done.length - offers.length - (active ? 1 : 0);
  return (
    <Modal title="📜 משימות לשכנים" onClose={close} className="ms-journal">
      <div className="ms-story">
        <b>{CHAPTERS[story.chapter]}</b>
        <span>
          ✔ {story.done}/{story.total} · ❤️ {story.hearts} לבבות עזרה
        </span>
        <i>
          <b style={{ width: `${(story.done / story.total) * 100}%` }} />
        </i>
      </div>
      {active && (
        <section className="ms-section">
          <h3>🔸 המשימה שלי</h3>
          <article className="ms-card on">
            <div className="ms-card-head">
              <span className="ms-icon">{active.icon}</span>
              <div>
                <b>{active.title}</b>
                <small>
                  {NPCS[active.giver].icon} {NPCS[active.giver].name}
                </small>
              </div>
              <button
                className="btn"
                onClick={() => {
                  const m = engine()?.games.missions;
                  if (m) m.pause(active.id);
                  else useProgress.getState().setMissions(pauseMission(saves, active.id, Date.now()));
                }}
              >
                ⏸ להשהות
              </button>
            </div>
            <ol className="ms-steps">
              {active.steps.map((s, i) => {
                const at = saves[active.id]?.step ?? 0;
                return (
                  <li key={i} className={i < at ? 'done' : i === at ? 'now' : ''}>
                    {i < at ? '✔' : i === at ? '➡' : '◻'} {s.text}
                  </li>
                );
              })}
            </ol>
          </article>
        </section>
      )}
      <section className="ms-section">
        <h3>❗ מחכים לעזרה</h3>
        {offers.length === 0 && <p className="note">{story.done === story.total ? 'עזרת לכל השכונה! 🎉' : 'סיימו את המשימה שלכם כדי לפתוח משימות חדשות.'}</p>}
        <div className="ms-grid">
          {offers.map((d) => (
            <article key={d.id} className="ms-card">
              <div className="ms-card-head">
                <span className="ms-icon">{d.icon}</span>
                <div>
                  <b>{d.title}</b>
                  <small>
                    {NPCS[d.giver].icon} {NPCS[d.giver].name}
                    {saves[d.id]?.state === 'paused' ? ' · מושהית' : ''}
                  </small>
                </div>
              </div>
              <p>{d.intro[d.intro.length - 1]}</p>
              <button className="btn primary" onClick={() => accept(d.id)}>
                {saves[d.id]?.state === 'paused' ? '▶ להמשיך' : '▶ לעזור'}
              </button>
            </article>
          ))}
        </div>
        {locked > 0 && <p className="note">🔒 עוד {locked} משימות ייפתחו בהמשך הסיפור</p>}
      </section>
      {done.length > 0 && (
        <section className="ms-section">
          <h3>✔ עזרתי ל…</h3>
          <div className="ms-stickers">
            {done.map((d) => (
              <span key={d.id} title={d.title}>
                {d.reward.sticker ?? d.icon}
              </span>
            ))}
          </div>
        </section>
      )}
    </Modal>
  );
}

function Dialog() {
  const dialog = useMissions((s) => s.dialog);
  if (!dialog) return null;
  const npc = NPCS[dialog.npc];
  const def = dialog.mission ? missionById(dialog.mission) : undefined;
  const close = () => useMissions.getState().set({ dialog: null });
  return (
    <div className="ms-dialog" role="dialog">
      <div className="ms-dialog-who">
        <span>{npc.icon}</span>
        <b>{npc.name}</b>
      </div>
      {dialog.lines.map((l) => (
        <p key={l}>{l}</p>
      ))}
      {dialog.kind === 'thanks' && dialog.reward && (
        <div className="ms-reward">
          <span>❤️ +{dialog.reward.hearts}</span>
          {dialog.reward.sticker && <span>מדבקה חדשה: {dialog.reward.sticker}</span>}
        </div>
      )}
      <div className="row">
        {dialog.kind === 'offer' && def ? (
          <>
            <button className="btn primary" onClick={() => accept(def.id)}>
              ✔ אני אעזור!
            </button>
            <button className="btn" onClick={close}>
              אולי אחר כך
            </button>
          </>
        ) : (
          <button className="btn primary" onClick={close}>
            {dialog.kind === 'thanks' ? '🎉 יופי!' : 'להתראות'}
          </button>
        )}
      </div>
    </div>
  );
}

/** Missions on screen in walk mode: the tracker, the E button, toasts, dialogs and the journal. */
export function MissionsHud() {
  const mode = useStore((s) => s.mode);
  const game = useMiniGame((s) => s.active);
  const tracker = useMissions((s) => s.tracker);
  const prompt = useMissions((s) => s.prompt);
  const toast = useMissions((s) => s.toast);
  const [shownToast, setShownToast] = useState<{ text: string; id: number } | null>(null);
  useEffect(() => {
    if (!toast) return;
    setShownToast(toast);
    const h = setTimeout(() => setShownToast((t) => (t?.id === toast.id ? null : t)), 2400);
    return () => clearTimeout(h);
  }, [toast]);
  const walking = mode === 'walk' && !game;
  const touch = useTouch();
  return (
    <>
      {walking && tracker && (
        <div className="ms-tracker" onClick={() => useMissions.getState().set({ journalOpen: true })}>
          <div className="ms-tracker-title">
            📜 {tracker.icon} {tracker.title}
          </div>
          <div className="ms-tracker-step">
            ➡ {touch ? touchHint(tracker.step, null) : tracker.step}
            {tracker.progress && <b> {tracker.progress}</b>}
          </div>
          {tracker.note && <div className="ms-tracker-note">{tracker.note}</div>}
          {tracker.meters != null && tracker.meters > 3 && <div className="ms-tracker-dist">🧭 {tracker.meters} מ'</div>}
        </div>
      )}
      {walking && prompt && (
        <button className="ms-prompt" onPointerDown={(e) => e.preventDefault()} onClick={() => engine()?.games.missions.act()}>
          <kbd>E</kbd> {prompt}
        </button>
      )}
      {walking && shownToast && (
        <div key={shownToast.id} className="ms-toast">
          {shownToast.text}
        </div>
      )}
      {!game && <Dialog />}
      <Journal />
    </>
  );
}
