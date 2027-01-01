/**
 * @file worker.ts
 * @description Unified Cloudflare Worker for Arma Mods Leaderboard.
 * Serves static assets (Vite SPA) + Hono API + sitemap + canonical detail-page SSR.
 * Migrated from Pages Functions (functions/api/[[path]].ts + _middleware.ts).
 */
/// <reference types="@cloudflare/workers-types" />
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  auditHighlights,
  buildModAuditRow,
  parseServerConfig,
  LATEST_REFORGER_PATCH,
  LATEST_PATCH_LABEL,
  sortAuditRowsWorstFirst,
  type AuditStatus,
  type HistoryPoint,
  type LiveModSnapshot,
} from './functions/api/audit-config';
import { resolveHistoryQuery, historyCutoffPrefix, firstPointTime, type GameType as HistoryGameType } from './functions/api/history-query';
import {
  buildServerShareMeta,
  buildShareMeta,
  defaultOgImage,
  lookupModsByIds,
  parseShareRoute,
  renderHeadTags,
  renderSsrFallback,
  type ShareGame,
} from './functions/lib/share-meta';
import {
  buildListHeadTags,
  buildModListPayload,
  buildServerListPayload,
  LIST_PAGE_SIZE,
  parseListPage,
  parseListRoute,
  renderListSsrFallback,
  type ListRoute,
  type ListSsrPayload,
} from './functions/lib/list-ssr';
import {
  precomputedModsCacheKey,
  precomputedServersCacheKey,
  type PrecomputedModsPayload,
  type PrecomputedServersPayload,
} from './functions/lib/precomputed-pages';
import {
  authorCacheKey,
  ogImageCacheKey,
  statusCacheKey,
  resolveModDependencies,
  resolveModAuthor,
  resolveModWorkshopCopy,
  readWorkshopStatusFromKv,
  resolveModGallery,
  resolveModThumbnailUrl,
  resolveModWorkshopDates,
  resolveModWorkshopStatus,
  resolveModSizeBytes,
  resolveModSizesBatch,
  sumModpackSizes,
} from './functions/lib/workshop-fetch';
import {
  modsSearchIndexCacheKey,
  searchModsInIndex,
  type ModsSearchIndexEntry,
} from './functions/lib/mods-search-index';
import { playerHistoryKey } from './functions/lib/player-history';
import { packServers } from './functions/lib/server-pack';
import { MOD_NEEDS_KEY } from './functions/lib/mod-needs';
import { applyModFieldsToRows, loadModFieldsBundle } from './functions/lib/mod-fields-bundle';
import { findServerById, ServerLookup } from './functions/lib/server-lookup';
import { findMatchingBrace } from './functions/lib/json-scan';
import { buildEmbeddedServerScript, injectEmbeddedData, injectHeadTag, injectSsrFallback, replaceStaticHeadSeo } from './functions/lib/embedded-data';
import { findReverseDependentsOnServer } from './functions/lib/reverse-deps';
import { analyzeStoragePlan } from './functions/lib/storage-calc';
import { buildServerStoragePack } from './functions/lib/storage-service';
import { matchesModSearch, matchesModSearchByNameOrId, matchesServerSearch } from './functions/lib/search-match';
import { buildScenarioRanking } from './functions/lib/scenario-ranking';
import { loadScenarioServers, scenarioCacheRequest } from './functions/lib/scenario-servers';
import { cacheKeyRequest } from './functions/lib/cache-key';
import { openResponseCache, responseCache } from './functions/lib/response-cache';
import { parseServerHistoryFields } from './functions/lib/server-uptime-history';
import { findModInShards } from './functions/lib/mod-lookup';
import { loadAliasedModIdSet, modAliasKey, type ModAliasRecord } from './functions/lib/mod-alias';
import {
  extractServerModChanges,
  modpackDiffKeys,
  MODPACK_DIFF_RETENTION_DAYS,
  type ModpackDiffDay,
} from './functions/lib/modpack-diff';
import {
  modDetailUrl,
  renderSitemapIndex,
  renderUrlset,
  serverDetailUrl,
  sitemapIndexEntries,
  staticSitemapUrls,
  urlsFromIds,
  xmlResponse,
} from './functions/lib/sitemap';
import { loadListEntitiesFromKv } from './functions/lib/sitemap-kv';
import { cached } from './functions/lib/module-cache';
import { collectChunkedMatches, loadChunkedData } from './functions/lib/chunked-scan';
import {
  resolveServersLimit,
  serversCacheControl,
} from './functions/lib/servers-query';
import {
  entityHistoryObjectKey,
  readMaterializedEntityHistory,
  writeMaterializedEntityHistory,
} from './functions/lib/history-cache';
import { isValidReforgerModId } from './functions/lib/workshop-fetch';

// Durable Object klasė privalo būti eksportuota iš Worker entrypoint'o.
export { ClickCounter } from './click-counter';

// Atitinka `web/wrangler.toml`. Rašoma čia, o ne imama iš generuoto
// worker-configuration.d.ts: jo runtime tipai kertasi su @cloudflare/workers-types,
// todėl `Env` tipų patikroje neišsisprendžia. Visi binding'ai required kaip prod;
// local/test aplinkoje runtime tikrina `if (c.env.X)`.
interface Bindings {
  TRENDING_KV: KVNamespace;
  HISTORY_BUCKET: R2Bucket;
  PAGE_RATE_LIMITER: RateLimit;
  CLICK_COUNTER?: DurableObjectNamespace;
  /** Bearer tokenas /admin/* route'ams; nenustatytas = admin endpointai išjungti (fail closed). */
  ADMIN_TOKEN?: string;
  ASSETS: Fetcher;
  ENVIRONMENT: string;
  /** Secret'ai; be jų /admin/analytics grąžina tik izoliato skaitiklius. */
  CLOUDFLARE_API_TOKEN?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
}

type GameType = 'reforger' | 'arma3';

/** In-memory request/error counters per normalized path — not request-scoped data, only aggregates. Resets on each deploy/cold start. */
const routeCounters = new Map<string, { total: number; errors: number }>();

