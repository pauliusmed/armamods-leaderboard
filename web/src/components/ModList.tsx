import { useEffect, useMemo, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useMods } from '../hooks/useMods';
import { useModFavorites } from '../hooks/useModFavorites';
import { excludeFavoriteModsFromList, usePinnedFavoriteMods } from '../hooks/usePinnedFavoriteMods';
import { ModLeaderboardRow } from './ModLeaderboardRow';
import { ModCard } from './ui/ModCard';
import { ModConfigImport } from './ui/ModConfigImport';
import { StatusState } from './ui/StatusState';
import { SEO } from './ui/SEO';
import { StatsHero } from './ui/StatsHero';
import { ModListSkeleton } from './ui/ModListSkeleton';
import { DonationCard } from './DonationCard';
import { Pagination } from './ui/Pagination';
import { ModLeaderboardHead } from './ui/ModLeaderboardHead';
import { ListFilterBar } from './ui/ListFilterBar';
import type { GameType } from '../api/client';
import type { ModSortBy } from '../hooks/useMods';
import { ACTIVITY_FILTER_OPTIONS, MOD_LEADERBOARD_SORT_OPTIONS } from '../lib/modListFilters';
import { useDataFreshness, formatSyncAge } from '../hooks/useDataFreshness';
import { refreshSelection } from '../lib/modSelection';
import { useListScrollRestoration } from '../hooks/useListScrollRestoration';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { DATA_STALE_HERO_NOTE } from '../lib/siteCopy';
import { SITE_ORIGIN, modPageUrl } from '../lib/site';
import { websiteJsonLd, itemListJsonLd } from '../lib/seoJsonLd';

interface ModListProps {
  game?: GameType;
}

