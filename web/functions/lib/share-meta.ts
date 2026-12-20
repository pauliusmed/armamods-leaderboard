import { cached } from './module-cache';
import { ServerLookup } from './server-lookup';
import { findMatchingBrace } from './json-scan';
import {
  extractModServers,
  modServersBucketIndex,
  modServersBucketKey,
  type ModServerRef,
} from './mod-servers-bundle';

export const SITE_ORIGIN = 'https://reforgermods.com';

export type ShareGame = 'reforger' | 'arma3';
export type ShareKind = 'mod' | 'server';

export interface ShareRoute {
  game: ShareGame;
  kind: ShareKind;
  id: string;
}

export interface ShareCoDeployedMod {
  id: string;
  name: string;
  count?: number;
}

export interface ShareServerModRef {
  id: string;
  name: string;
}

export interface ShareMetaPayload {
  title: string;
  description: string;
  url: string;
  image: string;
  kind: ShareKind;
  name: string;
  gameLabel: string;
  players?: number;
  servers?: number;
  rank?: number | string | null;
  modId?: string;
  // Detail laukai matomam SSR fallback kūnui (renderSsrFallback). Visi
  // opcioniniai: trūkstamas laukas = nepateikiama eilutė, ne klaida.
  author?: string | null;
  sizeBytes?: number | null;
  playerRank?: number | null;
  serverRank?: number | null;
  workshopSummary?: string | null;
  workshopDescription?: string | null;
  coDeployed?: ShareCoDeployedMod[];
  modServers?: ModServerRef[];
  scenarioName?: string | null;
  sqeTier?: string | number | null;
  mods?: ShareServerModRef[];
  modpackKnownBytes?: number | null;
  modpackEstimatedBytes?: number | null;
}

export function parseShareRoute(pathname: string): ShareRoute | null {
  const modMatch = pathname.match(/^\/(?:arma3\/)?mod\/([^/]+)\/?$/i);
  if (modMatch) {
    return {
      game: pathname.startsWith('/arma3/') ? 'arma3' : 'reforger',
      kind: 'mod',
      id: decodeURIComponent(modMatch[1]),
    };
  }

  const serverMatch = pathname.match(/^\/(?:arma3\/)?server\/([^/]+)\/?$/i);
  if (serverMatch) {
    return {
      game: pathname.startsWith('/arma3/') ? 'arma3' : 'reforger',
      kind: 'server',
      id: decodeURIComponent(serverMatch[1]),
    };
  }

  return null;
}

export function defaultOgImage(): string {
  return `${SITE_ORIGIN}/og-image.png`;
}

export function modPreviewImageUrl(modId: string, game: ShareGame): string {
  return `${SITE_ORIGIN}/api/og/preview/mod/${encodeURIComponent(modId)}?game=${game}`;
}

export function serverPreviewImageUrl(serverId: string, game: ShareGame): string {
  return `${SITE_ORIGIN}/api/og/preview/server/${encodeURIComponent(serverId)}?game=${game}`;
}

export function pageUrl(route: ShareRoute): string {
  const gp = route.game === 'arma3' ? '/arma3' : '';
  return `${SITE_ORIGIN}${gp}/${route.kind}/${encodeURIComponent(route.id)}`;
}

function getKvKeys(game: ShareGame) {
  const suffix = game === 'arma3' ? ':arma3' : '';
  return {
    MODS: `cache:mods${suffix}`,
  };
}

export async function lookupMod(kv: KVNamespace, game: ShareGame, modId: string): Promise<any | null> {
  const found = await lookupModsByIds(kv, game, [modId]);
  const normalized = modId.trim().toUpperCase();
  return found.get(normalized) ?? found.get(modId) ?? null;
}