function normalizeRoutePath(url: string): string {
  try {
    const u = new URL(url);
    const segments = u.pathname.replace(/\/api\//, '').split('/');
    // Group by controller (e.g., /api/mods/*, /api/servers/*)
    return segments[0] || 'root';
  } catch {
    return 'unknown';
  }
}

const app = new Hono<{ Bindings: Bindings }>().basePath('/api');

// Setup Middleware
// CORS tik saviems origin'ams (+ lokaliam dev): `*` leido bet kuriai svetainei
// skaityti API atsakymus ir siųsti užklausas su Authorization headeriu.
const ALLOWED_CORS_ORIGINS = new Set([
  'https://reforgermods.com',
  'https://www.reforgermods.com',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);
app.use(
  '*',
  cors({
    origin: (origin) => (ALLOWED_CORS_ORIGINS.has(origin) ? origin : 'https://reforgermods.com'),
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    allowHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  })
);

/** Body cap POST/PUT/PATCH kūnams — pigus pirmas barjeras prieš didelius JSON'u. Tikroji riba tikrinama ir parse metu (žr. parseJsonBodyLimited), nes Content-Length galima praleisti. */
export const MAX_JSON_BODY_BYTES = 256 * 1024;
app.use('*', async (c, next) => {
  if (c.req.method === 'POST' || c.req.method === 'PUT' || c.req.method === 'PATCH') {
    const len = Number(c.req.header('Content-Length') ?? '');
    if (Number.isFinite(len) && len > MAX_JSON_BODY_BYTES) {
      return c.json({ error: 'Payload too large' }, 413);
    }
  }
  await next();
});

/** Pastovaus laiko bearer palyginimas, kad tokenas neatsiskleistų per timing'ą. */
function tokenMatches(provided: string, expected: string): boolean {
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

// /admin/* be Bearer tokeno nepasiekiamas niekam, įskaitant panelę be tokeno.
// ADMIN_TOKEN nenustatytas → 503 (fail closed): geriau neveikianti panelė,
// negu vieši skaitikliai. Secretas nustatomas per `wrangler secret put ADMIN_TOKEN`.
app.use('/admin/*', async (c, next) => {
  const expected = c.env.ADMIN_TOKEN;
  if (!expected) {
    console.error('[ADMIN] ADMIN_TOKEN not configured - admin endpoints disabled');
    return c.json({ error: 'Admin disabled' }, 503);
  }
  const header = c.req.header('Authorization') ?? '';
  const provided = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!tokenMatches(provided, expected)) {
    return c.json({ error: 'Unauthorized' }, 401, { 'WWW-Authenticate': 'Bearer' });
  }
  await next();
});
app.use('*', async (c, next) => {
  const start = Date.now();
  const route = normalizeRoutePath(c.req.url);
  await next();
  const ms = Date.now() - start;
  const status = c.res.status;
  const entry = routeCounters.get(route) || { total: 0, errors: 0 };
  entry.total++;
  if (status >= 400) entry.errors++;
  routeCounters.set(route, entry);
  console.log(`[RESPONSE] ${c.req.method} ${route} finished in ${ms}ms - Status: ${status}`);
});

// Global Error Handler
app.onError((err, c) => {
    console.error(`[CRITICAL ERROR]`, err);
    return c.json({ 
        error: 'Internal Worker error', 
        message: err.message,
        time: new Date().toISOString()
    }, 503);
});

// Helper logic
function getGameFromQuery(c: any): GameType {
  const game = c.req.query('game');
  return game === 'arma3' ? 'arma3' : 'reforger';
}

/** Reforger ID = 16 hex; Arma 3 (Steam/BM) ID = skaitmeninis. Netikras ID niekada negali pasiekti workshop fetch/KV put kelio. */
function isValidModId(modId: string, game: GameType): boolean {
  const id = modId.trim();
  return game === 'arma3' ? /^\d+$/.test(id) : isValidReforgerModId(id);
}

export class PayloadTooLargeError extends Error {}

/** Skaito kūną į tekstą ir atmeta >MAX_JSON_BODY_BYTES prieš JSON parse — Content-Length vien nepakanka. Matuoja baitais (TextEncoder), ne UTF-16 code unit'ais. */
async function parseJsonBodyLimited(c: any): Promise<any> {
  const text = await c.req.text();
  if (new TextEncoder().encode(text).length > MAX_JSON_BODY_BYTES) {
    throw new PayloadTooLargeError(`Request body exceeds ${MAX_JSON_BODY_BYTES} bytes`);
  }
  return JSON.parse(text);
}

function getKVKeys(game: GameType) {
  const suffix = game === 'arma3' ? ':arma3' : '';
  return {
    MODS: `cache:mods${suffix}`,
    SERVERS: `cache:servers${suffix}`,
    STATS: `cache:stats${suffix}`,
    LAST_UPDATE: `cache:lastUpdate${suffix}`,
    TRENDING: `cache:trending${suffix}`,
    HISTORY_HOURLY: `history:hourly:${game}`,
    HISTORY_DAILY: `history:daily:${game}`,
    SERVER_SQE: `cache:server_sqe:${game}`,
    SERVER_RANKING: `cache:ranking:servers:${game}`,
    SCENARIO_RANKING: `cache:ranking:scenarios:${game}`,
  };
}

type SqeIndexEntry = { r: number; p: number };
type SqeIndex = Record<string, SqeIndexEntry>;

const SQE_INDEX_CACHE_TTL_MS = 60_000;
const KV_META_CACHE_TTL_MS = 60_000;
const HISTORY_VERSION_CACHE_TTL_MS = 10_000;

/** Istorijos versija = paskutinis collector run'as; keičiasi kas run'ą. */
async function getHistoryVersion(kv: KVNamespace, game: GameType): Promise<string | null> {
  const keys = getKVKeys(game);
  return cached(`historyversion:${game}`, HISTORY_VERSION_CACHE_TTL_MS, () =>
    kv.get(keys.LAST_UPDATE, 'text')
  );
}

/** Mod-changes versija = modpack diff fingerprint data; keičiasi kartą per dieną. */
async function getModChangesVersion(kv: KVNamespace, game: GameType): Promise<string | null> {
  return cached(`modchangesversion:${game}`, HISTORY_VERSION_CACHE_TTL_MS, async () => {
    const fingerprint = await kv.get(modpackDiffKeys(game).fingerprint, 'json') as { date?: string } | null;
    return fingerprint?.date ?? null;
  });
}

/**
 * Parsed modpack diff ring'as (30 d.) izoliato atmintyje pagal versiją.
 * Anksčiau kiekvienas cold `/mod-changes` requestas nuskaitydavo ir JSON.parse'indavo
 * visus ring chunk'us (12) — dabar tai įvyksta kartą per izoliatą per versiją
 * (CPU guardrail 2026-09-28). Grąžina null, jei ring'o meta nėra.
 */
async function loadModpackDiffRing(
  kv: KVNamespace,
  game: GameType,
  version: string | null
): Promise<ModpackDiffDay[] | null> {
  if (!version) return null;
  return cached(`modpackring:${game}:${version}`, 30 * 60_000, async () => {
    const keys = modpackDiffKeys(game);
    const meta = (await kv.get(`${keys.history}:meta`, 'json')) as { chunks?: number } | null;
    if (!meta?.chunks) return null;
    const ring: ModpackDiffDay[] = [];
    for (let i = 0; i < meta.chunks; i++) {
      const chunk = (await kv.get(`${keys.history}:${i}`, 'json')) as ModpackDiffDay[] | null;
      if (Array.isArray(chunk)) ring.push(...chunk);
    }
    return ring;
  });
}

async function loadSqeIndex(kv: KVNamespace, game: GameType): Promise<SqeIndex | null> {
  return cached(`sqeindex:${game}`, SQE_INDEX_CACHE_TTL_MS, async () => {
    const keys = getKVKeys(game);
    const index = await kv.get(keys.SERVER_SQE, 'json') as SqeIndex | null;
    if (index && Object.keys(index).length > 0) return index;

    // Fallback: top-200 leaderboard until full index is written
    const ranking = await kv.get(keys.SERVER_RANKING, 'json') as Array<{ id?: string; rank?: number; points?: number }> | null;
    if (!ranking?.length) return null;

    const fallback: SqeIndex = {};
    for (const item of ranking) {
      if (item?.id && item.rank != null) {
        fallback[item.id] = { r: item.rank, p: item.points ?? 0 };
      }
    }
    return Object.keys(fallback).length > 0 ? fallback : null;
  });
}

function enrichServersWithSqe(servers: any[], sqeIndex: SqeIndex | null): any[] {
  if (!sqeIndex) return servers;
  return servers.map((server) => {
    if (server.sqeRank != null) return server;
    const sqe = sqeIndex[server.id];
    if (!sqe) return server;
    return { ...server, sqeRank: sqe.r, sqePoints: sqe.p };
  });
}

function enrichServerWithSqe(server: any, sqeIndex: SqeIndex | null): any {
  if (!server || server.sqeRank != null || !sqeIndex) return server;
  const sqe = sqeIndex[server.id];
  if (!sqe) return server;
  return { ...server, sqeRank: sqe.r, sqePoints: sqe.p };
}

/**
 * getChunkedData
 * @description Efficiently reconstructs sharded JSON datasets from Cloudflare KV.
 * Bounded pool + pilnų scan'ų eilė gyvena chunked-scan.ts; čia tik senoji
 * klaidų semantika (log + tuščias masyvas), kad kiti endpointai nesikeistų.
 */
async function getChunkedData(kv: KVNamespace, baseKey: string, maxChunks?: number): Promise<any[]> {
  try {
    return await loadChunkedData(kv, baseKey, maxChunks);
  } catch (err) {
    console.error(`[KV ERROR] Error reading chunks for ${baseKey}:`, err);
    return [];
  }
}



/**
 * Default list SSR payload: reforger — 1 precomputed KV read (collector
 * jau pritaikė alias filtrą, rikiavimą ir SQE); arma3 — chunk0 fallback,
 * replikuojantis `/api` default kelią (meta+chunk0, sort, slice).
 * Tuščias puslapis/miss → null → SPA shell (dokumentuotas fallback).
 */
async function loadListSsrPayload(kv: KVNamespace, route: ListRoute): Promise<ListSsrPayload | null> {
  const offset = (route.page - 1) * LIST_PAGE_SIZE;
  if (route.kind === 'mods') {
    if (route.game === 'reforger') {
      const raw = (await kv.get(
        precomputedModsCacheKey(route.game),
        'json'
      )) as PrecomputedModsPayload | null;
      if (!raw || !Array.isArray(raw.mods)) return null;
      return buildModListPayload(route, raw.mods.slice(offset, offset + LIST_PAGE_SIZE), raw.mods.length);
    }
    const keys = getKVKeys(route.game);
    const all = await getChunkedData(kv, keys.MODS, 1);
    const sorted = [...all].sort(
      (a, b) => (Number(a?.overallRank) || 9999) - (Number(b?.overallRank) || 9999)
    );
    return buildModListPayload(route, sorted.slice(offset, offset + LIST_PAGE_SIZE), sorted.length);
  }
  if (route.game === 'reforger') {
    const raw = (await kv.get(
      precomputedServersCacheKey(route.game),
      'json'
    )) as PrecomputedServersPayload | null;
    if (!raw || !Array.isArray(raw.servers)) return null;
    return buildServerListPayload(
      route,
      raw.servers.slice(offset, offset + LIST_PAGE_SIZE),
      raw.servers.length
    );
  }
  const keys = getKVKeys(route.game);
  const all = await getChunkedData(kv, keys.SERVERS, 1);
  const enriched = enrichServersWithSqe(all, await loadSqeIndex(kv, route.game).catch(() => null));
  const sorted = [...enriched].sort((a, b) => {
    const rankA = a.sqeRank ?? Number.MAX_SAFE_INTEGER;
    const rankB = b.sqeRank ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    return (b.players || 0) - (a.players || 0);
  });
  return buildServerListPayload(route, sorted.slice(offset, offset + LIST_PAGE_SIZE), sorted.length);
}

// ---------------------------------------------------------
// API ENDPOINTS
// ---------------------------------------------------------

app.get('/stats', async (c) => {
  const cache = await openResponseCache('armamods:stats');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const game = getGameFromQuery(c);
  const keys = getKVKeys(game);
  const stats = await c.env.TRENDING_KV.get(keys.STATS, 'json');
  const data = stats || { totalMods: 0, totalPlayers: 0, totalServers: 0, game };
  
  const response = c.json(data);
  response.headers.set('Cache-Control', 'public, max-age=600, stale-while-revalidate=3600'); // 10 minutes cache
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
  return response;
});

function matchesPlayerActivityFilter(totalPlayers: number, filter: string): boolean {
  if (filter === 'high') return totalPlayers >= 500;
  if (filter === 'medium') return totalPlayers >= 100 && totalPlayers < 500;
  if (filter === 'low') return totalPlayers < 100;
  return true;
}

/** Read cached workshop authors only — no live scrape during list sort. */
async function attachCachedAuthors(
  kv: KVNamespace,
  game: ShareGame,
  mods: Array<{ id: string; author?: string | null }>
): Promise<void> {
  if (game === 'arma3') return;

  const missing = mods.filter((m) => !m.author);
  if (missing.length === 0) return;

  // Agreguotas bundle: 1 KV read vietoj po vieną read'ą kiekvienam modui be author.
  const bundle = await loadModFieldsBundle(kv);
  if (bundle) {
    applyModFieldsToRows(bundle, missing);
    return;
  }

  // Fallback (iki pirmo kolektoriaus run'o po deploy): seni per-mod raktai.
  const batchSize = 100;
  for (let i = 0; i < missing.length; i += batchSize) {
    const slice = missing.slice(i, i + batchSize);
    await Promise.all(
      slice.map(async (mod) => {
        if (mod.author) return;
        const cached = await kv.get(authorCacheKey(game, mod.id), 'text');
        if (cached) mod.author = cached;
      })
    );
  }
}

type ListModRow = {
  id: string;
  author?: string | null;
  thumbnail?: string | null;
  workshopStatus?: string;
  workshopStatusCheckedAt?: string | null;
};

/** Embed cached workshop fields for one leaderboard page — avoids N per-row API calls. */
async function attachCachedListFields(
  kv: KVNamespace,
  game: ShareGame,
  mods: ListModRow[]
): Promise<void> {
  if (game === 'arma3' || mods.length === 0) return;

  // Agreguotas bundle: 1 KV read (su 5 min izoliato cache'u) vietoj 3 reads per modą.
  const bundle = await loadModFieldsBundle(kv);
  if (bundle) {
    applyModFieldsToRows(bundle, mods);
    return;
  }

  // Fallback (iki pirmo kolektoriaus run'o po deploy): seni per-mod raktai.
  await Promise.all(
    mods.map(async (mod) => {
      const needsAuthor = mod.author === undefined;
      const needsThumb = mod.thumbnail === undefined;
      const needsStatus = mod.workshopStatus === undefined;

      const [author, thumb, statusRaw] = await Promise.all([
        needsAuthor ? kv.get(authorCacheKey(game, mod.id), 'text') : null,
        needsThumb ? kv.get(ogImageCacheKey(game, mod.id), 'text') : null,
        needsStatus ? kv.get(statusCacheKey(game, mod.id), 'text') : null,
      ]);

      if (needsAuthor) mod.author = author ?? null;
      if (needsThumb) mod.thumbnail = thumb ?? null;

      if (needsStatus) {
        if (statusRaw) {
          try {
            const parsed = JSON.parse(statusRaw) as {
              status?: string;
              checkedAt?: string | null;
            };
            if (parsed.status === 'available' || parsed.status === 'unavailable') {
              mod.workshopStatus = parsed.status;
              mod.workshopStatusCheckedAt = parsed.checkedAt ?? null;
            } else {
              mod.workshopStatus = 'unknown';
            }
          } catch {
            mod.workshopStatus = 'unknown';
          }
        } else {
          mod.workshopStatus = 'unknown';
        }
      }
    })
  );
}

function compareAuthors(a: string, b: string, dir: number): number {
  const aa = (a || '').toLowerCase();
  const ab = (b || '').toLowerCase();
  if (!aa && !ab) return 0;
  if (!aa) return 1;
  if (!ab) return -1;
  return dir * aa.localeCompare(ab);
}

app.get('/mods', async (c) => {
  const cache = await openResponseCache('armamods:mods');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const game = getGameFromQuery(c);
  const keys = getKVKeys(game);
  const limit = Math.min(parseInt(c.req.query('limit') || '100'), 100);
  const offset = parseInt(c.req.query('offset') || '0');
  const search = c.req.query('search') || '';
  const sortBy = c.req.query('sortBy') || 'overall';
  const sortDir = c.req.query('sortDir') === 'desc' ? 'desc' : 'asc';
  const playerFilter = c.req.query('playerFilter') || 'all';

  // Default view: rank asc, no search/filter — only first chunk (pre-sorted by rank).
  const isDefaultView =
    !search &&
    playerFilter === 'all' &&
    (sortBy === 'overall' || !sortBy) &&
    sortDir === 'asc';
  // Precomputed hot pages (compute-at-write): kolektorius paruošia pirmus puslapius
  // į atskirą KV raktą — worker'is skaito 1 raktą vietoj chunk'ų + 75 read'ų.
  // Arma 3 ir non-default kelias → šio puslapio nėra.
  if (isDefaultView && game === 'reforger') {
    const { precomputedModsCacheKey, precomputedModsSliceParams } =
      await import('./functions/lib/precomputed-pages');
    const params = precomputedModsSliceParams({
      game: String(game), sortBy, sortDir, search, playerFilter, limit, offset,
    });
    if (params) {
      const raw = await c.env.TRENDING_KV.get(precomputedModsCacheKey('reforger'), 'json') as
        import('./functions/lib/precomputed-pages').PrecomputedModsPayload | null;
      if (raw && Array.isArray(raw.mods)) {
        const page = raw.mods.slice(offset, offset + limit);
        const response = c.json({
          data: page,
          meta: { total: raw.header?.total ?? raw.mods.length, limit, offset },
        });
        response.headers.set('Cache-Control', 'public, max-age=900, stale-while-revalidate=3600');
        response.headers.set('X-Precomputed', '1');
        c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
        return response;
      }
      console.warn(`[PRECOMPUTE] miss for /api/mods ${JSON.stringify({ limit, offset })} — fallback`);
    }
  }
  const mods = await getChunkedData(c.env.TRENDING_KV, keys.MODS, isDefaultView ? 1 : undefined);
  let filtered = [...mods];

  // Re-uploaded mods: senieji GUID'ai nukreipti į naujus – slepiam iš viešų sąrašų.
  if (game === 'reforger') {
    const aliased = await loadAliasedModIdSet(c.env.TRENDING_KV, game);
    if (aliased.size) {
      filtered = filtered.filter((m) => !aliased.has(String(m.id).toUpperCase()));
    }
  }

  // Author lives in workshop KV cache — only load when name/id search finds nothing.
  if (search) {
    // Aliased-cleaned rows — the description-index tier must not resurrect hidden mods.
    const searchableRows = filtered;
    const byNameOrId = filtered.filter((m) => matchesModSearchByNameOrId(m, search));
    if (byNameOrId.length > 0) {
      filtered = byNameOrId;
    } else if (game !== 'arma3') {
      // Fast path: author already on leaderboard rows (collector embeds after warm).
      const withEmbeddedAuthor = filtered.filter((m) => m.author && matchesModSearch(m, search));
      if (withEmbeddedAuthor.length > 0) {
        filtered = withEmbeddedAuthor;
      } else {
        await attachCachedAuthors(c.env.TRENDING_KV, game as ShareGame, filtered);
        filtered = filtered.filter((m) => matchesModSearch(m, search));
      }
    } else {
      filtered = [];
    }

    // Last tier — description/summary haystack index (Steam-style title+description
    // search). Only reached when name/id/author found nothing; single KV read.
    if (game !== 'arma3' && filtered.length === 0) {
      const index = await c.env.TRENDING_KV.get<ModsSearchIndexEntry[]>(modsSearchIndexCacheKey('reforger'), 'json');
      const ids = searchModsInIndex(index, search);
      if (ids.size > 0) {
        filtered = searchableRows.filter((m: { id: string }) => ids.has(String(m.id).toUpperCase()));
      }
    }
  }

  if (playerFilter !== 'all') {
    filtered = filtered.filter((m) =>
      matchesPlayerActivityFilter(m.totalPlayers || 0, playerFilter)
    );
  }

  const dir = sortDir === 'asc' ? 1 : -1;
  const byNum = (a: number, b: number) => dir * (a - b);
  const byStr = (a: string, b: string) => dir * (a || '').localeCompare(b || '');

  if (sortBy === 'author') {
    await attachCachedAuthors(c.env.TRENDING_KV, game as ShareGame, filtered);
    filtered.sort((a, b) => compareAuthors(a.author || '', b.author || '', dir));
  } else if (sortBy === 'players') filtered.sort((a, b) => byNum(a.totalPlayers || 0, b.totalPlayers || 0));
  else if (sortBy === 'servers') filtered.sort((a, b) => byNum(a.serverCount || 0, b.serverCount || 0));
  else if (sortBy === 'share') filtered.sort((a, b) => byNum(a.marketShare || 0, b.marketShare || 0));
  else if (sortBy === 'size') filtered.sort((a, b) => byNum(a.sizeBytes || 0, b.sizeBytes || 0));
  else if (sortBy === 'name') filtered.sort((a, b) => byStr(a.name || '', b.name || ''));
  else filtered.sort((a, b) => byNum(a.overallRank || 9999, b.overallRank || 9999));

  const page = filtered.slice(offset, offset + limit);
  if (game !== 'arma3') {
    await attachCachedListFields(c.env.TRENDING_KV, game as ShareGame, page);
  }

  const response = c.json({ 
    data: page, 
    meta: { total: filtered.length, limit, offset } 
  });

  // Increased cache time to save Worker calls
  response.headers.set('Cache-Control', 'public, max-age=900, stale-while-revalidate=3600'); // 15 minutes cache
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
  return response;
});

app.get('/mods/:modId', async (c) => {
  const game = getGameFromQuery(c);
  const modId = c.req.param('modId');
  if (!isValidModId(modId, game)) return c.json({ error: 'Invalid modId' }, 400);

  // Re-uploaded mod: senas GUID negalioja – 301 į naują prieš bet kokį cache/KV darbą.
  if (game === 'reforger') {
    try {
      const aliasRaw = await c.env.TRENDING_KV.get(modAliasKey(game, modId), 'text');
      if (aliasRaw) {
        const alias = JSON.parse(aliasRaw) as ModAliasRecord;
        if (alias && typeof alias.targetId === 'string' && alias.targetId) {
          const search = new URL(c.req.url).search;
          return c.redirect(`/api/mods/${alias.targetId.toUpperCase()}${search}`, 301);
        }
      }
    } catch {
      /* sugadintas alias – tęsiam kaip įprasta */
    }
  }

  const cache = await openResponseCache('armamods:details');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) {
      console.log(`[CACHE HIT] Detail data for ${c.req.url}`);
      return cacheResponse;
  }

  const start = Date.now();
  const keys = getKVKeys(game);

  console.log(`[MODS_DETAIL] Starting optimized fetch for ${modId}...`);
  let mod: any = null;
  let totalModsCount = 0;

  try {
    const meta = await c.env.TRENDING_KV.get(`${keys.MODS}:meta`, 'json') as any;
    if (meta && meta.chunks) {
        totalModsCount = meta.total;
        mod = await findModInShards(c.env.TRENDING_KV, keys.MODS, meta.chunks, modId);
    }
  } catch (err) {
      console.error('[MODS_DETAIL] KV mod lookup error:', err);
  }

  if (!mod) return c.json({ error: 'Not found' }, 404);

  if (game === 'reforger') {
    const [author, workshopDates, sizeBytes, workshopStatus, workshopCopy] = await Promise.all([
      resolveModAuthor(c.env.TRENDING_KV, game, modId),
      resolveModWorkshopDates(c.env.TRENDING_KV, game, modId),
      mod.sizeBytes && mod.sizeBytes > 0
        ? Promise.resolve(mod.sizeBytes as number)
        : resolveModSizeBytes(c.env.TRENDING_KV, game, modId),
      resolveModWorkshopStatus(c.env.TRENDING_KV, game, modId),
      resolveModWorkshopCopy(c.env.TRENDING_KV, game, modId),
    ]);
    if (author) mod = { ...mod, author };
    if (workshopCopy.summary) mod = { ...mod, workshopSummary: workshopCopy.summary };
    if (workshopCopy.description) mod = { ...mod, workshopDescription: workshopCopy.description };
    if (workshopDates.created || workshopDates.modified) {
      mod = {
        ...mod,
        workshopCreated: workshopDates.created,
        workshopModified: workshopDates.modified,
      };
    }
    mod = {
      ...mod,
      sizeBytes: sizeBytes ?? mod.sizeBytes ?? null,
      workshopStatus: workshopStatus.status,
      workshopStatusCheckedAt: workshopStatus.checkedAt,
    };
  }

  /**
   * ULTRA-OPTIMIZED SERVER LOOKUP:
   * Instead of parsing 20MB+ of JSON, we first scan the raw string for the modId.
   * This drastically reduces CPU time and prevents 503 Gateway Timeouts on 
   * the free/bundled Worker plans.
   */
  const modServers: any[] = [];
  const MAX_SERVERS_PER_MOD = 100; // Limit to 100 servers to save CPU
  
  try {
    const meta = await c.env.TRENDING_KV.get(`${keys.SERVERS}:meta`, 'json') as any;
    if (meta && meta.chunks) {
        console.log(`[MODS_DETAIL] Scanning server chunks in batches of 4 (max ${MAX_SERVERS_PER_MOD} results)...`);
        // Batched retrieval: vienoje Promise.all kraunant visus shard'us (~80MB) lygiagrečiai
        // su kitomis užklausomis peršokdavo Worker 128MB ribą (exceededMemory 503).
        const BATCH = 4;
        for (let start = 0; start < meta.chunks && modServers.length < MAX_SERVERS_PER_MOD; start += BATCH) {
            const end = Math.min(start + BATCH, meta.chunks);
            const chunksText = await Promise.all(
                Array.from({ length: end - start }, (_, j) => c.env.TRENDING_KV.get(`${keys.SERVERS}:${start + j}`, 'text'))
            );
            for (const chunkText of chunksText) {
                if (modServers.length >= MAX_SERVERS_PER_MOD) break;
                if (chunkText && chunkText.includes(`"${modId}"`)) {
                    // Instead of parsing the entire 2MB JSON, split it into individual servers
                    // and parse only those containing the target modId.
                    const serverStrings = splitJsonArray(chunkText);
                    for (const serverStr of serverStrings) {
                        if (serverStr.includes(`"${modId}"`)) {
                            try {
                                const s = JSON.parse(serverStr);
                                if (s.mods && s.mods.some((m: any) => String(m.id).toUpperCase() === modId.toUpperCase())) {
                                    modServers.push(s);
                                    if (modServers.length >= MAX_SERVERS_PER_MOD) break;
                                }
                            } catch (e) {
                                /* ignore parse errors for individual servers */
                            }
                        }
                    }
                }
            }
        }
    }
  } catch (err) {
      console.error('[MODS_DETAIL] Server chunk error:', err);
  }

  const finished = Date.now() - start;
  console.log(`[MODS_DETAIL] Response ready for ${modId} in ${finished}ms`);
  const serverFields = c.req.query('packed') === '1' ? packServers(modServers) : { servers: modServers };
  const finalResponse = c.json({ data: { ...mod, stats: { ...mod, totalMods: totalModsCount }, ...serverFields } });
  
  // Cache the response for 5 minutes
  finalResponse.headers.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
  c.executionCtx.waitUntil(cache.put(c.req.raw, finalResponse.clone()));
  
  return finalResponse;
});


// findMatchingBrace: shared implementation in ./functions/lib/json-scan (dedup 2026-12-17).

// Splits a JSON array of objects into individual object strings without parsing it.
// Extremely fast and low CPU memory overhead compared to JSON.parse on the entire chunk.
function splitJsonArray(jsonText: string): string[] {
  const results: string[] = [];
  let depth = 0;
  let startPos = -1;
  let inStr = false;
  
  for (let i = 0; i < jsonText.length; i++) {
    const ch = jsonText[i];
    if (ch === '\\' && inStr) { i++; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    
    if (ch === '{') {
      if (depth === 0) {
        startPos = i;
      }
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && startPos !== -1) {
        results.push(jsonText.slice(startPos, i + 1));
        startPos = -1;
      }
    }
  }
  return results;
}

// Helper to scan history text for a specific modId (Used in shards)
function scanHistoryPoints(historyText: string, modId: string): any[] {
  const modHistory = [];
  const searchStr = '"time":"';
  let pos = historyText.indexOf(searchStr);

  while (pos !== -1) {
    const timeStart = pos + searchStr.length;
    const timeEnd = historyText.indexOf('"', timeStart);
    if (timeEnd === -1) break;
    const time = historyText.slice(timeStart, timeEnd);
    
    // Find where the "mods" object starts for this time point
    const modsKeyStr = '"mods":{';
    const modsStartPos = historyText.indexOf(modsKeyStr, timeEnd);
    if (modsStartPos === -1) break;

    // Find where the NEXT time point starts to know where this block ends
    let nextTimePos = historyText.indexOf(searchStr, modsStartPos);
    if (nextTimePos === -1) nextTimePos = historyText.length;

    const pointBlock = historyText.slice(modsStartPos, nextTimePos);
    const modStrPos = pointBlock.indexOf(`"${modId}":{`);
    
    if (modStrPos !== -1) {
      const startStats = pointBlock.indexOf('{', modStrPos);
      const endStats = pointBlock.indexOf('}', startStats);
      if (startStats !== -1 && endStats !== -1) {
          try {
            const statsStr = pointBlock.slice(startStats, endStats + 1);
            const stats = JSON.parse(statsStr);
            modHistory.push({ 
                date: time, 
                totalPlayers: stats.p || 0, 
                serverCount: stats.s || 0, 
                overallRank: stats.r || 9999 
            });
          } catch { /* ignore parse errors */ }
      }
    } else {
        modHistory.push({ date: time, totalPlayers: 0, serverCount: 0, overallRank: 9999 });
    }
    
    pos = historyText.indexOf(searchStr, nextTimePos - 1);
    if (pos === -1) break;
    if (pos <= modsStartPos) pos = historyText.indexOf(searchStr, nextTimePos + 1);
  }
  return modHistory;
}

/** Scan multiple modIds in a single pass of a shard (less CPU than 91x scanHistoryPoints) */
function scanMultipleModsHistory(historyText: string, modIds: Set<string>): Map<string, any[]> {
  const modHistory = new Map<string, any[]>();
  for (const id of modIds) modHistory.set(id, []);

  const searchStr = '"time":"';
  let pos = historyText.indexOf(searchStr);

  while (pos !== -1) {
    const timeStart = pos + searchStr.length;
    const timeEnd = historyText.indexOf('"', timeStart);
    if (timeEnd === -1) break;
    const time = historyText.slice(timeStart, timeEnd);

    const modsKeyStr = '"mods":{';
    const modsStartPos = historyText.indexOf(modsKeyStr, timeEnd);
    if (modsStartPos === -1) break;

    let nextTimePos = historyText.indexOf(searchStr, modsStartPos);
    if (nextTimePos === -1) nextTimePos = historyText.length;

    const pointBlock = historyText.slice(modsStartPos, nextTimePos);

    for (const modId of modIds) {
      const list = modHistory.get(modId)!;
      const modStrPos = pointBlock.indexOf(`"${modId}":{`);
      if (modStrPos !== -1) {
        const startStats = pointBlock.indexOf('{', modStrPos);
        const endStats = pointBlock.indexOf('}', startStats);
        if (startStats !== -1 && endStats !== -1) {
          try {
            const stats = JSON.parse(pointBlock.slice(startStats, endStats + 1));
            list.push({
              date: time,
              totalPlayers: stats.p || 0,
              serverCount: stats.s || 0,
              overallRank: stats.r || 9999,
            });
          } catch {
            list.push({ date: time, totalPlayers: 0, serverCount: 0, overallRank: 9999 });
          }
        }
      } else {
        list.push({ date: time, totalPlayers: 0, serverCount: 0, overallRank: 9999 });
      }
    }

    pos = historyText.indexOf(searchStr, nextTimePos - 1);
    if (pos === -1) break;
    if (pos <= modsStartPos) pos = historyText.indexOf(searchStr, nextTimePos + 1);
  }
  return modHistory;
}

// Helper to fill gaps (zeros) in history data with average values
/**
 * smoothHistoryData
 * @description Data integrity helper. Implements linear interpolation to fill 
 * temporal gaps in the history dataset (e.g., during collector downtime).
 */
function smoothHistoryData(data: any[]) {
  if (data.length < 3) return data;
  
  const smoothed = [...data];
  for (let i = 0; i < smoothed.length; i++) {
    // If we have a zero point but it's likely a missing data gap
    if (smoothed[i].totalPlayers === 0 || smoothed[i].serverCount === 0) {
      // Find previous non-zero point
      let prev = null;
      for (let j = i - 1; j >= 0; j--) {
        if (smoothed[j].totalPlayers > 0) {
          prev = { valP: smoothed[j].totalPlayers, valS: smoothed[j].serverCount, idx: j };
          break;
        }
      }
      
      // Find next non-zero point
      let next = null;
      for (let j = i + 1; j < smoothed.length; j++) {
        if (smoothed[j].totalPlayers > 0) {
          next = { valP: smoothed[j].totalPlayers, valS: smoothed[j].serverCount, idx: j };
          break;
        }
      }
      
      if (prev && next) {
        // Linear interpolation only when we have a gap between two valid points
        const step = (i - prev.idx) / (next.idx - prev.idx);
        smoothed[i].totalPlayers = Math.round(prev.valP + (next.valP - prev.valP) * step);
        smoothed[i].serverCount = Math.round(prev.valS + (next.valS - prev.valS) * step);
        
        // Also smooth rank if missing (using linear logic)
        if (smoothed[i].overallRank >= 9999) {
          const prevRank = smoothed[prev.idx].overallRank || 9999;
          const nextRank = smoothed[next.idx].overallRank || 9999;
          smoothed[i].overallRank = Math.round(prevRank + (nextRank - prevRank) * step);
        }
        smoothed[i].isInterpolated = true;
      }
      // If no prev exists, it's a leading zero - LEAVE IT AS ZERO
      // If no next exists, it's a trailing zero - LEAVE IT AS ZERO
    }
  }
  return smoothed;
}

async function fetchModHistoryPoints(
  kv: KVNamespace,
  modId: string,
  baseKey: string,
  cutoffPrefix: string | null = null
): Promise<any[]> {
  const meta = (await kv.get(`${baseKey}:meta`, 'json')) as { chunks?: number } | null;

  if (meta?.chunks) {
    // Nuo naujausio chunk'o atgal; stabdom, kai chunk'as senesnis už langą —
    // days=7 skaito ~2 chunk'us vietoj visų 8 (CPU guardrail 2026-09-28).
    const perChunk: any[][] = [];
    for (let i = meta.chunks - 1; i >= 0; i--) {
      const shardText = await kv.get(`${baseKey}:${i}`, 'text');
      if (!shardText) continue;
      if (shardText.includes(`"${modId}":{`)) {
        perChunk.push(scanHistoryPoints(shardText, modId));
      }
      if (cutoffPrefix) {
        const first = firstPointTime(shardText);
        if (first && first < cutoffPrefix) break;
      }
    }
    perChunk.reverse();
    return perChunk.flat();
  }

  const historyText = await kv.get(baseKey, 'text');
  return historyText ? scanHistoryPoints(historyText, modId) : [];
}

app.get('/mods/:modId/workshop-status', async (c) => {
  if (!isValidModId(c.req.param('modId'), getGameFromQuery(c))) {
    return c.json({ error: 'Invalid modId' }, 400);
  }
  const cache = await openResponseCache('armamods:mod_workshop_status');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const game = getGameFromQuery(c) as ShareGame;
  const modId = c.req.param('modId');

  if (game === 'arma3') {
    const response = c.json({
      data: { status: 'unknown', checkedAt: null },
      meta: { modId, game, supported: false },
    });
    response.headers.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=7200');
    c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
    return response;
  }

  const workshopStatus = await readWorkshopStatusFromKv(c.env.TRENDING_KV, game, modId);
  if (workshopStatus) {
    const response = c.json({
      data: { status: workshopStatus.status, checkedAt: workshopStatus.checkedAt },
      meta: { modId, game, supported: true },
    });
    const edgeMaxAge = workshopStatus.status === 'unavailable' ? 43200 : 86400;
    response.headers.set(
      'Cache-Control',
      `public, max-age=${edgeMaxAge}, stale-while-revalidate=604800`
    );
    c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
    return response;
  }

  // Cold KV: answer fast instead of scraping synchronously (live workshop fetches
  // were timing out at the edge → 504 storms). Populate in background; the short
  // max-age makes the next hit re-check against the warmed cache.
  const populate = resolveModWorkshopStatus(c.env.TRENDING_KV, game, modId)
    .then((fresh) => {
      const warmed = c.json({
        data: { status: fresh.status, checkedAt: fresh.checkedAt },
        meta: { modId, game, supported: true },
      });
      const edgeMaxAge = fresh.status === 'unavailable' ? 43200 : 86400;
      warmed.headers.set(
        'Cache-Control',
        `public, max-age=${edgeMaxAge}, stale-while-revalidate=604800`
      );
      return cache.put(c.req.raw, warmed);
    })
    .catch(() => {});
  c.executionCtx.waitUntil(populate);

  const response = c.json({
    data: { status: 'unknown', checkedAt: null },
    meta: { modId, game, supported: true },
  });
  response.headers.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=3600');
  return response;
});

app.get('/mods/:modId/author', async (c) => {
  if (!isValidModId(c.req.param('modId'), getGameFromQuery(c))) {
    return c.json({ error: 'Invalid modId' }, 400);
  }
  const cache = await openResponseCache('armamods:mod_authors');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const game = getGameFromQuery(c) as ShareGame;
  const modId = c.req.param('modId');

  if (game === 'arma3') {
    const response = c.json({
      data: { author: null },
      meta: { modId, game, supported: false },
    });
    response.headers.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=7200');
    c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
    return response;
  }

  const cachedAuthor = await c.env.TRENDING_KV.get(authorCacheKey(game, modId), 'text');
  if (cachedAuthor) {
    const response = c.json({
      data: { author: cachedAuthor },
      meta: { modId, game },
    });
    response.headers.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
    return response;
  }

  // Cold KV: fast placeholder + background warm (same rationale as workshop-status).
  const populate = resolveModAuthor(c.env.TRENDING_KV, game, modId)
    .then((fresh) => {
      const warmed = c.json({ data: { author: fresh }, meta: { modId, game } });
      warmed.headers.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      return cache.put(c.req.raw, warmed);
    })
    .catch(() => {});
  c.executionCtx.waitUntil(populate);

  const response = c.json({
    data: { author: null },
    meta: { modId, game },
  });
  response.headers.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=3600');
  return response;
});

app.get('/mods/:modId/thumbnail', async (c) => {
  if (!isValidModId(c.req.param('modId'), getGameFromQuery(c))) {
    return c.json({ error: 'Invalid modId' }, 400);
  }
  const cache = await openResponseCache('armamods:mod_thumbnails');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const game = getGameFromQuery(c) as ShareGame;
  const modId = c.req.param('modId');
  const url = await resolveModThumbnailUrl(c.env.TRENDING_KV, game, modId);

  const response = c.json({
    data: { url },
    meta: { modId, game, direct: true },
  });
  response.headers.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
  return response;
});

app.get('/mods/:modId/gallery', async (c) => {
  if (!isValidModId(c.req.param('modId'), getGameFromQuery(c))) {
    return c.json({ error: 'Invalid modId' }, 400);
  }
  const cache = await openResponseCache('armamods:mod_gallery');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const game = getGameFromQuery(c) as ShareGame;
  const modId = c.req.param('modId');

  if (game === 'arma3') {
    const response = c.json({
      data: [],
      meta: { source: 'steam_workshop', supported: false, modId, count: 0 },
    });
    response.headers.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=7200');
    c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
    return response;
  }

  const images = await resolveModGallery(c.env.TRENDING_KV, game, modId);
  const response = c.json({
    data: images,
    meta: {
      source: 'reforger_workshop',
      supported: true,
      modId,
      count: images.length,
    },
  });
  response.headers.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
  return response;
});

app.get('/mods/:modId/dependencies', async (c) => {
  if (!isValidModId(c.req.param('modId'), getGameFromQuery(c))) {
    return c.json({ error: 'Invalid modId' }, 400);
  }
  const cache = await openResponseCache('armamods:mod_deps');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const game = getGameFromQuery(c) as ShareGame;
  const modId = c.req.param('modId');

  if (game === 'arma3') {
    const response = c.json({
      data: [],
      meta: { source: 'steam_workshop', supported: false, message: 'Dependency scrape not yet supported for Arma 3' },
    });
    response.headers.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=7200');
    c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
    return response;
  }

  const dependencies = await resolveModDependencies(c.env.TRENDING_KV, game, modId);

  const sizes = await resolveModSizesBatch(
    c.env.TRENDING_KV,
    game,
    [modId.toUpperCase(), ...dependencies.map((d) => d.id)],
    // Live scrape missing sizes — deps are rarely warmed by the collector (not top-300).
    { maxFetch: dependencies.length + 1, concurrency: 10 }
  );

  const withSizes = dependencies.map((dep) => ({
    ...dep,
    sizeBytes: sizes.get(dep.id) ?? null,
  }));

  const summary = sumModpackSizes(
    sizes.get(modId.toUpperCase()) ?? null,
    withSizes.map((d) => d.sizeBytes)
  );

  const response = c.json({
    data: withSizes,
    meta: {
      source: 'reforger_workshop',
      supported: true,
      modId,
      count: dependencies.length,
      ...summary,
    },
  });
  response.headers.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
  return response;
});

app.get('/mods/:modId/size', async (c) => {
  const game = getGameFromQuery(c) as ShareGame;
  const modId = c.req.param('modId');
  if (!isValidModId(modId, game)) return c.json({ error: 'Invalid modId' }, 400);

  if (game === 'arma3') {
    return c.json({
      data: { sizeBytes: null },
      meta: { supported: false, source: 'steam_workshop' },
    });
  }

  const sizeBytes = await resolveModSizeBytes(c.env.TRENDING_KV, game, modId);
  const response = c.json({
    data: { sizeBytes },
    meta: { supported: true, source: 'reforger_workshop', modId },
  });
  response.headers.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
  return response;
});

app.get('/mods/:modId/history', async (c) => {
  if (!isValidModId(c.req.param('modId'), getGameFromQuery(c))) {
    return c.json({ error: 'Invalid modId' }, 400);
  }
  const cache = await openResponseCache('armamods:history');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const start = Date.now();
  const game = getGameFromQuery(c);
  const modId = c.req.param('modId');
  const daysString = c.req.query('days') || '30';
  const requestingAll = daysString === 'all';
  const days = requestingAll ? 9999 : parseInt(daysString);
  const plan = resolveHistoryQuery(days, game as HistoryGameType);

  const historyVersion = await getHistoryVersion(c.env.TRENDING_KV, game);
  const materializedKey = entityHistoryObjectKey(
    game,
    'mod-history',
    `${plan.baseKey}:${plan.sliceCount}`,
    modId
  );
  const materialized = await readMaterializedEntityHistory<any[]>(
    c.env.HISTORY_BUCKET,
    materializedKey,
    historyVersion
  );
  if (materialized) {
    const cachedResponse = c.json({ data: materialized });
    cachedResponse.headers.set('Cache-Control', 'public, max-age=600, stale-while-revalidate=3600');
    c.executionCtx.waitUntil(cache.put(c.req.raw, cachedResponse.clone()));
    return cachedResponse;
  }

  console.log(`[HISTORY] Fetching ${plan.baseKey} shards for ${modId}...`);

  let modHistory = await fetchModHistoryPoints(
    c.env.TRENDING_KV,
    modId,
    plan.baseKey,
    historyCutoffPrefix(days)
  );
  let finalHistory = smoothHistoryData(modHistory.slice(plan.sliceCount));

  if (plan.fallbackKey && finalHistory.length < 4) {
    console.log(
      `[HISTORY] Weekly sparse (${finalHistory.length} pts), fallback ${plan.fallbackKey}`
    );
    modHistory = await fetchModHistoryPoints(c.env.TRENDING_KV, modId, plan.fallbackKey);
    finalHistory = smoothHistoryData(modHistory.slice(plan.fallbackSlice ?? -12));
  }
  const finished = Date.now() - start;
  console.log(`[HISTORY] Prepared ${finalHistory.length} nodes in ${finished}ms`);

  c.executionCtx.waitUntil(
    writeMaterializedEntityHistory(c.env.HISTORY_BUCKET, materializedKey, historyVersion, finalHistory)
  );

  const finalResponse = c.json({ data: finalHistory });
  
  // Cache the response for 10 minutes — history taškai atsinaujina collector'iaus ciklu
  finalResponse.headers.set('Cache-Control', 'public, max-age=600, stale-while-revalidate=3600');
  c.executionCtx.waitUntil(cache.put(c.req.raw, finalResponse.clone()));
  
  return finalResponse;
});

app.get('/servers', async (c) => {
  const cache = await openResponseCache('armamods:servers');
  // Launcher'is siunčia jQuery cache-buster'į `_=<ts>` — normalizuojame raktą,
  // kitaip kiekviena užklausa yra MISS ir kartoja pilną shard'ų skenavimą
  // (matuota: 401 ms CPU/req, žr. `functions/lib/cache-key.ts`).
  const cacheKey = cacheKeyRequest(c.req.raw);
  const cacheResponse = await cache.match(cacheKey);
  if (cacheResponse) {
      console.log(`[CACHE HIT] Servers data for ${c.req.url}`);
      return cacheResponse;
  }

  const start = Date.now();
  const game = getGameFromQuery(c);
  const keys = getKVKeys(game);
  const full = c.req.query('full') === '1';
  const search = c.req.query('search') || '';
  const requestedLimit = parseInt(c.req.query('limit') || '100', 10);
  const limit = resolveServersLimit({ full, search, requestedLimit });
  const offset = parseInt(c.req.query('offset') || '0', 10);

  // Precomputed default 200 — serversApi.getList(200, 0) (reforger, be paieškos/full).
  if (!full && !search && offset === 0 && limit === 200 && game === 'reforger') {
    const { precomputedServersCacheKey } =
      await import('./functions/lib/precomputed-pages');
    const raw = await c.env.TRENDING_KV.get(precomputedServersCacheKey('reforger'), 'json') as
      import('./functions/lib/precomputed-pages').PrecomputedServersPayload | null;
    if (raw && Array.isArray(raw.servers)) {
      const response = c.json({
        data: raw.servers,
        meta: { total: raw.header?.total ?? raw.servers.length, limit: 200, offset: 0 },
      });
      response.headers.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
      response.headers.set('X-Precomputed', '1');
      c.executionCtx.waitUntil(cache.put(cacheKey, response.clone()));
      console.log(`[SERVERS] served precomputed ${raw.servers.length} rows`);
      return response;
    }
    console.warn('[PRECOMPUTE] miss for /api/servers reforger default — fallback');
  }

  console.log(`[SERVERS] Fetching data for ${game}...`);
  let filtered: any[];
  if (search) {
    // Match-only scan: kaupiami tik paieškos sutapimai, ne visas dataset'as.
    // Pilnas load + keli lygiagretūs scan'ai izoliacijoje viršydavo 128MB
    // (OOM 503, Observability 2026-09-25 ~01:12 — burst 13 užklausų/30s).
    const { scanned, matches } = await collectChunkedMatches(
      c.env.TRENDING_KV,
      keys.SERVERS,
      (s) => matchesServerSearch(s, search)
    );
    if (scanned === 0) {
      console.log(`[SERVERS] No data found in KV for ${game}`);
      return c.json({ data: [], meta: { total: 0, limit, offset } });
    }
    filtered = enrichServersWithSqe(matches, await loadSqeIndex(c.env.TRENDING_KV, game));
  } else {
    const servers = await getChunkedData(
      c.env.TRENDING_KV,
      keys.SERVERS,
      full ? undefined : 1
    );
    if (!servers || servers.length === 0) {
      console.log(`[SERVERS] No data found in KV for ${game}`);
      return c.json({ data: [], meta: { total: 0, limit, offset } });
    }
    filtered = enrichServersWithSqe(servers, await loadSqeIndex(c.env.TRENDING_KV, game));
  }

  try {
    filtered.sort((a, b) => {
      const rankA = a.sqeRank ?? Number.MAX_SAFE_INTEGER;
      const rankB = b.sqeRank ?? Number.MAX_SAFE_INTEGER;
      if (rankA !== rankB) return rankA - rankB;
      return (b.players || 0) - (a.players || 0);
    });
  } catch (sortErr) {
    console.error(`[SERVERS] Sort error:`, sortErr);
  }

  const result = filtered.slice(offset, offset + limit);
  const response = c.json({ 
    data: result, 
    meta: { total: filtered.length, limit, offset } 
  });

  // Paieška — brangiausias kelias, todėl ilgesnis TTL (žr. functions/lib/servers-query.ts).
  response.headers.set('Cache-Control', serversCacheControl(search));
  c.executionCtx.waitUntil(cache.put(cacheKey, response.clone()));

  const finished = Date.now() - start;
  console.log(`[SERVERS] Prepared in ${finished}ms`);
  
  return response;
});

/** Bendra žaidėjų istorija — kolektoriaus paruoštas raktas perduodamas be perskaičiavimo. */
app.get('/players', async (c) => {
  const cache = await openResponseCache('armamods:players');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const data = await c.env.TRENDING_KV.get(playerHistoryKey(getGameFromQuery(c)), 'json');
  const response = c.json({ data });
  response.headers.set(
    'Cache-Control',
    data ? 'public, max-age=600, stale-while-revalidate=3600' : 'public, max-age=60'
  );
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
  return response;
});

// Reikalingi modai (Reforger) — kolektoriaus failas, perduodamas kaip yra.
app.get('/mod-needs', async (c) => {
  const cache = await openResponseCache('armamods:mod_needs');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const data = await c.env.TRENDING_KV.get(MOD_NEEDS_KEY, 'text');
  const response = c.body(`{"data":${data ?? 'null'}}`, 200, { 'Content-Type': 'application/json' });
  response.headers.set(
    'Cache-Control',
    data ? 'public, max-age=7200, stale-while-revalidate=86400' : 'public, max-age=300'
  );
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
  return response;
});

// Scenario leaderboard — persisted by collector; live fallback until next run
app.get('/scenarios', async (c) => {
  const game = getGameFromQuery(c);
  const keys = getKVKeys(game);
  const cache = await openResponseCache('armamods:scenarios');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  let source: 'kv' | 'live' = 'kv';
  let ranking = await c.env.TRENDING_KV.get(keys.SCENARIO_RANKING, 'json') as any[] | null;

  if (!ranking?.length) {
    source = 'live';
    const servers = await getChunkedData(c.env.TRENDING_KV, keys.SERVERS);
    if (!servers?.length) {
      return c.json({ data: [], meta: { total: 0, source: 'empty' } });
    }
    ranking = buildScenarioRanking(servers, game);
  }

  const response = c.json({
    data: ranking,
    meta: { total: ranking.length, source },
  });
  response.headers.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
  return response;
});

// Servers running a specific scenario (on-demand drill-down)
app.get('/scenarios/servers', async (c) => {
  const game = getGameFromQuery(c);
  const scenarioName = c.req.query('name')?.trim();
  if (!scenarioName) {
    return c.json({ error: 'Missing name query parameter' }, 400);
  }

  const cache = await openResponseCache('armamods:scenario-servers');
  const cacheKey = scenarioCacheRequest(c.req.raw, game, scenarioName);
  const cacheResponse = await cache.match(cacheKey);
  if (cacheResponse) return cacheResponse;

  const servers = await loadScenarioServers(c.env.TRENDING_KV, game, scenarioName);
  const sqeIndex = await loadSqeIndex(c.env.TRENDING_KV, game);
  const matched = enrichServersWithSqe(servers, sqeIndex)
    .sort((a, b) => {
      const rankA = a.sqeRank ?? Number.MAX_SAFE_INTEGER;
      const rankB = b.sqeRank ?? Number.MAX_SAFE_INTEGER;
      if (rankA !== rankB) return rankA - rankB;
      return (b.players || 0) - (a.players || 0);
    });

  const response = c.json({
    data: matched,
    meta: { total: matched.length, scenario: scenarioName },
  });
  response.headers.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
  c.executionCtx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
});

// Get Top Ranked Servers (Leaderboard) — must be registered before /servers/:serverId
app.get('/servers/ranking', async (c) => {
  const game = c.req.query('game') || 'reforger';
  const cache = await openResponseCache('armamods:ranking:servers');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const ranking = await c.env.TRENDING_KV.get(`cache:ranking:servers:${game}`, 'json');
  if (!ranking) return c.json({ data: [] });

  const response = c.json({ data: ranking });
  response.headers.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=7200');
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
  return response;
});

// Reverse workshop dependency lookup — must be before /servers/:serverId
app.get('/servers/:serverId/reverse-deps/:targetModId', async (c) => {
  const serverId = c.req.param('serverId');
  const targetModId = c.req.param('targetModId');
  const game = getGameFromQuery(c) as ShareGame;

  if (game === 'arma3') {
    return c.json({
      error: 'Workshop dependency lookup is Reforger-only',
    }, 501);
  }

  const server = await findServerById(c.env.TRENDING_KV, game, serverId);
  if (!server) return c.json({ error: 'Server not found' }, 404);

  const mods = Array.isArray(server.mods)
    ? (server.mods as Array<{ id: string; name: string }>)
    : [];

  try {
    const analysis = await findReverseDependentsOnServer(
      c.env.TRENDING_KV,
      game,
      mods,
      targetModId
    );

    const response = c.json({
      data: analysis,
      meta: {
        serverId,
        serverName: server.name,
        disclaimer:
          'Workshop-declared dependencies only — not co-deploy stats. Uncached mods may appear after first workshop scrape.',
      },
    });
    response.headers.set('Cache-Control', 'public, max-age=900, stale-while-revalidate=3600');
    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Analysis failed';
    if (message.includes('not on server')) {
      return c.json({ error: 'Target mod is not installed on this server' }, 400);
    }
    return c.json({ error: message }, 500);
  }
});

// Server modpack storage breakdown — must be before /servers/:serverId
app.get('/servers/:serverId/storage', async (c) => {
  const serverId = c.req.param('serverId');
  const game = getGameFromQuery(c) as ShareGame;

  if (game === 'arma3') {
    return c.json({
      error: 'Storage planner not yet supported for Arma 3',
    }, 501);
  }

  const lookup = await ServerLookup.create(c.env.TRENDING_KV, game);
  if (!lookup) return c.json({ error: 'Server data unavailable' }, 503);
  const server = await lookup.findById(serverId);
  if (!server) return c.json({ error: 'Server not found' }, 404);

  const pack = await buildServerStoragePack(c.env.TRENDING_KV, game, {
    id: String(server.id),
    name: String(server.name ?? 'Server'),
    mods: Array.isArray(server.mods) ? server.mods as Array<{ id: string; name: string }> : [],
  });
  // Serverio puslapio lentelei: vienas bundle read'as vietoj iki trijų Workerio
  // užklausų kiekvienam modui (autorius, būsena, paveikslėlis).
  const fieldsBundle = await loadModFieldsBundle(c.env.TRENDING_KV);
  if (fieldsBundle) applyModFieldsToRows(fieldsBundle, pack.mods);

  const response = c.json({
    data: pack,
    meta: {
      disclaimer:
        'Sizes from Reforger Workshop (version download). Partial coverage when sizes are not cached yet — refresh to load more.',
      ...(lookup.hasIndex ? {} : { indexFallback: true }),
    },
  });
  response.headers.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
  return response;
});

// Daily modlist added/removed — must be before /servers/:serverId
app.get('/servers/:serverId/mod-changes', async (c) => {
  const serverId = c.req.param('serverId');
  const game = getGameFromQuery(c);
  const daysRaw = parseInt(c.req.query('days') || '7', 10);
  const days = daysRaw === 30 ? 30 : 7;

  const cache = await openResponseCache('armamods:server_mod_changes');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const modChangesVersion = await getModChangesVersion(c.env.TRENDING_KV, game);
  const materializedKey = entityHistoryObjectKey(game, 'mod-changes', String(days), serverId);
  const materialized = await readMaterializedEntityHistory<{
    data: unknown[];
    daysAvailable: number;
    lastSnapshotDate: string | null;
  }>(c.env.HISTORY_BUCKET, materializedKey, modChangesVersion);
  if (materialized) {
    const cachedResponse = c.json({
      data: materialized.data,
      meta: {
        days,
        retention: MODPACK_DIFF_RETENTION_DAYS,
        tracking: true,
        daysAvailable: materialized.daysAvailable,
        lastSnapshotDate: materialized.lastSnapshotDate,
      },
    });
    cachedResponse.headers.set('Cache-Control', 'public, max-age=21600, stale-while-revalidate=86400');
    c.executionCtx.waitUntil(cache.put(c.req.raw, cachedResponse.clone()));
    return cachedResponse;
  }

  const history = await loadModpackDiffRing(c.env.TRENDING_KV, game, modChangesVersion);

  if (!history) {
    const empty = c.json({
      data: [],
      meta: { days, retention: MODPACK_DIFF_RETENTION_DAYS, tracking: false },
    });
    empty.headers.set('Cache-Control', 'public, max-age=120, stale-while-revalidate=3600');
    c.executionCtx.waitUntil(cache.put(c.req.raw, empty.clone()));
    return empty;
  }

  const data = extractServerModChanges(history, serverId, days);
  // lastSnapshotDate — newest day in the ring, so the UI can show "data as of"
  // and users don't mistake the once-daily cadence for stale data.
  const lastSnapshotDate = history.length > 0 ? history[history.length - 1]?.time ?? null : null;
  c.executionCtx.waitUntil(
    writeMaterializedEntityHistory(c.env.HISTORY_BUCKET, materializedKey, modChangesVersion, {
      data,
      daysAvailable: history.length,
      lastSnapshotDate,
    })
  );
  const response = c.json({
    data,
    meta: {
      days,
      retention: MODPACK_DIFF_RETENTION_DAYS,
      tracking: true,
      daysAvailable: history.length,
      lastSnapshotDate,
    },
  });
  // Daily diff — 6 h TTL saugus, nes collector'ius rašo kartą per dieną
  response.headers.set('Cache-Control', 'public, max-age=21600, stale-while-revalidate=86400');
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
  return response;
});

// Get Single Server Details
app.get('/servers/:serverId', async (c) => {
  const cache = await openResponseCache('armamods:server_details');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const serverId = c.req.param('serverId');
  const game = getGameFromQuery(c);

  console.log(`[SERVERS_DETAIL] Starting indexed fetch for ${serverId}...`);
  const lookup = await ServerLookup.create(c.env.TRENDING_KV, game);
  if (!lookup) return c.json({ error: 'Server data unavailable' }, 503);

  let server = await lookup.findById(serverId);
  if (!server) return c.json({ error: 'Server not found' }, 404);

  const sqeIndex = await loadSqeIndex(c.env.TRENDING_KV, game);
  server = enrichServerWithSqe(server, sqeIndex);

  const response = c.json({
    data: server,
    // Fallback žyma (kol collector parašo indeksą) — ne tylus: log'e console.warn + čia.
    ...(lookup.hasIndex ? {} : { meta: { indexFallback: true } }),
  });

  // Cache for 5 minutes to ensure fresh SQE data
  response.headers.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));

  return response;
});

