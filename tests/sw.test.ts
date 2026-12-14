import { afterEach, describe, expect, it, vi } from 'vitest';
import { offlineManifest, serviceWorkerSource, type BuiltFile } from '../src/pwa/precache';
import template from '../src/pwa/sw-template.js?raw';

// The service worker (src/pwa/sw-template.js) run against an in-memory CacheStorage and a fake network.

const SCOPE = 'https://example.org/game/';

class FakeCache {
  entries = new Map<string, Response>();
  async match(req: string | Request): Promise<Response | undefined> {
    const r = this.entries.get(typeof req === 'string' ? req : req.url);
    return r?.clone();
  }
  async put(req: string | Request, res: Response): Promise<void> {
    this.entries.set(typeof req === 'string' ? req : req.url, res.clone());
  }
  async keys(): Promise<Request[]> {
    return [...this.entries.keys()].map((u) => new Request(u));
  }
  async delete(req: string | Request): Promise<boolean> {
    return this.entries.delete(typeof req === 'string' ? req : req.url);
  }
}

class FakeCaches {
  stores = new Map<string, FakeCache>();
  async open(name: string): Promise<FakeCache> {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache());
    return this.stores.get(name)!;
  }
  async keys(): Promise<string[]> {
    return [...this.stores.keys()];
  }
  async delete(name: string): Promise<boolean> {
    return this.stores.delete(name);
  }
  async match(req: string | Request): Promise<Response | undefined> {
    for (const c of this.stores.values()) {
      const r = await c.match(req);
      if (r) return r;
    }
    return undefined;
  }
}

