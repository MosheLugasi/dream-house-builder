import { useEffect, useRef, useState } from 'react';
import { exportProjectFile } from '../io/storage';
import { openFile } from '../store/gift';
import { useStore, type Mode } from '../store/store';
import { CHALLENGES, useProgress } from '../game/progress';
import { hasAvatarCreator } from './GameHud';
import { MiniGamesButton } from './MiniGameHud';
import { Icon } from './icons';
import { OfflineControls } from './OfflinePanel';
import { usePhotos } from '../store/photos';
import { openAlbum } from './PhotoHud';

const MODES: { mode: Mode; label: string; icon: string }[] = [
  { mode: 'site', label: 'שכונה', icon: 'map' },
  { mode: 'plan', label: 'תכנון בית', icon: 'plan' },
  { mode: 'view3d', label: 'תלת־ממד', icon: 'cube' },
  { mode: 'walk', label: 'סיור', icon: 'walk' },
];

export function TopBar({
  onProjects,
  onHelp,
  onChallenges,
  onAvatar,
}: {
  onProjects: () => void;
  onHelp: () => void;
  onChallenges: () => void;
  onAvatar: () => void;
}) {
  const stickers = useProgress((s) => s.done.length);
  const photos = usePhotos((s) => s.any);
  const mode = useStore((s) => s.mode);
  const setMode = useStore((s) => s.setMode);
  const name = useStore((s) => s.project.name);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const update = useStore((s) => s.update);
  const fileRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState('');

  // small screens: everything after undo / redo is a menu under this button (small-screens.css)
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const outside = (e: PointerEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener('pointerdown', outside);
    return () => window.removeEventListener('pointerdown', outside);
  }, [menu]);

  const flash = (text: string) => {
    setMessage(text);
    setTimeout(() => setMessage(''), 3500);
  };

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark">
          <Icon name="home" size={22} />
        </span>
        <span className="brand-name">בונים חלום</span>
      </div>
      <input
        className="project-name"
        value={name}
        aria-label="שם הפרויקט"
        onChange={(e) => update((d) => void (d.name = e.target.value), { transient: true })}
      />
      <nav className="mode-tabs" aria-label="מצב תצוגה">
        {MODES.map((m) => (
          <button key={m.mode} className={mode === m.mode ? 'active' : ''} onClick={() => setMode(m.mode)}>
            <Icon name={m.icon} size={18} />
            {m.label}
          </button>
        ))}
      </nav>
      <div className="topbar-actions">
        {message && <span className="flash">{message}</span>}
        <button className="icon-btn" onClick={undo} disabled={!canUndo} title="ביטול (Ctrl+Z)">
          <Icon name="redo" />
        </button>
        <button className="icon-btn" onClick={redo} disabled={!canRedo} title="ביצוע מחדש (Ctrl+Y)">
          <Icon name="undo" />
        </button>
        <button className="icon-btn topbar-menu" title="עוד" aria-expanded={menu} onPointerDown={(e) => menu && e.stopPropagation()} onClick={() => setMenu(!menu)}>
          ☰
        </button>
      </div>
      <div ref={menuRef} className={`topbar-actions topbar-more ${menu ? 'open' : ''}`} onClick={() => setMenu(false)}>
        <span className="sep" />
        <MiniGamesButton className="text-btn" compact />
        <button className="text-btn stickers-btn" onClick={onChallenges} title="אתגרים ומדבקות">
          ⭐ {stickers}/{CHALLENGES.length}
        </button>
        {hasAvatarCreator && (
          <button className="text-btn" onClick={onAvatar} title="עיצוב הדמות">
            👤
          </button>
        )}
        {photos && (
          <button className="text-btn" onClick={openAlbum} title="אלבום התמונות שצילמתם">
            📷
          </button>
        )}
        <button className="text-btn" onClick={onProjects} title="הפרויקטים שלי">
          <Icon name="folder" size={18} />
          <span className="btn-label">הפרויקטים שלי</span>
        </button>
        <button
          className="text-btn"
          title="שמירת קובץ גיבוי למחשב"
          onClick={() => {
            exportProjectFile(useStore.getState().project);
            flash('קובץ הגיבוי ירד למחשב');
          }}
        >
          <Icon name="download" size={18} />
          <span className="btn-label">גיבוי לקובץ</span>
        </button>
        <button className="text-btn" title="פתיחת קובץ גיבוי, או בית שקיבלתם מחבר" onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={18} />
          <span className="btn-label">פתיחת קובץ</span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) await openFile(file);
          }}
        />
        <OfflineControls />
        <button className="icon-btn" onClick={onHelp} title="עזרה">
          <Icon name="help" />
        </button>
      </div>
    </header>
  );
}