/** OG image redirect – Discord follows to workshop thumbnail or site default */
app.get('/og/preview/mod/:modId', async (c) => {
  const game = getGameFromQuery(c) as ShareGame;
  const modId = c.req.param('modId');
  // OG crawleriams 400 vietoj vaizdo nieko neduoda — netikras ID gauna default paveikslėlį, scrape nevyksta.
  const image = isValidModId(modId, game)
    ? await resolveModThumbnailUrl(c.env.TRENDING_KV, game, modId)
    : defaultOgImage();
  const response = c.redirect(image, 302);
  // The thumbnail URL changes with the workshop image; one hour is short enough
  // to stay fresh and long enough to stop browsers re-asking the Worker.
  response.headers.set('Cache-Control', 'public, max-age=3600');
  return response;
});

app.get('/og/preview/server/:serverId', async (c) => {
  const response = c.redirect(defaultOgImage(), 302);
  response.headers.set('Cache-Control', 'public, max-age=3600');
  return response;
});

/** XML-escape for embedding user-controlled strings (server names) in SVG. */
function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (ch) =>
    ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : ch === "'" ? '&apos;' : '&quot;'
  );
}

const BADGE_TIER_COLORS: Record<string, string> = {
  S: '#B8784A',
  A: '#ff8c3a',
  B: '#8a8a8a',
  C: '#5a5a5a',
};

