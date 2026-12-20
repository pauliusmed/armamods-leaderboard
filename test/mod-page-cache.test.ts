import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import worker from '../web/worker';
import { clearModuleCache } from '../web/functions/lib/module-cache';
import { modServersBucketIndex, modServersBucketKey } from '../web/functions/lib/mod-servers-bundle';

/**
 * Kanoninis `/mod/:id` puslapis: tas pats kūnas žmogui, Googlebot'ui ir
 * social botams — SPA shell + head meta/JSON-LD + matomas SSR fallback
 * `#root` viduje. Anksčiau indeksuotojai gaudavo 2,3 KB thin share HTML
 * (tik title + viena eilutė), o žmogus — tuščią SPA shell be meta.
 */

const SHELL = `<!doctype html><html><head>
    <meta charset="UTF-8" />
    <title>Arma Mods - Real-time Analytics & Trends</title>
    <meta name="description" content="global" />
    <meta property="og:title" content="global" />
  </head><body><div id="root"></div></body></html>`;

const MODREC = {
  id: '6AD410684743A05C',
  name: 'UAR-15',
  overallRank: 949,
  totalPlayers: 197,
  serverCount: 27,
  author: 'recordauthor',
  sizeBytes: 309113945,
  playerRank: 620,
  serverRank: 2129,
  coDeployed: [{ id: '5D0551624969C92E', name: 'Zeliks Character', count: 27 }],
};

const KV_ENTRIES: Record<string, string> = {
  'cache:mods:meta': JSON.stringify({ chunks: 1 }),
  'cache:mods:0': JSON.stringify([MODREC]),
  'cache:mod-copy:reforger:6AD410684743A05C': JSON.stringify({
    summary: 'Ukrainian UAR-15 rifle.',
    description: 'Long description.',
  }),
  'cache:mod-author:reforger:6AD410684743A05C': 'someauthor',
  [modServersBucketKey('reforger', modServersBucketIndex(MODREC.id))]: JSON.stringify({
    [MODREC.id]: [
      { id: '38035681', name: 'Test Server', players: 64, maxPlayers: 128, scenarioName: 'Everon', sqeRank: 1 },
    ],
  }),
};

const KV_WITHOUT_WORKSHOP: Record<string, string> = {
  'cache:mods:meta': JSON.stringify({ chunks: 1 }),
  'cache:mods:0': JSON.stringify([MODREC]),
};

let previousCaches: unknown;

beforeEach(() => {
  clearModuleCache();
  previousCaches ??= (globalThis as { caches?: unknown }).caches;
  (globalThis as { caches?: unknown }).caches = {
    default: { match: async () => undefined, put: async () => undefined },
    open: async () => ({ match: async () => undefined, put: async () => undefined }),
  };
});

function makeEnv(entries: Record<string, string> = KV_ENTRIES) {
  return {
    TRENDING_KV: {
      get: async (key: string, type?: string) => {
        const value = entries[key];
        if (value === undefined) return null;
        return type === 'json' ? JSON.parse(value) : value;
      },
    },
    HISTORY_BUCKET: null,
    ASSETS: {
      fetch: async () =>
        new Response(SHELL, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=0, must-revalidate',
          },
        }),
    },
    PAGE_RATE_LIMITER: undefined,
    ENVIRONMENT: 'test',
  };
}

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as unknown as ExecutionContext;

const UA = {
  chrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
  googlebot:
    'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.8010.52 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  discord: 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
};

async function get(path: string, userAgent: string, entries?: Record<string, string>) {
  const response = await worker.fetch(
    new Request(`https://reforgermods.com${path}`, { method: 'GET', headers: { 'user-agent': userAgent } }),
    makeEnv(entries) as never,
    ctx
  );
  return { response, body: await response.text() };
}

describe('/mod/:id — kanoninis kūnas', () => {
  it('žmogus, Googlebot ir Discordbot gauna IDENTIŠKĄ HTML su meta ir matomu turiniu', async () => {
    const human = await get('/mod/6AD410684743A05C', UA.chrome);
    const bot = await get('/mod/6AD410684743A05C', UA.googlebot);
    const discord = await get('/mod/6AD410684743A05C', UA.discord);

    assert.equal(bot.body, human.body, 'Googlebot kūnas turi būti toks pat kaip žmogaus');
    assert.equal(discord.body, human.body, 'Discordbot kūnas turi būti toks pat kaip žmogaus');
    for (const { response } of [human, bot, discord]) {
      assert.equal(
        response.headers.get('Cache-Control'),
        'public, max-age=300, stale-while-revalidate=3600'
      );
    }

    for (const { body } of [human, bot]) {
      assert.ok(body.includes('<title data-ssr>UAR-15 | Arma Reforger Mod Stats</title>'));
      assert.ok(body.includes('rel="canonical" href="https://reforgermods.com/mod/6AD410684743A05C"'));
      assert.ok(body.includes('application/ld+json'), 'JSON-LD');
      assert.ok(body.includes('<div id="root"><main data-ssr>'), 'SSR fallback šaknies viduje');
      assert.ok(body.includes('<h1>UAR-15</h1>'));
      assert.ok(body.includes('<code>6AD410684743A05C</code>'), 'mod ID matomame tekste');
      assert.ok(body.includes('Ukrainian UAR-15 rifle.'), 'workshop summary iš KV cache');
      assert.ok(body.includes('Author: recordauthor'));
      assert.ok(
        body.includes('href="https://reforgermods.com/mod/5D0551624969C92E"'),
        'co-deploy nuoroda į kitą modą'
      );
      assert.ok(
        body.includes('href="https://reforgermods.com/server/38035681">Test Server</a>'),
        'serverio nuoroda iš mod-servers bundle'
      );
      assert.ok(
        body.includes('href="https://reforger.armaplatform.com/workshop/6AD410684743A05C"'),
        'nuoroda į Workshop'
      );
      assert.equal(body.includes('<noscript>'), false);
      assert.equal(body.includes('http-equiv="refresh"'), false);
      assert.equal(body.includes('content="global"'), false, 'globalus shell meta pakeistas');
      assert.equal(body.match(/<title/g)?.length, 1, 'tik vienas <title>');
    }
  });

  it('be workshop cache įrašų puslapis vis tiek renderinamas (be live scrape)', async () => {
    const { response, body } = await get('/mod/6AD410684743A05C', UA.googlebot, KV_WITHOUT_WORKSHOP);
    assert.equal(response.status, 200);
    assert.ok(body.includes('<h1>UAR-15</h1>'));
    assert.equal(body.includes('Ukrainian UAR-15 rifle.'), false);
  });

  it('nerastas modas: SPA shell su ta pačia 300 s politika', async () => {
    const { response, body } = await get('/mod/0000000000000000', UA.chrome);
    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get('Cache-Control'),
      'public, max-age=300, stale-while-revalidate=3600'
    );
    assert.ok(body.includes('<div id="root"></div>'));
  });
});
