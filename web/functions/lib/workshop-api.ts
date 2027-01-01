/**
 * Official Bohemia Reforger Workshop API client.
 * Base: https://api-ar-workshop.bistudio.com/workshop-api/api/v3.0/
 *
 * No auth required. Provides catalog listing (batch by ids up to 50/request)
 * and full asset detail. Replaces per-mod HTML scraping for size/author/copy.
 * See docs/DATA_SOURCES_RESEARCH.md.
 */

const WORKSHOP_API_BASE = 'https://api-ar-workshop.bistudio.com/workshop-api/api/v3.0';
// Nedokumentuotas viešo kliento identifikatorius — stebėti 400/401/403, fail closed be rotacijos spėliojimo.
const WORKSHOP_API_CLIENT_ID = '$5d81ca9bbdd80f837dfe6380f436013';
// Workshop UA — reali priežiūros rizika, bet neįrodyta kaip auth; laikyti konfigūracijoje, keisti atskirai nuo lobby clientVersion.
const WORKSHOP_API_USER_AGENT = 'Arma Reforger/1.1.0.42 (Client; Windows)';

export const WORKSHOP_BATCH_MAX = 50;

export interface WorkshopApiAuthor {
  id?: string;
  username?: string;
}

export interface WorkshopApiAssetRow {
  id: string;
  name?: string;
  summary?: string | null;
  currentVersionNumber?: string | null;
  currentVersionSize?: number | null;
  currentVersionId?: number | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  unlisted?: boolean;
  private?: boolean;
  blocked?: boolean;
  author?: WorkshopApiAuthor | null;
  tags?: Array<{ name?: string }>;
  /** First entry is the image the Workshop page uses as og:image. */
  previews?: Array<{ url?: string }> | null;
}

export interface WorkshopApiDependency {
  asset?: { id?: string; name?: string } | null;
  version?: string;
  totalFileSize?: number | null;
  dependencies?: WorkshopApiDependency[];
}

export interface WorkshopApiAssetDetail extends WorkshopApiAssetRow {
  description?: string | null;
  license?: string | null;
  versions?: Array<{
    version?: string;
    totalFileSize?: number;
    createdAt?: string;
  }>;
  dependencies?: WorkshopApiDependency[];
  scenarios?: Array<{ name?: string; gameId?: string }>;
}

export interface WorkshopApiListResponse {
  count?: number;
  rows?: WorkshopApiAssetRow[];
}

export interface WorkshopApiFetchResult {
  status: number | null;
  ok: boolean;
  error?: string;
}

const HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'User-Agent': WORKSHOP_API_USER_AGENT,
  'x-client-id': WORKSHOP_API_CLIENT_ID,
};

async function postJson<T>(url: string, body: unknown): Promise<{ status: number | null; data: T | null; error?: string }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const text = await res.text();
      return { status: res.status, data: null, error: text.slice(0, 300) };
    }
    const data = (await res.json()) as T;
    return { status: res.status, data };
  } catch (err) {
    return { status: null, data: null, error: err instanceof Error ? err.message : String(err) };
  }
}

