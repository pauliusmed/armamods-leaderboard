import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import worker from '../web/worker';
import { clearModuleCache } from '../web/functions/lib/module-cache';
import { parseListPage, parseListRoute } from '../web/functions/lib/list-ssr';

/**
 * Kanoniniai default list puslapiai: tas pats kūnas žmogui ir Googlebot'ui.
 * Reforger — iš precomputed (1 KV read); Arma3 — chunk0 fallback kaip /api.
 * Non-default query ir miss → SPA shell.
 */

const SHELL = `<!doctype html><html><head>
    <meta charset="UTF-8" />
    <title>Arma Mods - Real-time Analytics & Trends</title>
    <meta name="description" content="global" />
    <meta property="og:title" content="global" />
  </head><body><div id="root"></div></body></html>`;

const MODS = Array.from({ length: 26 }, (_, i) => ({
  id: `MOD${i}`,
  name: `Mod ${i}`,
  overallRank: i + 1,
  totalPlayers: 100 + i * 10,
  serverCount: i + 1,
}));

const SERVERS = Array.from({ length: 30 }, (_, i) => ({
  id: `srv-${i}`,
  name: `Server ${i}`,
  players: i,
  maxPlayers: 64,
  scenarioName: i % 2 ? 'Everon' : null,
  sqeRank: i + 1,
}));

const KV_ENTRIES: Record<string, string> = {
  'cache:page:mods:reforger:default': JSON.stringify({
    header: { generatedAt: '2026-12-18', pages: 2, pageSize: 24, total: 26 },
    mods: MODS,
  }),
  'cache:page:servers:reforger:default': JSON.stringify({
    header: { generatedAt: '2026-12-18', pages: 1, pageSize: 200, total: 30 },
    servers: SERVERS,
  }),
  'cache:mods:arma3:meta': JSON.stringify({ chunks: 1, total: 2 }),
  'cache:mods:arma3:0': JSON.stringify([
    { id: 'A2', name: 'Arma3 Mod B', overallRank: 2, totalPlayers: 5, serverCount: 1 },
    { id: 'A1', name: 'Arma3 Mod A', overallRank: 1, totalPlayers: 9, serverCount: 2 },
  ]),
  'cache:servers:arma3:meta': JSON.stringify({ chunks: 1, total: 2 }),
  'cache:servers:arma3:0': JSON.stringify([
    { id: 'asrv-low', name: 'Low Players', players: 1, maxPlayers: 32 },
    { id: 'asrv-high', name: 'High Players', players: 50, maxPlayers: 64 },
  ]),
  'cache:server_sqe:arma3': JSON.stringify({
    'asrv-low': { r: 1, p: 10 },
    'asrv-high': { r: 2, p: 5 },
  }),
};