/** Embeddable SVG server badge: tier chip + rank + name + site brand. */
function serverBadgeSvg(opts: { tier: string | null; rank: number | null; name: string }): string {
  const { tier, rank, name } = opts;
  // Tier leidžiamas tik iš whitelist'o — bet koks kitas tekstas SVG'e nesirodo (nei kaip spalva, nei kaip label).
  const safeTier =
    tier && Object.prototype.hasOwnProperty.call(BADGE_TIER_COLORS, tier) ? tier : null;
  const tierColor = safeTier ? BADGE_TIER_COLORS[safeTier] : '#3a3a3a';
  const tierLabel = escapeXml(safeTier ?? '—');
  const rankLabel = rank ? `RANK #${rank}` : 'UNRANKED';
  const safeName = escapeXml((name || 'Server').slice(0, 30));
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="320" height="76" viewBox="0 0 320 76" font-family="monospace">
  <rect width="320" height="76" fill="#0a0a0a" stroke="${tierColor}" stroke-width="1.5"/>
  <rect x="0" y="0" width="64" height="76" fill="${tierColor}"/>
  <text x="32" y="49" font-size="32" font-weight="900" fill="#0a0a0a" text-anchor="middle">${tierLabel}</text>
  <text x="76" y="28" font-size="11" font-weight="900" fill="#B8784A" letter-spacing="2">${rankLabel}</text>
  <text x="76" y="48" font-size="12" font-weight="700" fill="#e0e0e0">${safeName}</text>
  <text x="76" y="65" font-size="8" font-weight="700" fill="#777" letter-spacing="2">REFORGERMODS.COM</text>
</svg>`;
}

/**
 * GET /badge/server/:serverId — embeddable SVG badge (tier + rank + name) for owners to
 * display on their Discord/website. Reads the server object from chunks (tier is baked in
 * by the collector). Cached 10 min.
 */
app.get('/badge/server/:serverId', async (c) => {
  const cache = await openResponseCache('armamods:badge');
  const cached = await cache.match(c.req.raw);
  if (cached) return cached;

  const serverId = c.req.param('serverId');
  const game = getGameFromQuery(c);

  // Index path (1 shard) instead of loading every shard text at once (~70 MB):
  // the old Promise.all over all chunks was a persistent exceededMemory risk.
  // findByIdWithScan keeps the old find-anywhere semantics — a stale index
  // (collector writes shards/index non-atomically) falls back to a batched
  // scan, logged via console.warn inside ServerLookup.
  let server: any = null;
  try {
    const lookup = await ServerLookup.create(c.env.TRENDING_KV, game);
    server = lookup ? await lookup.findByIdWithScan(serverId) : null;
  } catch (err) {
    console.error('[BADGE] lookup error:', err);
  }

  if (!server) return c.text('Server not found', 404);

  const svg = serverBadgeSvg({
    tier: server.sqeTier ?? null,
    rank: server.sqeRank ?? null,
    name: server.name ?? '',
  });
  const response = new Response(svg, {
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=600',
    },
  });
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
  return response;
});

// Trending logic (Pre-calculated by collector)
app.get('/trending/:period?', async (c) => {
    const cache = await openResponseCache('armamods:trending');
    const cacheResponse = await cache.match(c.req.raw);
    if (cacheResponse) return cacheResponse;

    const game = getGameFromQuery(c);
    const keys = getKVKeys(game);
    
    // Support both path param and query param, and map 24h -> daily etc.
    let periodInput = c.req.param('period') || c.req.query('period') || 'daily';
    
    // Normalize naming to match collector
    let period = 'daily';
    if (periodInput === 'weekly' || periodInput === '7d') period = 'weekly';
    if (periodInput === 'monthly' || periodInput === '30d') period = 'monthly';
    if (periodInput === '24h') period = 'daily';

    console.log(`[TRENDING] Fetching ${period} trending for ${game}...`);
    const trendingData = await c.env.TRENDING_KV.get(`${keys.TRENDING}:${period}`, 'json') as any;
    
    if (!trendingData) {
        console.log(`[TRENDING] No data found for key ${keys.TRENDING}:${period}`);
        return c.json({ data: { rising: [], falling: [], new: [] }, meta: { lastUpdated: new Date().toISOString() } });
    }

    // Re-uploaded mods: senieji GUID'ai nukreipti – slepiam ir iš trending.
    if (game === 'reforger' && trendingData?.data) {
      const aliased = await loadAliasedModIdSet(c.env.TRENDING_KV, game);
      if (aliased.size) {
        for (const bucket of ['rising', 'falling', 'new'] as const) {
          const rows = trendingData.data[bucket];
          if (Array.isArray(rows)) {
            trendingData.data[bucket] = rows.filter(
              (entry: any) => !aliased.has(String(entry?.id || '').toUpperCase())
            );
          }
        }
      }
    }

    const response = c.json(trendingData);
    response.headers.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=7200'); // 1 hour cache
    c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
    return response;
});

// ──────────────────────────────────────────────
// COMPREHENSIVE HEALTH CHECK
// ──────────────────────────────────────────────
app.get('/health', async (c) => {
  const cache = await openResponseCache('armamods:health');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const start = Date.now();
  const checks: Record<string, unknown> = {};
  const errors: string[] = [];

  for (const game of ['reforger', 'arma3'] as const) {
    const keys = getKVKeys(game);
    const gameStart = Date.now();
    try {
      const [stats, modsMeta, serversMeta, lastUpdate] = await Promise.all([
        cached(`health:stats:${game}`, KV_META_CACHE_TTL_MS, () => c.env.TRENDING_KV.get(keys.STATS, 'json').catch(() => null)),
        cached(`${keys.MODS}:meta`, KV_META_CACHE_TTL_MS, () => c.env.TRENDING_KV.get(`${keys.MODS}:meta`, 'json').catch(() => null)),
        cached(`${keys.SERVERS}:meta`, KV_META_CACHE_TTL_MS, () => c.env.TRENDING_KV.get(`${keys.SERVERS}:meta`, 'json').catch(() => null)),
        cached(`health:lastUpdate:${game}`, KV_META_CACHE_TTL_MS, () => c.env.TRENDING_KV.get(keys.LAST_UPDATE, 'text').catch(() => null)) as Promise<string | null>,
      ]);

      const now = Date.now();
      const lastUpdateTime = lastUpdate ? new Date(lastUpdate).getTime() : null;
      const staleHours = lastUpdateTime ? (now - lastUpdateTime) / 3600000 : null;

      checks[game] = {
        kv: stats || modsMeta ? 'ok' : 'missing',
        stats: stats ? true : false,
        mods: modsMeta ? { chunks: (modsMeta as { chunks?: number }).chunks ?? 0, total: (modsMeta as { total?: number }).total ?? 0 } : null,
        servers: serversMeta ? { chunks: (serversMeta as { chunks?: number }).chunks ?? 0, total: (serversMeta as { total?: number }).total ?? 0 } : null,
        lastUpdate,
        staleHours: staleHours !== null ? Math.round(staleHours * 10) / 10 : null,
        isStale: staleHours !== null && staleHours > 3,
        timingMs: Date.now() - gameStart,
      };
      if (!stats) errors.push(`${game}: stats missing`);
      if (!modsMeta) errors.push(`${game}: mods meta missing`);
      if (!serversMeta) errors.push(`${game}: servers meta missing`);
    } catch (e: unknown) {
      errors.push(`${game}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const duration = Date.now() - start;
  const errorCount = errors.length;

  const response = c.json({
    status: errorCount === 0 ? 'healthy' : 'degraded',
    healthy: errorCount === 0,
    timestamp: new Date().toISOString(),
    durationMs: duration,
    errorCount,
    errors: errors.slice(0, 20),
    checks,
  });
  response.headers.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  c.executionCtx.waitUntil(cache.put(c.req.raw, response.clone()));
  return response;
});

