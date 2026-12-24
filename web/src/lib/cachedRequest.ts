import { persistentCache } from './db';

// 15 min — matches the edge API Cache-Control (max-age=900).
const DEFAULT_TTL = 900_000;
/** Requests with a longer TTL hold data that rarely changes (images, authors). */
const LIVE_TTL_LIMIT = 3_600_000;
/** The collector runs every two hours, so an older copy of live data is outdated. */
export const MAX_LIVE_STALE = 7_200_000;
/** An outdated copy is better than a long spinner on a very slow connection. */
export const MAX_WAIT_WITH_COPY = 8_000;

interface Entry {
  data: unknown;
  timestamp: number;
}

const memory = new Map<string, Entry>();
/** One request per key, whether a caller waits for it or it runs in the background. */
const inflight = new Map<string, Promise<unknown>>();

function refresh<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const request = (async () => {
    const data = await fetcher();
    const timestamp = Date.now();
    memory.set(key, { data, timestamp });
    await persistentCache.set(key, { data }, timestamp).catch(() => {});
    return data;
  })().finally(() => inflight.delete(key));
  inflight.set(key, request);
  return request;
}

/** The server answered that the request itself is wrong, e.g. 404 for a removed server. */
function isDefiniteError(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/**
 * Serves a fresh copy as is, and a slightly old one immediately while refreshing it in the
 * background. Live data older than two hours is not shown as current: the caller waits for
 * the network and gets the old copy only if the network fails or takes too long.
 */
export async function getCached<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttl = DEFAULT_TTL
): Promise<T> {
  let entry = memory.get(key);
  if (!entry || Date.now() - entry.timestamp >= ttl) {
    // persistentCache stores { data: { data: T }, timestamp }.
    const stored = await persistentCache.get<{ data: T }>(key).catch(() => null);
    if (stored?.data?.data !== undefined && (!entry || stored.timestamp > entry.timestamp)) {
      entry = { data: stored.data.data, timestamp: stored.timestamp };
      memory.set(key, entry);
    }
  }
  if (!entry) return refresh(key, fetcher);

  const copy = entry.data as T;
  const age = Date.now() - entry.timestamp;
  if (age < ttl) return copy;

  const request = refresh(key, fetcher);
  if (ttl > LIVE_TTL_LIMIT || age < MAX_LIVE_STALE) {
    request.catch(() => {}); // Keep the copy; background failures must not reach the UI.
    return copy;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(copy), MAX_WAIT_WITH_COPY);
  });
  try {
    return await Promise.race([request, timeout]);
  } catch (error) {
    if (isDefiniteError(error)) throw error;
    return copy;
  } finally {
    clearTimeout(timer);
  }
}
