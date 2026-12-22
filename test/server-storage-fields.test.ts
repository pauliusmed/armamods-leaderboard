/** /servers/:id/storage atneša modų lentelės laukus — kad naršyklė nesiųstų užklausų kiekvienam modui. */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../web/worker.ts';
import { buildServerIndex } from '../web/functions/lib/server-lookup.ts';
import { clearModuleCache } from '../web/functions/lib/module-cache.ts';
import {
  buildModFieldsBundle,
  clearModFieldsModuleCache,
  modFieldsBundleCacheKey,
} from '../web/functions/lib/mod-fields-bundle.ts';

const SERVER = { id: 's1', name: 'S', mods: [{ id: 'AAA', name: 'A' }, { id: 'BBB', name: 'B' }] };
const BUNDLE_KEY = modFieldsBundleCacheKey('reforger');
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;

beforeEach(() => {
  clearModuleCache();
  clearModFieldsModuleCache();
  const cache = { match: async () => undefined, put: async () => undefined };
  (globalThis as { caches?: unknown }).caches = { default: cache, open: async () => cache };
});

async function getMods(entries: Record<string, unknown>) {
  const gets: string[] = [];
  const env = {
    TRENDING_KV: {
      get: async (key: string, type?: string) => {
        gets.push(key);
        const value = entries[key];
        if (value === undefined) return null;
        return type === 'json' ? value : JSON.stringify(value);
      },
    },
  };
  const response = await worker.fetch(
    new Request('https://reforgermods.com/api/servers/s1/storage'),
    env as never,
    ctx
  );
  assert.equal(response.status, 200);
  const body = (await response.json()) as { data: { mods: Record<string, unknown>[] } };
  return { gets, mods: body.data.mods };
}

const base = {
  'cache:servers:meta': { total: 1, chunks: 1 },
  'cache:servers:0': [SERVER],
  'cache:servers-index': buildServerIndex([[SERVER]]),
};

describe('server storage row fields', () => {
  it('prideda autorių, paveikslėlį ir būseną vienu bundle read\'u', async () => {
    const bundle = buildModFieldsBundle(
      [{ id: 'AAA', author: 'Maker', thumbnail: 'https://cdn/a.jpg', workshopStatus: 'available' }],
      null
    );
    const { gets, mods } = await getMods({ ...base, [BUNDLE_KEY]: bundle });
    assert.equal(mods[0].author, 'Maker');
    assert.equal(mods[0].thumbnail, 'https://cdn/a.jpg');
    assert.equal(mods[0].workshopStatus, 'available');
    assert.equal(mods[1].author, undefined);
    assert.equal(gets.filter((key) => key === BUNDLE_KEY).length, 1);
  });

  it('be bundle\'o atsakymas lieka veikiantis', async () => {
    const { mods } = await getMods(base);
    assert.equal(mods.length, 2);
    assert.equal(mods[0].author, undefined);
  });
});
