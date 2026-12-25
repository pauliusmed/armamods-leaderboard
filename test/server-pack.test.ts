import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { packServers, unpackServers } from '../web/functions/lib/server-pack.js';

describe('server pack', () => {
  it('sends each mod name once and restores the same lists in order', () => {
    const a = { id: 'A', name: 'Alpha', overallRank: 1 };
    const b = { id: 'B', name: 'Beta', overallRank: 2 };
    const servers = [
      { id: '1', players: 5, mods: [a, b] },
      { id: '2', players: 3, mods: [b, a] },
      { id: '3', players: 0, mods: null },
    ];
    const packed = packServers(servers);
    assert.deepEqual(packed.modNames, [['A', 'Alpha'], ['B', 'Beta']]);
    assert.deepEqual(packed.servers.map((s) => s.mods), [[0, 1], [1, 0], []]);

    const wire = JSON.parse(JSON.stringify(packed)) as typeof packed;
    const alpha = { id: 'A', name: 'Alpha' };
    const beta = { id: 'B', name: 'Beta' };
    assert.deepEqual(unpackServers(wire.servers, wire.modNames), [
      { id: '1', players: 5, mods: [alpha, beta] },
      { id: '2', players: 3, mods: [beta, alpha] },
      { id: '3', players: 0, mods: [] },
    ]);
  });
});
