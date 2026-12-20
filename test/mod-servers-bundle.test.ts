import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildModServersBuckets,
  extractModServers,
  modServersBucketIndex,
  modServersBucketKey,
  MOD_SERVERS_BUCKETS,
  MOD_SERVERS_PER_MOD,
} from '../web/functions/lib/mod-servers-bundle.ts';

describe('modServersBucketIndex / key', () => {
  it('deterministinis ir 0..63 ribose, raktas kanoninis', () => {
    const a = modServersBucketIndex('6AD410684743A05C');
    assert.equal(a, modServersBucketIndex('6AD410684743A05C'));
    assert.ok(a >= 0 && a < MOD_SERVERS_BUCKETS);
    assert.equal(modServersBucketKey('reforger', 7), 'cache:modservers:reforger:7');
    assert.equal(modServersBucketKey('arma3', 7), 'cache:modservers:arma3:7');
  });
});

describe('buildModServersBuckets', () => {
  it('grupuoja pagal modą, rikiuoja žaidėjai desc + SQE asc, kapoja 50', () => {
    const many = Array.from({ length: 55 }, (_, i) => ({
      id: `srv-cap-${i}`,
      name: `Cap Server ${i}`,
      players: i,
      maxPlayers: 128,
      mods: [{ id: 'MODCAP', name: 'Capped Mod' }],
    }));
    const buckets = buildModServersBuckets([
      ...many,
      { id: 'srv-a', name: 'A Server', players: 10, maxPlayers: 64, scenarioName: 'Everon', sqeRank: 2, mods: [{ id: 'MOD1', name: 'Mod One' }, { id: 'MOD2', name: 'Mod Two' }] },
      { id: 'srv-b', name: 'B Server', players: 50, maxPlayers: 128, sqeRank: 1, mods: [{ id: 'MOD1', name: 'Mod One' }] },
      { id: 'srv-c', name: 'C Server', players: 50, maxPlayers: 32, scenarioName: 'Cain', mods: [{ id: 'MOD1', name: 'Mod One' }] },
      { name: 'No Id Server', mods: [{ id: 'MOD1', name: 'Mod One' }] },
    ]);

    const roundtrip = (modId: string) => {
      const bucket = buckets.get(modServersBucketIndex(modId)) ?? {};
      return extractModServers(JSON.stringify(bucket), modId);
    };

    const mod1 = roundtrip('MOD1');
    assert.deepEqual(mod1.map((r) => r.id), ['srv-b', 'srv-c', 'srv-a']);
    assert.equal(mod1[0].scenarioName, null);
    assert.equal(mod1[1].scenarioName, 'Cain');
    assert.equal(roundtrip('MOD2').length, 1);

    const capped = roundtrip('MODCAP');
    assert.equal(capped.length, MOD_SERVERS_PER_MOD);
    assert.equal(capped[0].players, 54);
    assert.equal(capped[capped.length - 1].players, 5);
  });
});

describe('extractModServers', () => {
  it('trūkstamas ar sugedęs bucketas grąžina tuščią masyvą', () => {
    assert.deepEqual(extractModServers(null, 'MOD1'), []);
    assert.deepEqual(extractModServers('{"OTHER":[]}', 'MOD1'), []);
    assert.deepEqual(extractModServers('{"MOD1":oops}', 'MOD1'), []);
    assert.deepEqual(
      extractModServers('{"MOD1":null,"MOD2":[{"id":"s1","name":"Srv","players":1,"maxPlayers":2}]}', 'MOD1'),
      [],
      'null reikšmė negali pasiskolinti kito rakto masyvo'
    );
    assert.deepEqual(extractModServers('{"MOD1":[{"id":"s1"}]}', 'MOD1'), [], 'be name — filtruojama');
  });

  it('skaito tik prašomo modo masyvą, ignoruodamas kitus raktus', () => {
    const text = JSON.stringify({
      OTHER: [{ id: 'x', name: 'Other', players: 1, maxPlayers: 2, scenarioName: null, sqeRank: null }],
      MOD1: [{ id: 's1', name: 'Srv "One" <x>', players: 3, maxPlayers: 4, scenarioName: 'Everon', sqeRank: 2 }],
    });
    const refs = extractModServers(text, 'MOD1');
    assert.equal(refs.length, 1);
    assert.equal(refs[0].name, 'Srv "One" <x>');
    assert.equal(refs[0].sqeRank, 2);
  });
});
