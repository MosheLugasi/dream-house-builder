/**
 * The installable, offline game (browser side): registers the service worker of a production build
 * (`sw.js`, written by the build: see vite.config.ts and sw-template.js), notices a new version waiting
 * and applies it when the player agrees, and keeps the browser's install prompt for the "install" button.
 *
 * The dev server has no worker (one left on the same address by a preview build is removed). Saved
 * projects and progress (localStorage) are never touched here.
 */
import { create } from 'zustand';
import { assetQueueStats, measuredMbps } from '../assets/loader';
import { AHEAD_MBPS } from '../assets/tiers';
import { flushSave } from '../store/store';
import { checkOfflineSet, offlineList, storedOfflineTier } from './offline';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaState {
  /** a service worker runs for this page (the game can be played offline) */
  ready: boolean;
  /** a newer version is installed and waits for a reload */
  update: boolean;
  /** the browser offers its own install dialog (Chromium-based browsers) */
  canPrompt: boolean;
  /** running as an installed app */
  installed: boolean;
  online: boolean;
}

const standalone = (): boolean =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

export const usePwa = create<PwaState>(() => ({
  ready: false,
  update: false,
  canPrompt: false,
  installed: standalone(),
  online: typeof navigator === 'undefined' || navigator.onLine !== false,
}));

let installPrompt: InstallPrompt | null = null;
let registration: ServiceWorkerRegistration | null = null;
let registering: Promise<ServiceWorkerRegistration | null> | null = null;
let reloading = false;
let lineTimer = 0;
/** the page's own downloads have been quiet this long (ms): a new version's code may use the line */
const LINE_QUIET_MS = 3000;

const supported = (): boolean => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && import.meta.env.PROD && location.protocol !== 'file:';

/** Call once at startup. */
export function startPwa(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt = e as InstallPrompt;
    usePwa.setState({ canPrompt: true });
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    usePwa.setState({ canPrompt: false, installed: true });
  });
  window.addEventListener('online', () => {
    usePwa.setState({ online: true });
    void registration?.update().catch(() => undefined);
  });
  window.addEventListener('offline', () => usePwa.setState({ online: false }));
  if (!('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD) {
    void navigator.serviceWorker.getRegistrations().then((rs) => {
      for (const r of rs) if ((r.active ?? r.waiting ?? r.installing)?.scriptURL.endsWith('/sw.js')) void r.unregister();
    });
    return;
  }
  if (!supported()) return;
  // a returning player: at once (it only checks for a new version); a first visit: once the page and
  // its first downloads are done (the worker then caches the code, mostly from the browser's cache)
  if (navigator.serviceWorker.controller) void ensureWorker();
  else afterFirstLoad(() => void ensureWorker());
}

function afterFirstLoad(fn: () => void): void {
  const t0 = performance.now();
  let quietSince = 0;
  const check = () => {
    const q = assetQueueStats();
    const busy = q.downloads > 0 || q.running > 0;
    const now = performance.now();
    if (busy) quietSince = 0;
    else if (!quietSince) quietSince = now;
    if ((quietSince && now - quietSince > 3000) || now - t0 > 90_000) fn();
    else setTimeout(check, 1000);
  };
  if (document.readyState === 'complete') setTimeout(check, 2000);
  else window.addEventListener('load', () => setTimeout(check, 2000), { once: true });
}

/** Register the worker (if not yet) and resolve once it is active. */
export function ensureWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!supported()) return Promise.resolve(null);
  const first = !navigator.serviceWorker.controller;
  registering ??= navigator.serviceWorker
    .register('./sw.js', { scope: './', updateViaCache: 'none' })
    .then(async (reg) => {
      watch(reg);
      await navigator.serviceWorker.ready;
      usePwa.setState({ ready: true });
      if (first) void keepUsedAssets();
      // files stored for offline play that the browser has cleared meanwhile: forget the set
      if (storedOfflineTier()) void offlineList().then((m) => m && checkOfflineSet(m)).catch(() => undefined);
      return reg;
    })
    .catch((err) => {
      console.warn('offline play unavailable', err);
      registering = null;
      return null;
    });
  return registering;
}