/** Batch lookup mods from leaderboard KV shards (includes sizeBytes when collector wrote it). */
export async function lookupModsByIds(
  kv: KVNamespace,
  game: ShareGame,
  modIds: Iterable<string>
): Promise<Map<string, Record<string, unknown>>> {
  const wanted = new Map<string, string>();
  for (const raw of modIds) {
    const id = raw.trim();
    if (!id) continue;
    wanted.set(id.toUpperCase(), id);
  }

  const found = new Map<string, Record<string, unknown>>();
  if (!wanted.size) return found;

  const keys = getKvKeys(game);
  const meta = await cached<{ chunks?: number } | null>(`${keys.MODS}:meta`, 60_000, () =>
    kv.get(`${keys.MODS}:meta`, 'json') as Promise<{ chunks?: number } | null>
  );
  if (!meta?.chunks) return found;

  for (let i = 0; i < meta.chunks && found.size < wanted.size; i++) {
    const chunkText = await kv.get(`${keys.MODS}:${i}`, 'text');
    if (!chunkText) continue;

    for (const [normalized, original] of wanted) {
      if (found.has(normalized)) continue;
      const variants = [normalized, original];
      for (const variant of variants) {
        const searchStr = `"id":"${variant}"`;
        if (!chunkText.includes(searchStr)) continue;
        const idPos = chunkText.indexOf(searchStr);
        const startPos = chunkText.lastIndexOf('{', idPos);
        const endPos = findMatchingBrace(chunkText, startPos);
        if (startPos === -1 || endPos === -1) continue;
        try {
          const mod = JSON.parse(chunkText.slice(startPos, endPos + 1)) as Record<string, unknown>;
          found.set(normalized, mod);
        } catch {
          /* skip malformed */
        }
        break;
      }
    }
  }

  return found;
}