export function ModList({ game = 'reforger' }: ModListProps) {
  const freshness = useDataFreshness(game);
  const isMobile = useMediaQuery('(max-width: 1023px)');
  const {
    filteredMods,
    loading,
    initialLoading,
    error,
    retryCount,
    searchQuery,
    setSearchQuery,
    playerFilter,
    setPlayerFilter,
    sortBy,
    sortDir,
    toggleSort,
    currentPage,
    setCurrentPage,
    totalPages,
    resetFilters,
    stats,
    refresh
  } = useMods({ game });

  const { favoriteIds, toggle, isFavorite } = useModFavorites(game);
  // Vartotojas prašo: favorite'ai visada viršuje, nepriklausomai nuo puslapio/filtro.
  const showFavoritesPin = favoriteIds.length > 0;
  const { pinnedMods, loadingPinned } = usePinnedFavoriteMods(
    game,
    favoriteIds,
    filteredMods,
    showFavoritesPin
  );
  const listMods = useMemo(
    () => excludeFavoriteModsFromList(game, filteredMods, favoriteIds, showFavoritesPin),
    [game, filteredMods, favoriteIds, showFavoritesPin]
  );

  const itemsPerPage = 24;
  /**
   * Matches ModLeaderboardHead: Arma 3 has no config checkbox or size column. The 7-day column
   * exists only on wide screens, so full-width rows add a cell of their own for it.
   */
  const columnCount = game === 'reforger' ? 7 : 5;

  useEffect(() => {
    if (game === 'reforger') refreshSelection([...pinnedMods, ...filteredMods]);
  }, [game, pinnedMods, filteredMods]);

  // Restore scroll position when coming back (POP) — URL state is restored by useMods.
  useListScrollRestoration(`mods:${game}:${currentPage}`);

  // Scroll į viršų tik keičiant puslapį (ne ant mount — mount metu tai
  // verstų naršyklę perdėlioti layout LCP metu + konkuruotų su scroll restoration).
  // Instant, ne smooth: puslapiavimas turi būti greitas, smooth animacija laiko
  // main thread užimtą ir matuojasi kaip forced reflow.
  const isFirstPageRef = useRef(true);
  useEffect(() => {
    if (isFirstPageRef.current) {
      isFirstPageRef.current = false;
      return;
    }
    window.scrollTo(0, 0);
  }, [currentPage]);

  if (error && initialLoading) {
    return (
      <StatusState
        type="error"
        message={error}
        onAction={refresh}
        actionText="Retry Connection"
      />
    );
  }

  const statPlaceholder = initialLoading ? '…' : undefined;
  const listPath = game === 'arma3' ? '/arma3' : '/mods';
  const gameLabel = game === 'reforger' ? 'Arma Reforger' : 'Arma 3';
  const topForLd = listMods.slice(0, 10);
  const jsonLd = [
    ...(game === 'reforger' ? [websiteJsonLd()] : []),
    ...(topForLd.length
      ? [
          itemListJsonLd({
            name: `${gameLabel} Top Mods`,
            description: `Top mods by live player presence on ${gameLabel} servers.`,
            url: `${SITE_ORIGIN}${listPath}`,
            items: topForLd.map((m) => ({
              name: m.name,
              url: modPageUrl(m.id, game),
            })),
          }),
        ]
      : []),
  ];

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <SEO 
        title={`${gameLabel} Mods - Leaderboard`}
        description={`Browse the most popular ${gameLabel} mods. Compare real-time player counts, server usage, and find the best modules for your mission.`}
        url={listPath}
        jsonLd={jsonLd}
      />
      <StatsHero
        title={`${gameLabel} mods`}
        subtitle="Ranked by what people are playing now, not by subscriptions."
        note={freshness.isStale ? DATA_STALE_HERO_NOTE(formatSyncAge(freshness.staleHours)) : null}
        noteTone={freshness.isStale ? 'warning' : 'default'}
        stats={[
          { label: 'mods', value: statPlaceholder ?? stats.totalMods },
          { label: 'players online', value: statPlaceholder ?? stats.totalPlayers, to: game === 'arma3' ? '/arma3/players' : '/players' },
          { label: 'servers', value: statPlaceholder ?? stats.totalServers },
        ]}
      />
      <ListFilterBar
        search={{
          label: 'Search',
          value: searchQuery,
          onChange: setSearchQuery,
          placeholder: game === 'reforger' ? 'Mod name, author or GUID' : 'Mod name or ID',
          ariaLabel: 'Search mods by name, id, or workshop author',
        }}
        selects={[
          {
            id: 'activity',
            label: 'Players',
            value: playerFilter,
            onChange: (v) => setPlayerFilter(v as typeof playerFilter),
            options: ACTIVITY_FILTER_OPTIONS,
            ariaLabel: 'Filter mods by player activity',
          },
          {
            id: 'sort',
            label: 'Sort by',
            value: sortBy,
            onChange: (v) => toggleSort(v as ModSortBy),
            options: MOD_LEADERBOARD_SORT_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
            ariaLabel: 'Sort mods by',
          },
        ]}
        columns={3}
      />
      {game === 'reforger' && (
        <div className="flex flex-wrap items-center gap-x-4">
          <p className="text-[15px] text-gray-300">Tick mods to build the mod list for your server&apos;s config.json.</p>
          <ModConfigImport />
        </div>
      )}

      {loading ? (
        <>
          {retryCount > 0 && (
            <div className="mb-4 p-3 border border-signal-critical/30 bg-red-950/10 text-signal-critical text-sm font-medium text-center flex items-center justify-center gap-2">
              <AlertTriangle size={12} className="shrink-0" />
              Connection lost. Retrying ({retryCount}/3)…
            </div>
          )}
          <ModListSkeleton game={game} />
        </>
      ) : filteredMods.length === 0 && pinnedMods.length === 0 ? (
        <StatusState type="empty" message="No matches found" details="No mods match your current filter settings. Try resetting them." onAction={resetFilters} actionText="Clear Filters" />
      ) : isMobile ? (
        <div
          className={`border border-white/10 bg-surface-card ${loading ? 'opacity-70' : ''}`}
          aria-busy={loading}
        >
          <div>
            {showFavoritesPin && (pinnedMods.length > 0 || loadingPinned) && (
              <>
                <div className="px-4 py-2.5 text-sm font-bold text-copper-text bg-[#172635] border-b border-tactical-orange/20">
                  ★ Favorites
                </div>
                {loadingPinned && pinnedMods.length === 0 ? (
                  <div className="py-4 text-center text-sm text-gray-400 animate-pulse">
                    Loading favorites…
                  </div>
                ) : (
                    pinnedMods.map((mod) => (
                    <ModCard
                      key={`fav-${mod.id}`}
                      mod={mod}
                      rank={mod.overallRank}
                      game={game}
                      pinned
                    />
                  ))
                )}
              </>
            )}
            {listMods.map((mod, index) => (
              <ModCard
                key={mod.id}
                mod={mod}
                rank={sortBy === 'overall' ? mod.overallRank : (currentPage - 1) * itemsPerPage + index + 1}
                game={game}
              />
            ))}
          </div>
          {totalPages > 1 && (
            <div className="border-t border-white/5">
              <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                onPageChange={setCurrentPage}
                className="py-6 pb-8"
              />
            </div>
          )}
        </div>
      ) : (
        <div
          className={`border border-white/10 bg-surface-card ${loading ? 'opacity-70' : ''}`}
          aria-busy={loading}
        >
          <div className="overflow-x-auto">
            <table className="w-full table-fixed min-w-[58rem] border-collapse">
              <ModLeaderboardHead game={game} sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} />
              <tbody>
                {showFavoritesPin && (pinnedMods.length > 0 || loadingPinned) && (
                  <>
                    <tr className="border-b border-white/10 bg-[#172635]">
                      <td
                        colSpan={columnCount}
                        className="px-4 py-2.5 text-sm font-bold text-copper-text"
                      >
                        ★ Favorites
                      </td>
                      <td className="hidden xl:table-cell" />
                    </tr>
                    {loadingPinned && pinnedMods.length === 0 ? (
                      <tr>
                        <td
                          colSpan={columnCount}
                          className="py-4 text-center text-sm text-gray-400 animate-pulse"
                        >
                          Loading favorites…
                        </td>
                        <td className="hidden xl:table-cell" />
                      </tr>
                    ) : (
                      pinnedMods.map((mod) => (
                        <ModLeaderboardRow
                          key={`fav-${mod.id}`}
                          mod={mod}
                          rank={mod.overallRank}
                          game={game}
                          pinned
                          isFavorite={isFavorite(mod.id)}
                          onToggleFavorite={() => toggle(mod.id)}
                        />
                      ))
                    )}
                  </>
                )}
                {listMods.map((mod, index) => (
                  <ModLeaderboardRow
                    key={mod.id}
                    mod={mod}
                    rank={sortBy === 'overall' ? mod.overallRank : (currentPage - 1) * itemsPerPage + index + 1}
                    game={game}
                    isFavorite={isFavorite(mod.id)}
                    onToggleFavorite={() => toggle(mod.id)}
                    priority={index < 8 && currentPage === 1 ? 'eager' : 'lazy'}
                  />
                ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="border-t border-white/5">
              <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                onPageChange={setCurrentPage}
                className="py-6 pb-8"
              />
            </div>
          )}
        </div>
      )}

      {!initialLoading && (listMods.length > 0 || pinnedMods.length > 0) && (
        <div className="border-t border-white/5 pt-10">
          <DonationCard />
        </div>
      )}
    </div>
  );
}
