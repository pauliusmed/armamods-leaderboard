import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseShareRoute,
  pageUrl,
  modPreviewImageUrl,
  renderSsrFallback,
  buildServerShareMeta,
  buildShareMeta,
} from '../web/functions/lib/share-meta.ts';
import { buildServerIndex } from '../web/functions/lib/server-lookup.ts';
import { modServersBucketIndex, modServersBucketKey } from '../web/functions/lib/mod-servers-bundle.ts';
import { clearModuleCache } from '../web/functions/lib/module-cache.ts';

beforeEach(() => clearModuleCache());

describe('parseShareRoute', () => {
  it('parses reforger mod links', () => {
    const route = parseShareRoute('/mod/629B2BA37EFFD577');
    assert.deepEqual(route, { game: 'reforger', kind: 'mod', id: '629B2BA37EFFD577' });
  });

  it('parses arma3 server links', () => {
    const route = parseShareRoute('/arma3/server/12345');
    assert.deepEqual(route, { game: 'arma3', kind: 'server', id: '12345' });
  });
});

describe('share URLs', () => {
  it('builds canonical mod page URL', () => {
    assert.equal(
      pageUrl({ game: 'reforger', kind: 'mod', id: 'ABC' }),
      'https://reforgermods.com/mod/ABC'
    );
  });

  it('builds mod preview image API URL', () => {
    assert.match(modPreviewImageUrl('ABC', 'reforger'), /\/api\/og\/preview\/mod\/ABC/);
  });
});

describe('renderSsrFallback — matomas kūnas be JS', () => {
  it('modas: ID, autorius, dydis, summary ir co-deploy nuorodos matomame tekste', () => {
    const html = renderSsrFallback({
      title: 'Test Mod | Arma Reforger Mod Stats',
      description: 'Rank #1 · 10 players · 3 servers on BattleMetrics',
      url: 'https://reforgermods.com/mod/ABC',
      image: 'https://reforgermods.com/og-image.png',
      kind: 'mod',
      name: 'Test Mod',
      gameLabel: 'Arma Reforger',
      modId: 'ABCDEF0123456789',
      author: 'someauthor',
      sizeBytes: 104857600,
      players: 10,
      servers: 3,
      rank: 1,
      workshopSummary: 'A test rifle.',
      workshopDescription: 'A test rifle.',
      coDeployed: [{ id: '1111111111111111', name: 'Buddy Mod', count: 3 }],
      modServers: [
        { id: 'srv-9', name: 'Cool Server', players: 42, maxPlayers: 64, scenarioName: 'Everon', sqeRank: 3 },
      ],
    });

    assert.match(html, /<main data-ssr><h1>Test Mod<\/h1>/);
    assert.match(html, /<code>ABCDEF0123456789<\/code>/);
    assert.match(html, /Author: someauthor/);
    assert.match(html, /100\.0 MB/);
    assert.match(html, /A test rifle\./);
    assert.match(html, /href="https:\/\/reforgermods\.com\/mod\/1111111111111111">Buddy Mod<\/a>/);
    assert.match(html, /href="https:\/\/reforgermods\.com\/server\/srv-9">Cool Server<\/a>/);
    assert.match(html, /href="https:\/\/reforger\.armaplatform\.com\/workshop\/ABCDEF0123456789"/);
    assert.equal(html.includes('<noscript>'), false);
    assert.equal(html.includes('http-equiv="refresh"'), false);
  });

  it('serveris: scenarijus, tier ir modų sąrašas su ID filtruojant blogus įrašus', () => {
    const meta = buildServerShareMeta(
      {
        id: 'srv-1',
        name: 'Srv <One>',
        players: 5,
        maxPlayers: 32,
        sqeRank: 7,
        scenarioName: 'Everon',
        sqeTier: 'A',
        modpackKnownBytes: 52428800,
        mods: [
          { id: 'ABCDEF0123456789', name: 'Cool Mod' },
          { name: 'NoId Mod' },
          { id: '2222222222222222' },
        ],
      },
      { game: 'reforger', kind: 'server', id: 'srv-1' }
    );
    const html = renderSsrFallback(meta);

    assert.match(html, /<h1>Srv &lt;One><\/h1>/);
    assert.match(html, /Scenario: <strong>Everon<\/strong>/);
    assert.match(html, /SQE tier: <strong>A<\/strong>/);
    assert.match(html, /Mods \(1\)/);
    assert.match(html, /href="https:\/\/reforgermods\.com\/mod\/ABCDEF0123456789">Cool Mod<\/a>/);
    assert.equal(html.includes('NoId Mod'), false);
  });
});

