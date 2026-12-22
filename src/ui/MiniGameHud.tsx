import { lazy, Suspense } from 'react';
import { loadPart } from '../assets/loadPart';
import { MINI_GAME_META, miniGameMeta, type MiniGameId } from '../game/minigames/meta';
import { needsVenue } from '../game/minigames/install';
import { miniGame } from '../game/minigames/registry';
import { formatScore, useMiniGame } from '../game/minigames/store';
import type { Engine } from '../render3d/Engine';
import { Modal } from './Dialogs';
import './contests.css';
import { useStore } from '../store/store';
import { DrivingInvite } from './DrivingInvite';
import { MissionsButton, MissionsHud } from './MissionsHud';
import { Optional } from './Optional';
import { useTouch } from './TouchStick';
import { touchHint } from './touchKeys';

/** the driving contest has screens of its own */
const DrivingHud = lazy(() => loadPart(() => import('./DrivingHud')));

const engine = (): Engine | undefined => (window as unknown as { __engine?: Engine }).__engine;
const MEDALS = ['', '🥉', '🥈', '🥇'];
const MEDAL_NAMES = ['', 'ארד', 'כסף', 'זהב'];

function play(id: MiniGameId): void {
  const e = engine();
  if (e) return e.playMiniGame(id);
  // the 3D view has not been opened yet (the menu of the 2D editor, an invitation): open it, then start
  useMiniGame.getState().set({ menuOpen: false, intro: null });
  const st = useStore.getState();
  if (st.scope !== 'site') st.setMode('site');
  st.setMode('walk');
  const t0 = Date.now();
  const wait = setInterval(() => {
    const ready = engine();
    if (!ready && Date.now() - t0 < 60000) return;
    clearInterval(wait);
    if (useStore.getState().mode === 'walk') ready?.playMiniGame(id);
  }, 150);
}

/** an on-screen game button: the same as pressing (and releasing) the keyboard key */
function pressKey(code: string): void {
  const g = engine()?.games;
  if (!g) return;
  g.key(code, true);
  g.key(code, false);
}

/** The "🎮 משחקים" menu: every neighborhood game with its record. */
export function MiniGamesMenu() {
  const open = useMiniGame((s) => s.menuOpen);
  const records = useMiniGame((s) => s.records);
  if (!open) return null;
  const close = () => useMiniGame.getState().set({ menuOpen: false });
  return (
    <Modal title="🎮 משחקי השכונה" onClose={close} className="mg-menu-modal">
      <p className="note">בחרו משחק – אם עוד אין לו מקום בשכונה, נבנה אותו בשבילכם (ואפשר לבטל עם Ctrl+Z).</p>
      {[MINI_GAME_META.filter((m) => !m.contest), MINI_GAME_META.filter((m) => m.contest)].map((list, section) => (
      <section key={section} className="mg-section">
      {section === 1 && list.length > 0 && <h3 className="mg-section-title">🏆 תחרויות חדשות</h3>}
      <div className="mg-grid">
        {list.map((m) => {
          const def = miniGame(m.id);
          if (!def) return null;
          const r = records[m.id];
          const build = needsVenue(m.id);
          return (
            <article key={m.id} className="mg-card" style={{ ['--mg' as string]: m.color }}>
              <div className="mg-card-icon">{m.icon}</div>
              <h3>{m.name}</h3>
              <p>{m.tagline}</p>
              <div className="mg-card-rec">
                {r?.medal ? <span title={`מדליית ${MEDAL_NAMES[r.medal]}`}>{MEDALS[r.medal]}</span> : null}
                {r?.best != null ? <span>שיא: {formatScore(r.best, def.medals.unit)}</span> : <span className="muted">עוד לא שיחקתם</span>}
              </div>
              <button className="btn primary" onClick={() => play(m.id)}>
                {build ? '🏗️ לבנות ולשחק' : '▶ לשחק'}
              </button>
            </article>
          );
        })}
      </div>
      </section>
      ))}
    </Modal>
  );
}

