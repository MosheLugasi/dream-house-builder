import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWhole, LostRequest, untilThere } from '../src/assets/lost';

const body = (...parts: (string | number)[]) =>
  new ReadableStream<Uint8Array>({
    async start(c) {
      for (const p of parts) {
        if (typeof p === 'number') await new Promise((r) => setTimeout(r, p));
        else c.enqueue(new TextEncoder().encode(p));
      }
      c.close();
    },
  });
const text = (b: ArrayBuffer) => new TextDecoder().decode(b);

afterEach(() => vi.unstubAllGlobals());

describe('files on a line that drops now and then', () => {
  it('a lost request is asked for again until the file is there', async () => {
    let n = 0;
    const pauses: number[] = [];
    const got = await untilThere(
      async (lost) => {
        expect(lost).toBe(n);
        if (++n < 9) throw new LostRequest('gone');
        return 'here';
      },
      Infinity,
      async (lost, patient) => void (pauses.push(lost), expect(patient).toBe(true)),
    );
    expect(got).toBe('here');
    expect(pauses).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('a file that is not there is not asked for twice, and a bonus only a few times', async () => {
    let n = 0;
    await expect(untilThere(async () => { n++; throw new Error('404'); }, Infinity, async () => {})).rejects.toThrow('404');
    expect(n).toBe(1);
    n = 0;
    await expect(untilThere(async () => { n++; throw new LostRequest('gone'); }, 3, async () => {})).rejects.toThrow('gone');
    expect(n).toBe(3);
  });

  it('tells lost from missing', async () => {
    const answer = (r: () => Promise<Response>) => vi.stubGlobal('fetch', r);
    answer(async () => new Response('x', { status: 404 }));
    const missing = await fetchWhole('a', 1000).catch((e: unknown) => e);
    expect(missing).toBeInstanceOf(Error);
    expect(missing).not.toBeInstanceOf(LostRequest);
    for (const status of [429, 500, 503]) {
      answer(async () => new Response('x', { status }));
      await expect(fetchWhole('a', 1000)).rejects.toBeInstanceOf(LostRequest);
    }
    answer(async () => { throw new TypeError('Failed to fetch'); });
    await expect(fetchWhole('a', 1000)).rejects.toBeInstanceOf(LostRequest);
    answer(async () => new Response(new ReadableStream({ start: (c) => (c.enqueue(new Uint8Array(3)), setTimeout(() => c.error(new TypeError('cut off')), 5)) as unknown as void })));
    await expect(fetchWhole('a', 1000)).rejects.toBeInstanceOf(LostRequest);
  });

  it('a slow file is waited for as long as something arrives, a silent one is let go', async () => {
    const serve = (...parts: (string | number)[]) =>
      vi.stubGlobal('fetch', async (_: string, o: { signal: AbortSignal }) => {
        const res = new Response(body(...parts));
        const gone = new Promise<never>((_r, no) => o.signal.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))));
        const reader = res.body!.getReader();
        return { ok: true, status: 200, body: { getReader: () => ({ read: () => Promise.race([reader.read(), gone]) }) } };
      });
    serve('a', 60, 'b', 60, 'c', 60, 'd');
    expect(text((await fetchWhole('a', 120)).buf)).toBe('abcd');
    serve('a', 400, 'b');
    await expect(fetchWhole('a', 60)).rejects.toBeInstanceOf(LostRequest);
  });
});
