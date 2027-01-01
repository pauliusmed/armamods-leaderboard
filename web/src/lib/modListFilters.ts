/** Shared client-side mod list filters (server detail, embedded mod tables). */

export type ActivityFilter = 'all' | 'high' | 'medium' | 'low';
export type RankFilter = 'all' | 'top100' | 'top500' | 'top1000';
export type SizeFilter = 'all' | 'heavy' | 'medium' | 'small' | 'unknown';
export type EmbeddedModSort =
  | 'players'
  | 'size'
  | 'rank'
  | 'name'
  | 'deploy'
  | 'share';

export const ACTIVITY_HIGH_MIN = 500;
export const ACTIVITY_MEDIUM_MIN = 100;
export const SIZE_HEAVY_BYTES = 500 * 1024 * 1024;
export const SIZE_MEDIUM_BYTES = 100 * 1024 * 1024;

export interface FilterableServerMod {
  id: string;
  name: string;
  playerRank: number;
  totalPlayers: number;
  serverCount: number;
  sizeBytes?: number | null;
}

export function matchesActivityFilter(totalPlayers: number, filter: ActivityFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'high') return totalPlayers >= ACTIVITY_HIGH_MIN;
  if (filter === 'medium') {
    return totalPlayers >= ACTIVITY_MEDIUM_MIN && totalPlayers < ACTIVITY_HIGH_MIN;
  }
  return totalPlayers < ACTIVITY_MEDIUM_MIN;
}

export function matchesRankFilter(playerRank: number, filter: RankFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'top100') return playerRank <= 100;
  if (filter === 'top500') return playerRank <= 500;
  return playerRank <= 1000;
}

export function matchesSizeFilter(sizeBytes: number | null | undefined, filter: SizeFilter): boolean {
  if (filter === 'all') return true;
  if (sizeBytes == null || sizeBytes <= 0) return filter === 'unknown';
  if (filter === 'heavy') return sizeBytes >= SIZE_HEAVY_BYTES;
  if (filter === 'medium') {
    return sizeBytes >= SIZE_MEDIUM_BYTES && sizeBytes < SIZE_HEAVY_BYTES;
  }
  if (filter === 'small') return sizeBytes < SIZE_MEDIUM_BYTES;
  return false;
}

export function matchesModSearch(
  mod: Pick<FilterableServerMod, 'id' | 'name'>,
  query: string
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return mod.name.toLowerCase().includes(q) || mod.id.toLowerCase().includes(q);
}

export interface FilterServerModsOptions {
  search: string;
  activity: ActivityFilter;
  rank: RankFilter;
  size: SizeFilter;
}

export function filterServerMods<T extends FilterableServerMod>(
  mods: T[],
  opts: FilterServerModsOptions
): T[] {
  return mods.filter(
    (m) =>
      matchesModSearch(m, opts.search) &&
      matchesActivityFilter(m.totalPlayers, opts.activity) &&
      matchesRankFilter(m.playerRank, opts.rank) &&
      matchesSizeFilter(m.sizeBytes, opts.size)
  );
}

export function sortServerMods<T extends FilterableServerMod>(
  mods: T[],
  sort: EmbeddedModSort,
  totalServers: number,
  sortDir: 'asc' | 'desc' = 'desc'
): T[] {
  const list = [...mods];
  const dir = sortDir === 'asc' ? 1 : -1;
  list.sort((a, b) => {
    if (sort === 'name') return dir * a.name.localeCompare(b.name);
    if (sort === 'rank') return dir * (a.playerRank - b.playerRank);
    if (sort === 'size') return dir * ((a.sizeBytes ?? 0) - (b.sizeBytes ?? 0));
    if (sort === 'deploy') return dir * ((a.serverCount || 0) - (b.serverCount || 0));
    if (sort === 'share') {
      const shareA = totalServers > 0 ? (a.serverCount || 0) / totalServers : 0;
      const shareB = totalServers > 0 ? (b.serverCount || 0) / totalServers : 0;
      return dir * (shareA - shareB);
    }
    return dir * ((a.totalPlayers || 0) - (b.totalPlayers || 0));
  });
  return list;
}

export const ACTIVITY_FILTER_OPTIONS: Array<{ value: ActivityFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'high', label: '500+ players' },
  { value: 'medium', label: '100–499 players' },
  { value: 'low', label: 'Under 100 players' },
];

export const RANK_FILTER_OPTIONS: Array<{ value: RankFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'top100', label: 'Top 100' },
  { value: 'top500', label: 'Top 500' },
  { value: 'top1000', label: 'Top 1000' },
];

export const SIZE_FILTER_OPTIONS: Array<{ value: SizeFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'heavy', label: 'Heavy (≥500 MB)' },
  { value: 'medium', label: 'Medium (100–499 MB)' },
  { value: 'small', label: 'Small (<100 MB)' },
  { value: 'unknown', label: 'Unknown' },
];

export const EMBEDDED_MOD_SORT_OPTIONS: Array<{ value: EmbeddedModSort; label: string }> = [
  { value: 'players', label: 'Players' },
  { value: 'size', label: 'Size' },
  { value: 'rank', label: 'Global Rank' },
  { value: 'deploy', label: 'Servers' },
  { value: 'share', label: 'Share' },
  { value: 'name', label: 'Name' },
];

export const MOD_LEADERBOARD_SORT_OPTIONS = [
  { value: 'overall', label: 'Rank' },
  { value: 'name', label: 'Name' },
  { value: 'author', label: 'Author' },
  { value: 'players', label: 'Players' },
  { value: 'servers', label: 'Servers' },
  { value: 'size', label: 'Size' },
  { value: 'share', label: 'Share' },
] as const;

export const SERVER_LIST_SORT_OPTIONS = [
  { value: 'rank', label: 'Rank' },
  { value: 'players', label: 'Players' },
  { value: 'mods', label: 'Mod Count' },
  { value: 'modpack', label: 'Modpack Size' },
  { value: 'name', label: 'Name' },
] as const;

export const CONSOLE_FIT_FILTER_OPTIONS = [
  { value: 'all', label: 'All servers' },
  { value: 'vanilla', label: 'Vanilla only' },
  { value: 'ps5', label: 'Fits PS5 (25 GB)' },
  { value: 'xbox-x', label: 'Fits Xbox X (40 GB)' },
  { value: 'xbox-s', label: 'Fits Xbox S (20 GB)' },
] as const;

export const SCENARIO_LIST_SORT_OPTIONS = [
  { value: 'players', label: 'Players' },
  { value: 'rank', label: 'Rank' },
  { value: 'servers', label: 'Servers' },
  { value: 'fill', label: 'Avg Fill' },
  { value: 'name', label: 'Name' },
] as const;
