import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import worker from '../web/worker.ts';
import {
  fetchReforgerWorkshopPage,
  isValidReforgerModId,
} from '../web/functions/lib/workshop-fetch.ts';

/**
 * Saugumo hardening'o HTTP kontraktai: /admin/* auth, modId validacija,
 * body cap'ai, rate-limit prefiksai, CORS whitelist'as, workshop fetch guard'as.
 */

const SHELL = `<!doctype html><html><head><title>shell</title></head><body><div id="root"></div></body></html>`;
const TOKEN = 's3cret-token-for-test';
const ctx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

beforeEach(() => {
  (globalThis as { caches?: unknown }).caches = {
    default: { match: async () => undefined, put: async () => undefined },
    open: async () => ({ match: async () => undefined, put: async () => undefined }),
  };
});

function makeEnv(overrides: Record<string, unknown> = {}) {
  const entries: Record<string, string> = {
    'click:nitrado': '7',
    'click:empower:reforger': '11',
  };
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
        new Response(SHELL, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }),
    },
    PAGE_RATE_LIMITER: undefined,
    CLICK_COUNTER: undefined,
    ADMIN_TOKEN: undefined,
    ENVIRONMENT: 'test',
    ...overrides,
  };
}

async function call(env: ReturnType<typeof makeEnv>, path: string, init?: RequestInit) {
  return worker.fetch(new Request(`https://reforgermods.com${path}`, init), env as never, ctx);
}

describe('/admin/* auth', () => {
  it('503 (fail closed) kai ADMIN_TOKEN nenustatytas', async () => {
    const res = await call(makeEnv(), '/api/admin/clicks');
    assert.equal(res.status, 503);
  });

  it('401 be tokeno ir su neteisingu tokenu', async () => {
    const env = makeEnv({ ADMIN_TOKEN: TOKEN });
    assert.equal((await call(env, '/api/admin/clicks')).status, 401);
    assert.equal(
      (await call(env, '/api/admin/analytics')).status,
      401
    );
    const wrong = await call(env, '/api/admin/clicks', {
      headers: { Authorization: 'Bearer wrong' },
    });
    assert.equal(wrong.status, 401);
  });

  it('200 su teisingu Bearer tokenu (atsakymo forma nepakitusi)', async () => {
    const env = makeEnv({ ADMIN_TOKEN: TOKEN });
    const headers = { Authorization: `Bearer ${TOKEN}` };
    const clicks = await call(env, '/api/admin/clicks', { headers });
    assert.equal(clicks.status, 200);
    const body = (await clicks.json()) as { nitrado: number; empower: { total: number } };
    assert.equal(body.nitrado, 7);
    assert.equal(body.empower.total, 11);

    const analytics = await call(env, '/api/admin/analytics', { headers });
    assert.equal(analytics.status, 200);
  });
});

describe('modId validacija', () => {
  it('thumbnail su netikru ID = 400, scrape nevyksta', async () => {
    const res = await call(makeEnv(), '/api/mods/FAKEID123/thumbnail');
    assert.equal(res.status, 400);
  });

  it('isValidReforgerModId + fetchReforgerWorkshopPage guard (be tinklo)', async () => {
    assert.equal(isValidReforgerModId('6AD410684743A05C'), true);
    assert.equal(isValidReforgerModId('6ad410684743a05c'), true);
    assert.equal(isValidReforgerModId('FAKEID123'), false);
    assert.equal(isValidReforgerModId('6AD410684743A05CFF'), false);

    const original = globalThis.fetch;
    let calls = 0;
    (globalThis as { fetch: unknown }).fetch = async () => {
      calls++;
      throw new Error('network must not be called for invalid ids');
    };
    try {
      const page = await fetchReforgerWorkshopPage('FAKEID123');
      assert.deepEqual(page, { html: null, httpStatus: null });
      assert.equal(calls, 0);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe('body cap 256 KB', () => {
  it('didelis POST /storage/sizes = 413', async () => {
    const env = makeEnv({ ADMIN_TOKEN: TOKEN });
    const res = await call(env, '/api/storage/sizes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modIds: ['6AD410684743A05C'],
        pad: 'x'.repeat(300 * 1024),
      }),
    });
    assert.equal(res.status, 413);
  });

  it('tik netikri modId /storage/sizes = 400 su tikslią žinute', async () => {
    const env = makeEnv({ ADMIN_TOKEN: TOKEN });
    const res = await call(env, '/api/storage/sizes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modIds: ['FAKE', '../cache:mods:0'] }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error: string };
    assert.equal(body.error, 'No valid modIds provided');
  });

  it('daugiabaitis kūnas matuojamas baitais, ne simboliais (413)', async () => {
    const env = makeEnv({ ADMIN_TOKEN: TOKEN });
    // 200K kirilicos simbolių = 200K UTF-16 vienetų, bet ~400 KB UTF-8 baitų.
    const res = await call(env, '/api/storage/sizes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modIds: ['6AD410684743A05C'],
        pad: 'Я'.repeat(200 * 1024),
      }),
    });
    assert.equal(res.status, 413);
  });
});

describe('rate-limit prefiksai', () => {
  const rejectingLimiter = { limit: async () => ({ success: false }) };

  it('/mods, /servers, /sitemap ir exact root ribojami', async () => {
    const env = makeEnv({ PAGE_RATE_LIMITER: rejectingLimiter });
    for (const path of ['/', '/mods', '/servers', '/sitemap.xml']) {
      const res = await call(env, path);
      assert.equal(res.status, 429, path);
    }
  });
});

describe('CORS whitelist', () => {
  it('svetimas origin negauna savo ACAO; savas origin atspindimas', async () => {
    const env = makeEnv({ ADMIN_TOKEN: TOKEN });
    const evil = await call(env, '/api/admin/clicks', {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(evil.status, 401);
    assert.equal(evil.headers.get('access-control-allow-origin'), 'https://reforgermods.com');

    const own = await call(env, '/api/admin/clicks', {
      headers: { Origin: 'https://reforgermods.com' },
    });
    assert.equal(own.headers.get('access-control-allow-origin'), 'https://reforgermods.com');
  });
});
