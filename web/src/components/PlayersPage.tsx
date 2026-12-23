import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { PlayerHistory } from '../../functions/lib/player-history';
import { playersApi, type GameType } from '../api/client';
import { toUserErrorMessage } from '../lib/apiError';
import {
  changeSinceYesterday,
  chartPoints,
  peakLast24h,
  record,
  type PlayerRange,
} from '../lib/playerStats';
import { scenarioDetailHref } from '../lib/scenarioLinks';
import { ChartSkeleton } from './LazyRecharts';
import { SEO } from './ui/SEO';
import { StatsHero } from './ui/StatsHero';
import { StatusState } from './ui/StatusState';

const PlayersChart = lazy(() => import('./ui/PlayersChart'));

const RANGES: Array<{ id: PlayerRange; label: string }> = [
  { id: '24h', label: '24 hours' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: '1y', label: '1 year' },
];
/** The yearly view shows daily peaks, so it needs more days than the 30-day view. */
const YEAR_VIEW_MIN_DAYS = 31;

const number = (value: number) => value.toLocaleString('en-US');
const dateTime = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const date = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString('en-GB', { dateStyle: 'medium' });

function Stat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="bg-surface-card border border-white/5 p-4 sm:p-5">
      <p className="text-[15px] text-gray-300">{label}</p>
      <p className="mt-1 text-3xl sm:text-4xl font-black text-white tabular-nums">{value}</p>
      <p className="mt-1.5 text-sm text-gray-400">{detail}</p>
    </div>
  );
}

export function PlayersPage({ game = 'reforger' }: { game?: GameType }) {
  const [history, setHistory] = useState<PlayerHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<PlayerRange>('24h');

  const gameLabel = game === 'arma3' ? 'Arma 3' : 'Arma Reforger';
  const gp = game === 'arma3' ? '/arma3' : '';

  const load = useCallback(async () => {
    try {
      const { data } = await playersApi.getHistory(game);
      setHistory(data);
      setError(null);
    } catch (err) {
      setError(toUserErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [game]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state changes only after the request
    void load();
  }, [load]);

  const retry = () => {
    setLoading(true);
    void load();
  };

  const header = (
    <>
      <SEO
        title={`${gameLabel} Players Online - Live Count and History`}
        description={`How many people are playing ${gameLabel} right now, across all tracked servers. Live player count, daily peak and history.`}
        url={`${gp}/players`}
      />
      <StatsHero
        title={`${gameLabel} players online`}
        subtitle="Everyone playing on the servers we track, added together."
        stats={[]}
      />
    </>
  );

  if (loading || error || !history) {
    return (
      <div className="space-y-6">
        {header}
        {loading ? (
          <ChartSkeleton />
        ) : error ? (
          <StatusState type="error" message={error} onAction={retry} actionText="Retry" />
        ) : (
          <p className="bg-surface-card border border-white/5 p-5 text-[15px] text-gray-300">
            We have just started counting. The first numbers appear after the next update, within two hours.
          </p>
        )}
      </div>
    );
  }

  const { latest } = history;
  const change = changeSinceYesterday(history);
  const peak = peakLast24h(history);
  const best = record(history);
  const moddedPercent = latest.players > 0 ? Math.round((latest.modded / latest.players) * 100) : 0;
  const since = history.points[0]?.[0] ?? latest.time;
  const firstDay = history.days[0] ? Date.parse(`${history.days[0][0]}T12:00:00Z`) / 1000 : since;
  const ranges = RANGES.filter((r) => r.id !== '1y' || history.days.length >= YEAR_VIEW_MIN_DAYS);

  return (
    <div className="space-y-6">
      {header}

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat
          label="Playing now"
          value={number(latest.players)}
          detail={
            change === null
              ? `Updated ${dateTime(latest.time)}`
              : Math.abs(change) < 0.5
                ? 'Same as this time yesterday'
                : `${Math.abs(change).toFixed(0)}% ${change > 0 ? 'more' : 'fewer'} than this time yesterday`
          }
        />
        <Stat label="24-hour peak" value={number(peak.players)} detail={dateTime(peak.time)} />
        <Stat
          label="Highest we have seen"
          value={number(best.players)}
          detail={`${date(best.time)} · counting since ${date(firstDay)}`}
        />
      </div>

      <section className="bg-surface-card border border-white/5 p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold text-white">Players over time</h2>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Time range">
            {ranges.map((r) => (
              <button
                key={r.id}
                type="button"
                aria-pressed={range === r.id}
                onClick={() => setRange(r.id)}
                className={`min-h-11 px-3 text-sm font-medium transition-colors ${
                  range === r.id ? 'bg-tactical-orange text-black' : 'bg-white/5 text-gray-300 hover:text-white'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
        <div className="h-[260px] sm:h-[340px]">
          <Suspense fallback={<ChartSkeleton />}>
            <PlayersChart points={chartPoints(history, range)} range={range} />
          </Suspense>
        </div>
        <p className="mt-3 text-sm text-gray-400">
          {range === '1y' ? 'Highest count of each day.' : 'One count every two hours, shown in your local time.'}
        </p>
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className="min-w-0 bg-surface-card border border-white/5 p-4 sm:p-6">
          <h2 className="text-xl font-bold text-white">Modded or vanilla</h2>
          <div className="mt-4 flex h-3 bg-white/10" aria-hidden="true">
            <div className="bg-tactical-orange" style={{ width: `${moddedPercent}%` }} />
          </div>
          <dl className="mt-4 space-y-2 text-[15px]">
            <div className="flex justify-between gap-4">
              <dt className="text-gray-300">On servers with mods</dt>
              <dd className="font-bold text-white tabular-nums">{number(latest.modded)} ({moddedPercent}%)</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-gray-300">On servers without mods</dt>
              <dd className="font-bold text-white tabular-nums">
                {number(latest.players - latest.modded)} ({100 - moddedPercent}%)
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-gray-300">Servers with players</dt>
              <dd className="font-bold text-white tabular-nums">
                {number(latest.activeServers)} of {number(latest.servers)}
              </dd>
            </div>
          </dl>
        </section>

        <section className="min-w-0 bg-surface-card border border-white/5 p-4 sm:p-6">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-xl font-bold text-white">Most played scenarios</h2>
            <Link to={`${gp}/scenarios`} className="shrink-0 text-[15px] text-copper-text hover:text-white">
              All scenarios
            </Link>
          </div>
          <ol className="mt-4 space-y-2 text-[15px]">
            {latest.scenarios.map((s) => {
              const href = scenarioDetailHref(s, gp);
              return (
                <li key={s.name} className="flex justify-between gap-4">
                  {href ? (
                    <Link to={href} className="min-w-0 truncate text-gray-200 hover:text-copper-text">{s.name}</Link>
                  ) : (
                    <span className="min-w-0 truncate text-gray-200">{s.name}</span>
                  )}
                  <span className="shrink-0 font-bold text-white tabular-nums">{number(s.players)} players</span>
                </li>
              );
            })}
          </ol>
        </section>
      </div>

      <p className="text-sm text-gray-400">
        Counts come from the {number(latest.servers)} public servers listed on BattleMetrics. Single-player games and
        unlisted servers are not included. Updated {dateTime(latest.time)}.
      </p>
    </div>
  );
}
