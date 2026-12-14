/* The service worker: the game without the internet (see src/pwa/precache.ts). The build puts VERSION,
 * SHELL (the page and its code) and ASSETS (models / textures → content hash) in front of this file.
 *
 * - the shell is cached when the worker installs (one file at a time, mostly from the browser's cache),
 *   under a cache named after the version. The page is served from that cache (it matches the code
 *   cached with it); a new version installs in the background and waits until the player agrees to
 *   update (the page asks, see register.ts) or all tabs are closed. The previous shell stays cached
 *   for tabs that still run it.
 * - a new version's code (a few MB on every deploy) is fetched only while the line is free: the open page
 *   reports when it has nothing of its own to download, or a fast line (`{ type: 'line', free }`, see
 *   register.ts); with no page open, at once. If the line stays busy the install gives up after a few
 *   minutes – the files fetched so far stay cached – and the browser tries again at its next update check
 *   (the next visit, or the page's own check every half hour). The new version only ever activates
 *   complete.
 * - assets are cached as they are used (or all at once by "download for offline use", see offline.ts);
 *   a cached copy is used while its hash matches the build's, the network otherwise (the old copy
 *   when offline).
 * - responses carry `x-dhb-sw: hit | net` (the loader measures the connection on real downloads only).
 * Nothing here touches localStorage or the saved projects.
 */
/* global VERSION, SHELL, ASSETS */
const SHELL_CACHE = 'dhb-shell-' + VERSION;
const SHELL_PREFIX = 'dhb-shell-';
const ASSET_CACHE = 'dhb-assets';
/** shell versions kept: this one and the one before (lazy code of tabs still running it) */
const KEEP_SHELLS = 2;
/** an update waits this long (ms) at most for a free line before it gives up for now (browsers end an install after 5 min) */
const INSTALL_WAIT = 4 * 60_000;
/**
 * … but only for pages that report the line at all: a page of an older version never does, so when none has
 * spoken this long (ms) after the install began, the update does not wait for it (or it never would)
 */
const LINE_HEARD_WAIT = 10_000;

const scope = new URL(self.registration.scope);
const pageUrl = scope.href;
const indexUrl = new URL('index.html', scope).href;
const assetBase = new URL('assets/', scope).href;
const shellUrls = new Set(SHELL.map((p) => new URL(p, scope).href));
/** built files with a content hash in their name never change: an older version's copy will do */
const hashedName = (p) => /^assets\/.+-[\w-]{8}\.\w+$/.test(p);

const assetPath = (href) => (href.startsWith(assetBase) ? decodeURIComponent(href.slice(assetBase.length)) : null);

function mark(res, how) {
  const headers = new Headers(res.headers);
  headers.set('x-dhb-sw', how);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** what the open page last said about the line (see register.ts#reportLine) */
let lineFree = false;
/** an open page has reported the line (register.ts#reportLine) */
let lineHeard = false;
let lineWake = null;

/**
 * May the next file of an update be fetched? Yes once the page reports the line free, or when no page is
 * open; false when the deadline passed first.
 */
async function lineReady(deadline, began) {
  for (;;) {
    if (lineFree) return true;
    const pages = self.clients.matchAll ? await self.clients.matchAll({ type: 'window', includeUncontrolled: true }) : [];
    if (!pages.length) return true;
    // (only pages of an older version are open: they never report, so there is nothing to wait for)
    if (!lineHeard && Date.now() - began >= LINE_HEARD_WAIT) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => {
      const t = setTimeout(resolve, 1000);
      lineWake = () => {
        clearTimeout(t);
        resolve();
      };
    });
    lineWake = null;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // (an update: an older version serves the open pages meanwhile, so there is no hurry)
      const update = !!self.registration.active;
      const began = Date.now();
      const deadline = began + INSTALL_WAIT;
      // one at a time: the page is probably still busy with its own downloads
      for (const p of SHELL) {
        const url = new URL(p, scope).href;
        if (await cache.match(url)) continue;
        let res = hashedName(p) ? await caches.match(url) : undefined;
        if (!res) {
          if (update && !(await lineReady(deadline, began))) throw new Error('offline shell: the line stayed busy – later');
          res = await fetch(url, { cache: hashedName(p) ? 'default' : 'no-cache' });
          if (!res.ok) throw new Error(`offline shell: ${p} ${res.status}`);
        }
        await cache.put(url, res);
      }
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // (cache names come back in the order they were made: the newest last)
      const older = (await caches.keys()).filter((n) => n.startsWith(SHELL_PREFIX) && n !== SHELL_CACHE);
      for (const n of older.slice(0, Math.max(0, older.length - (KEEP_SHELLS - 1)))) await caches.delete(n);
      // assets the game no longer uses
      const assets = await caches.open(ASSET_CACHE);
      for (const req of await assets.keys()) {
        const p = assetPath(req.url);
        if (p === null || !(p in ASSETS)) await assets.delete(req);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const d = event.data;
  if (d === 'skip-waiting') self.skipWaiting();
  else if (d && d.type === 'line') {
    lineFree = !!d.free;
    lineHeard = true;
    if (lineFree && lineWake) lineWake();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range') || req.headers.has('x-dhb-offline')) return;
  const url = new URL(req.url);
  if (url.origin !== scope.origin || !url.href.startsWith(pageUrl) || url.search) return;
  const href = url.origin + url.pathname;
  if (href === pageUrl || href === indexUrl) {
    event.respondWith(page(req));
    return;
  }
  const asset = assetPath(href);
  if (asset !== null && asset in ASSETS) {
    event.respondWith(assetResponse(event, req, href, asset));
    return;
  }
  // the shell, or the code of an older version still running in another tab: any cache, else the network
  event.respondWith(
    (async () => {
      const hit = shellUrls.has(href) ? await (await caches.open(SHELL_CACHE)).match(href) : await caches.match(href);
      return hit ? mark(hit, 'hit') : fetch(req);
    })(),
  );
});

/** The page of this version (it matches the cached code); the network if it is not cached. */
async function page(req) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = (await cache.match(indexUrl)) || (await cache.match(pageUrl));
  if (hit) return hit;
  try {
    return await fetch(req);
  } catch (err) {
    const any = (await caches.match(indexUrl)) || (await caches.match(pageUrl));
    if (any) return any;
    throw err;
  }
}

async function assetResponse(event, req, href, path) {
  const cache = await caches.open(ASSET_CACHE);
  const hit = await cache.match(href);
  const want = ASSETS[path];
  if (hit && hit.headers.get('x-dhb-hash') === want) return mark(hit, 'hit');
  let res;
  try {
    res = await fetch(req);
  } catch (err) {
    // offline: an older copy is better than none
    if (hit) return mark(hit, 'hit');
    throw err;
  }
  if (res.status === 200 && (res.type === 'basic' || res.type === 'default')) {
    const copy = res.clone();
    event.waitUntil(
      (async () => {
        const headers = new Headers(copy.headers);
        headers.set('x-dhb-hash', want);
        await cache.put(href, new Response(await copy.blob(), { status: 200, headers }));
      })().catch(() => undefined),
    );
  }
  return mark(res, 'net');
}
