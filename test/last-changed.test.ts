import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  attachLastChanged,
  buildPreviousMap,
  modRecordFingerprint,
  serverRecordFingerprint,
} from '../web/functions/lib/last-changed.ts';

const RUN_AT = '2026-12-20T00:00:00.000Z';
const OLD = '2026-12-01T00:00:00.000Z';

describe('modRecordFingerprint / attachLastChanged', () => {
  const base = {
    id: 'MOD1',
    name: 'Mod One',
    totalPlayers: 100,
    serverCount: 5,
    overallRank: 10,
    playerRank: 20,
    serverRank: 30,
    sizeBytes: 12345,
    author: 'someone',
    coDeployed: [{ id: 'MOD2', count: 3 }],
  };

  it('nepasikeitęs įrašas paveldi seną laiko žymą', () => {
    const prev = buildPreviousMap([{ ...base, lastChangedAt: OLD }], modRecordFingerprint);
    const rec: Record<string, unknown> = { ...base };
    attachLastChanged([rec], prev, modRecordFingerprint, RUN_AT);
    assert.equal(rec.lastChangedAt, OLD);
  });

  it('pasikeitęs laukas gauna run laiką', () => {
    const prev = buildPreviousMap([{ ...base, lastChangedAt: OLD }], modRecordFingerprint);
    const rec: Record<string, unknown> = { ...base, totalPlayers: 101 };
    attachLastChanged([rec], prev, modRecordFingerprint, RUN_AT);
    assert.equal(rec.lastChangedAt, RUN_AT);
  });

  it('coDeployed tvarka nekeičia fingerprint\'o (tik count pokytis)', () => {
    const a = { ...base, coDeployed: [{ id: 'B', count: 5 }, { id: 'A', count: 5 }] };
    const b = { ...base, coDeployed: [{ id: 'A', count: 5 }, { id: 'B', count: 5 }] };
    assert.equal(modRecordFingerprint(a), modRecordFingerprint(b));
    const c = { ...a, coDeployed: [{ id: 'B', count: 6 }, { id: 'A', count: 5 }] };
    assert.notEqual(modRecordFingerprint(a), modRecordFingerprint(c));
  });

  it('workshop copy laukai neįtraukti į fingerprint\'ą (scope: leaderboard laukai)', () => {
    const a = { ...base, workshopSummary: 'Old summary', workshopDescription: 'Old desc' };
    const b = { ...base, workshopSummary: 'New summary', workshopDescription: 'New desc' };
    assert.equal(modRecordFingerprint(a), modRecordFingerprint(b));
  });

  it('rank pokyčiai nekeičia fingerprint\'o (reliatyvus persimaišymas)', () => {
    const prev = buildPreviousMap([{ ...base, lastChangedAt: OLD }], modRecordFingerprint);
    const rec: Record<string, unknown> = { ...base, overallRank: 999, playerRank: 888, serverRank: 777 };
    attachLastChanged([rec], prev, modRecordFingerprint, RUN_AT);
    assert.equal(rec.lastChangedAt, OLD);
  });

  it('naujas įrašas ir negaliojanti ankstesnė žyma gauna run laiką', () => {
    const prev = buildPreviousMap([{ ...base, lastChangedAt: 'not-a-date' }], modRecordFingerprint);
    const same: Record<string, unknown> = { ...base };
    const fresh: Record<string, unknown> = { ...base, id: 'MOD9' };
    attachLastChanged([same, fresh], prev, modRecordFingerprint, RUN_AT);
    assert.equal(same.lastChangedAt, RUN_AT);
    assert.equal(fresh.lastChangedAt, RUN_AT);
  });
});

describe('serverRecordFingerprint', () => {
  it('modų tvarka neturi įtakos fingerprint\'ui', () => {
    const a = {
      id: 'srv1',
      name: 'Srv',
      players: 10,
      maxPlayers: 64,
      scenarioName: 'Everon',
      sqeRank: 5,
      mods: [{ id: 'M1' }, { id: 'M2' }],
    };
    const b = { ...a, mods: [{ id: 'M2' }, { id: 'M1' }] };
    assert.equal(serverRecordFingerprint(a), serverRecordFingerprint(b));
    const changed = { ...a, players: 11 };
    assert.notEqual(serverRecordFingerprint(a), serverRecordFingerprint(changed));
  });

  it('sqeRank pokytis nekeičia fingerprint\'o', () => {
    const srv = {
      id: 'srv1',
      name: 'Srv',
      players: 10,
      maxPlayers: 64,
      scenarioName: 'Everon',
      sqeRank: 5,
      sqeTier: 'A',
      mods: [{ id: 'M1' }],
    };
    const prev = buildPreviousMap([{ ...srv, lastChangedAt: OLD }], serverRecordFingerprint);
    const rec: Record<string, unknown> = { ...srv, sqeRank: 99 };
    attachLastChanged([rec], prev, serverRecordFingerprint, RUN_AT);
    assert.equal(rec.lastChangedAt, OLD);
  });
});
