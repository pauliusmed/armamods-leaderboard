import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCached, MAX_LIVE_STALE, MAX_WAIT_WITH_COPY } from './cachedRequest';
import { persistentCache } from './db';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
let n = 0;

/** A key with a copy of the given age, as left by an earlier visit. */
async function visited(age: number): Promise<string> {
  const key = `key-${n++}`;
  await persistentCache.set(key, { data: 'old' }, Date.now() - age);
  return key;
}

afterEach(() => vi.useRealTimers());

describe('getCached', () => {
  it('returns a fresh copy without a request', async () => {
    const fetcher = vi.fn(async () => 'new');
    expect(await getCached(await visited(MINUTE), fetcher)).toBe('old');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('shows a slightly old copy at once and refreshes it for the next read', async () => {
    const key = await visited(30 * MINUTE);
    const fetcher = vi.fn(async () => 'new');
    expect(await getCached(key, fetcher)).toBe('old');
    await vi.waitFor(async () => expect(await getCached(key, fetcher)).toBe('new'));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('waits for new live data when the copy is older than two hours, with one request', async () => {
    const key = await visited(MAX_LIVE_STALE + MINUTE);
    const fetcher = vi.fn(async () => 'new');
    expect(await Promise.all([getCached(key, fetcher), getCached(key, fetcher)])).toEqual(['new', 'new']);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('falls back to the old copy when the network fails', async () => {
    const offline = async () => { throw new Error('Network Error'); };
    expect(await getCached(await visited(DAY), offline)).toBe('old');
    const down = async () => { throw { response: { status: 503 } }; };
    expect(await getCached(await visited(DAY), down)).toBe('old');
  });

  it('reports a missing page instead of showing its old copy', async () => {
    const gone = async () => { throw { response: { status: 404 } }; };
    await expect(getCached(await visited(DAY), gone)).rejects.toEqual({ response: { status: 404 } });
  });

  it('stops waiting on a very slow connection', async () => {
    const key = await visited(DAY);
    const realTimeout = setTimeout;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const result = getCached(key, () => new Promise<string>(() => {}));
    while (vi.getTimerCount() === 0) await new Promise((resolve) => realTimeout(resolve, 1));
    await vi.advanceTimersByTimeAsync(MAX_WAIT_WITH_COPY);
    expect(await result).toBe('old');
  });

  it('keeps serving old copies of data that rarely changes', async () => {
    expect(await getCached(await visited(3 * DAY), async () => 'new', DAY)).toBe('old');
  });
});
