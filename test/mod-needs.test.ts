import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CHECKS,
  collectModNeeds,
  mergeModNeeds,
  pickModsToCheck,
  type ModNeeds,
} from '../web/functions/lib/mod-needs.js';
import { workshopNeeds } from '../web/functions/lib/workshop-api.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function answer(status: number, body: unknown): void {
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
}

describe('workshopNeeds', () => {
  it('reads direct and nested dependencies once', async () => {
    const core = { asset: { id: 'c0', name: 'Core' }, totalFileSize: 10, dependencies: [] };
    answer(200, { id: 'A', dependencies: [
      { asset: { id: 'b0', name: ' Pack ' }, totalFileSize: 0, dependencies: [core] }, core,
    ] });
    assert.deepEqual(await workshopNeeds('a'), { status: 'ok', needs: [
      { id: 'B0', name: 'Pack', sizeBytes: null },
      { id: 'C0', name: 'Core', sizeBytes: 10 },
    ] });
  });

  it('never turns an unknown answer into "needs nothing"', async () => {
    answer(200, { id: 'A' });
    assert.equal((await workshopNeeds('A')).status, 'error');
    answer(200, { id: 'A', dependencies: [{ id: 'B', name: 'Other shape' }] });
    assert.equal((await workshopNeeds('A')).status, 'error');
    answer(503, {});
    assert.equal((await workshopNeeds('A')).status, 'error');
    answer(404, {});
    assert.equal((await workshopNeeds('A')).status, 'missing');
  });
});

describe('mod needs file', () => {
  const existing: ModNeeds = {
    checked: { A: [100, ['CORE']], B: [92, []], C: [90, null], OLD: [60, ['GONE']] },
    info: { CORE: ['Core', 5], GONE: ['Gone', 1] },
  };

  it('checks new mods first, then the oldest, within the limit', () => {
    assert.deepEqual(pickModsToCheck(['a', 'b', 'c', 'new'], existing, 100), ['NEW', 'CORE', 'GONE', 'C', 'B']);
    const many = Array.from({ length: MAX_CHECKS + 50 }, (_, i) => `M${i}`);
    assert.equal(pickModsToCheck(many, null, 100).length, MAX_CHECKS);
  });

  it('merges results, drops old entries and keeps a known size', () => {
    const results = new Map([
      ['B', [{ id: 'CORE', name: 'Core 2', sizeBytes: null }]],
      ['A', null],
    ]);
    assert.deepEqual(mergeModNeeds(existing, results, 100), {
      checked: { A: [100, null], B: [100, ['CORE']], C: [90, null] },
      info: { CORE: ['Core 2', 5] },
    });
  });

  it('takes names and sizes of checked mods from the live list', () => {
    const live = new Map([
      ['B', { name: 'Beta', sizeBytes: 7 }],
      ['CORE', { name: 'Core', sizeBytes: null }],
      ['UNRELATED', { name: 'Other', sizeBytes: 9 }],
    ]);
    assert.deepEqual(mergeModNeeds(existing, new Map(), 89, live).info, {
      B: ['Beta', 7],
      CORE: ['Core', 5],
      GONE: ['Gone', 1],
    });
  });

  it('stops after repeated failures and records none of them', async () => {
    let calls = 0;
    const ids = Array.from({ length: 100 }, (_, i) => `M${i}`);
    const { results, failures } = await collectModNeeds(ids, async () => {
      calls++;
      return { status: 'error' };
    });
    assert.equal(results.size, 0);
    assert.equal(failures, calls);
    assert.equal(calls, 5);
  });
});