async function getJson<T>(url: string): Promise<{ status: number | null; data: T | null; error?: string }> {
  try {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      const text = await res.text();
      return { status: res.status, data: null, error: text.slice(0, 300) };
    }
    const data = (await res.json()) as T;
    return { status: res.status, data };
  } catch (err) {
    return { status: null, data: null, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface WorkshopListResult {
  rows: WorkshopApiAssetRow[];
  /** true kai bent vienas batch turėjo tinklo/5xx klaidą (skirta nuo "mod nerastas"). */
  networkError: boolean;
  /** true, jei bent vienas batch nepavyko dėl bet kokios priežasties (ir 4xx). */
  failed: boolean;
}

/** Batch lookup mods by id — up to WORKSHOP_BATCH_MAX per request. */
export async function workshopListByIds(ids: string[]): Promise<WorkshopListResult> {
  if (!ids.length) return { rows: [], networkError: false, failed: false };
  const all: WorkshopApiAssetRow[] = [];
  let networkError = false;
  let failed = false;
  for (let i = 0; i < ids.length; i += WORKSHOP_BATCH_MAX) {
    const batch = ids.slice(i, i + WORKSHOP_BATCH_MAX);
    // Minimalus payload su ids[] — orderBy/search/tags nereikalingi ir pašalinti (mažiau prielaidų).
    const { status, data, error } = await postJson<WorkshopApiListResponse>(
      `${WORKSHOP_API_BASE}/assets/list`,
      { limit: batch.length, offset: 0, ids: batch }
    );
    if (status === 200 && data?.rows) {
      all.push(...data.rows);
    } else {
      failed = true;
      // Tinklo klaida (status null) arba 5xx — skiriama nuo "mod nerastas" (200 su tuščiu rows).
      // 400/401/403 → prielaida pasikeitė (UA/client-id) — fail closed, alert ir rankinis patvirtinimas.
      if (status === null || status >= 500) networkError = true;
      if (status === 400 || status === 401 || status === 403) {
        console.warn('[WORKSHOP_API] client rejected — check UA/client-id', status, error);
      } else {
        console.warn('[WORKSHOP_API] batch lookup failed', status, error);
      }
    }
  }
  return { rows: all, networkError, failed };
}

/** Full detail for one mod. */
export async function workshopAssetDetail(id: string): Promise<WorkshopApiAssetDetail | null> {
  const { status, data } = await getJson<WorkshopApiAssetDetail>(
    `${WORKSHOP_API_BASE}/assets/${encodeURIComponent(id.toUpperCase())}`
  );
  if (status === 200 && data) return data;
  return null;
}

export interface WorkshopNeed {
  id: string;
  name: string;
  sizeBytes: number | null;
}

export type WorkshopNeedsResult =
  | { status: 'ok'; needs: WorkshopNeed[] }
  | { status: 'missing' }
  | { status: 'error' };

/**
 * Autoriaus nurodyti reikalingi modai, įskaitant įdėtus giliau. Neatpažinta
 * atsakymo forma yra klaida, kad „nežinoma“ nevirstų į „nieko nereikia“.
 */
export async function workshopNeeds(id: string): Promise<WorkshopNeedsResult> {
  const { status, data, error } = await getJson<WorkshopApiAssetDetail>(
    `${WORKSHOP_API_BASE}/assets/${encodeURIComponent(id.toUpperCase())}`
  );
  if (status === 404) return { status: 'missing' };
  if (status !== 200 || !Array.isArray(data?.dependencies)) {
    console.warn('[WORKSHOP_API] dependencies lookup failed', id, status, error);
    return { status: 'error' };
  }

  const needs = new Map<string, WorkshopNeed>();
  let unreadable = false;
  const visit = (list: WorkshopApiDependency[]): void => {
    for (const dep of list) {
      const depId = dep.asset?.id?.toUpperCase();
      if (!depId) {
        unreadable = true;
        continue;
      }
      if (depId === id.toUpperCase() || needs.has(depId)) continue;
      const size = dep.totalFileSize;
      needs.set(depId, {
        id: depId,
        name: dep.asset?.name?.trim() || depId,
        sizeBytes: typeof size === 'number' && size > 0 ? size : null,
      });
      visit(dep.dependencies ?? []);
    }
  };
  visit(data.dependencies);
  if (unreadable) {
    console.warn('[WORKSHOP_API] unexpected dependency shape', id);
    return { status: 'error' };
  }
  return { status: 'ok', needs: [...needs.values()] };
}

/** Normalize a list row to the fields the collector cares about (size/author). */
export function sizeAuthorFromApiRow(row: WorkshopApiAssetRow | undefined): {
  sizeBytes: number | null;
  author: string | null;
  blocked: boolean;
} {
  if (!row) return { sizeBytes: null, author: null, blocked: false };
  const sizeBytes = typeof row.currentVersionSize === 'number' && row.currentVersionSize > 0
    ? row.currentVersionSize
    : null;
  const author = typeof row.author?.username === 'string' && row.author.username.trim()
    ? row.author.username.trim()
    : null;
  return { sizeBytes, author, blocked: Boolean(row.blocked) };
}

/**
 * Papildo eilutes be paveikslėlio per batch API (50 modų viena užklausa).
 * `null` irgi tikrinamas iš naujo: jis reiškia „tada nebuvo KV“, ne „neturi“.
 * Eilutės, kurių API nežino, gauna `null`, kad UI rodytų raidę ir neklaustų
 * Workerio; esant API klaidai jos nekeičiamos.
 */
export async function fillMissingThumbnails(
  rows: Array<{ id: string; thumbnail?: string | null }>
): Promise<{ missing: number; filled: number }> {
  const missing = rows.filter((row) => !row.thumbnail);
  if (!missing.length) return { missing: 0, filled: 0 };

  const ids = [...new Set(missing.map((row) => row.id.toUpperCase()))];
  const { rows: found, failed } = await workshopListByIds(ids);
  const urlById = new Map<string, string>();
  for (const row of found) {
    const url = row.previews?.[0]?.url;
    if (url?.startsWith('https://')) urlById.set(row.id.toUpperCase(), url);
  }

  let filled = 0;
  for (const row of missing) {
    const url = urlById.get(row.id.toUpperCase());
    if (url) {
      row.thumbnail = url;
      filled++;
    } else if (!failed) {
      row.thumbnail = null;
    }
  }
  return { missing: missing.length, filled };
}

/** Check whether a mod exists (not 404) using a detail call. */
export async function workshopAssetExists(id: string): Promise<boolean> {
  const { status, data } = await getJson<WorkshopApiAssetDetail>(
    `${WORKSHOP_API_BASE}/assets/${encodeURIComponent(id.toUpperCase())}`
  );
  return status === 200 && Boolean(data?.id);
}
