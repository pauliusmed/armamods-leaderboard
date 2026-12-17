import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import worker from '../web/worker.ts';
import { buildServerIndex } from '../web/functions/lib/server-lookup.ts';
import { clearModuleCache } from '../web/functions/lib/module-cache.ts';

/**
 * /badge/server/:id — anksčiau kraudavo VISUS shard tekstus vienu Promise.all
 * (~14 × 5 MB), t. y. stovėjo exceededMemory rizika kiekvieną kartą.
 * Dabar eina per ServerLookup: indeksas → 1 shard'as; stale indeksas →
 * batched scan fallback (sena „rasti bet kur\" semantika išlieka).
 */

const BADGE_SERVER = { id: 'srv-badge', name: 'Badge Server', sqeTier: 'S', sqeRank: 7, mods: [] };
const SHELL = `<!doctype html><html><head><title>shell</title></head><body><div id="root"></div></body></html>`;

let previousCaches: unknown;

beforeEach(() => {
  clearModuleCache();
  previousCaches ??= (globalThis as { caches?: unknown }).caches;
  (globalThis as { caches?: unknown }).caches = {
    default: { match: async () => undefined, put: async () => undefined },
    open: async () => ({ match: async () => undefined, put: async () => undefined }),
  };
});

function shardText(id: string) {
  return JSON.stringify([{ id, name: `Server ${id}`, mods: [] }]);
}

function makeEnv(entries: Record<string, string>, gets: string[]) {
  return {
    TRENDING_KV: {
      get: async (key: string, type?: string) => {
        gets.push(key);
        const value = entries[key];
        if (value === undefined) return null;
        return type === 'json' ? JSON.parse(value) : value;
      },
    },
    HISTORY_BUCKET: null,
    ASSETS: {
      fetch: async () => new Response(SHELL, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }),
    },
    PAGE_RATE_LIMITER: undefined,
    ENVIRONMENT: 'test',
  };
}

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;
const shardGets = (gets: string[]) => gets.filter((k) => /^cache:servers:\d+$/.test(k));

async function getBadge(env: ReturnType<typeof makeEnv>, id: string) {
  const response = await worker.fetch(
    new Request(`https://reforgermods.com/api/badge/server/${id}`, { method: 'GET' }),
    env as never,
    ctx
  );
  return { response, body: await response.text() };
}

describe('/badge/server/:id — ServerLookup kelias', () => {
  const entries = {
    'cache:servers:meta': JSON.stringify({ total: 3, chunks: 3 }),
    'cache:servers:0': shardText('other-0'),
    'cache:servers:1': shardText('other-1'),
    'cache:servers:2': JSON.stringify([BADGE_SERVER]),
  };

  it('loads only the indexed shard, not every shard', async () => {
    const gets: string[] = [];
    const index = buildServerIndex([[{ id: 'other-0' }], [{ id: 'other-1' }], [BADGE_SERVER]]);
    const env = makeEnv({ ...entries, 'cache:servers-index': JSON.stringify(index) }, gets);

    const { response, body } = await getBadge(env, 'srv-badge');

    assert.equal(response.status, 200);
    assert.ok((response.headers.get('Content-Type') ?? '').includes('image/svg+xml'));
    assert.ok(body.includes('Badge Server'));
    assert.deepEqual(shardGets(gets), ['cache:servers:2']);
  });

  it('finds the server via scan fallback when the index is stale', async () => {
    const gets: string[] = [];
    const staleIndex = buildServerIndex([[{ id: 'other-0' }], [{ id: 'other-1' }], []]);
    const env = makeEnv({ ...entries, 'cache:servers-index': JSON.stringify(staleIndex) }, gets);

    const { response, body } = await getBadge(env, 'srv-badge');

    assert.equal(response.status, 200);
    assert.ok(body.includes('Badge Server'));
    assert.ok(shardGets(gets).includes('cache:servers:2'));
  });

  it('returns 404 for an unknown server id', async () => {
    const gets: string[] = [];
    const index = buildServerIndex([[{ id: 'other-0' }], [{ id: 'other-1' }], [BADGE_SERVER]]);
    const env = makeEnv({ ...entries, 'cache:servers-index': JSON.stringify(index) }, gets);

    const { response, body } = await getBadge(env, 'srv-missing');

    assert.equal(response.status, 404);
    assert.equal(body, 'Server not found');
  });
});
