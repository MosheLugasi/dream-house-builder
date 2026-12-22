import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { CrashGuard } from './ui/CrashGuard';
import { useStore } from './store/store';
import { useProgress } from './game/progress';
import { useWalk } from './store/walk';
import { useMiniGame } from './game/minigames/store';
import { useMissions } from './game/missions/store';
import { audio, audioReady } from './audio';
import { sound } from './audio/sound';
import { startPrebuilding } from './render3d/prebuild';
import { pauseFinishUpgrades } from './materials/finishes';
import { startPwa } from './pwa/register';
import { gaugeValues, systemTimes } from './render3d/render/frameStats';
import { budget, setBudget } from './render3d/render/budget';
import { assetQueueStats, assetTier } from './assets/loader';
import './ui/styles.css';
import './ui/small-screens.css';

// handy for debugging and automated checks
(window as unknown as { __store?: typeof useStore }).__store = useStore;
(window as unknown as { __progress?: typeof useProgress }).__progress = useProgress;
(window as unknown as { __walk?: typeof useWalk }).__walk = useWalk;
(window as unknown as { __minigame?: typeof useMiniGame }).__minigame = useMiniGame;
(window as unknown as { __missionsUi?: typeof useMissions }).__missionsUi = useMissions;
// per-system frame times, levels and the frame budget (benchmarks, the performance overlay)
(window as unknown as { __perf?: object }).__perf = { systemTimes, gaugeValues, budget, setBudget, assetTier, assetQueueStats };
// development only: window.__cityDemo() lays a demo city district (src/dev/cityDemo.ts)
if (import.meta.env.DEV) void import('./dev/cityDemo').then((m) => m.installCityDemo(useStore));

// browsers only allow sound after a user gesture: wake both engines on the first one
const unlockAudio = (): void => {
  audio.unlock();
  sound.unlock();
  window.removeEventListener('pointerdown', unlockAudio);
  window.removeEventListener('keydown', unlockAudio);
};
window.addEventListener('pointerdown', unlockAudio);
window.addEventListener('keydown', unlockAudio);
// one mute for both engines and the HUD's 🔇: the synthesizer remembers it between visits
void audioReady.then((a) => {
  sound.setMuted(a.muted);
  useWalk.getState().set({ muted: a.muted });
});

if (new URLSearchParams(location.search).has('driveLab')) {
  const root = document.getElementById('root')!;
  root.textContent = 'טוען מסלול ניסוי…';
  void import('./dev/driveLab')
    .then((m) => m.openLab(root))
    .catch((error) => {
      console.error(error);
      root.innerHTML = 'טעינת המסלול נכשלה. <a href="./">חזרה למשחק</a>';
    });
} else {
  // build the 3D view's items and materials in idle time while the player is still in the 2D editor
  // (the finishes' full-resolution textures wait for the 3D view: see Engine)
  pauseFinishUpgrades(true);
  startPrebuilding(useStore);
  // installable, playable offline (production builds: see src/pwa/)
  startPwa();

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <CrashGuard>
        <App />
      </CrashGuard>
    </StrictMode>,
  );
}
