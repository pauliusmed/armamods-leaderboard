import { useEffect, useState, useCallback, useMemo, Suspense } from 'react';
import { useParams, Link } from 'react-router-dom';
import { modsApi, type GameType } from '../api/client';
import { StatusState } from './ui/StatusState';
import { SEO } from './ui/SEO';
import { AffiliateBanner } from './ui/AffiliateBanner';
import { Card, CardContent } from './ui/Card';
import {
  LazyLineChart as LineChart,
  LazyResponsiveContainer as ResponsiveContainer,
  LazyXAxis as XAxis,
  LazyYAxis as YAxis,
  LazyCartesianGrid as CartesianGrid,
  LazyTooltip as Tooltip,
  LazyReferenceLine as ReferenceLine,
  LazyReferenceArea as ReferenceArea,
  LazyLine as Line,
  ChartSkeleton,
} from './LazyRecharts';
import { buildModAuditRow, REFORGER_PATCHES, type AuditStatus } from '@audit-config';
import { TrendingUp, Package, Server as ServerIcon, Copy, Check } from 'lucide-react';
import { AUDIT_STATUS_SHORT } from '../lib/auditLabels';
import { SITE_ORIGIN, modPageUrl, modPreviewImageUrl } from '../lib/site';
import { softwareApplicationJsonLd, breadcrumbJsonLd } from '../lib/seoJsonLd';
import { MOD_DETAIL_LIVE_FALLBACK, MOD_DETAIL_SEO_PLAYERS, CHART_NO_DATA_TITLE, CHART_NO_DATA_SYNC_PAUSED, CHART_NO_DATA_INACTIVE, CHART_SYNC_GAP_LEGEND } from '../lib/siteCopy';
import { useDataFreshness } from '../hooks/useDataFreshness';
import { withSyncGapMarker, maxGapMsForRange, formatGapSummary } from '../lib/chartSyncGap';
import { ModAuthorLink } from './ui/ModAuthorLink';
import { ModThumbnail } from './ui/ModThumbnail';
import { formatBytes } from '../lib/formatBytes';
import { fetchWithRetry } from '../lib/fetchWithRetry';
import { ModWorkshopGallery } from './ui/ModWorkshopGallery';
import { ModWorkshopCopy } from './ui/ModWorkshopCopy';
import { ModConfigPanel } from './ui/ModConfigPanel';
import { FavoriteModButton } from './ui/FavoriteModButton';
import { useModFavorites } from '../hooks/useModFavorites';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { ModWorkshopUnavailableBanner } from './ui/ModWorkshopStatus';
import { ModDependencyTable } from './ui/ModDependencyTable';
import { ServerDataTable, type ServerDataTableSortBy, type ServerDataTableSortDir } from './ui/ModDataTable';
import { ServerRow } from './ServerRow';
import { Pagination } from './ui/Pagination';
import type { DeployedServer, Mod, ModHistory, ModDependency } from '../types';
import { isFeaturedServer } from '../lib/featuredServers';

const DEPLOYED_SERVERS_PER_PAGE = 20;

const PATCH_STATUS_STYLE: Record<AuditStatus, string> = {
  dead: 'border-red-500/60 bg-red-950/40 text-red-300',
  warning: 'border-yellow-600/50 bg-yellow-950/25 text-yellow-100',
  risky: 'border-orange-500/50 bg-orange-950/25 text-orange-200',
  ok: 'border-emerald-600/40 bg-emerald-950/20 text-emerald-200',
  niche: 'border-gray-600/40 bg-gray-900/40 text-gray-400',
  unknown: 'border-gray-700/40 bg-black/40 text-gray-400',
};

interface ModDetailData extends Mod {
  stats: Mod & { totalMods: number };
  author?: string | null;
  workshopCreated?: string | null;
  workshopModified?: string | null;
  workshopSummary?: string | null;
  workshopDescription?: string | null;
  sizeBytes?: number | null;
  servers: DeployedServer[];
}

interface ModDetailProps {
  game?: GameType;
}

