/**
 * Per-mod serverių bundle — compute-at-write transportas mod SSR lentelėms.
 *
 * Kolektorius (GitHub Actions, ne Workerio CPU) iš pilno serverių sąrašo
 * surenka kiekvienam modui top serverius pagal žaidėjus ir rašo juos į
 * 64 bucket'ų KV raktus (`cache:modservers:<game>:<bucket>`). Workeris
 * mod puslapiui traukia 1 bucket'ą ir `extractModServers` surgical būdu
 * ištraukia vieno modo masyvą — jokio serverių shard'ų skano request path'e.
 */

export const MOD_SERVERS_BUCKETS = 64;
export const MOD_SERVERS_PER_MOD = 50;

export interface ModServerRef {
  id: string;
  name: string;
  players: number;
  maxPlayers: number;
  scenarioName: string | null;
  sqeRank: number | null;
}

export interface ModServersSourceServer {
  id?: unknown;
  name?: unknown;
  players?: unknown;
  maxPlayers?: unknown;
  scenarioName?: unknown;
  sqeRank?: unknown;
  mods?: unknown;
}

function canonGame(game: string): string {
  return String(game ?? 'reforger').toLowerCase();
}

/** Deterministinis bucket'as iš mod ID (FNV-1a) — tas pats abiem pusėm. */
export function modServersBucketIndex(modId: string): number {
  const s = String(modId).toUpperCase();
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % MOD_SERVERS_BUCKETS;
}

export function modServersBucketKey(game: string, bucketIndex: number): string {
  return `cache:modservers:${canonGame(game)}:${bucketIndex}`;
}

function strOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function sanitizeRef(entry: Record<string, unknown>): ModServerRef | null {
  const id = strOrNull(entry.id);
  const name = strOrNull(entry.name);
  if (!id || !name) return null;
  return {
    id,
    name,
    players: numOrNull(entry.players) ?? 0,
    maxPlayers: numOrNull(entry.maxPlayers) ?? 0,
    scenarioName: strOrNull(entry.scenarioName),
    sqeRank: numOrNull(entry.sqeRank),
  };
}

/**
 * Pilnas serverių sąrašas → bucket'ai su per-mod top serveriais.
 * Rikiavimas: žaidėjai desc, tada SQE rank asc (be rango — paskutiniai).
 */
export function buildModServersBuckets(
  servers: Iterable<ModServersSourceServer>
): Map<number, Record<string, ModServerRef[]>> {
  const byMod = new Map<string, ModServerRef[]>();
  for (const server of servers) {
    const serverId = strOrNull(server.id);
    if (!serverId) continue;
    const base: Omit<ModServerRef, 'id' | 'name'> = {
      players: numOrNull(server.players) ?? 0,
      maxPlayers: numOrNull(server.maxPlayers) ?? 0,
      scenarioName: strOrNull(server.scenarioName),
      sqeRank: numOrNull(server.sqeRank),
    };
    const serverName = strOrNull(server.name) ?? serverId;
    const mods = Array.isArray(server.mods) ? server.mods : [];
    for (const entry of mods) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const modId = strOrNull(rec.id) ?? strOrNull(rec.modId);
      if (!modId) continue;
      const refs = byMod.get(modId) ?? [];
      refs.push({ id: serverId, name: serverName, ...base });
      byMod.set(modId, refs);
    }
  }

  const buckets = new Map<number, Record<string, ModServerRef[]>>();
  for (const [modId, refs] of byMod) {
    refs.sort((a, b) => {
      if (b.players !== a.players) return b.players - a.players;
      return (a.sqeRank ?? Number.MAX_SAFE_INTEGER) - (b.sqeRank ?? Number.MAX_SAFE_INTEGER);
    });
    const idx = modServersBucketIndex(modId);
    const bucket = buckets.get(idx) ?? {};
    bucket[modId] = refs.slice(0, MOD_SERVERS_PER_MOD);
    buckets.set(idx, bucket);
  }
  return buckets;
}

/** `[...]` pabaigos indeksas nuo atidarančio bracket'o (string-aware). */
function findMatchingBracket(text: string, openPos: number): number {
  let depth = 0;
  let inStr = false;
  for (let i = openPos; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && inStr) {
      i++;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === '[') depth++;
    if (ch === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Vieno modo serveriai iš bucket'o teksto: randamas `"modId":` raktas ir
 * pars'inamas tik jo masyvas (ne visas bucket'as).
 */
export function extractModServers(
  bucketText: string | null | undefined,
  modId: string
): ModServerRef[] {
  if (!bucketText) return [];
  const variants = [...new Set([modId, modId.toUpperCase()])];
  for (const variant of variants) {
    const key = `"${variant}":`;
    const keyPos = bucketText.indexOf(key);
    if (keyPos === -1) continue;
    const afterKey = bucketText.slice(keyPos + key.length);
    const bracket = afterKey.match(/^\s*\[/);
    if (!bracket) continue;
    const arrStart = keyPos + key.length + bracket[0].length - 1;
    const arrEnd = findMatchingBracket(bucketText, arrStart);
    if (arrEnd === -1) continue;
    try {
      const parsed = JSON.parse(bucketText.slice(arrStart, arrEnd + 1)) as unknown;
      if (!Array.isArray(parsed)) continue;
      const refs: ModServerRef[] = [];
      for (const entry of parsed) {
        if (!entry || typeof entry !== 'object') continue;
        const ref = sanitizeRef(entry as Record<string, unknown>);
        if (ref) refs.push(ref);
      }
      return refs;
    } catch {
      continue;
    }
  }
  return [];
}
