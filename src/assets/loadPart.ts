/**
 * Fetch a part of the program that is loaded on first use. On a phone's hotspot a request is easily lost:
 * try again a few times before giving up (the promise then rejects, and the caller goes on without it).
 */
export async function loadPart<T>(load: () => Promise<T>, waits: readonly number[] = [500, 1500, 4000]): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await load();
    } catch (error) {
      if (i >= waits.length) throw error;
      await new Promise((r) => setTimeout(r, waits[i]));
    }
  }
}
