/** Shard'ai skaitomi po vieną: lygiagretus visų krovimas viršija 128 MB izoliato ribą. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { KVNamespace } from '@cloudflare/workers-types';
import { clearModuleCache } from '../web/functions/lib/module-cache.ts';
import { lookupModsByIds } from '../web/functions/lib/share-meta.ts';
import { findModInShards } from '../web/functions/lib/mod-lookup.ts';
import { loadListEntitiesFromKv } from '../web/functions/lib/sitemap-kv.ts';

function trackedKv(data: Record<string, unknown>) {
  const stats = { active: 0, peak: 0, reads: [] as string[] };
  const kv = {
    async get(key: string, type: string) {
      stats.reads.push(key);
      stats.peak = Math.max(stats.peak, ++stats.active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      stats.active--;
      const value = data[key];
      if (value === undefined) return null;
      return type === 'json' ? value : typeof value === 'string' ? value : JSON.stringify(value);
    },
  } as unknown as KVNamespace;
  return { kv, stats };
}

describe('shard memory', () => {
  it('sitemap: visi įrašai iš eilės, vienu metu vienas shard\'as, trūkstami ir sugadinti praleidžiami', async () => {
    const { kv, stats } = trackedKv({
      'cache:servers:meta': { chunks: 4 },
      'cache:servers:0': [{ id: '1' }, { id: '2' }],
      'cache:servers:1': '{sugadinta',
      'cache:servers:3': [{ id: '3' }],
    });
    const entities = await loadListEntitiesFromKv(kv, 'servers', 'reforger');
    assert.deepEqual(entities.map((e) => e.id), ['1', '2', '3']);
    assert.equal(stats.peak, 1);
  });

  it('mod lookup: praleidžia coDeployed nuorodą, randa pilną įrašą ir sustoja', async () => {
    const { kv, stats } = trackedKv({
      'm:0': [{ id: 'AAA', overallRank: 1, coDeployed: [{ id: 'BBB', name: 'B', count: 3 }] }],
      'm:1': [{ id: 'BBB', overallRank: 2, totalPlayers: 5 }],
      'm:2': [{ id: 'CCC', overallRank: 3 }],
    });
    const mod = await findModInShards(kv, 'm', 3, 'bbb');
    assert.equal(mod?.overallRank, 2);
    assert.deepEqual(stats.reads, ['m:0', 'm:1']);
    assert.equal(stats.peak, 1);
  });

  it('mod lookup: nežinomas id → null', async () => {
    const { kv } = trackedKv({ 'm:0': [{ id: 'AAA', overallRank: 1 }] });
    assert.equal(await findModInShards(kv, 'm', 2, 'ZZZ'), null);
  });

  it('batch lookup: coDeployed nuoroda nelaikoma modu, ieškoma kituose shard\'uose', async () => {
    clearModuleCache();
    const { kv, stats } = trackedKv({
      'cache:mods:meta': { chunks: 2 },
      'cache:mods:0': [{ id: 'AAA', overallRank: 1, coDeployed: [{ id: 'BBB', name: 'B', count: 3 }, { id: 'DDD', name: 'D', count: 1 }] }],
      'cache:mods:1': [{ id: 'BBB', overallRank: 2, totalPlayers: 5, sizeBytes: 9 }],
    });
    const found = await lookupModsByIds(kv, 'reforger', ['aaa', 'BBB', 'DDD']);
    assert.equal(found.get('AAA')?.overallRank, 1);
    assert.equal(found.get('BBB')?.totalPlayers, 5);
    assert.equal(found.has('DDD'), false);
    assert.equal(stats.peak, 1);
  });
});