/**
 * The first worker starts after the first downloads: fetch the assets used so far again through it, so
 * that it keeps them (they come from the browser's cache: nothing is downloaded twice).
 */
async function keepUsedAssets(): Promise<void> {
  const sw = navigator.serviceWorker;
  if (!sw.controller) await new Promise<void>((done) => {
    sw.addEventListener('controllerchange', () => done(), { once: true });
    setTimeout(done, 10_000);
  });
  if (!sw.controller) return;
  const base = new URL('assets/', document.baseURI).href;
  const used = new Set(
    performance
      .getEntriesByType('resource')
      .map((e) => e.name)
      .filter((u) => u.startsWith(base) && /\.(webp|glb|bin|hdr)$/.test(u)),
  );
  for (const url of used) {
    try {
      await (await fetch(url)).arrayBuffer();
    } catch {
      return;
    }
  }
}

/**
 * While a new version installs, tell it (once a second) whether the line is free for its code: the page has
 * had nothing of its own to download for a moment, the line is fast, or the page is in the background
 * (sw-template.js#lineReady). On a phone hotspot the few MB of a deploy no longer compete with the
 * textures and models of the street the player is in.
 */
function reportLine(reg: ServiceWorkerRegistration): void {
  if (lineTimer) return;
  let quietSince = 0;
  const tick = () => {
    const w = reg.installing;
    if (!w) {
      clearInterval(lineTimer);
      lineTimer = 0;
      return;
    }
    const q = assetQueueStats();
    const now = performance.now();
    if (q.downloads > 0 || q.running > 0 || q.held) quietSince = 0;
    else if (!quietSince) quietSince = now;
    const quiet = quietSince > 0 && now - quietSince >= LINE_QUIET_MS;
    const fast = (measuredMbps() ?? 0) >= AHEAD_MBPS;
    w.postMessage({ type: 'line', free: quiet || fast || document.visibilityState === 'hidden' });
  };
  tick();
  lineTimer = window.setInterval(tick, 1000);
}

function watch(reg: ServiceWorkerRegistration): void {
  registration = reg;
  const waiting = () => {
    // (the very first worker activates by itself: nothing to update)
    if (reg.waiting && navigator.serviceWorker.controller) usePwa.setState({ update: true });
  };
  waiting();
  // (an update the browser started when the page opened, before this code ran)
  if (reg.installing) reportLine(reg);
  reg.addEventListener('updatefound', () => {
    reportLine(reg);
    const w = reg.installing;
    w?.addEventListener('statechange', () => {
      if (w.state === 'installed') waiting();
    });
  });
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) location.reload();
    // another tab updated: this one still runs the previous version (its code stays cached) until it reloads
    else if (hadController) usePwa.setState({ update: true });
    hadController = true;
  });
  // look for a new version now and then (the browser also does on every visit)
  setInterval(() => {
    if (navigator.onLine && document.visibilityState === 'visible') void reg.update().catch(() => undefined);
  }, 30 * 60_000);
}

/** The player agreed: save, switch to the new version and reload this tab (only this one). */
export function applyUpdate(): void {
  flushSave();
  const w = registration?.waiting;
  if (!w) {
    location.reload();
    return;
  }
  reloading = true;
  w.postMessage('skip-waiting');
  // (should the switch not come, reload anyway: the page is cached by the new worker once it is active)
  setTimeout(() => location.reload(), 4000);
}

/** Show the browser's install dialog. Returns whether the app was installed. */
export async function promptInstall(): Promise<boolean> {
  const p = installPrompt;
  if (!p) return false;
  installPrompt = null;
  usePwa.setState({ canPrompt: false });
  await p.prompt();
  return (await p.userChoice).outcome === 'accepted';
}
