import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { cached, clearModuleCache } from '../web/functions/lib/module-cache.ts';
import { withFullScanSlot } from '../web/functions/lib/chunked-scan.ts';

describe('module-cache', () => {
  beforeEach(() => clearModuleCache());

  it('grąžina cache-intą reikšmę ir nebekviečia loaderio per TTL', async () => {
    let calls = 0;
    const loader = async () => {
      calls += 1;
      return { n: calls };
    };

    const first = await cached('same-key', 1000, loader);
    const second = await cached('same-key', 1000, loader);

    assert.equal(first, second);
    assert.equal(calls, 1);
  });

  it('po TTL įkelia iš naujo', async () => {
    let calls = 0;
    const loader = async () => {
      calls += 1;
      return calls;
    };

    await cached('ttl-key', 10, loader);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const refreshed = await cached('ttl-key', 10, loader);

    assert.equal(refreshed, 2);
    assert.equal(calls, 2);
  });

  it('rejected load-as cache-as neišsaugomas', async () => {
    let calls = 0;
    const loader = async () => {
      calls += 1;
      if (calls === 1) throw new Error('boom');
      return 'ok';
    };

    await assert.rejects(() => cached('error-key', 1000, loader));
    assert.equal(await cached('error-key', 1000, loader), 'ok');
    assert.equal(calls, 2);
  });

  it('lygiagretūs kvietimai įkelia tik vieną kartą', async () => {
    let calls = 0;
    const loader = async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return calls;
    };

    const [a, b] = await Promise.all([
      cached('concurrent-key', 1000, loader),
      cached('concurrent-key', 1000, loader),
    ]);

    assert.equal(a, 1);
    assert.equal(b, 1);
    assert.equal(calls, 1);
  });

  it('clearModuleCache(prefix) išvalo tik prefiksą', async () => {
    let aCalls = 0;
    let bCalls = 0;
    const aLoader = async () => {
      aCalls += 1;
      return aCalls;
    };
    const bLoader = async () => {
      bCalls += 1;
      return bCalls;
    };

    await cached('prefix:a', 1000, aLoader);
    await cached('prefix:b', 1000, bLoader);
    clearModuleCache('prefix:a');
    await cached('prefix:a', 1000, aLoader);
    await cached('prefix:b', 1000, bLoader);

    assert.equal(aCalls, 2);
    assert.equal(bCalls, 1);
  });

  it('nutraukto requesto loaderis nesustabdo kitų kvietimų', { timeout: 10_000 }, async () => {
    // Nutrauktas requestas: jo loaderis niekada neužsibaigia.
    void cached('stuck-key', 60_000, () => new Promise<string>(() => {}));
    assert.equal(await cached('stuck-key', 60_000, async () => 'ok'), 'ok');
    assert.equal(await cached('stuck-key', 60_000, async () => 'neturi būti kviečiamas'), 'ok');
  });
});

describe('withFullScanSlot', () => {
  it('skenavimai vyksta po vieną, klaida atlaisvina eilę', async () => {
    let active = 0;
    let peak = 0;
    const scan = () => withFullScanSlot(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
    });
    await Promise.all([scan(), scan(), scan()]);
    assert.equal(peak, 1);
    await assert.rejects(() => withFullScanSlot(async () => { throw new Error('boom'); }));
    assert.equal(await withFullScanSlot(async () => 'ok'), 'ok');
  });

  it('nutrauktas skenavimas eilės neužblokuoja visam laikui', { timeout: 10_000 }, async () => {
    void withFullScanSlot(() => new Promise<void>(() => {}));
    assert.equal(await withFullScanSlot(async () => 'ok'), 'ok');
  });
});