// DEBUG & DIAGNOSTICS ENDPOINT: Full system health check
app.get('/diagnostics', async (c) => {
    const game = getGameFromQuery(c);
    const keys = getKVKeys(game);
    
    const [stats, lastUpdate, modsMeta, serversMeta, historyMeta] = await Promise.all([
        c.env.TRENDING_KV.get(keys.STATS, 'json'),
        c.env.TRENDING_KV.get(keys.LAST_UPDATE, 'text'),
        c.env.TRENDING_KV.get(`${keys.MODS}:meta`, 'json') as Promise<any>,
        c.env.TRENDING_KV.get(`${keys.SERVERS}:meta`, 'json') as Promise<any>,
        c.env.TRENDING_KV.get(`${keys.HISTORY_DAILY}:meta`, 'json') as Promise<any>
    ]);

    // Check history integrity (get first and last point if sharded)
    const historyRange = { start: null, end: null, count: 0 };
    if (historyMeta && historyMeta.chunks) {
        const firstChunk = await c.env.TRENDING_KV.get(`${keys.HISTORY_DAILY}:0`, 'json') as any[];
        const lastChunk = await c.env.TRENDING_KV.get(`${keys.HISTORY_DAILY}:${historyMeta.chunks - 1}`, 'json') as any[];
        
        if (firstChunk && firstChunk.length > 0) historyRange.start = firstChunk[0].time;
        if (lastChunk && lastChunk.length > 0) historyRange.end = lastChunk[lastChunk.length - 1].time;
        historyRange.count = historyMeta.total;
    }

    return c.json({
        status: 'HEALTHY',
        game,
        timestamp: new Date().toISOString(),
        data: {
            lastUpdate,
            stats,
            kv: {
                mods: modsMeta,
                servers: serversMeta,
                history: historyMeta
            },
            historyRange
        },
        version: '1.14.1-diag'
    });
});


