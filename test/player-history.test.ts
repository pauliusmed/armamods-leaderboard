import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  appendPlayerSnapshot,
  buildPlayerSnapshot,
  MAX_POINTS,
  pointsFromHourly,
  type PlayerPoint,
} from '../web/functions/lib/player-history.ts';
import { UNKNOWN_SCENARIO } from '../web/functions/lib/scenario-ranking.ts';
import { changeSinceYesterday, chartPoints, peakLast24h, record } from '../web/src/lib/playerStats.ts';

const NOW = Date.parse('2026-12-23T00:30:00Z') / 1000;
const HOUR = 3600;
const snap = (time: number, players: number) => ({
  time, players, modded: players, servers: 1, activeServers: 1, scenarios: [],
});

describe('player history', () => {
  it('snapshot: suma, modai ir populiariausi žinomi scenarijai', () => {
    const s = buildPlayerSnapshot(
      [{ players: 10, mods: [{}] }, { players: 5, mods: [] }, { players: 0, mods: [{}] }, {}],
      [
        { name: UNKNOWN_SCENARIO, totalPlayers: 99, serverCount: 9, kind: 'unknown' },
        { name: 'King of the Hill', totalPlayers: 5, serverCount: 1, kind: 'unknown' },
        { name: 'b', displayName: 'B', totalPlayers: 10, serverCount: 1, kind: 'workshop' },
      ],
      new Date(NOW * 1000)
    );
    assert.deepEqual([s.time, s.players, s.modded, s.servers, s.activeServers], [NOW, 15, 10, 4, 2]);
    assert.deepEqual(s.scenarios.map((x) => x.displayName ?? x.name), ['B', 'King of the Hill']);
  });

  it('pirmas paleidimas: valandiniai taškai virsta istorija ir dienų pikais', () => {
    const points = pointsFromHourly([
      { time: '2026-12-22T20:30:00Z', servers: { a: { players: 7 }, b: { players: 8 } } },
      { time: '2026-12-22T18:30:00Z', servers: { a: { players: 20 }, b: {} } },
      { time: 'bloga data', servers: { a: { players: 1 } } },
      { time: '2026-12-22T16:30:00Z' },
    ]);
    assert.deepEqual(points.map((p) => p[1]), [20, 15]);
    const h = appendPlayerSnapshot({ points, days: [] }, snap(NOW, 9));
    assert.deepEqual(h.days.map((d) => [d[0], d[1]]), [['2026-12-22', 20], ['2026-12-23', 9]]);
  });

  it('pakartotinis run\'as pakeičia tašką, dienos pikas nemažėja, taškų skaičius ribotas', () => {
    let h = appendPlayerSnapshot(null, snap(NOW, 100));
    h = appendPlayerSnapshot(h, snap(NOW + 60, 80));
    assert.deepEqual(h.points.map((p) => p[1]), [80]);
    assert.equal(h.days[0]![1], 100);
    const many = Array.from({ length: MAX_POINTS }, (_, i): PlayerPoint => [i, 1, null]);
    assert.equal(appendPlayerSnapshot({ points: many, days: h.days }, snap(NOW, 1)).points.length, MAX_POINTS);
  });

  it('puslapio skaičiai: pokytis, pikas, rekordas, praleisti duomenys', () => {
    const points: PlayerPoint[] = [
      [NOW - 24 * HOUR, 100, null], [NOW - 22 * HOUR, 300, null], [NOW - 2 * HOUR, 120, null],
    ];
    const h = appendPlayerSnapshot({ points, days: [['2026-12-01', 900, 5]] }, snap(NOW, 150));
    assert.equal(changeSinceYesterday(h), 50);
    assert.equal(peakLast24h(h).players, 300);
    assert.deepEqual(record(h), { players: 900, time: 5 });
    assert.deepEqual(chartPoints(h, '24h').map((p) => p.players), [100, 300, null, 120, 150]);
    assert.equal(changeSinceYesterday(appendPlayerSnapshot(null, snap(NOW, 5))), null);
  });
});
