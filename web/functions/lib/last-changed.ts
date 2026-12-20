/**
 * Per-entity `lastChangedAt` — verifikuojama sitemap `<lastmod>` bazė.
 *
 * Kolektorius kiekvieno run'o metu lygina naują įrašą su ankstesniu
 * KV shard'o įrašu pagal turinį keičiančius laukus (fingerprint):
 * nepasikeitęs įrašas paveldi seną laiko žymą, pasikeitęs/naujas —
 * gauna run'o laiką. Taip `<lastmod>` yra tikras paskutinio turinio
 * pakeitimo laikas, o ne generavimo štampas (ląstelė, kurią Google
 * ignoruoja, jei ji nėra „consistently and verifiably accurate“).
 */

export interface PreviousLastChanged {
  fingerprint: string;
  lastChangedAt: string | null;
}

type Rec = Record<string, unknown>;

function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function isValidLastChangedAt(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Date.parse(value));
}

/** Mod įrašo turinio fingerprint'as (laukai, kuriuos mato puslapis/sitemap). */
export function modRecordFingerprint(rec: Rec): string {
  const coDeployed = Array.isArray(rec.coDeployed)
    ? rec.coDeployed.map((c) => {
        const r = (c ?? {}) as Rec;
        return [strOrNull(r.id), numOrNull(r.count)];
      })
    : [];
  return JSON.stringify([
    strOrNull(rec.name),
    numOrNull(rec.totalPlayers),
    numOrNull(rec.serverCount),
    numOrNull(rec.overallRank),
    numOrNull(rec.playerRank),
    numOrNull(rec.serverRank),
    numOrNull(rec.sizeBytes),
    strOrNull(rec.author),
    coDeployed,
  ]);
}

/** Server įrašo turinio fingerprint'as (modų tvarka nestabilus — rūšiuojame ID). */
export function serverRecordFingerprint(rec: Rec): string {
  const modIds = Array.isArray(rec.mods)
    ? rec.mods
        .map((m) => strOrNull(((m ?? {}) as Rec).id))
        .filter((id): id is string => id !== null)
        .sort()
    : [];
  return JSON.stringify([
    strOrNull(rec.name),
    numOrNull(rec.players),
    numOrNull(rec.maxPlayers),
    strOrNull(rec.scenarioName),
    numOrNull(rec.sqeRank),
    strOrNull(rec.sqeTier),
    modIds,
  ]);
}

export function buildPreviousMap(
  records: Iterable<Rec>,
  fingerprint: (rec: Rec) => string
): Map<string, PreviousLastChanged> {
  const map = new Map<string, PreviousLastChanged>();
  for (const rec of records) {
    const id = strOrNull(rec.id);
    if (!id) continue;
    map.set(id, {
      fingerprint: fingerprint(rec),
      lastChangedAt: isValidLastChangedAt(rec.lastChangedAt) ? rec.lastChangedAt : null,
    });
  }
  return map;
}

/**
 * Uždeda `lastChangedAt` kiekvienam įrašui: nepasikeitę (tas pats
 * fingerprint'as ir galiojanti ankstesnė žyma) paveldi seną, kiti — `runAt`.
 */
export function attachLastChanged(
  records: Rec[],
  previous: Map<string, PreviousLastChanged>,
  fingerprint: (rec: Rec) => string,
  runAt: string
): void {
  for (const rec of records) {
    const id = strOrNull(rec.id);
    if (!id) continue;
    const prev = previous.get(id);
    rec.lastChangedAt =
      prev && prev.lastChangedAt && prev.fingerprint === fingerprint(rec)
        ? prev.lastChangedAt
        : runAt;
  }
}