describe('buildShareMeta — mod laukai iš įrašo + cached workshop copy', () => {
  function makeKv(entries: Record<string, string>) {
    return {
      get: async (key: string, type?: string) => {
        const value = entries[key];
        if (value === undefined) return null;
        return type === 'json' ? JSON.parse(value) : value;
      },
    } as unknown as KVNamespace;
  }

  const MODREC = {
    id: '6AD410684743A05C',
    name: 'UAR-15',
    overallRank: 949,
    totalPlayers: 197,
    serverCount: 27,
    sizeBytes: 104857600,
    playerRank: 620,
    serverRank: 2129,
    coDeployed: [{ id: '5D0551624969C92E', name: 'Zeliks Character', count: 27 }],
  };

  it('papildo meta cached workshop copy ir autoriumi', async () => {
    const kv = makeKv({
      'cache:mods:meta': JSON.stringify({ chunks: 1 }),
      'cache:mods:0': JSON.stringify([MODREC]),
      'cache:mod-copy:reforger:6AD410684743A05C': JSON.stringify({
        summary: 'Ukrainian rifle.',
        description: 'Long description.',
      }),
      'cache:mod-author:reforger:6AD410684743A05C': 'someauthor',
      [modServersBucketKey('reforger', modServersBucketIndex('6AD410684743A05C'))]: JSON.stringify({
        '6AD410684743A05C': [
          { id: '38035681', name: 'Test Server', players: 64, maxPlayers: 128, scenarioName: 'Everon', sqeRank: 1 },
        ],
      }),
    });

    const meta = await buildShareMeta(kv, { game: 'reforger', kind: 'mod', id: '6AD410684743A05C' });
    assert.equal(meta?.name, 'UAR-15');
    assert.equal(meta?.author, 'someauthor');
    assert.equal(meta?.sizeBytes, 104857600);
    assert.equal(meta?.playerRank, 620);
    assert.equal(meta?.serverRank, 2129);
    assert.equal(meta?.workshopSummary, 'Ukrainian rifle.');
    assert.deepEqual(meta?.coDeployed, [{ id: '5D0551624969C92E', name: 'Zeliks Character', count: 27 }]);
    assert.deepEqual(meta?.modServers, [
      { id: '38035681', name: 'Test Server', players: 64, maxPlayers: 128, scenarioName: 'Everon', sqeRank: 1 },
    ]);
  });

  it('cache miss atveju workshop laukai lieka null (be live scrape)', async () => {
    const kv = makeKv({
      'cache:mods:meta': JSON.stringify({ chunks: 1 }),
      'cache:mods:0': JSON.stringify([MODREC]),
    });

    const meta = await buildShareMeta(kv, { game: 'reforger', kind: 'mod', id: '6AD410684743A05C' });
    assert.equal(meta?.workshopSummary, null);
    assert.equal(meta?.workshopDescription, null);
    assert.equal(meta?.author, null);
  });
});

describe('buildShareMeta — server lookup goes through ServerLookup', () => {
  const SHARDS = 6;

  function makeKv(entries: Record<string, string>) {
    const gets: string[] = [];
    return {
      gets,
      get: async (key: string, type?: string) => {
        gets.push(key);
        const value = entries[key];
        if (value === undefined) return null;
        return type === 'json' ? JSON.parse(value) : value;
      },
    } as unknown as KVNamespace & { gets: string[] };
  }

  const index = buildServerIndex(
    Array.from({ length: SHARDS }, (_, i) => [{ id: `srv-${i}` }])
  );

  function shardEntries(prefix: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (let i = 0; i < SHARDS; i++) {
      out[`${prefix}${i}`] = JSON.stringify([
        { id: `srv-${i}`, name: `Server ${i}`, players: 30, maxPlayers: 60, mods: [] },
      ]);
    }
    return out;
  }

  it('reads only the index-mapped shard, not all of them', async () => {
    const kv = makeKv({
      ...shardEntries('cache:servers:'),
      'cache:servers-index': JSON.stringify(index),
      'cache:servers:meta': JSON.stringify({ total: SHARDS, chunks: SHARDS }),
    });

    const meta = await buildShareMeta(kv, { game: 'reforger', kind: 'server', id: 'srv-4' });
    assert.equal(meta?.kind, 'server');
    assert.equal(meta?.name, 'Server 4');
    assert.match(meta?.description ?? '', /30\/60 players/);
    assert.deepEqual(kv.gets.filter((k) => /^cache:servers:\d+$/.test(k)), ['cache:servers:4']);
  });

  it('uses the :arma3 suffixed keys for arma3 routes', async () => {
    const kv = makeKv({
      ...shardEntries('cache:servers:arma3:'),
      'cache:servers-index:arma3': JSON.stringify(index),
      'cache:servers:meta:arma3': JSON.stringify({ total: SHARDS, chunks: SHARDS }),
    });

    const meta = await buildShareMeta(kv, { game: 'arma3', kind: 'server', id: 'srv-2' });
    assert.equal(meta?.name, 'Server 2');
    assert.deepEqual(kv.gets.filter((k) => /^cache:servers:arma3:\d+$/.test(k)), ['cache:servers:arma3:2']);
  });

  it('returns null for an unknown server id after exhausting the scan', async () => {
    const kv = makeKv({
      ...shardEntries('cache:servers:'),
      'cache:servers-index': JSON.stringify(index),
      'cache:servers:meta': JSON.stringify({ total: SHARDS, chunks: SHARDS }),
    });

    assert.equal(await buildShareMeta(kv, { game: 'reforger', kind: 'server', id: 'srv-none' }), null);
    // Nežinomas id prašo įrodyti neegzistavimo: indexas prašvaistoja, todėl
    // `findByIdWithScan()` eina į batched full-scan (visi SHARDS shardai).
    // Žinomas id kainuoja 1 shardą — kontrastą žiūrėk pirmuosiuose 2 testuose.
    assert.deepEqual(kv.gets.filter((k) => /^cache:servers:\d+$/.test(k)), [
      'cache:servers:0', 'cache:servers:1', 'cache:servers:2', 'cache:servers:3',
      'cache:servers:4', 'cache:servers:5',
    ]);
  });
});
