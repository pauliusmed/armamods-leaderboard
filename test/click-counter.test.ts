import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ClickCounter } from '../web/click-counter.ts';

/** Fake Durable Object storage: klonuoja reikšmes kaip tikras storage serializavimas. */
class FakeStorage {
  private map = new Map<string, unknown>();
  async get<T>(key: string): Promise<T | undefined> {
    const value = this.map.get(key);
    return value === undefined ? undefined : structuredClone(value) as T;
  }
  async put(key: string, value: unknown): Promise<void> {
    this.map.set(key, structuredClone(value));
  }
}

function makeCounter() {
  return new ClickCounter({ storage: new FakeStorage() } as never);
}

async function increment(counter: ClickCounter, seed?: Record<string, number>) {
  const res = await counter.fetch(
    new Request('https://click-counter/increment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'click:nitrado', dayKey: 'click:nitrado:2027-01-01', seed }),
    })
  );
  assert.equal(res.status, 200);
  return res.json() as Promise<{ count: number; dayCount: number }>;
}

describe('ClickCounter', () => {
  it('seeds legacy KV counts once, then increments atomically', async () => {
    const counter = makeCounter();
    const first = await increment(counter, { 'click:nitrado': 41, 'click:nitrado:2027-01-01': 3 });
    assert.deepEqual(first, { count: 42, dayCount: 4 });
    // Antras seed'as negali perrašyti jau esamų skaitiklių.
    const second = await increment(counter, { 'click:nitrado': 41, 'click:nitrado:2027-01-01': 3 });
    assert.deepEqual(second, { count: 43, dayCount: 5 });
  });

  it('parallel increments never lose counts (the KV race is gone)', async () => {
    const counter = makeCounter();
    await Promise.all(Array.from({ length: 20 }, () => increment(counter)));
    const res = await counter.fetch(new Request('https://click-counter/counts'));
    const counts = (await res.json()) as Record<string, number>;
    assert.equal(counts['click:nitrado'], 20);
    assert.equal(counts['click:nitrado:2027-01-01'], 20);
  });

  it('/counts seed fills only missing keys', async () => {
    const counter = makeCounter();
    await increment(counter);
    const res = await counter.fetch(
      new Request('https://click-counter/counts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seed: { 'click:nitrado': 999, 'click:gtxgaming': 7 } }),
      })
    );
    const counts = (await res.json()) as Record<string, number>;
    assert.equal(counts['click:nitrado'], 1);
    assert.equal(counts['click:gtxgaming'], 7);
  });

  it('rejects increments without key/dayKey', async () => {
    const counter = makeCounter();
    const res = await counter.fetch(
      new Request('https://click-counter/increment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'click:nitrado' }),
      })
    );
    assert.equal(res.status, 400);
  });
});
