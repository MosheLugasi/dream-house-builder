import { describe, expect, it } from 'vitest';
import { loadPart } from '../src/assets/loadPart';

describe('parts of the program loaded on first use', () => {
  it('tries again when a request is lost', async () => {
    let n = 0;
    const got = await loadPart(async () => {
      if (++n < 3) throw new Error('lost');
      return 'here';
    }, [1, 1, 1]);
    expect(got).toBe('here');
    expect(n).toBe(3);
  });

  it('gives up in the end, so that the caller can go on without it', async () => {
    let n = 0;
    await expect(
      loadPart(async () => {
        n++;
        throw new Error('offline');
      }, [1, 1]),
    ).rejects.toThrow('offline');
    expect(n).toBe(3);
  });
});