// --- SERVER RANKING ENDPOINTS ---

// Get Points History for a specific server — reads from shared history shards
app.get('/servers/:serverId/history', async (c) => {
  const serverId = c.req.param('serverId');
  const game = getGameFromQuery(c);
  const cache = await openResponseCache('armamods:server_history');
  const cacheResponse = await cache.match(c.req.raw);
  if (cacheResponse) return cacheResponse;

  const serverHistory: any[] = [];
  const serversKey = '"servers":{';
  const timeKey = '"time":"';

  function extractServerHistory(block: string, id: string) {
    const serverSearchKey = `"${id}":`;
    const serverPos = block.indexOf(serverSearchKey);
    if (serverPos === -1) {
      return { rank: null, players: null, points: 0, uptimeRatio: null, mostlyOffline: false, online: null };
    }

    const valueStart = serverPos + serverSearchKey.length;
    const char = block[valueStart];

    if (char === '{') {
      const endPos = findMatchingBrace(block, valueStart);
      if (endPos === -1) {
        return { rank: null, players: null, points: 0, uptimeRatio: null, mostlyOffline: false, online: null };
      }
      try {
        const obj = JSON.parse(block.slice(valueStart, endPos + 1)) as Record<string, unknown>;
        return { points: 0, ...parseServerHistoryFields(obj) };
      } catch {
        return { rank: null, players: null, points: 0, uptimeRatio: null, mostlyOffline: false, online: null };
      }
    }

    // Legacy format: serverId was stored as a plain rank number
    let numEnd = valueStart;
    while (numEnd < block.length && block[numEnd] !== ',' && block[numEnd] !== '}') numEnd++;
    const parsed = parseInt(block.slice(valueStart, numEnd));
    return { rank: parsed > 0 ? parsed : null, players: null, points: 0, uptimeRatio: null, mostlyOffline: false, online: null };
  }

  const daysString = c.req.query('days') || '30';
  const requestingAll = daysString === 'all';
  const days = requestingAll ? 9999 : parseInt(daysString);
  let plan = resolveHistoryQuery(days, game as HistoryGameType);

  const historyVersion = await getHistoryVersion(c.env.TRENDING_KV, game);
  const materializedKey = entityHistoryObjectKey(
    game,
    'server-history',
    `${plan.baseKey}:${plan.sliceCount}`,
    serverId
  );
  const materialized = await readMaterializedEntityHistory<any[]>(
    c.env.HISTORY_BUCKET,
    materializedKey,
    historyVersion
  );
  if (materialized) {
    const cachedResponse = c.json({ data: materialized });
    cachedResponse.headers.set('Cache-Control', 'public, max-age=600, stale-while-revalidate=3600');
    c.executionCtx.waitUntil(cache.put(c.req.raw, cachedResponse.clone()));
    return cachedResponse;
  }

  let meta = (await c.env.TRENDING_KV.get(`${plan.baseKey}:meta`, 'json')) as { chunks?: number } | null;
  if (!meta?.chunks && plan.fallbackKey) {
    plan = {
      baseKey: plan.fallbackKey,
      sliceCount: plan.fallbackSlice ?? -12,
    };
    meta = (await c.env.TRENDING_KV.get(`${plan.baseKey}:meta`, 'json')) as { chunks?: number } | null;
  }
  if (!meta || !meta.chunks) {
    const finalResponse = c.json({ data: [] });
    c.executionCtx.waitUntil(cache.put(c.req.raw, finalResponse.clone()));
    return finalResponse;
  }

  // Nuo naujausio shard'o atgal; stabdom ties senesniu už langą chunk'u —
  // days=7 skaito tik uodegą, ne visus chunk'us (CPU guardrail 2026-09-28).
  const cutoffPrefix = requestingAll ? null : historyCutoffPrefix(days);

  function collectShardPoints(shardText: string): any[] {
    const points: any[] = [];
    let searchPos = 0;
    while (searchPos < shardText.length) {
      const timeIdx = shardText.indexOf(timeKey, searchPos);
      if (timeIdx === -1) break;

      const timeStart = timeIdx + timeKey.length;
      const timeEnd = shardText.indexOf('"', timeStart);
      if (timeEnd === -1) break;
      const time = shardText.slice(timeStart, timeEnd);

      // Find servers block within this time point
      const serversIdx = shardText.indexOf(serversKey, timeEnd);
      if (serversIdx === -1) break;

      // Block boundary: next time entry or end
      const nextTimeIdx = shardText.indexOf(timeKey, serversIdx + 10);
      const blockEnd = nextTimeIdx === -1 ? shardText.length : nextTimeIdx;
      const block = shardText.slice(serversIdx, blockEnd);

      const { rank, players, uptimeRatio, mostlyOffline, online } = extractServerHistory(block, serverId);

      points.push({ time, points: 0, rank, players, uptimeRatio, mostlyOffline, online });
      searchPos = blockEnd;
    }
    return points;
  }

  // Sequential to avoid RAM spike (see fetchModHistoryPoints comment).
  const perChunkHistory: any[][] = [];
  for (let i = meta.chunks - 1; i >= 0; i--) {
    const shardText = await c.env.TRENDING_KV.get(`${plan.baseKey}:${i}`, 'text');
    if (!shardText) continue;
    if (shardText.includes(serversKey)) perChunkHistory.push(collectShardPoints(shardText));
    if (cutoffPrefix) {
      const first = firstPointTime(shardText);
      if (first && first < cutoffPrefix) break;
    }
  }
  perChunkHistory.reverse();
  serverHistory.push(...perChunkHistory.flat());

  const rawHistory = serverHistory.slice(plan.sliceCount);

  // Fill gaps between known points with interpolated values
  function smoothServerHistory(data: any[]): any[] {
    if (data.length < 2) return data;
    const smoothed: any[] = [];
    for (let i = 0; i < data.length; i++) {
      const point = { ...data[i] };
      if (point.rank === null && i > 0 && i < data.length - 1) {
        let prevIdx = i - 1;
        while (prevIdx >= 0 && data[prevIdx].rank === null) prevIdx--;
        let nextIdx = i + 1;
        while (nextIdx < data.length && data[nextIdx].rank === null) nextIdx++;
        if (prevIdx >= 0 && nextIdx < data.length) {
          const prevRank = data[prevIdx].rank;
          const nextRank = data[nextIdx].rank;
          const step = (i - prevIdx) / (nextIdx - prevIdx);
          point.rank = Math.round(prevRank + (nextRank - prevRank) * step);
          point.isInterpolated = true;
        }
      }
      smoothed.push(point);
    }
    return smoothed;
  }

  const finalHistory = smoothServerHistory(rawHistory);

  c.executionCtx.waitUntil(
    writeMaterializedEntityHistory(c.env.HISTORY_BUCKET, materializedKey, historyVersion, finalHistory)
  );

  const finalResponse = c.json({ data: finalHistory });
  finalResponse.headers.set('Cache-Control', 'public, max-age=600, stale-while-revalidate=3600');
  c.executionCtx.waitUntil(cache.put(c.req.raw, finalResponse.clone()));
  return finalResponse;
});

/**
 * POST /audit/config
 * Uses modId only (parsed client-side); names are fetched from KV DB, not config.json.
 * Config is NOT stored in KV / cache – response only exists in the browser.
 */
app.post('/audit/config', async (c) => {
  const start = Date.now();
  try {
  const game = getGameFromQuery(c);
  if (game !== 'reforger') {
    return c.json(
      { error: 'Unsupported game', message: `Config audit is only available for Reforger (${LATEST_PATCH_LABEL} update).` },
      400
    );
  }

  let body: { config?: unknown; mods?: { modId: string; name?: string }[] } = {};
  try {
    body = await parseJsonBodyLimited(c);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) return c.json({ error: 'Payload too large' }, 413);
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  let parsedMods;
  try {
    if (Array.isArray(body.mods) && body.mods.length > 0) {
      parsedMods = body.mods
        .map((m) => ({
          modId: String(m.modId ?? '').trim().toUpperCase(),
          name: String(m.modId ?? ''),
        }))
        .filter((m) => /^[0-9A-F]{16}$/.test(m.modId));
      if (!parsedMods.length) throw new Error('Invalid modId format');
    } else {
      parsedMods = parseServerConfig(body.config ?? body);
    }
  } catch (err: any) {
    return c.json({ error: 'Invalid config', message: err?.message || 'Parse failed' }, 400);
  }

  console.log(`[AUDIT] ${parsedMods.length} mods (config body not stored)`);

  if (parsedMods.length > 120) {
    return c.json(
      { error: 'Too many mods', message: 'Maximum 120 mods per audit request.' },
      400
    );
  }

  const keys = getKVKeys(game);
  const configIds = new Set(parsedMods.map((m) => m.modId));

  const modMapRaw = await lookupModsByIds(c.env.TRENDING_KV, game, configIds);
  const modMap = new Map<string, LiveModSnapshot>(
    [...modMapRaw.entries()].map(([id, m]) => {
      const { totalPlayers, serverCount, coDeployed, name } = m as LiveModSnapshot;
      return [id, { totalPlayers, serverCount, coDeployed, name }];
    })
  );

  const baseKey = keys.HISTORY_DAILY;
  const meta = (await c.env.TRENDING_KV.get(`${baseKey}:meta`, 'json')) as { chunks?: number } | null;

  const mergedHistory = new Map<string, HistoryPoint[]>();
  for (const id of configIds) mergedHistory.set(id, []);
  // Skenuojam iškart, kad shard'o tekstas būtų paleistas prieš skaitant kitą.
  const mergeShard = (shardText: string) => {
    for (const [modId, points] of scanMultipleModsHistory(shardText, configIds)) {
      mergedHistory.get(modId)!.push(...points);
    }
  };

  if (meta?.chunks) {
    for (let i = 0; i < meta.chunks; i++) {
      const chunkText = await c.env.TRENDING_KV.get(`${baseKey}:${i}`, 'text');
      if (!chunkText) continue;
      const hasConfigMod = [...configIds].some((id) => chunkText.includes(`"${id}":{`));
      if (hasConfigMod) mergeShard(chunkText);
    }
  } else {
    const legacy = await c.env.TRENDING_KV.get(baseKey, 'text');
    if (legacy) mergeShard(legacy);
  }

  const historyCache = new Map<string, HistoryPoint[]>();
  for (const [modId, points] of mergedHistory) {
    const sorted = points.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    historyCache.set(modId, smoothHistoryData(sorted.slice(-31)));
  }

  const historyFor = (modId: string): HistoryPoint[] =>
    historyCache.get(modId.toUpperCase()) ?? [];

  const buildOpts = { configIds, modMap, historyFor };

  const rows = sortAuditRowsWorstFirst(
    parsedMods.map((mod) => {
      const history = historyFor(mod.modId);
      const live = modMap.get(mod.modId.toUpperCase()) ?? modMap.get(mod.modId) ?? null;
      return buildModAuditRow(mod, history, live, LATEST_REFORGER_PATCH.date, LATEST_PATCH_LABEL, buildOpts);
    })
  );

  const summary: Record<AuditStatus, number> = {
    dead: 0,
    risky: 0,
    warning: 0,
    ok: 0,
    niche: 0,
    unknown: 0,
  };
  for (const r of rows) summary[r.status] += 1;

  const highlights = auditHighlights(rows);

  const response = c.json({
    data: rows,
    meta: {
      patchDate: LATEST_REFORGER_PATCH.date,
      modCount: rows.length,
      summary,
      highlights,
      durationMs: Date.now() - start,
      privacy:
        'Your config.json is not stored. Only mod IDs are processed; display names come from the reforgermods database, not from your config file.',
      disclaimer:
        'Heuristic based on BattleMetrics data from all Reforger servers (reforgermods collector), not your server list alone. ' +
        'Now = only servers BM sees online today with this mod. Daily averages (before patch / after update / last 7 days) aggregate every BM-indexed server seen on that day – servers that shut down or removed the mod after the update lower those averages but are not listed one-by-one. ' +
        '“Ecosystem dip” = whole BM player base is still down after the update; popular mods look smaller in absolute numbers but may still be healthy (check BM rank). ' +
        '“Recovering” / “rising” reflect mod-specific trends, not a guarantee they work on your server. ' +
        'Alternatives are mods often used alongside this one on other servers (co-deploy). ' +
        'Workshop gameVersion and server RPT logs are the final confirmation.',
    },
  });
  response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  response.headers.set('Pragma', 'no-cache');
  return response;
  } catch (err: any) {
    console.error('[AUDIT ERROR]', err);
    return c.json(
      {
        error: 'Audit failed',
        message:
          'Audit processing timed out or KV is temporarily unavailable. Try again in a few minutes – the browser will use fallback mode (per mod).',
      },
      500
    );
  }
});