/** "How to play" card shown when the player presses E at a game's start sign. */
function IntroCard({ id }: { id: MiniGameId }) {
  const m = miniGameMeta(id);
  const def = miniGame(id);
  const r = useMiniGame((s) => s.records[id]);
  const close = () => useMiniGame.getState().set({ intro: null });
  return (
    <div className="mg-card-float" style={{ ['--mg' as string]: m.color }}>
      <div className="mg-float-head">
        <span className="mg-float-icon">{m.icon}</span>
        <div>
          <h3>{m.name}</h3>
          <p>{m.tagline}</p>
        </div>
      </div>
      <ul className="mg-howto">
        {def.howTo.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <div className="mg-medals">
        {(['gold', 'silver', 'bronze'] as const).map((k, i) => (
          <span key={k}>
            {MEDALS[3 - i]} {formatScore(def.medals[k], def.medals.unit)}
          </span>
        ))}
        {r?.best != null && <span className="mg-best">השיא שלך: {formatScore(r.best, def.medals.unit)}</span>}
      </div>
      <div className="row">
        <button className="btn primary" onClick={() => play(id)}>
          ▶ להתחיל
        </button>
        <button className="btn" onClick={close}>
          לא עכשיו
        </button>
      </div>
    </div>
  );
}

function ResultCard() {
  const result = useMiniGame((s) => s.result);
  if (!result) return null;
  const m = miniGameMeta(result.id);
  const def = miniGame(result.id);
  const close = () => useMiniGame.getState().set({ result: null });
  const failed = result.completed === false;
  return (
    <div className="mg-result-backdrop">
      <div className="mg-result" style={{ ['--mg' as string]: m.color }}>
        <div className="mg-result-medal">{failed ? '⏱️' : result.medal ? MEDALS[result.medal] : '🎉'}</div>
        <h2>
          {m.icon} {m.name}
        </h2>
        {!failed && result.medal > 0 && <div className="mg-result-sub">מדליית {MEDAL_NAMES[result.medal]}!</div>}
        <div className="mg-result-score">{formatScore(result.score, def.medals.unit)}</div>
        {result.record && <div className="mg-record">🏆 שיא חדש!</div>}
        {result.detail && <p className="mg-result-detail">{result.detail}</p>}
        {result.stats?.length ? (
          <dl className="mg-stats">
            {result.stats.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {!result.record && result.best != null && <p className="note">השיא שלך: {formatScore(result.best, def.medals.unit)}</p>}
        <div className="row">
          <button
            className="btn primary"
            onClick={() => {
              close();
              play(result.id);
            }}
          >
            🔁 עוד פעם
          </button>
          <button
            className="btn"
            onClick={() => {
              close();
              useMiniGame.getState().set({ menuOpen: true });
            }}
          >
            🎮 משחקים
          </button>
          <button className="btn" onClick={close}>
            לשכונה
          </button>
        </div>
      </div>
    </div>
  );
}

/** Everything a running round shows on screen. */
export function MiniGameHud() {
  const active = useMiniGame((s) => s.active);
  const hud = useMiniGame((s) => s.hud);
  const popups = useMiniGame((s) => s.popups);
  const banner = useMiniGame((s) => s.banner);
  const countdown = useMiniGame((s) => s.countdown);
  const nav = useMiniGame((s) => s.nav);
  const intro = useMiniGame((s) => s.intro);
  const m = active ? miniGameMeta(active) : null;
  const touch = useTouch();
  const hint = hud.hint && touch ? touchHint(hud.hint, active) : hud.hint;
  return (
    <>
      {m && (
        <div className="mg-hud" data-game={active} style={{ ['--mg' as string]: m.color }}>
          <div className="mg-hud-title">
            <span>{m.icon}</span> {m.name}
            <button className="mg-quit" title="יציאה מהמשחק (Esc)" onClick={() => engine()?.games.stop()}>
              ✕
            </button>
          </div>
          <div className="mg-hud-main">
            {hud.timer != null && <div className="mg-timer">⏱ {formatScore(Math.max(0, hud.timer), 'seconds')}</div>}
            {hud.score != null && (
              <div className="mg-score">
                <strong>{typeof hud.score === 'number' ? Math.round(hud.score).toLocaleString('he-IL') : hud.score}</strong>
                {hud.scoreLabel && <small>{hud.scoreLabel}</small>}
              </div>
            )}
          </div>
          {hud.lines?.map((l) => (
            <div key={l} className="mg-line">
              {l}
            </div>
          ))}
          {hud.bar && (
            <div className="mg-bar">
              {hud.bar.label && <span>{hud.bar.label}</span>}
              <i>
                <b
                  style={{
                    width: `${Math.max(0, Math.min(1, hud.bar.value)) * 100}%`,
                    background: hud.bar.danger != null && hud.bar.value >= hud.bar.danger ? '#e0402f' : hud.bar.color ?? 'var(--mg)',
                  }}
                />
              </i>
            </div>
          )}
        </div>
      )}
      {m && hud.combo && <div className="mg-combo">{hud.combo}</div>}
      {m && nav && (
        <div className="mg-nav">
          <span className="mg-nav-arrow" style={{ transform: `rotate(${nav.angle}rad)` }}>
            ⬆
          </span>
          <span>
            {nav.label ? `${nav.label} · ` : ''}
            {nav.meters} מ'
          </span>
        </div>
      )}
      {m && hud.card && (
        <div className="mg-info-card" style={hud.card.color ? { ['--mg' as string]: hud.card.color } : undefined}>
          <div className="mg-info-title">
            {hud.card.icon && <span>{hud.card.icon}</span>} {hud.card.title}
          </div>
          {hud.card.lines?.map((l, i) => (
            <div key={i} className="mg-info-line">
              {l}
            </div>
          ))}
        </div>
      )}
      {m && hud.choices && hud.choices.length > 0 && (
        <div className="mg-choices">
          {hud.choices.map((c) => (
            <button
              key={c.code + c.label}
              className={`mg-choice${c.on ? ' on' : ''}`}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => pressKey(c.code)}
            >
              {c.key && <kbd>{c.key}</kbd>}
              {c.icon && <span>{c.icon}</span>}
              {c.label}
            </button>
          ))}
        </div>
      )}
      {/* (a new hint is a new element: on a small touch screen it fades after a while) */}
      {m && hint && (
        <div key={hint} className="mg-hint">
          {hint}
        </div>
      )}
      <div className="mg-popups">
        {popups.map((p) => (
          <div key={p.id} className="mg-popup" style={p.color ? { color: p.color } : undefined}>
            {p.text}
          </div>
        ))}
      </div>
      {banner && (
        <div key={`banner-${banner.id}`} className="mg-banner">
          {banner.text}
        </div>
      )}
      {countdown && (
        <div key={`count-${countdown}`} className="mg-countdown">
          {countdown}
        </div>
      )}
      {active === 'driving' && (
        <Optional>
          <Suspense fallback={null}>
            <DrivingHud />
          </Suspense>
        </Optional>
      )}
      {intro && !active && <IntroCard id={intro} />}
      <ResultCard />
      <MiniGamesMenu />
      <MissionsHud />
      <DrivingInvite onPlay={() => play('driving')} />
    </>
  );
}

/** The 🎮 button (walk HUD and top bar); in the walk HUD the 📜 missions journal comes next to it. */
export function MiniGamesButton({ className = 'chip', compact = false }: { className?: string; compact?: boolean }) {
  return (
    <>
      <button className={className} onClick={() => useMiniGame.getState().set({ menuOpen: true })} title="משחקי השכונה">
        🎮{compact ? '' : ' משחקים'}
      </button>
      {!compact && <MissionsButton className={className} />}
    </>
  );
}