/** Read positive byte size from a leaderboard mod row. */
export function modSizeBytesFromRecord(mod: Record<string, unknown> | null | undefined): number | null {
  if (!mod) return null;
  const value = mod.sizeBytes ?? mod.downloadSize ?? mod.fileSize;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  if (typeof value === 'string') {
    const n = parseInt(value, 10);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

/**
 * Serverio paieška share prerender'ui.
 *
 * Anksčiau — nuoseklus skenas per VISUS `cache:servers:<i>` shard'us (~16 × ~5 MB)
 * kiekvienam crawler'ui, be `servers-index`, be izoliato cache'o. Dabar deleguoja
 * `ServerLookup`: indexas (60s izoliato cache) → 1 shardas (~5 MB), o jei indexas
 * serverio dar nežino — batched full-scan fallback, todėl elgesys nepablogėja.
 */
async function lookupServer(kv: KVNamespace, game: ShareGame, serverId: string): Promise<any | null> {
  const lookup = await ServerLookup.create(kv, game);
  if (!lookup) return null;
  return lookup.findByIdWithScan(serverId);
}

import { resolveModThumbnailUrl, getCachedModWorkshopCopy, getCachedModAuthor } from './workshop-fetch';

/** Workshop OG thumbnail with KV cache (7d). Discord follows 302 to this URL. */
export async function resolveModPreviewImage(
  kv: KVNamespace,
  game: ShareGame,
  modId: string
): Promise<string> {
  return resolveModThumbnailUrl(kv, game, modId);
}

function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function strOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function sanitizeCoDeployed(value: unknown): ShareCoDeployedMod[] {
  if (!Array.isArray(value)) return [];
  const out: ShareCoDeployedMod[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const id = strOrNull(rec.id);
    const name = strOrNull(rec.name);
    if (!id || !name) continue;
    const count = numOrNull(rec.count);
    out.push(count === null ? { id, name } : { id, name, count });
  }
  return out;
}

function sanitizeServerMods(value: unknown): ShareServerModRef[] {
  if (!Array.isArray(value)) return [];
  const out: ShareServerModRef[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const id = strOrNull(rec.id) ?? strOrNull(rec.modId);
    const name = strOrNull(rec.name);
    if (!id || !name) continue;
    out.push({ id, name });
  }
  return out;
}

export async function buildShareMeta(
  kv: KVNamespace,
  route: ShareRoute
): Promise<ShareMetaPayload | null> {
  const url = pageUrl(route);
  const gameLabel = route.game === 'arma3' ? 'Arma 3' : 'Arma Reforger';

  if (route.kind === 'mod') {
    const mod = await lookupMod(kv, route.game, route.id);
    if (!mod) return null;

    const rank = mod.overallRank ?? mod.stats?.overallRank;
    const players = mod.totalPlayers ?? 0;
    const servers = mod.serverCount ?? 0;
    const title = `${mod.name} | ${gameLabel} Mod Stats`;
    const description = [
      rank ? `Rank #${rank}` : null,
      `${players.toLocaleString('en-US')} players`,
      `${servers.toLocaleString('en-US')} servers on BattleMetrics`,
    ]
      .filter(Boolean)
      .join(' · ');

    // TIK cache hit'ai — jokių live workshop scrape request path'e (žr.
    // getCachedModWorkshopCopy motyvaciją workshop-fetch.ts).
    const [workshopCopy, cachedAuthor, modServers] = await Promise.all([
      getCachedModWorkshopCopy(kv, route.game, route.id),
      getCachedModAuthor(kv, route.game, route.id),
      (async () => {
        const text = await kv.get(
          modServersBucketKey(route.game, modServersBucketIndex(route.id)),
          'text'
        );
        return extractModServers(text, route.id);
      })(),
    ]);

    return {
      title,
      description,
      url,
      image: modPreviewImageUrl(route.id, route.game),
      kind: 'mod',
      name: String(mod.name ?? route.id),
      gameLabel,
      players,
      servers,
      rank: rank ?? null,
      modId: route.id,
      author: strOrNull(mod.author) ?? cachedAuthor,
      sizeBytes: modSizeBytesFromRecord(mod),
      playerRank: numOrNull(mod.playerRank),
      serverRank: numOrNull(mod.serverRank),
      workshopSummary: workshopCopy.summary,
      workshopDescription: workshopCopy.description,
      coDeployed: sanitizeCoDeployed(mod.coDeployed),
      modServers,
    };
  }

  const server = await lookupServer(kv, route.game, route.id);
  if (!server) return null;

  return buildServerShareMeta(server, route);
}

/**
 * Serverio meta iš jau perskaityto įrašo. Išskirta, kad `/server/:id`
 * puslapis nenaudotų antro `lookupServer` (5 MB shard'o) vien meta tag'ams.
 */
export function buildServerShareMeta(server: any, route: ShareRoute): ShareMetaPayload {
  const gameLabel = route.game === 'arma3' ? 'Arma 3' : 'Arma Reforger';
  const sqe = server.sqeRank ? `#${server.sqeRank}` : 'N/A';

  return {
    title: `${server.name} | ${gameLabel} Server`,
    description: `${server.players}/${server.maxPlayers} players · Server Rank ${sqe} · reforgermods.com`,
    url: pageUrl(route),
    image: serverPreviewImageUrl(route.id, route.game),
    kind: 'server',
    name: String(server.name ?? route.id),
    gameLabel,
    players: Number(server.players ?? 0),
    servers: undefined,
    rank: server.sqeRank ?? null,
    scenarioName: strOrNull(server.scenarioName),
    sqeTier:
      typeof server.sqeTier === 'string' || typeof server.sqeTier === 'number' ? server.sqeTier : null,
    mods: sanitizeServerMods(server.mods),
    modpackKnownBytes: numOrNull(server.modpackKnownBytes),
    modpackEstimatedBytes: numOrNull(server.modpackEstimatedBytes),
  };
}

function shareJsonLd(meta: ShareMetaPayload): Record<string, unknown> {
  if (meta.kind === 'mod') {
    return {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: meta.name,
      url: meta.url,
      description: meta.description,
      applicationCategory: 'GameApplication',
      operatingSystem: meta.gameLabel,
      image: meta.image,
      identifier: meta.modId,
    };
  }
  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: meta.name,
    url: meta.url,
    description: meta.description,
    image: meta.image,
    isPartOf: { '@type': 'WebSite', name: 'reforgermods.com', url: SITE_ORIGIN },
  };
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;');
}

/**
 * Kanoninis `<head>` civilinis blokas kanoniniams detail puslapiams
 * (SPA shell + meta). `data-ssr` žymi tag'us, kuriuos
 * klientas po React boot'o pašalina — taip nelieka dublikatų su React Helmet.
 */
export function renderHeadTags(meta: ShareMetaPayload): string {
  const jsonLd = JSON.stringify(shareJsonLd(meta)).replace(/</g, '\\u003c');

  return `  <title data-ssr>${escapeHtml(meta.title)}</title>
  <meta data-ssr name="description" content="${escapeHtml(meta.description)}" />
  <link data-ssr rel="canonical" href="${escapeHtml(meta.url)}" />
  <meta data-ssr name="robots" content="index, follow" />
  <meta data-ssr property="og:type" content="website" />
  <meta data-ssr property="og:site_name" content="reforgermods.com" />
  <meta data-ssr property="og:url" content="${escapeHtml(meta.url)}" />
  <meta data-ssr property="og:title" content="${escapeHtml(meta.title)}" />
  <meta data-ssr property="og:description" content="${escapeHtml(meta.description)}" />
  <meta data-ssr property="og:image" content="${escapeHtml(meta.image)}" />
  <meta data-ssr name="twitter:card" content="summary_large_image" />
  <meta data-ssr name="twitter:title" content="${escapeHtml(meta.title)}" />
  <meta data-ssr name="twitter:description" content="${escapeHtml(meta.description)}" />
  <meta data-ssr name="twitter:image" content="${escapeHtml(meta.image)}" />
  <script type="application/ld+json">${jsonLd}</script>
`;
}

/**
 * Matomas SSR fallback turinys kanoniniams detail puslapiams.
 *
 * KODĖL: vienas HTML body visiems UA (žr. worker.ts). JS nevykdantys
 * crawler'iai, pirminio HTML parseris ir Google rendered DOM turi matyti
 * tą patį esminį turinį ir nuorodas be JS ir be `/api` užklausų. Duomenys
 * ateina TIK iš jau įkrauto įrašo (buildShareMeta/buildServerShareMeta) —
 * jokių papildomų skanų ar live workshop fetch'ų request path'e.
 * React boot'as šį markup'ą pakeičia savo renderiu.
 */
function formatMegabytes(bytes: number | null | undefined): string | null {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return null;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

function gamePrefix(meta: ShareMetaPayload): string {
  return meta.gameLabel === 'Arma 3' ? '/arma3' : '';
}

function modHref(meta: ShareMetaPayload, modId: string): string {
  return `${SITE_ORIGIN}${gamePrefix(meta)}/mod/${encodeURIComponent(modId)}`;
}

function cappedText(text: string | null | undefined, max: number): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

function statList(items: Array<[string, string]>): string {
  if (!items.length) return '';
  const lis = items
    .map(([label, value]) => `<li>${escapeHtml(label)}: <strong>${escapeHtml(value)}</strong></li>`)
    .join('');
  return `<ul>${lis}</ul>`;
}

function relatedNav(meta: ShareMetaPayload): string {
  const gp = gamePrefix(meta);
  const guide =
    meta.kind === 'server' && !gp
      ? `<li><a href="${SITE_ORIGIN}/arma-server-browser">Server browser guide</a></li>`
      : '';
  return `<nav aria-label="Related"><ul><li><a href="${SITE_ORIGIN}${gp || '/mods'}">Mod leaderboard</a></li><li><a href="${SITE_ORIGIN}${gp}/servers">Server list</a></li>${guide}</ul></nav>`;
}

function renderModSsrFallback(meta: ShareMetaPayload): string {
  const stats: Array<[string, string]> = [];
  if (meta.rank !== null && meta.rank !== undefined && meta.rank !== '') {
    stats.push(['Rank', `#${meta.rank}`]);
  }
  if (meta.players !== undefined) stats.push(['Players online', meta.players.toLocaleString('en-US')]);
  if (meta.servers !== undefined) stats.push(['Servers', meta.servers.toLocaleString('en-US')]);
  if (meta.playerRank != null) stats.push(['Player rank', `#${meta.playerRank}`]);
  if (meta.serverRank != null) stats.push(['Server rank', `#${meta.serverRank}`]);
  const size = formatMegabytes(meta.sizeBytes);
  if (size) stats.push(['Download size', size]);

  const summary = cappedText(meta.workshopSummary, 800);
  const description = cappedText(meta.workshopDescription, 1600);
  const showDescription =
    description !== null && meta.workshopDescription !== meta.workshopSummary ? description : null;
  const workshopLink =
    meta.gameLabel === 'Arma Reforger' && meta.modId
      ? `<p><a href="https://reforger.armaplatform.com/workshop/${encodeURIComponent(meta.modId)}">Workshop page</a></p>`
      : '';

  const modServers = (meta.modServers ?? []).slice(0, 50);
  const serversSection = modServers.length
    ? `<h2>Servers running this mod</h2><ul>${modServers
        .map((s) => {
          const parts: string[] = [];
          if (s.maxPlayers > 0) parts.push(`${s.players}/${s.maxPlayers} players`);
          else if (s.players > 0) parts.push(`${s.players} players`);
          if (s.scenarioName) parts.push(s.scenarioName);
          return `<li><a href="${escapeHtml(`${SITE_ORIGIN}${gamePrefix(meta)}/server/${encodeURIComponent(s.id)}`)}">${escapeHtml(s.name)}</a> <code>${escapeHtml(s.id)}</code>${parts.length ? ` — ${escapeHtml(parts.join(' · '))}` : ''}</li>`;
        })
        .join('')}</ul>`
    : '';

  const coDeployed = (meta.coDeployed ?? []).slice(0, 10);
  const coList = coDeployed.length
    ? `<h2>Often deployed with</h2><ul>${coDeployed
        .map(
          (m) =>
            `<li><a href="${escapeHtml(modHref(meta, m.id))}">${escapeHtml(m.name)}</a> <code>${escapeHtml(m.id)}</code>${m.count ? ` — ${m.count} servers` : ''}</li>`
        )
        .join('')}</ul>`
    : '';

  return `<main data-ssr><h1>${escapeHtml(meta.name)}</h1><p>Mod ID: <code>${escapeHtml(meta.modId ?? '')}</code></p>${statList(stats)}${meta.author ? `<p>Author: ${escapeHtml(meta.author)}</p>` : ''}${summary ? `<p>${escapeHtml(summary)}</p>` : ''}${showDescription ? `<p>${escapeHtml(showDescription)}</p>` : ''}${workshopLink}${serversSection}${coList}${relatedNav(meta)}</main>`;
}

function renderServerSsrFallback(meta: ShareMetaPayload): string {
  const stats: Array<[string, string]> = [];
  if (meta.scenarioName) stats.push(['Scenario', meta.scenarioName]);
  if (meta.sqeTier !== null && meta.sqeTier !== undefined) stats.push(['SQE tier', String(meta.sqeTier)]);
  const packSize =
    formatMegabytes(meta.modpackKnownBytes) ?? formatMegabytes(meta.modpackEstimatedBytes);
  if (packSize) stats.push(['Modpack size', packSize]);

  const mods = (meta.mods ?? []).slice(0, 200);
  const modsSection = mods.length
    ? `<h2>Mods (${mods.length})</h2><ul>${mods
        .map(
          (m) =>
            `<li><a href="${escapeHtml(modHref(meta, m.id))}">${escapeHtml(m.name)}</a> <code>${escapeHtml(m.id)}</code></li>`
        )
        .join('')}</ul>`
    : '';

  return `<main data-ssr><h1>${escapeHtml(meta.name)}</h1><p>${escapeHtml(meta.description)}</p>${statList(stats)}${modsSection}${relatedNav(meta)}</main>`;
}

export function renderSsrFallback(meta: ShareMetaPayload): string {
  return meta.kind === 'mod' ? renderModSsrFallback(meta) : renderServerSsrFallback(meta);
}