app.post('/storage/sizes', async (c) => {
  try {
    const body = (await parseJsonBodyLimited(c)) as { game?: GameType; modIds?: string[] };
    const game = body.game === 'arma3' ? 'arma3' : 'reforger';
    if (game === 'arma3') {
      return c.json({ error: 'Storage sizes not yet supported for Arma 3' }, 501);
    }

    if (!Array.isArray(body.modIds) || !body.modIds.length) {
      return c.json({ error: 'modIds array is required' }, 400);
    }

    // Tik validūs Reforger ID: netikri niekada nepasiekia workshop scrape/KV put.
    const modIds = [
      ...new Set(
        body.modIds
          .map((id) => String(id ?? '').trim().toUpperCase())
          .filter((id) => isValidReforgerModId(id))
      ),
    ].slice(0, 40);
    if (!modIds.length) {
      return c.json({ error: 'No valid modIds provided' }, 400);
    }

    const sizes = await resolveModSizesBatch(c.env.TRENDING_KV, game, modIds, {
      // Scrape amplifikacijos cap'as vienam request'ui: likusieji tenkinami iš
      // leaderboard/KV arba grąžinami null, kol collector juos sušildys.
      maxFetch: 10,
      concurrency: 10,
    });

    const data: Record<string, number | null> = {};
    let known = 0;
    for (const [id, bytes] of sizes) {
      data[id] = bytes;
      if (bytes != null && bytes > 0) known++;
    }

    const response = c.json({
      data,
      meta: { requested: modIds.length, known, source: 'reforger_workshop' },
    });
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (err: unknown) {
    if (err instanceof PayloadTooLargeError) return c.json({ error: 'Payload too large' }, 413);
    console.error('[STORAGE SIZES ERROR]', err);
    return c.json({ error: 'Size fetch failed', message: err instanceof Error ? err.message : 'Unknown' }, 500);
  }
});

app.post('/storage/plan', async (c) => {
  const start = Date.now();
  try {
    const body = (await parseJsonBodyLimited(c)) as {
      game?: GameType;
      mainServerId?: string;
      wantedServerIds?: string[];
      availableGb?: number;
    };

    const game = body.game === 'arma3' ? 'arma3' : 'reforger';
    if (game === 'arma3') {
      return c.json({ error: 'Storage planner not yet supported for Arma 3' }, 501);
    }

    const mainServerId = body.mainServerId?.trim();
    const wantedServerIds = Array.isArray(body.wantedServerIds)
      ? [...new Set(body.wantedServerIds.map((id) => id.trim()).filter(Boolean))]
      : [];
    const availableGb = Number(body.availableGb);

    if (!mainServerId) {
      return c.json({ error: 'mainServerId is required' }, 400);
    }
    if (!wantedServerIds.length) {
      return c.json({ error: 'wantedServerIds must include at least one server' }, 400);
    }
    if (!Number.isFinite(availableGb) || availableGb <= 0) {
      return c.json({ error: 'availableGb must be a positive number' }, 400);
    }

    const availableBytes = Math.round(availableGb * 1024 ** 3);
    const kv = c.env.TRENDING_KV;

    const serverLookup = await ServerLookup.create(kv, game);
    if (!serverLookup) return c.json({ error: 'Server data unavailable' }, 503);

    const mainRaw = await serverLookup.findById(mainServerId);
    if (!mainRaw) return c.json({ error: 'Main server not found' }, 404);

    const wantedRawList: Array<Record<string, unknown>> = [];
    for (const id of wantedServerIds) {
      const server = await serverLookup.findById(id);
      if (!server) return c.json({ error: `Server not found: ${id}` }, 404);
      wantedRawList.push(server);
    }

    const modNameById = new Map<string, string>();
    const collectMods = (raw: Record<string, unknown>) => {
      const mods = Array.isArray(raw.mods) ? (raw.mods as Array<{ id: string; name: string }>) : [];
      for (const mod of mods) {
        if (mod?.id && !modNameById.has(mod.id)) {
          modNameById.set(mod.id, mod.name ?? mod.id);
        }
      }
    };
    collectMods(mainRaw);
    for (const server of wantedRawList) collectMods(server);

    const allModIds = [...modNameById.keys()];
    const sizes = await resolveModSizesBatch(kv, game, allModIds, { maxFetch: 0 });

    const mainPack = await buildServerStoragePack(kv, game, {
      id: String(mainRaw.id),
      name: String(mainRaw.name ?? 'Server'),
      mods: Array.isArray(mainRaw.mods) ? mainRaw.mods as Array<{ id: string; name: string }> : [],
    }, { sizes });

    const wantedPacks = await Promise.all(
      wantedRawList.map((server) =>
        buildServerStoragePack(kv, game, {
          id: String(server.id),
          name: String(server.name ?? 'Server'),
          mods: Array.isArray(server.mods) ? server.mods as Array<{ id: string; name: string }> : [],
        }, { sizes })
      )
    );

    const knownSizes = [...sizes.values()].filter((b) => b != null && b > 0).length;

    const analysis = analyzeStoragePlan({
      installedMods: mainPack.mods,
      wantedServers: wantedPacks,
      availableBytes,
    });

    const response = c.json({
      data: {
        mainServer: mainPack,
        wantedServers: wantedPacks,
        analysis,
      },
      meta: {
        durationMs: Date.now() - start,
        sizeCoverage: allModIds.length > 0 ? knownSizes / allModIds.length : 0,
        sizesKnown: knownSizes,
        sizesTotal: allModIds.length,
        disclaimer:
          'Installed library is approximated from your main server modpack. Sizes from leaderboard / workshop cache (no live scrape).',
      },
    });
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (err: unknown) {
    if (err instanceof PayloadTooLargeError) return c.json({ error: 'Payload too large' }, 413);
    console.error('[STORAGE PLAN ERROR]', err);
    return c.json({ error: 'Storage plan failed', message: err instanceof Error ? err.message : 'Unknown error' }, 500);
  }
});

const EMPOWER_AFFILIATE_ID = '294';

/** Increment a click counter and a date-sharded copy (YYYY-MM-DD) for trend analysis. */
async function bumpClick(env: Bindings, key: string) {
  const day = new Date().toISOString().slice(0, 10);
  const dayKey = `${key}:${day}`;
  const kv = env.TRENDING_KV;

  // Durable Object serializuoja inkrementus — jokia get→put race'o nebėra.
  // Legacy KV reikšmės perduodamos kaip seed tik pirmą kartą kiekvienam raktui.
  if (env.CLICK_COUNTER) {
    try {
      const [raw, rawDay] = await Promise.all([kv.get(key, 'text'), kv.get(dayKey, 'text')]);
      const stub = env.CLICK_COUNTER.get(env.CLICK_COUNTER.idFromName('clicks'));
      const res = await stub.fetch('https://click-counter/increment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key,
          dayKey,
          seed: {
            [key]: parseInt(raw || '0', 10) || 0,
            [dayKey]: parseInt(rawDay || '0', 10) || 0,
          },
        }),
      });
      if (!res.ok) throw new Error(`ClickCounter increment failed: ${res.status}`);
      return (await res.json()) as { count: number; dayCount: number };
    } catch (err) {
      // Fallback į KV: click neprarandamas dėl DO gedimo, bet klaida loguojama garsiai.
      console.error('[CLICK] Durable Object failed, falling back to KV', err);
    }
  }

  const [raw, rawDay] = await Promise.all([kv.get(key, 'text'), kv.get(dayKey, 'text')]);
  const count = (parseInt(raw || '0', 10) || 0) + 1;
  const dayCount = (parseInt(rawDay || '0', 10) || 0) + 1;
  await Promise.all([kv.put(key, String(count)), kv.put(dayKey, String(dayCount))]);
  return { count, dayCount };
}

const CLICK_COUNTER_KEYS = [
  'click:empower:reforger',
  'click:empower:arma3',
  'click:nitrado',
  'click:gtxgaming',
  'click:pingperfect',
] as const;

/** Visi click skaitikliai: DO (seed'inti iš legacy KV) arba pats legacy KV be binding'o. */
async function loadClickCounts(env: Bindings): Promise<Record<string, number>> {
  const day = new Date().toISOString().slice(0, 10);
  const keys = CLICK_COUNTER_KEYS.flatMap((k) => [k, `${k}:${day}`]);
  const legacy: Record<string, number> = {};
  await Promise.all(
    keys.map(async (k) => {
      const raw = await env.TRENDING_KV.get(k, 'text').catch(() => null);
      legacy[k] = parseInt(raw || '0', 10) || 0;
    })
  );

  if (env.CLICK_COUNTER) {
    try {
      const stub = env.CLICK_COUNTER.get(env.CLICK_COUNTER.idFromName('clicks'));
      const res = await stub.fetch('https://click-counter/counts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seed: legacy }),
      });
      if (!res.ok) throw new Error(`ClickCounter counts failed: ${res.status}`);
      return (await res.json()) as Record<string, number>;
    } catch (err) {
      console.error('[CLICK] Durable Object read failed, falling back to KV', err);
    }
  }
  return legacy;
}

/** Track affiliate link clicks */
app.get('/click/empower', async (c) => {
  const game = c.req.query('game') || 'reforger';
  const key = game === 'arma3' ? 'click:empower:arma3' : 'click:empower:reforger';

  try {
    const { count, dayCount } = await bumpClick(c.env, key);
    console.log(`[CLICK] Empower ${game} — total ${count} (today ${dayCount})`);
  } catch {
    // best-effort
  }

  const url =
    game === 'arma3'
      ? `https://empowerservers.com/games/arma3/?aff=${EMPOWER_AFFILIATE_ID}`
      : `https://empowerservers.com/games/arma-reforger/?aff=${EMPOWER_AFFILIATE_ID}`;
  return c.redirect(url, 302);
});

/** Track Nitrado affiliate link clicks */
app.get('/click/nitrado', async (c) => {
  try {
    const { count, dayCount } = await bumpClick(c.env, 'click:nitrado');
    console.log(`[CLICK] Nitrado — total ${count} (today ${dayCount})`);
  } catch {
    // best-effort
  }

  return c.redirect('https://www.nitrado-aff.com/5M99TRH/D42TT/', 302);
});

/** Track GTXGaming affiliate link clicks */
app.get('/click/gtxgaming', async (c) => {
  try {
    const { count, dayCount } = await bumpClick(c.env, 'click:gtxgaming');
    console.log(`[CLICK] GTXGaming — total ${count} (today ${dayCount})`);
  } catch {
    // best-effort
  }

  return c.redirect('https://www.gtxgaming.co.uk/clientarea/aff.php?aff=4282', 302);
});

/** Track PingPerfect affiliate link clicks */
app.get('/click/pingperfect', async (c) => {
  try {
    const { count, dayCount } = await bumpClick(c.env, 'click:pingperfect');
    console.log(`[CLICK] PingPerfect — total ${count} (today ${dayCount})`);
  } catch {
    // best-effort
  }

  return c.redirect('https://pingperfect.com/aff.php?aff=2133', 302);
});

/** Get click stats for admin panel */
app.get('/admin/clicks', async (c) => {
  const day = new Date().toISOString().slice(0, 10);
  const counts = await loadClickCounts(c.env);
  const n = (key: string) => counts[key] ?? 0;
  const empowerTotal = n('click:empower:reforger') + n('click:empower:arma3');
  const dailyEmpowerTotal =
    n(`click:empower:reforger:${day}`) + n(`click:empower:arma3:${day}`);
  return c.json({
    empower: {
      reforger: n('click:empower:reforger'),
      arma3: n('click:empower:arma3'),
      total: empowerTotal,
    },
    nitrado: n('click:nitrado'),
    gtxgaming: n('click:gtxgaming'),
    pingperfect: n('click:pingperfect'),
    today: day,
    daily: {
      empower: {
        reforger: n(`click:empower:reforger:${day}`),
        arma3: n(`click:empower:arma3:${day}`),
        total: dailyEmpowerTotal,
      },
      nitrado: n(`click:nitrado:${day}`),
      gtxgaming: n(`click:gtxgaming:${day}`),
      pingperfect: n(`click:pingperfect:${day}`),
    },
  });
});