/** `update`: an older version is active (pages it serves: `pages`) */
function worker(
  files: BuiltFile[],
  assets: BuiltFile[],
  caches: FakeCaches,
  net: { online: boolean; body: (url: string) => string; fetched: string[] },
  opts: { update?: boolean; pages?: () => number } = {},
) {
  const src = serviceWorkerSource(offlineManifest(files, assets), template);
  const handlers = new Map<string, (e: unknown) => void>();
  const self = {
    registration: { scope: SCOPE, active: opts.update ? {} : null },
    addEventListener: (type: string, fn: (e: unknown) => void) => handlers.set(type, fn),
    skipWaiting: () => undefined,
    clients: { claim: async () => undefined, matchAll: async () => Array.from({ length: opts.pages?.() ?? 0 }, () => ({})) },
  };
  const fetchFn = async (req: string | Request): Promise<Response> => {
    const url = typeof req === 'string' ? req : req.url;
    net.fetched.push(url.replace(SCOPE, ''));
    if (!net.online) throw new TypeError('Failed to fetch');
    return new Response(net.body(url), { status: 200 });
  };
  new Function('self', 'caches', 'fetch', src)(self, caches, fetchFn);
  const lifecycle = async (type: 'install' | 'activate') => {
    const waits: Promise<unknown>[] = [];
    handlers.get(type)!({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  /** what the page gets for a GET (null: the worker leaves it to the browser) */
  const get = async (path: string, headers: Record<string, string> = {}): Promise<Response | null> => {
    let answer: Promise<Response> | null = null;
    const waits: Promise<unknown>[] = [];
    handlers.get('fetch')!({ request: new Request(SCOPE + path, { headers }), respondWith: (p: Promise<Response>) => (answer = p), waitUntil: (p: Promise<unknown>) => waits.push(p) });
    if (!answer) return null;
    const res = await answer;
    await Promise.all(waits);
    return res;
  };
  const message = (data: unknown) => handlers.get('message')!({ data });
  return { lifecycle, get, message };
}

const shell = (tag: string): BuiltFile[] => [
  { path: 'index.html', size: 10, hash: 'i' + tag },
  { path: `assets/index-${tag.padEnd(8, 'x')}.js`, size: 10, hash: 'j' + tag },
  { path: 'manifest.webmanifest', size: 10, hash: 'm' },
];
const assets: BuiltFile[] = [{ path: 'plants/oak.glb', size: 20, hash: 'oak1' }];

describe('service worker', () => {
  it('caches the shell on install and plays offline: the page, its code and the assets used', async () => {
    const caches = new FakeCaches();
    const net = { online: true, body: (u: string) => `body of ${u.replace(SCOPE, '')}`, fetched: [] as string[] };
    const sw = worker(shell('a'), assets, caches, net);
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
    expect(net.fetched).toEqual(['', 'assets/index-axxxxxxx.js', 'index.html', 'manifest.webmanifest', 'offline-files.json']);
    // an asset used online is kept
    const first = await sw.get('assets/plants/oak.glb');
    expect(first!.headers.get('x-dhb-sw')).toBe('net');
    net.online = false;
    net.fetched.length = 0;
    expect(await (await sw.get(''))!.text()).toBe('body of index.html');
    const code = await sw.get('assets/index-axxxxxxx.js');
    expect(code!.headers.get('x-dhb-sw')).toBe('hit');
    const oak = await sw.get('assets/plants/oak.glb');
    expect(oak!.headers.get('x-dhb-sw')).toBe('hit');
    expect(await oak!.text()).toBe('body of assets/plants/oak.glb');
    expect(net.fetched).toEqual([]);
  });

  it('fetches an asset again when its content changed in a new version (the old copy offline)', async () => {
    const caches = new FakeCaches();
    const net = { online: true, body: () => 'v1', fetched: [] as string[] };
    await worker(shell('a'), assets, caches, net).get('assets/plants/oak.glb');
    const v2 = worker(shell('b'), [{ path: 'plants/oak.glb', size: 20, hash: 'oak2' }], caches, net);
    net.online = false;
    // offline: the older copy is better than none
    expect(await (await v2.get('assets/plants/oak.glb'))!.text()).toBe('v1');
    net.online = true;
    net.body = () => 'v2';
    const res = await v2.get('assets/plants/oak.glb');
    expect(res!.headers.get('x-dhb-sw')).toBe('net');
    expect(await (await v2.get('assets/plants/oak.glb'))!.text()).toBe('v2');
  });

  it('keeps the previous version for open tabs, drops older ones and assets no longer used', async () => {
    const caches = new FakeCaches();
    const net = { online: true, body: (u: string) => u, fetched: [] as string[] };
    for (const tag of ['a', 'b', 'c']) {
      const sw = worker(shell(tag), tag === 'c' ? [] : assets, caches, net);
      if (tag === 'a') await sw.get('assets/plants/oak.glb');
      await sw.lifecycle('install');
      await sw.lifecycle('activate');
    }
    const names = await caches.keys();
    expect(names.filter((n) => n.startsWith('dhb-shell-'))).toHaveLength(2);
    expect((await (await caches.open('dhb-assets')).keys()).length).toBe(0);
    // a tab still running version b loads its lazy code from b's cache
    net.online = false;
    const sw = worker(shell('c'), [], caches, net);
    expect((await sw.get('assets/index-bxxxxxxx.js'))!.headers.get('x-dhb-sw')).toBe('hit');
  });

  it('leaves other requests to the browser (other sites, queries, the offline download)', async () => {
    const net = { online: true, body: () => '', fetched: [] as string[] };
    const sw = worker(shell('a'), assets, new FakeCaches(), net);
    expect(await sw.get('assets/plants/oak.glb', { 'x-dhb-offline': '1' })).toBeNull();
    expect(await sw.get('index.html?x=1')).toBeNull();
  });

  describe('an update', () => {
    afterEach(() => void vi.useRealTimers());
    const v1 = async (caches: FakeCaches, net: { online: boolean; body: (u: string) => string; fetched: string[] }) => {
      const sw = worker(shell('a'), assets, caches, net);
      await sw.lifecycle('install');
      await sw.lifecycle('activate');
      net.fetched.length = 0;
    };

    it("fetches the new version's code only while the open page says the line is free", async () => {
      vi.useFakeTimers();
      const caches = new FakeCaches();
      const net = { online: true, body: (u: string) => u, fetched: [] as string[] };
      await v1(caches, net);
      const sw = worker(shell('b'), assets, caches, net, { update: true, pages: () => 1 });
      let done = false;
      // (the page is busy with its own downloads: nothing is fetched, however long it takes)
      sw.message({ type: 'line', free: false });
      const install = sw.lifecycle('install').then(() => void (done = true));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(net.fetched).toEqual([]);
      sw.message({ type: 'line', free: true });
      await vi.advanceTimersByTimeAsync(10);
      await install;
      expect(done).toBe(true);
      expect(net.fetched).toEqual(['', 'assets/index-bxxxxxxx.js', 'index.html', 'manifest.webmanifest', 'offline-files.json']);
    });

    it('gives up for now when the line stays busy, keeping what it fetched, and goes on later', async () => {
      vi.useFakeTimers();
      const caches = new FakeCaches();
      const net = { online: true, body: (u: string) => u, fetched: [] as string[] };
      await v1(caches, net);
      let sw = worker(shell('b'), assets, caches, net, { update: true, pages: () => 1 });
      // free for the first two files, then busy (the page started downloading again)
      let n = 0;
      net.body = (u: string) => {
        if (++n === 2) sw.message({ type: 'line', free: false });
        return u;
      };
      sw.message({ type: 'line', free: true });
      const failed = sw.lifecycle('install').then(
        () => false,
        () => true,
      );
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      expect(await failed).toBe(true);
      const got = net.fetched.length;
      expect(got).toBe(2);
      // the browser's next try (a new worker of the same version): no page open now – at once, without the files it has
      net.fetched.length = 0;
      sw = worker(shell('b'), assets, caches, net, { update: true, pages: () => 0 });
      await sw.lifecycle('install');
      expect(net.fetched.length).toBe(5 - got);
    });

    it('does not wait for an open page of an older version (it never reports the line)', async () => {
      vi.useFakeTimers();
      const caches = new FakeCaches();
      const net = { online: true, body: (u: string) => u, fetched: [] as string[] };
      await v1(caches, net);
      const sw = worker(shell('b'), assets, caches, net, { update: true, pages: () => 1 });
      let done = false;
      const install = sw.lifecycle('install').then(() => void (done = true));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(net.fetched).toEqual([]);
      await vi.advanceTimersByTimeAsync(10_000);
      await install;
      expect(done).toBe(true);
      expect(net.fetched).toHaveLength(5);
    });

    it('a first install does not wait', async () => {
      const net = { online: true, body: (u: string) => u, fetched: [] as string[] };
      const sw = worker(shell('a'), assets, new FakeCaches(), net, { pages: () => 1 });
      await sw.lifecycle('install');
      expect(net.fetched).toHaveLength(5);
    });
  });
});
