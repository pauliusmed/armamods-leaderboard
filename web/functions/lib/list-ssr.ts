import { escapeHtml, SITE_ORIGIN, type ShareGame } from './share-meta';

/**
 * Default list puslapių SSR: kanoninis HTML visiems UA iš precomputed
 * (reforger) arba chunk0 fallback (arma3) duomenų. TITULAI/aprašymai
 * sutampa su kliento SEO (ModList.tsx / ServerList.tsx) — `data-ssr`
 * tag'us klientas po React boot'o pašalina, todėl dublių nelieka.
 */

export const LIST_PAGE_SIZE = 24;

export type ListKind = 'mods' | 'servers';

export interface ListRoute {
  game: ShareGame;
  kind: ListKind;
  page: number;
}

export interface ListSsrItem {
  id: string;
  name: string;
  url: string;
  meta: string | null;
}

export interface ListSsrPayload {
  route: ListRoute;
  title: string;
  description: string;
  canonical: string;
  image: string;
  heading: string;
  items: ListSsrItem[];
  total: number;
  hasPrev: boolean;
  hasNext: boolean;
}

export function parseListRoute(pathname: string): ListRoute | null {
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  switch (path) {
    case '/':
    case '/mods':
      return { game: 'reforger', kind: 'mods', page: 1 };
    case '/servers':
      return { game: 'reforger', kind: 'servers', page: 1 };
    case '/arma3':
      return { game: 'arma3', kind: 'mods', page: 1 };
    case '/arma3/servers':
      return { game: 'arma3', kind: 'servers', page: 1 };
    default:
      return null;
  }
}

/**
 * SSR leidžiamas tik default view: jokių query parametrų, išskyrus
 * `page` (1-based). Bet koks kitas parametras (search/filter/sort)
 * grąžina SPA shell — variantų kombinacijų nekešuojame.
 */
export function parseListPage(params: URLSearchParams): number | null {
  for (const key of params.keys()) {
    if (key !== 'page') return null;
  }
  const raw = params.get('page');
  if (raw === null) return 1;
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const page = Number(raw);
  return Number.isSafeInteger(page) ? page : null;
}

function gameLabel(game: ShareGame): string {
  return game === 'arma3' ? 'Arma 3' : 'Arma Reforger';
}

function basePath(route: ListRoute): string {
  if (route.kind === 'servers') return route.game === 'arma3' ? '/arma3/servers' : '/servers';
  return route.game === 'arma3' ? '/arma3' : '/mods';
}

function detailUrl(route: ListRoute, id: string): string {
  const gp = route.game === 'arma3' ? '/arma3' : '';
  return `${SITE_ORIGIN}${gp}/${route.kind === 'mods' ? 'mod' : 'server'}/${encodeURIComponent(id)}`;
}

function strOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function fmtNum(value: number): string {
  return value.toLocaleString('en-US');
}

function finishPayload(
  route: ListRoute,
  total: number,
  items: ListSsrItem[]
): ListSsrPayload | null {
  if (!items.length) return null;
  const label = gameLabel(route.game);
  const offset = (route.page - 1) * LIST_PAGE_SIZE;
  return {
    route,
    title:
      route.kind === 'mods' ? `${label} Mods - Leaderboard` : `${label} Servers - Live Network`,
    description:
      route.kind === 'mods'
        ? `Browse the most popular ${label} mods. Compare real-time player counts, server usage, and find the best modules for your mission.`
        : `Browse live ${label} servers by players, SQE rank, mod count, and console modpack fit. Real-time BattleMetrics-backed network snapshot.`,
    canonical: `${SITE_ORIGIN}${basePath(route)}`,
    image:
      route.kind === 'servers' ? `${SITE_ORIGIN}/og-servers.png` : `${SITE_ORIGIN}/og-image.png`,
    heading: route.kind === 'mods' ? 'Mod Popularity Leaderboard' : 'Active Server Network',
    items,
    total,
    hasPrev: route.page > 1,
    hasNext: offset + items.length < total,
  };
}