export function ModDetail({ game = 'reforger' }: ModDetailProps) {
  const gp = game === 'reforger' ? '' : `/${game}`;
  const { modId } = useParams<{ modId: string }>();
  const [mod, setMod] = useState<ModDetailData | null>(null);
  const [history, setHistory] = useState<ModHistory[]>([]);
  const [dependencies, setDependencies] = useState<ModDependency[]>([]);
  const [depsMeta, setDepsMeta] = useState<{
    modSizeBytes: number | null;
    totalBytes: number | null;
    knownSizeCount: number;
    totalSizeCount: number;
  }>({ modSizeBytes: null, totalBytes: null, knownSizeCount: 0, totalSizeCount: 0 });
  const [depsLoading, setDepsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [selectedDays, setSelectedDays] = useState(30);
  // Arma3 galerijos neturi (ModWorkshopGallery visada hidden) — pradedam iškart
  // 'hidden', kitaip pirmas paint piešia galerijos skeletoną, kuris po fetch
  // subyra į 1-col layoutą + atsiranda thumbnailas (CLS ~0.38 arma3 mod puslapyje).
  const [heroGalleryStatus, setHeroGalleryStatus] = useState<'loading' | 'ready' | 'hidden'>(
    game === 'reforger' ? 'loading' : 'hidden'
  );
  const [copiedGui, setCopiedGui] = useState(false);
  const [serversPage, setServersPage] = useState(1);
  const [serversSortBy, setServersSortBy] = useState<ServerDataTableSortBy>('players');
  const [serversSortDir, setServersSortDir] = useState<ServerDataTableSortDir>('desc');
  const toggleServersSort = (column: ServerDataTableSortBy) => {
    if (serversSortBy === column) {
      setServersSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setServersSortBy(column);
    setServersSortDir(column === 'name' || column === 'rank' ? 'asc' : 'desc');
  };
  const { isFavorite, toggle } = useModFavorites(game);
  const isMobileChart = useMediaQuery('(max-width: 639px)');
  const freshness = useDataFreshness(game);
  const { data: chartHistory, gaps: syncGaps } = useMemo(
    () =>
      withSyncGapMarker(
        history,
        'date',
        freshness.isStale,
        ['totalPlayers', 'serverCount', 'overallRank'] as const,
        maxGapMsForRange(selectedDays)
      ),
    [history, freshness.isStale, selectedDays]
  );

  useEffect(() => {
    // Žr. state init komentarą: arma3 neturi galerijos — be tarpinio 'loading'.
    setHeroGalleryStatus(game === 'reforger' ? 'loading' : 'hidden');
    setServersPage(1);
  }, [modId, game]);

  const loadMod = useCallback(async (days: number, signal?: AbortSignal) => {
    if (!modId) return;
    try {
      setLoading(true);
      setRetryCount(0);
      const [modRes, historyData] = await fetchWithRetry(
        () =>
          Promise.all([
            modsApi.getById(modId, game),
            modsApi.getHistory(modId, days, game).catch(() => ({ data: [] })),
          ]),
        (attempt) => {
          if (!signal?.aborted) setRetryCount(attempt);
        }
      );

      if (signal?.aborted) return;

      setRetryCount(0);
      setMod(modRes.data);
      setDependencies([]);
      setDepsMeta({ modSizeBytes: null, totalBytes: null, knownSizeCount: 0, totalSizeCount: 0 });
      setDepsLoading(game === 'reforger');
      if (game === 'reforger') {
        modsApi.getDependencies(modId, game)
          .then((depsRes) => {
            if (signal?.aborted) return;
            setDependencies(depsRes.data || []);
            setDepsMeta({
              modSizeBytes: depsRes.meta?.modSizeBytes ?? null,
              totalBytes: depsRes.meta?.totalBytes ?? null,
              knownSizeCount: depsRes.meta?.knownSizeCount ?? 0,
              totalSizeCount: depsRes.meta?.totalSizeCount ?? 0,
            });
          })
          .catch(() => {
            if (!signal?.aborted) setDependencies([]);
          })
          .finally(() => {
            if (!signal?.aborted) setDepsLoading(false);
          });
      }

      // Filter history: if data is older than 7 days and mod is currently inactive,
      // it's better to show no data than misleading stale data.
      const rawHistory = historyData.data || [];
      const now = new Date();
      const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

      const latestEntry = rawHistory.length > 0 ? new Date(rawHistory[rawHistory.length - 1].date) : null;
      const isStale = latestEntry && latestEntry < sevenDaysAgo && (modRes.data.totalPlayers === 0);

      let filteredHistory = isStale ? [] : rawHistory;

      // New logic: find the first point with activity to avoid leading zeros
      if (filteredHistory.length > 0) {
        const firstActiveIndex = filteredHistory.findIndex(h => (h.totalPlayers || 0) > 0 || (h.serverCount || 0) > 0);
        if (firstActiveIndex !== -1) {
          filteredHistory = filteredHistory.slice(firstActiveIndex);
        } else {
          // If no activity at all, keep it empty to show "No recent activity"
          filteredHistory = [];
        }
      }

      setHistory(filteredHistory);
      setError(null);
    } catch (err) {
      if (signal?.aborted) return;
      setError(err instanceof Error ? err.message : 'Failed to load mod data');
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, [modId, game]);

  const patchInsight = useMemo(() => {
    if (game !== 'reforger' || !modId || !mod || chartHistory.length < 4) return null;
    const row = buildModAuditRow(
      { modId: modId.toUpperCase(), name: mod.name },
      chartHistory,
      { totalPlayers: mod.totalPlayers, serverCount: mod.serverCount, name: mod.name }
    );
    const sorted = [...chartHistory].map((h) => h.date).sort();
    const minDate = sorted[0];
    const maxDate = sorted[sorted.length - 1];
    const patches = REFORGER_PATCHES.filter((p) => minDate <= p.date && maxDate >= p.date);
    const broken = row.status === 'dead' || row.status === 'warning';
    return { row, maxDate, broken, patches };
  }, [game, modId, mod, chartHistory]);

  const sortedDeployedServers = useMemo(() => {
    if (!mod?.servers) return [];
    const dir = serversSortDir === 'asc' ? 1 : -1;
    return [...mod.servers].sort((a, b) => {
      if (serversSortBy === 'rank') return dir * ((a.sqeRank ?? 99999) - (b.sqeRank ?? 99999));
      if (serversSortBy === 'name') return dir * a.name.localeCompare(b.name);
      if (serversSortBy === 'players') return dir * ((a.players || 0) - (b.players || 0));
      return dir * ((a.mods?.length ?? 0) - (b.mods?.length ?? 0));
    });
  }, [mod?.servers, serversSortBy, serversSortDir]);

  const deployedServersTotalPages = Math.max(
    1,
    Math.ceil(sortedDeployedServers.length / DEPLOYED_SERVERS_PER_PAGE)
  );

  const deployedServersLabel = useMemo(() => {
    const total = sortedDeployedServers.length;
    if (total === 0) return 'No servers';
    if (total <= DEPLOYED_SERVERS_PER_PAGE) {
      return `${total} servers`;
    }
    const from = (serversPage - 1) * DEPLOYED_SERVERS_PER_PAGE + 1;
    const to = Math.min(serversPage * DEPLOYED_SERVERS_PER_PAGE, total);
    return isMobileChart
      ? `${from}–${to} of ${total}`
      : `${from}–${to} of ${total} servers`;
  }, [sortedDeployedServers.length, serversPage, isMobileChart]);

  const paginatedDeployedServers = useMemo(() => {
    const start = (serversPage - 1) * DEPLOYED_SERVERS_PER_PAGE;
    return sortedDeployedServers.slice(start, start + DEPLOYED_SERVERS_PER_PAGE);
  }, [sortedDeployedServers, serversPage]);

  useEffect(() => {
    if (serversPage > deployedServersTotalPages) {
      setServersPage(deployedServersTotalPages);
    }
  }, [serversPage, deployedServersTotalPages]);

  useEffect(() => {
    const controller = new AbortController();
    setHistory([]); // Clear history immediately on mod change
    loadMod(selectedDays, controller.signal);
    return () => controller.abort();
  }, [modId, selectedDays, loadMod]);



  if (loading) return <StatusState type="loading" retryCount={retryCount} />;
  if (error || !mod) return (
    <div className="space-y-8">
      <StatusState
        type="error"
        message={error || 'Mod not found'}
        onAction={() => loadMod(selectedDays)}
        actionText="Re-scan"
      />
      <Link to={`${gp}/`} className="block text-center text-copper-text font-medium text-sm hover:underline">
        ← Return to Database
      </Link>
    </div>
  );

  return (
    <div className="animate-in fade-in duration-700">
      <SEO
        title={`${mod.name} - Statistics & Trends`}
        description={
          mod.workshopSummary ??
          MOD_DETAIL_SEO_PLAYERS(
            mod.totalPlayers ?? 0,
            mod.serverCount ?? 0,
            mod.stats?.overallRank || mod.overallRank || '—'
          )
        }
        keywords={`${mod.name}, Arma Reforger Mods, Arma 3 Mods, Mod Statistics, ${mod.author || ''}`}
        url={modPageUrl(mod.id, game)}
        image={modPreviewImageUrl(mod.id, game)}
        jsonLd={[
          softwareApplicationJsonLd({
            name: mod.name,
            url: modPageUrl(mod.id, game),
            description:
              mod.workshopSummary ??
              MOD_DETAIL_SEO_PLAYERS(
                mod.totalPlayers ?? 0,
                mod.serverCount ?? 0,
                mod.stats?.overallRank || mod.overallRank || '—'
              ),
            modId: mod.id,
            players: mod.totalPlayers,
            servers: mod.serverCount,
            rank: mod.stats?.overallRank || mod.overallRank,
            image: modPreviewImageUrl(mod.id, game),
          }),
          breadcrumbJsonLd([
            { name: 'Mods', url: `${SITE_ORIGIN}${gp || '/'}` },
            { name: mod.name, url: modPageUrl(mod.id, game) },
          ]),
        ]}
      />
      <Link
        to={`${gp}/`}
        className="block mb-6 text-gray-400 hover:text-copper-text hover:bg-white/[0.02] text-sm font-medium transition-colors"
      >
        ← Back to mods
      </Link>

      <ModWorkshopUnavailableBanner
        game={game}
        status={mod.workshopStatus ?? 'unknown'}
        checkedAt={mod.workshopStatusCheckedAt}
      />

      {/* Full-width page body; the hero is the only split layout on desktop. */}
      <div className="w-full min-w-0 space-y-12">
        <header className="border-b border-white/10 pb-10 sm:pb-12 space-y-6">
          {/* Gallery column renders (skeleton included) from first paint — reserves
              space so the async workshop gallery fetch cannot shift the hero (CLS). */}
          <div className={heroGalleryStatus !== 'hidden' ? 'grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(300px,1fr)] lg:gap-8' : 'grid gap-6'}>
            <div className={heroGalleryStatus !== 'hidden' ? 'order-1 min-w-0' : 'contents'}>
              <ModWorkshopGallery
                modId={mod.id}
                modName={mod.name}
                game={game}
                variant="inline"
                onStatusChange={setHeroGalleryStatus}
              />
            </div>

            <div className={`order-2 min-w-0 space-y-5 ${heroGalleryStatus === 'ready' ? 'lg:border-l lg:border-white/5 lg:pl-8' : ''}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-copper-text font-medium text-sm">{game === 'reforger' ? 'GUID' : 'ID'}</span>
                <code className="px-2.5 py-1 bg-zinc-900 border border-white/10 text-copper-text font-mono text-sm sm:text-sm font-bold select-all">
                  {mod.id}
                </code>
                <button
                  type="button"
                  onClick={async () => {
                    try { await navigator.clipboard.writeText(mod.id); setCopiedGui(true); setTimeout(() => setCopiedGui(false), 1500); } catch {}
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-zinc-900 border border-white/10 text-sm font-medium text-gray-400 hover:text-white hover:border-white/20 transition-colors"
                  aria-label="Copy ID"
                >
                  {copiedGui ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedGui ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="flex items-start gap-4 sm:gap-5">
                {heroGalleryStatus === 'hidden' && (
                  <ModThumbnail
                    modId={mod.id}
                    modName={mod.name}
                    game={game}
                    size="lg"
                    className="shrink-0"
                    thumbnailUrl={mod.thumbnail}
                    priority="eager"
                  />
                )}
                <div className="min-w-0 space-y-3 flex-1">
                  <div className="flex flex-wrap items-start gap-3">
                    <h1 className="text-xl sm:text-3xl lg:text-4xl font-black text-white leading-tight break-words flex-1 min-w-0">
                      {mod.name}
                    </h1>
                    <FavoriteModButton
                      active={isFavorite(mod.id)}
                      modName={mod.name}
                      onToggle={() => toggle(mod.id)}
                      className="shrink-0 mt-1"
                    />
                  </div>
                  {mod.author && (
                    <p className="text-gray-400 font-medium text-sm sm:text-sm">
                      Workshop author ·{' '}
                      <ModAuthorLink author={mod.author} game={game} />
                    </p>
                  )}
                  {(mod.workshopCreated || mod.workshopModified) && (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium text-gray-400">
                      {mod.workshopCreated && (
                        <span>
                          Created · <span className="text-gray-300 font-mono tabular-nums">{mod.workshopCreated}</span>
                        </span>
                      )}
                      {mod.workshopModified && (
                        <span>
                          Last Modified · <span className="text-gray-300 font-mono tabular-nums">{mod.workshopModified}</span>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
              {mod.workshopSummary ? (
                <p className="text-sm sm:text-base text-gray-300 leading-relaxed">
                  {mod.workshopSummary}
                </p>
              ) : (
                <p className="text-gray-400 font-medium text-sm sm:text-sm leading-relaxed">
                  {MOD_DETAIL_LIVE_FALLBACK}
                </p>
              )}

              <div className="space-y-2">
                <p className="text-sm text-gray-400 font-medium">Live stats</p>
                <div className="grid grid-cols-3 gap-2 w-full">
                  <div className="px-3 py-3 bg-zinc-900/70 border border-white/10 min-w-0">
                    <p className="font-mono text-lg sm:text-xl font-black text-white tabular-nums truncate">
                      {(mod.stats?.totalPlayers || mod.totalPlayers || 0).toLocaleString()}
                    </p>
                    <p className="text-[13px] text-gray-400 font-medium mt-1">Players</p>
                  </div>
                  <div className="px-3 py-3 bg-zinc-900/70 border border-white/10 min-w-0">
                    <p className="font-mono text-lg sm:text-xl font-black text-white tabular-nums truncate">
                      {(mod.stats?.serverCount || mod.serverCount || 0).toLocaleString()}
                    </p>
                    <p className="text-[13px] text-gray-400 font-medium mt-1">Servers</p>
                  </div>
                  <div className="px-3 py-3 bg-zinc-900/70 border border-white/10 min-w-0">
                    <p className="font-mono text-lg sm:text-xl font-black text-copper-text tabular-nums truncate">
                      {(mod.stats?.marketShare || 0).toFixed(1)}%
                    </p>
                    <p className="text-[13px] text-gray-400 font-medium mt-1">Share</p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 w-full">
                {game === 'reforger' && (
                  <div className="px-4 py-4 bg-zinc-900 border border-white/10 text-center flex flex-col justify-center min-h-[88px]">
                    <p className="text-sm text-gray-400 font-medium mb-1">Download</p>
                    <p className="text-lg sm:text-xl font-black font-mono text-copper-text tabular-nums leading-none">
                      {formatBytes(mod.sizeBytes)}
                    </p>
                    <p className="text-[13px] text-gray-400 font-medium mt-1.5">Workshop ver.</p>
                  </div>
                )}
                <div className={`px-4 py-4 bg-zinc-900 border border-white/10 text-center flex flex-col justify-center min-h-[88px] ${game !== 'reforger' ? 'col-span-2' : ''}`}>
                  <p className="text-sm text-gray-400 font-medium mb-1">Overall Rank</p>
                  <p className="text-3xl font-black text-white">#{mod.stats?.overallRank ?? mod.overallRank ?? '—'}</p>
                </div>
              </div>

              <ModConfigPanel
                modId={mod.id}
                modName={mod.name}
                game={game}
                workshopStatus={mod.workshopStatus}
                thumbnailUrl={mod.thumbnail ?? undefined}
                sizeBytes={mod.sizeBytes}
              />
            </div>
          </div>

          {game === 'reforger' && mod.workshopDescription && (
            <ModWorkshopCopy
              modId={mod.id}
              game={game}
              description={mod.workshopDescription}
            />
          )}
        </header>

          <section className="space-y-6 sm:space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 border-b border-white/5 pb-6">
              <h2 className="text-2xl sm:text-3xl font-black text-white flex items-center gap-3">
                <TrendingUp className="w-6 h-6 sm:w-7 sm:h-7 text-copper-text shrink-0" aria-hidden="true" />
                Performance Timeline
              </h2>
              <div className="flex gap-2 p-1 bg-zinc-900 border border-white/10">
                {[
                  { label: '24H', value: 1 },
                  { label: '1M', value: 30 },
                  { label: '1Y', value: 366 }
                ].map(opt => (
                  <button
                    key={opt.label}
                    onClick={() => setSelectedDays(opt.value)}
                    className={`min-h-11 px-4 py-2 sm:py-1 text-sm font-medium transition-all ${
                      selectedDays === opt.value
                        ? 'bg-tactical-orange text-black'
                        : 'text-gray-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* `unknown` = the chart window does not reach before the patch, so there is nothing to compare. */}
            {patchInsight && patchInsight.row.status !== 'unknown' && (
              <div
                className={`flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3 border rounded-lg ${PATCH_STATUS_STYLE[patchInsight.row.status]}`}
              >
                <span className="text-sm font-medium">
                  {AUDIT_STATUS_SHORT[patchInsight.row.status]}
                </span>
                <p className="text-sm opacity-90 flex-1">{patchInsight.row.title}</p>
                {patchInsight.row.dropPct != null && patchInsight.row.dropPct > 0 && (
                  <span className="text-sm font-black text-red-400 shrink-0">
                    −{patchInsight.row.dropPct}%
                  </span>
                )}
                {patchInsight.broken && (
                  <Link
                    to="/audit"
                    className="inline-block min-h-11 leading-[44px] text-sm font-medium text-copper-text hover:underline shrink-0"
                  >
                    Config audit →
                  </Link>
                )}
              </div>
            )}

            <Card>
              <CardContent className="p-4 sm:p-6 lg:p-8 h-[340px] sm:h-[400px]">
                {!chartHistory || chartHistory.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full text-gray-400 font-medium text-sm space-y-2 px-4 text-center">
                    <span>{CHART_NO_DATA_TITLE}</span>
                    <span className="text-[13px] opacity-70 font-medium">
                      {freshness.isStale ? CHART_NO_DATA_SYNC_PAUSED : CHART_NO_DATA_INACTIVE}
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-col h-full gap-3 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm font-medium text-gray-400 shrink-0">
                      <span className="inline-flex items-center gap-2">
                        <span className="w-4 h-0.5 bg-[#f97316] rounded" aria-hidden />
                        Players
                      </span>
                      <span className="inline-flex items-center gap-2">
                        <span className="w-4 h-0.5 bg-[#db2777] rounded" aria-hidden />
                        Servers
                      </span>
                      <span className="inline-flex items-center gap-2">
                        <span className="w-4 h-0.5 border-t-2 border-dashed border-[#3b82f6] rounded" aria-hidden />
                        Rank
                      </span>
                      {syncGaps.length > 0 && (
                        <span
                          className="inline-flex items-center gap-2 text-amber-400"
                          title="Collector was offline during these periods — not a mod decline"
                        >
                          <span className="w-3 h-3 rounded-sm bg-amber-500/25 border border-amber-500/40" aria-hidden />
                          {CHART_SYNC_GAP_LEGEND}
                          <span className="font-mono">
                            {formatGapSummary(syncGaps)}
                          </span>
                        </span>
                      )}
                    </div>
                    <div className="w-full h-[300px] sm:h-[340px]">
                      <Suspense fallback={<ChartSkeleton />}>
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                    <LineChart
                      data={chartHistory}
                      margin={{
                        top: 8,
                        right: isMobileChart ? 4 : 8,
                        left: isMobileChart ? 4 : 0,
                        bottom: 0,
                      }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#333" vertical={false} />
                      {syncGaps.map((gap) => (
                        <ReferenceArea
                          key={`sync-gap-${gap.x1}-${gap.x2}`}
                          x1={gap.x1}
                          x2={gap.x2}
                          yAxisId="players"
                          fill="#f59e0b"
                          fillOpacity={0.12}
                          stroke="#f59e0b"
                          strokeOpacity={0.35}
                          ifOverflow="visible"
                        />
                      ))}
                      <XAxis
                        dataKey="date"
                        stroke="#666"
                        tickFormatter={(tick) => {
                          if (!tick) return '';
                          if (tick.length === 10 && tick.includes('-')) {
                            const parts = tick.split('-');
                            return `${parseInt(parts[1])}/${parseInt(parts[2])}`;
                          }
                          const d = new Date(tick);
                          if (selectedDays === 1) {
                            return `${d.getHours().toString().padStart(2, '0')}:00`;
                          }
                          return `${d.getMonth()+1}/${d.getDate()}`;
                        }}
                        tick={{ fontSize: 13, fill: '#A4ABB6', fontWeight: 500 }}
                        axisLine={false}
                        tickLine={false}
                        minTickGap={isMobileChart ? 24 : 16}
                      />
                      <YAxis
                        yAxisId="players"
                        stroke="#f97316"
                        tick={{ fontSize: 13, fill: '#f97316', fontWeight: 500 }}
                        axisLine={false}
                        tickLine={false}
                        width={isMobileChart ? 36 : 48}
                        tickFormatter={(val) =>
                          isMobileChart && Number(val) >= 1000
                            ? `${Math.round(Number(val) / 1000)}k`
                            : String(val)
                        }
                      />
                      <YAxis
                        yAxisId="servers"
                        hide
                        domain={[(min: number) => Math.max(0, min - 1), (max: number) => max + 1]}
                      />
                      <YAxis
                        yAxisId="rank"
                        orientation="right"
                        reversed
                        hide={isMobileChart}
                        domain={[
                          (dataMin: number) => Math.max(1, dataMin - 5),
                          (dataMax: number) => dataMax + 5
                        ]}
                        stroke="#3b82f6"
                        tickFormatter={(val) => `#${val}`}
                        tick={{ fontSize: 13, fill: '#3b82f6', fontWeight: 500 }}
                        axisLine={false}
                        tickLine={false}
                        width={isMobileChart ? 0 : 40}
                      />
                      <Tooltip
                        contentStyle={{ backgroundColor: '#18181b', border: '1px solid #333', borderRadius: '4px' }}
                        itemStyle={{ fontSize: '14px', fontWeight: 500 }}
                        labelStyle={{ color: '#A4ABB6', fontSize: '13px', fontWeight: 'bold', marginBottom: '8px' }}
                        formatter={(value, name) => {
                          if (name === "Overall Rank") return [`#${value}`, name];
                          return [value, name];
                        }}
                      />
                      {patchInsight && patchInsight.patches.length > 0 && (
                        <>
                          {patchInsight.broken && (
                            <ReferenceArea
                              x1={patchInsight.patches[patchInsight.patches.length - 1].date}
                              x2={patchInsight.maxDate}
                              yAxisId="players"
                              fill="#ef4444"
                              fillOpacity={0.06}
                              strokeOpacity={0}
                            />
                          )}
                          {patchInsight.patches.map((patch) => (
                            <ReferenceLine
                              key={patch.date}
                              x={patch.date}
                              yAxisId="players"
                              stroke="#fbbf24"
                              strokeWidth={2}
                              strokeDasharray="6 4"
                              label={
                                isMobileChart
                                  ? undefined
                                  : {
                                      value: patch.label,
                                      position: 'insideTopLeft',
                                      fill: '#fbbf24',
                                      fontSize: 13,
                                      fontWeight: 700,
                                    }
                              }
                            />
                          ))}
                        </>
                      )}
                      <Line
                        yAxisId="players"
                        type="monotone"
                        dataKey="totalPlayers"
                        name="Players"
                        stroke="#f97316"
                        strokeWidth={3}
                        dot={false}
                        activeDot={{ r: 6, fill: '#f97316', stroke: '#18181b', strokeWidth: 2 }}
                      />
                      <Line
                        yAxisId="servers"
                        type="monotone"
                        dataKey="serverCount"
                        name="Active Servers"
                        stroke="#db2777"
                        strokeWidth={2}
                        dot={false}
                        activeDot={{ r: 4, fill: '#db2777', stroke: '#18181b', strokeWidth: 2 }}
                      />
                      <Line
                        yAxisId="rank"
                        type="monotone"
                        dataKey="overallRank"
                        name="Overall Rank"
                        stroke="#3b82f6"
                        strokeWidth={1}
                        strokeDasharray="5 5"
                        dot={false}
                        activeDot={{ r: 4, fill: '#3b82f6', stroke: '#18181b', strokeWidth: 2 }}
                      />
                    </LineChart>
                      </ResponsiveContainer>
                      </Suspense>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Analysis Glossary — compact on mobile */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-6 pt-2 sm:pt-4">
              <div className="flex gap-4 p-4 bg-zinc-900/30 border border-white/5 rounded-sm">
                <div className="w-1 h-full bg-[#f97316]" />
                <div>
                  <h4 className="text-sm font-medium text-white mb-1">Players</h4>
                  <p className="text-sm text-gray-400 font-medium leading-relaxed">
                    Total player count. <span className="text-copper-text">Higher is better</span> – indicates a larger active player base.
                  </p>
                </div>
              </div>
              <div className="flex gap-4 p-4 bg-zinc-900/30 border border-white/5 rounded-sm">
                <div className="w-1 h-full bg-[#db2777]" />
                <div>
                  <h4 className="text-sm font-medium text-white mb-1">Active Servers</h4>
                  <p className="text-sm text-gray-400 font-medium leading-relaxed">
                    Servers running the mod. <span className="text-pink-500">Higher is better</span> – more servers run this mod.
                  </p>
                </div>
              </div>
              <div className="flex gap-4 p-4 bg-zinc-900/30 border border-white/5 rounded-sm">
                <div className="w-1 h-full bg-[#3b82f6]" />
                <div>
                  <h4 className="text-sm font-medium text-white mb-1">Overall Rank</h4>
                  <p className="text-sm text-gray-400 font-medium leading-relaxed">
                    Global standing. <span className="text-blue-500">Higher visual position is better</span> – Rank #1 is at the top of the axis.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Affiliate Section */}
          <AffiliateBanner />

          {/* Workshop-declared dependencies (Reforger) */}
          {game === 'reforger' && (
            <section className="space-y-6 sm:space-y-8 animate-in fade-in duration-700">
              <div className="border-b border-white/5 pb-6">
                <h2 className="text-2xl sm:text-3xl font-black text-white flex items-center gap-3">
                  <Package className="w-6 h-6 sm:w-7 sm:h-7 text-copper-text shrink-0" aria-hidden="true" />
                  Required Dependencies
                </h2>
                <p className="text-sm text-gray-400 font-medium mt-1 max-w-2xl">
                  Author-declared on Reforger Workshop — technical install requirements, not popularity stats
                </p>
              </div>

              {depsLoading ? (
                <p className="text-sm text-gray-400 font-medium animate-pulse">
                  Resolving workshop dependency tree…
                </p>
              ) : dependencies.length === 0 ? (
                <p className="text-sm text-gray-400 font-medium">
                  No declared dependencies for this mod (standalone mod).
                </p>
              ) : (
                <ModDependencyTable deps={dependencies} game={game} total={depsMeta} />
              )}
            </section>
          )}

          <section className="space-y-6 sm:space-y-8">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between border-b border-white/5 pb-6">
              <h2 className="text-xl sm:text-3xl font-black text-white leading-tight flex items-center gap-3">
                <ServerIcon className="w-5 h-5 sm:w-7 sm:h-7 text-copper-text shrink-0" aria-hidden="true" />
                Servers using this mod
              </h2>
              <span className="text-sm sm:text-sm font-medium text-gray-400 shrink-0">
                {deployedServersLabel}
              </span>
            </div>

            {sortedDeployedServers.length === 0 ? (
              <div className="p-12 sm:p-20 text-center border-2 border-dashed border-white/5">
                <p className="text-lg sm:text-xl font-black text-gray-400">No servers are running this mod right now</p>
              </div>
            ) : (
              <>
                <ServerDataTable
                  sortBy={serversSortBy}
                  sortDir={serversSortDir}
                  onSort={toggleServersSort}
                >
                  {paginatedDeployedServers.map((server) => (
                    <ServerRow
                      key={server.id}
                      server={server}
                      game={game}
                      featured={isFeaturedServer(server.id, game)}
                    />
                  ))}
                </ServerDataTable>
                <Pagination
                  currentPage={serversPage}
                  totalPages={deployedServersTotalPages}
                  onPageChange={setServersPage}
                  className="pb-0"
                />
              </>
            )}
          </section>
      </div>
    </div>
  );
}
