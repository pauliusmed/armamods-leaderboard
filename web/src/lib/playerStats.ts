import type { PlayerHistory, PlayerPoint } from '../../functions/lib/player-history';

export type PlayerRange = '24h' | '7d' | '30d' | '1y';

const DAY_S = 86400;
const RANGE_S: Record<Exclude<PlayerRange, '1y'>, number> = {
  '24h': DAY_S,
  '7d': 7 * DAY_S,
  '30d': 30 * DAY_S,
};
/** The collector runs every two hours; a wider hole means runs were missed. */
const GAP_S = 5 * 3600;

export interface PlayerChartPoint {
  time: number;
  players: number | null;
}

/** Chart rows for a range; a null row breaks the line where data is missing. */
export function chartPoints(history: PlayerHistory, range: PlayerRange): PlayerChartPoint[] {
  if (range === '1y') {
    return history.days.slice(-365).map(([date, peak]) => ({
      time: Date.parse(`${date}T12:00:00Z`) / 1000,
      players: peak,
    }));
  }
  const from = history.latest.time - RANGE_S[range] - 3600;
  const rows: PlayerChartPoint[] = [];
  for (const [time, players] of history.points) {
    if (time < from) continue;
    const previous = rows.at(-1);
    if (previous && time - previous.time > GAP_S) rows.push({ time: previous.time + 1, players: null });
    rows.push({ time, players });
  }
  return rows;
}

/** Percent change against the closest point 24 hours earlier; null without one within 90 minutes. */
export function changeSinceYesterday(history: PlayerHistory): number | null {
  const target = history.latest.time - DAY_S;
  let closest: PlayerPoint | null = null;
  for (const point of history.points) {
    if (!closest || Math.abs(point[0] - target) < Math.abs(closest[0] - target)) closest = point;
  }
  if (!closest || Math.abs(closest[0] - target) > 90 * 60 || closest[1] <= 0) return null;
  return ((history.latest.players - closest[1]) / closest[1]) * 100;
}

export function peakLast24h(history: PlayerHistory): { players: number; time: number } {
  const from = history.latest.time - DAY_S;
  let peak = { players: history.latest.players, time: history.latest.time };
  for (const [time, players] of history.points) {
    if (time >= from && players > peak.players) peak = { players, time };
  }
  return peak;
}

export function record(history: PlayerHistory): { players: number; time: number } {
  let best = { players: history.latest.players, time: history.latest.time };
  for (const [, players, time] of history.days) {
    if (players > best.players) best = { players, time };
  }
  return best;
}