beforeEach(() => {
  clearModuleCache();
  purgeCalls.length = 0;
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
      put: async (key: string, value: string) => {
        entries[key] = value;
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

const purgeCalls: Array<{ pathPrefixes?: string[] }> = [];

const ctx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
  cache: {
    purge: async (opts: { pathPrefixes?: string[] }) => {
      purgeCalls.push(opts);
      return { success: true };
    },
  },
} as unknown as ExecutionContext;

const UA = {
  chrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
  googlebot:
    'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.8010.52 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
};

async function get(path: string, userAgent: string, entries?: Record<string, string>) {
  const response = await worker.fetch(
    new Request(`https://reforgermods.com${path}`, { method: 'GET', headers: { 'user-agent': userAgent } }),
    makeEnv(entries) as never,
    ctx
  );
  return { response, body: await response.text() };
}

describe('parseListRoute / parseListPage', () => {
  it('atpažįsta realius list route\'us', () => {
    assert.deepEqual(parseListRoute('/'), { game: 'reforger', kind: 'mods', page: 1 });
    assert.deepEqual(parseListRoute('/servers'), { game: 'reforger', kind: 'servers', page: 1 });
    assert.deepEqual(parseListRoute('/arma3'), { game: 'arma3', kind: 'mods', page: 1 });
    assert.deepEqual(parseListRoute('/arma3/servers'), { game: 'arma3', kind: 'servers', page: 1 });
    assert.deepEqual(parseListRoute('/mods'), { game: 'reforger', kind: 'mods', page: 1 });
    assert.equal(parseListRoute('/trending'), null);
  });

  it('run_worker_first yra boolean true, be zone route, abiejuose wrangler failuose', () => {
    // Patternų forma prod'e root'o nematch'ina: bare "/" nematch'ina
    // root asset requesto, o "/*" edge glob'e reikalauja segmento
    // po slash'o (lokalus miniflare match'ina tuščią segmentą — todėl
    // worker.fetch testai šios skylės nematė). Exact root zone route'is
    // assets Worker'yje nelegalus (deploy klaida: route turi baigtis
    // /*) — kanoninis homepage yra /mods, kuris Workerį pasiekia
    // kaip /servers.
    for (const file of ['wrangler.toml', 'web/wrangler.toml']) {
      const cfg = readFileSync(file, 'utf8');
      const line = cfg.split('\n').find((l) => l.trim().startsWith('run_worker_first')) ?? '';
      assert.ok(line.includes('run_worker_first = true'), `${file}: tikimasi boolean run_worker_first`);
      assert.ok(!cfg.includes('pattern = "reforgermods.com/"'), `${file}: exact root route laužo deploy`);
    }
  });

  it('SSR leidžia tik page parametrą', () => {
    assert.equal(parseListPage(new URLSearchParams('')), 1);
    assert.equal(parseListPage(new URLSearchParams('page=2')), 2);
    assert.equal(parseListPage(new URLSearchParams('search=x')), null);
    assert.equal(parseListPage(new URLSearchParams('page=2&sortBy=name')), null);
    assert.equal(parseListPage(new URLSearchParams('page=0')), null);
    assert.equal(parseListPage(new URLSearchParams('page=abc')), null);
  });
});

describe('/ — mods list kanoninis kūnas', () => {
  it('žmogus ir Googlebot gauna IDENTIŠKĄ HTML su pirmo puslapio nuorodomis', async () => {
    const human = await get('/', UA.chrome);
    const bot = await get('/', UA.googlebot);
    assert.equal(bot.body, human.body);
    assert.equal(
      human.response.headers.get('Cache-Control'),
      'public, max-age=300, stale-while-revalidate=3600'
    );

    const { body } = human;
    assert.ok(body.includes('<title data-ssr>Arma Reforger Mods - Leaderboard</title>'));
    assert.ok(body.includes('rel="canonical" href="https://reforgermods.com/mods"'));
    assert.ok(body.includes('application/ld+json'), 'ItemList JSON-LD');
    assert.ok(body.includes('"numberOfItems":26'), 'numberOfItems = visas datasetas, ne puslapio slice');
    assert.ok(body.includes('<div id="root"><main data-ssr>'), 'SSR fallback šaknies viduje');
    assert.ok(body.includes('href="https://reforgermods.com/mod/MOD0">Mod 0</a>'));
    assert.ok(body.includes('href="https://reforgermods.com/mod/MOD23">Mod 23</a>'));
    assert.equal(body.includes('">Mod 24</a>'), false, '24-as modas priklauso 2 puslapiui');
    assert.equal((body.match(/href="https:\/\/reforgermods\.com\/mod\//g) ?? []).length, 24);
    assert.ok(body.includes('?page=2'), 'Next page nuoroda');
    assert.equal(body.includes('content="global"'), false);
    assert.equal(body.match(/<title/g)?.length, 1, 'tik vienas <title>');
    // Vienkartinis root Workers Cache purge'as suveikia ties pirmu
    // invocation'u (state izoliate) ir daugiau nebesikartoja.
    assert.equal(purgeCalls.length, 1);
    assert.deepEqual(purgeCalls[0], { pathPrefixes: ['/'] });
  });

  it('?page=2 rodo likusius įrašus su Previous nuoroda', async () => {
    const { body } = await get('/?page=2', UA.googlebot);
    assert.ok(body.includes('href="https://reforgermods.com/mod/MOD24">Mod 24</a>'));
    assert.ok(body.includes('href="https://reforgermods.com/mod/MOD25">Mod 25</a>'));
    assert.equal((body.match(/href="https:\/\/reforgermods\.com\/mod\//g) ?? []).length, 2);
    assert.ok(body.includes('?page=1'), 'Previous page nuoroda');
    assert.equal(body.includes('rel="next"'), false);
  });

  it('/mods: kanoninis mods listas servina SSR su canonical /mods', async () => {
    const human = await get('/mods', UA.chrome);
    const bot = await get('/mods', UA.googlebot);
    assert.equal(bot.body, human.body);
    assert.ok(human.body.includes('<link data-ssr rel="canonical" href="https://reforgermods.com/mods" />'));
    assert.ok(human.body.includes('<div id="root"><main data-ssr>'));
    assert.ok(human.body.includes('href="https://reforgermods.com/mod/MOD0">Mod 0</a>'));
  });

  it('non-default query ir tuščias puslapis krenta į SPA shell', async () => {
    const search = await get('/?search=zzz', UA.googlebot);
    assert.equal(search.body, SHELL);
    const beyond = await get('/?page=3', UA.googlebot);
    assert.equal(beyond.body, SHELL);
    const miss = await get('/', UA.googlebot, {});
    assert.equal(miss.body, SHELL, 'precomputed miss → SPA fallback');
  });
});

describe('/servers ir arma3 listai', () => {
  it('/servers: identiškas kūnas su serverių nuorodomis', async () => {
    const human = await get('/servers', UA.chrome);
    const bot = await get('/servers', UA.googlebot);
    assert.equal(bot.body, human.body);
    assert.ok(human.body.includes('<title data-ssr>Arma Reforger Servers - Live Network</title>'));
    assert.ok(human.body.includes('href="https://reforgermods.com/server/srv-0">Server 0</a>'));
    assert.ok(human.body.includes('Everon'), 'scenarijus matomame tekste');
    assert.equal((human.body.match(/href="https:\/\/reforgermods\.com\/server\//g) ?? []).length, 24);
  });

  it('/arma3: chunk0 fallback rūšiuoja pagal overallRank', async () => {
    const { body } = await get('/arma3', UA.googlebot);
    assert.ok(body.includes('<title data-ssr>Arma 3 Mods - Leaderboard</title>'));
    const aPos = body.indexOf('>Arma3 Mod A</a>');
    const bPos = body.indexOf('>Arma3 Mod B</a>');
    assert.ok(aPos >= 0 && bPos >= 0 && aPos < bPos, 'rank 1 prieš rank 2');
    assert.ok(body.includes('href="https://reforgermods.com/arma3/mod/A1"'));
  });

  it('/arma3/servers: SQE rikiavimas iš chunk0 + indexo', async () => {
    const { body } = await get('/arma3/servers', UA.googlebot);
    const lowPos = body.indexOf('>Low Players</a>');
    const highPos = body.indexOf('>High Players</a>');
    assert.ok(lowPos >= 0 && highPos >= 0 && lowPos < highPos, 'SQE #1 prieš #2, nepaisant players');
  });
});
