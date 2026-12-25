import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TREND_MAX_RANK, attachServerTrends, type DailyModHistory } from '../web/functions/lib/server-trend.js';

const now = new Date('2026-12-25T05:00:00Z');
const day = (time: string, a?: number): DailyModHistory => ({ time, mods: a === undefined ? {} : { A: { s: a } } });

describe('attachServerTrends', () => {
  it('takes the last 7 full days in order, without today', () => {
    const history = [
      day('2026-12-25', 1), day('2026-12-17', 99), day('2026-12-18', 10), day('2026-12-19', 11),
      day('2026-12-20', 12), day('2026-12-21'), day('2026-12-22', 14), day('2026-12-23', 15), day('2026-12-24', 16),
    ];
    const mods: Array<{ id: string; overallRank: number; serverTrend?: number[] }> = [
      { id: 'A', overallRank: 1 },
      { id: 'B', overallRank: TREND_MAX_RANK + 1 },
    ];
    assert.equal(attachServerTrends(mods, history, now), 1);
    assert.deepEqual(mods[0].serverTrend, [10, 11, 12, 0, 14, 15, 16]);
    assert.equal(mods[1].serverTrend, undefined);
  });

  it('attaches nothing when there are too few days', () => {
    const mods = [{ id: 'A', overallRank: 1 }];
    assert.equal(attachServerTrends(mods, [day('2026-12-23', 5), day('2026-12-24', 6)], now), 0);
    assert.deepEqual(mods, [{ id: 'A', overallRank: 1 }]);
  });
});