export function buildModListPayload(
  route: ListRoute,
  rows: Array<Record<string, unknown>>,
  total: number
): ListSsrPayload | null {
  const items: ListSsrItem[] = [];
  for (const row of rows) {
    const id = strOrNull(row.id);
    const name = strOrNull(row.name);
    if (!id || !name) continue;
    const players = numOrNull(row.totalPlayers);
    const servers = numOrNull(row.serverCount);
    const parts: string[] = [];
    if (players !== null) parts.push(`${fmtNum(players)} players`);
    if (servers !== null) parts.push(`${fmtNum(servers)} servers`);
    items.push({ id, name, url: detailUrl(route, id), meta: parts.length ? parts.join(' · ') : null });
  }
  return finishPayload(route, total, items);
}

export function buildServerListPayload(
  route: ListRoute,
  rows: Array<Record<string, unknown>>,
  total: number
): ListSsrPayload | null {
  const items: ListSsrItem[] = [];
  for (const row of rows) {
    const id = strOrNull(row.id);
    const name = strOrNull(row.name);
    if (!id || !name) continue;
    const players = numOrNull(row.players);
    const maxPlayers = numOrNull(row.maxPlayers);
    const parts: string[] = [];
    if (players !== null && maxPlayers !== null) parts.push(`${players}/${maxPlayers} players`);
    else if (players !== null) parts.push(`${players} players`);
    const scenario = strOrNull(row.scenarioName);
    if (scenario) parts.push(scenario);
    items.push({ id, name, url: detailUrl(route, id), meta: parts.length ? parts.join(' · ') : null });
  }
  return finishPayload(route, total, items);
}

export function buildListHeadTags(payload: ListSsrPayload): string {
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: payload.heading,
    url: payload.canonical,
    numberOfItems: payload.total,
    itemListElement: payload.items.slice(0, 10).map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      url: item.url,
    })),
  }).replace(/</g, '\\u003c');

  return `  <title data-ssr>${escapeHtml(payload.title)}</title>
  <meta data-ssr name="description" content="${escapeHtml(payload.description)}" />
  <link data-ssr rel="canonical" href="${escapeHtml(payload.canonical)}" />
  <meta data-ssr name="robots" content="index, follow" />
  <meta data-ssr property="og:type" content="website" />
  <meta data-ssr property="og:site_name" content="reforgermods.com" />
  <meta data-ssr property="og:url" content="${escapeHtml(payload.canonical)}" />
  <meta data-ssr property="og:title" content="${escapeHtml(payload.title)}" />
  <meta data-ssr property="og:description" content="${escapeHtml(payload.description)}" />
  <meta data-ssr property="og:image" content="${escapeHtml(payload.image)}" />
  <meta data-ssr name="twitter:card" content="summary_large_image" />
  <meta data-ssr name="twitter:title" content="${escapeHtml(payload.title)}" />
  <meta data-ssr name="twitter:description" content="${escapeHtml(payload.description)}" />
  <meta data-ssr name="twitter:image" content="${escapeHtml(payload.image)}" />
  <script type="application/ld+json">${jsonLd}</script>
`;
}

export function renderListSsrFallback(payload: ListSsrPayload): string {
  const { route } = payload;
  const itemsHtml = payload.items
    .map(
      (item) =>
        `<li><a href="${escapeHtml(item.url)}">${escapeHtml(item.name)}</a> <code>${escapeHtml(item.id)}</code>${item.meta ? ` — ${escapeHtml(item.meta)}` : ''}</li>`
    )
    .join('');

  const prev = payload.hasPrev
    ? `<a rel="prev" href="${escapeHtml(payload.canonical)}?page=${route.page - 1}">Previous page</a>`
    : '';
  const next = payload.hasNext
    ? `<a rel="next" href="${escapeHtml(payload.canonical)}?page=${route.page + 1}">Next page</a>`
    : '';
  const pagination = prev || next ? `<p>${prev}${prev && next ? ' · ' : ''}${next}</p>` : '';

  const crossKind: ListKind = route.kind === 'mods' ? 'servers' : 'mods';
  const crossPath =
    crossKind === 'servers'
      ? route.game === 'arma3'
        ? '/arma3/servers'
        : '/servers'
      : route.game === 'arma3'
        ? '/arma3'
        : '/mods';
  const related = `<nav aria-label="Related"><ul><li><a href="${SITE_ORIGIN}${crossPath}">${crossKind === 'servers' ? 'Active Servers' : 'Mod Leaderboard'}</a></li></ul></nav>`;

  return `<main data-ssr><h1>${escapeHtml(payload.heading)}</h1><p>${escapeHtml(payload.description)}</p><p>Page ${route.page}</p><ul>${itemsHtml}</ul>${pagination}${related}</main>`;
}