/** Get request/error statistics for admin panel */
app.get('/admin/analytics', async (c) => {
  const counters: Record<string, { total: number; errors: number; errorRate: number }> = {};
  let grandTotal = 0;
  let grandErrors = 0;

  for (const [route, counts] of routeCounters) {
    counters[route] = {
      total: counts.total,
      errors: counts.errors,
      errorRate: counts.total > 0 ? Math.round((counts.errors / counts.total) * 10000) / 100 : 0,
    };
    grandTotal += counts.total;
    grandErrors += counts.errors;
  }

  const result: any = {
    counters,
    summary: {
      totalRequests: grandTotal,
      totalErrors: grandErrors,
      overallErrorRate: grandTotal > 0 ? Math.round((grandErrors / grandTotal) * 10000) / 100 : 0,
    },
    note: 'Data resets on deploy or cold start. For historical analytics, use Cloudflare dashboard.',
  };

  // Try to fetch Cloudflare Analytics API if env vars are configured
  const apiToken = c.env.CLOUDFLARE_API_TOKEN;
  const accountId = c.env.CLOUDFLARE_ACCOUNT_ID;
  if (apiToken && accountId) {
    try {
      const until = new Date().toISOString();
      const since = new Date(Date.now() - 86400000).toISOString();
      const cfUrl = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/analytics/edge?since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}`;
      const cfRes = await fetch(cfUrl, {
        headers: { Authorization: `Bearer ${apiToken}` },
      });
      if (cfRes.ok) {
        const cfData = await cfRes.json<any>();
        result.cloudflare = cfData.result;
      }
    } catch (err) {
      result.cloudflare = { error: 'Failed to fetch Cloudflare analytics' };
    }
  }

  return c.json(result);
});

// ──────────────────────────────────────────────
// Sitemap helpers for Worker (mirrors Pages Functions)
// ──────────────────────────────────────────────
async function buildSitemapPart(kv: KVNamespace, part: string): Promise<string | null> {
  const p = part.replace(/\.xml$/i, '').toLowerCase();
  if (p === 'pages') return renderUrlset(staticSitemapUrls());
  if (p === 'mods' || p === 'servers') {
    const urls: Array<{ loc: string; changefreq?: any; priority?: number }> = [];
    if (p === 'mods') {
      for (const game of ['reforger', 'arma3'] as const) {
        let entities = await loadListEntitiesFromKv(kv, 'mods', game);
        if (game === 'reforger') {
          const aliased = await loadAliasedModIdSet(kv, game);
          if (aliased.size) entities = entities.filter((e) => !aliased.has(e.id.toUpperCase()));
        }
        urls.push(...urlsFromIds(entities, (id) => modDetailUrl(id, game), 'daily', game === 'reforger' ? 0.7 : 0.6));
      }
    } else {
      for (const game of ['reforger', 'arma3'] as const) {
        const entities = await loadListEntitiesFromKv(kv, 'servers', game);
        urls.push(...urlsFromIds(entities, (id) => serverDetailUrl(id, game), 'daily', game === 'reforger' ? 0.6 : 0.5));
      }
    }
    return renderUrlset(urls as any);
  }
  return null;
}

// ──────────────────────────────────────────────
// Unified Worker fetch — replaces Pages Functions routing
// Handles: /api/* (Hono), /sitemap*, prerender for crawlers, SPA assets
// ──────────────────────────────────────────────

/**
 * Page/API routes guarded by the per-IP rate limiter (bot bursts, not static assets).
 * Sąrašas sąmoningai platus: /mods, /servers, /sitemap* anksčiau buvo be
 * limito, nors daro KV skenus. Rootas ribojamas tik exact '/' — prefiksas '/'
 * ribotų ir statinius asset'us.
 */
const RATE_LIMITED_PREFIXES = ['/api/', '/mod/', '/server/', '/arma3/', '/mods', '/servers', '/sitemap'];
const RATE_LIMIT_RETRY_AFTER = '10';

/**
 * Detail puslapių (`/mod/:id`, `/server/:id`) HTML politika: ta pati teigiamam (embedded duomenys) ir
 * neigiamam (SPA shell) atsakymui. Skirtingos politikos reikštų, kad
 * neigiamas atsakymas krenta į ASSETS `max-age=0, must-revalidate` ir
 * Worker'is būna kviečiamas kiekvieną bot'o pasikartojimą.
 */
const DETAIL_PAGE_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=3600';

/** Vienkartinio root Workers Cache purge'o būsena izoliate (žr. fetch). */
let rootCachePurgeChecked = false;

function rateLimit429(): Response {
  return new Response('Too Many Requests', {
    status: 429,
    headers: { 'Retry-After': RATE_LIMIT_RETRY_AFTER, 'Cache-Control': 'no-store' },
  });
}

async function enforceRateLimit(request: Request, env: Bindings, pathname: string): Promise<Response | null> {
  if (pathname !== '/' && !RATE_LIMITED_PREFIXES.some((p) => pathname.startsWith(p))) return null;
  const limiter = env.PAGE_RATE_LIMITER;
  if (!limiter) return null;
  try {
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    // Per-location counter; docs warn it is eventually consistent — a burst may overshoot briefly.
    const { success } = await limiter.limit({ key: ip });
    if (success) return null;
    console.warn(`[RATELIMIT] 429 for ${ip} on ${pathname}`);
    return rateLimit429();
  } catch (err) {
    // Fail open: a limiter outage must not take the site down.
    console.warn('[RATELIMIT] limit() failed', err);
    return null;
  }
}

export default {
  async fetch(request: Request, env: Bindings, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    const limited = await enforceRateLimit(request, env, url.pathname);
    if (limited) return limited;

    // Vienkartinis Workers Caching purge'as root'ui: prieš SSR, `/` buvo
    // servinamas tiesiai kaip assetas ir tas įrašas Workers Cache'e
    // tebeservinamas aplenkiant Workerį — todėl SSR list branch'as
    // root'ui niekada nesuveikia (zone purge šio cache'o neliečia).
    // Triggeris — bet kuris invocation'as (root pats gali niekada
    // nepasiekti kodo); KV flag'is užtikrina vieną purge'ą globaliai.
    if (!rootCachePurgeChecked && ctx.cache) {
      rootCachePurgeChecked = true;
      try {
        const flag = await env.TRENDING_KV.get('cache:root-purge:v1', 'text');
        if (!flag) {
          const result = await ctx.cache.purge({ pathPrefixes: ['/'] });
          if (!result.success) {
            throw new Error(`root cache purge failed: ${JSON.stringify(result.errors ?? [])}`);
          }
          await env.TRENDING_KV.put('cache:root-purge:v1', String(Date.now()));
          console.log('[CACHE] purged stale Workers Cache entries (one-time root fix)');
        }
      } catch (err) {
        rootCachePurgeChecked = false;
        console.warn('[CACHE] root purge check failed', err);
      }
    }

    // API — delegate to Hono (includes /api/sitemap* if needed, but root sitemap handled below)
    if (url.pathname.startsWith('/api/')) {
      return app.fetch(request, env as any, ctx as any);
    }

    // Root sitemap index
    if (url.pathname === '/sitemap.xml') {
      const cache = responseCache(caches.default as Cache);
      const cached = await cache.match(request);
      if (cached) return cached;
      const body = renderSitemapIndex(sitemapIndexEntries());
      const response = xmlResponse(body, 3600);
      ctx.waitUntil(cache.put(request, response.clone()));
      return response;
    }

    // Child sitemaps: /sitemap/pages.xml, /sitemap/mods.xml, /sitemap/servers.xml
    if (url.pathname.startsWith('/sitemap/')) {
      const part = url.pathname.slice('/sitemap/'.length);
      const cache = responseCache(caches.default as Cache);
      const cached = await cache.match(request);
      if (cached) return cached;
      const body = await buildSitemapPart(env.TRENDING_KV as KVNamespace, part);
      if (!body) return new Response('Not found', { status: 404 });
      const response = xmlResponse(body, 3600);
      ctx.waitUntil(cache.put(request, response.clone()));
      return response;
    }

    // Detail puslapių canonical keliai žemiau: vienas body visiems UA
    // Skip static asset extensions and API
    const pathname = url.pathname;
    if (
      !pathname.startsWith('/assets') &&
      !pathname.startsWith('/api') &&
      pathname !== '/sitemap.xml' &&
      !pathname.startsWith('/sitemap/')
    ) {
      const route = parseShareRoute(pathname);
      // Alias redirect for reforger mods (301 for all UAs, not just crawlers)
      if (route && route.kind === 'mod' && route.game === 'reforger') {
        try {
          const raw = await (env.TRENDING_KV as KVNamespace).get(modAliasKey(route.game, route.id), 'text');
          if (raw) {
            const alias = JSON.parse(raw) as ModAliasRecord;
            if (alias?.targetId) {
              const targetPath = `/mod/${encodeURIComponent(alias.targetId.toUpperCase())}`;
              return new Response(null, {
                status: 301,
                headers: { Location: `${targetPath}${url.search}`, 'Cache-Control': 'public, max-age=300' },
              });
            }
          }
        } catch {
          /* ignore corrupt alias */
        }
      }

    }

    // /server/:id — kanoninis puslapis VISIEMS (žmonėms ir indeksuotojams):
    // SPA shell + embedded serverio JSON (LCP) + `<head>` meta/JSON-LD (SEO be JS).
    // Skirtingų kūnų tam pačiam URL nebeliko, todėl kešo variantai nesilieja.
    const serverPageMatch = /^\/(arma3\/)?server\/([^/]+)\/?$/.exec(pathname);
    if (serverPageMatch) {
      const cache = responseCache(caches.default as Cache);
      const cached = await cache.match(request);
      if (cached) return cached;

      const embeddedGame = serverPageMatch[1] ? 'arma3' : 'reforger';
      const embeddedServerId = decodeURIComponent(serverPageMatch[2]);
      const [htmlRes, lookup] = await Promise.all([
        env.ASSETS.fetch(request),
        ServerLookup.create(env.TRENDING_KV as KVNamespace, embeddedGame as GameType),
      ]);
      const rawServer = lookup ? await lookup.findById(embeddedServerId) : null;
      if (rawServer) {
        const sqeIndex = await loadSqeIndex(env.TRENDING_KV as KVNamespace, embeddedGame as GameType);
        const server = enrichServerWithSqe(rawServer, sqeIndex);
        // Meta statoma iš to paties įrašo — be antro `lookupServer` (5 MB shard'o).
        const meta = buildServerShareMeta(server, {
          game: embeddedGame,
          kind: 'server',
          id: embeddedServerId,
        });
        const html = replaceStaticHeadSeo(await htmlRes.text());
        // Matomas SSR fallback `#root` viduje — turinys ir nuorodos matomi
        // be JS, kūnas visiems išlieka tas pats.
        const withHead = injectHeadTag(html, renderHeadTags(meta));
        const withFallback = injectSsrFallback(withHead, renderSsrFallback(meta));
        const body = injectEmbeddedData(withFallback, buildEmbeddedServerScript(server));
        const response = new Response(body, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            // Tas pats freshness kaip /api/servers/:id — duomenys keičiasi kas ~2h collectorio run metu
            'Cache-Control': DETAIL_PAGE_CACHE_CONTROL,
          },
        });
        ctx.waitUntil(cache.put(request, response.clone()));
        return response;
      }

      // Nerastas (ištrintas arba pasenęs ID). Nekeičiam turinio — tas pats SPA
      // shell, kurį anksčiau grąžindavo `env.ASSETS.fetch` fallback'as, bet
      // su aiškia politika: ASSETS atsakymas turi `max-age=0, must-revalidate`,
      // todėl Workers Caching revaliduodavo kas kartą ir Worker'is kiekvieną
      // bot'o hit'ą vėl ėjo per indeksą/shards (matuota 2026-10: 213–507 ms).
      const shell = new Response(htmlRes.body, {
        status: htmlRes.status,
        statusText: htmlRes.statusText,
        headers: new Headers(htmlRes.headers),
      });
      shell.headers.set('Cache-Control', DETAIL_PAGE_CACHE_CONTROL);
      ctx.waitUntil(cache.put(request, shell.clone()));
      return shell;
    }

    // /mod/:id — kanoninis puslapis VISIEMS (žmonėms ir indeksuotojams), kaip
    // /server/:id: SPA shell + `<head>` meta/JSON-LD + matomas SSR fallback
    // `#root` viduje + preconnect į Bohemia CDN (galerijos herojus yra LCP).
    // Duomenys — tik iš mod įrašo ir KV-cached workshop copy (buildShareMeta);
    // serverių po modu skenas ir history lieka tik `/api/mods/:id` kelyje.
    const modPageMatch = /^\/(arma3\/)?mod\/([^/]+)\/?$/.exec(pathname);
    if (modPageMatch) {
      const cache = responseCache(caches.default as Cache);
      const cached = await cache.match(request);
      if (cached) return cached;
      const modGame = (modPageMatch[1] ? 'arma3' : 'reforger') as ShareGame;
      const modId = decodeURIComponent(modPageMatch[2]);
      const [meta, htmlRes] = await Promise.all([
        buildShareMeta(env.TRENDING_KV as KVNamespace, {
          game: modGame,
          kind: 'mod',
          id: modId,
        }),
        env.ASSETS.fetch(request),
      ]);
      if (!meta) {
        const shell = new Response(htmlRes.body, {
          status: htmlRes.status,
          statusText: htmlRes.statusText,
          headers: new Headers(htmlRes.headers),
        });
        shell.headers.set('Cache-Control', DETAIL_PAGE_CACHE_CONTROL);
        ctx.waitUntil(cache.put(request, shell.clone()));
        return shell;
      }
      const withHead = injectHeadTag(replaceStaticHeadSeo(await htmlRes.text()), renderHeadTags(meta));
      const withFallback = injectSsrFallback(withHead, renderSsrFallback(meta));
      const body = injectHeadTag(
        withFallback,
        '<link rel="preconnect" href="https://ar-gcp-cdn.bistudio.com"><link rel="dns-prefetch" href="https://ar-gcp-cdn.bistudio.com">'
      );
      const response = new Response(body, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': DETAIL_PAGE_CACHE_CONTROL,
        },
      });
      ctx.waitUntil(cache.put(request, response.clone()));
      return response;
    }

    // Default list puslapiai — kanoninis SSR visiems UA (kaip detail):
    // SPA shell + head meta/JSON-LD + matomas fallback `#root` viduje.
    // Tik default view (`?page=N` arba be query); search/filter/sort ir
    // tuščias/miss puslapis krenta į SPA shell.
    const listRoute = parseListRoute(pathname);
    if (listRoute) {
      const page = parseListPage(url.searchParams);
      if (page !== null) {
        const cache = responseCache(caches.default as Cache);
        const cached = await cache.match(request);
        if (cached) return cached;
        const [payload, htmlRes] = await Promise.all([
          loadListSsrPayload(env.TRENDING_KV as KVNamespace, { ...listRoute, page }),
          env.ASSETS.fetch(request),
        ]);
        if (!payload) return htmlRes;
        const withHead = injectHeadTag(
          replaceStaticHeadSeo(await htmlRes.text()),
          buildListHeadTags(payload)
        );
        const body = injectSsrFallback(withHead, renderListSsrFallback(payload));
        const response = new Response(body, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': DETAIL_PAGE_CACHE_CONTROL,
          },
        });
        ctx.waitUntil(cache.put(request, response.clone()));
        return response;
      }
    }

    // Fallback to static assets (SPA). With not_found_handling = single-page-application,
    // non-asset routes serve index.html automatically.
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Bindings>;
