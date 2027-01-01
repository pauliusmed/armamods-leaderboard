/**
 * Kokių kitų modų reikia modui — vienas KV raktas visiems (tik Reforger).
 *
 * Workshop priklausomybes grąžina tik po vieną modą, todėl kolektorius jas
 * renka dalimis (`MAX_CHECKS` per run'ą). Worker'is raktą tik perduoda, o
 * grandinę suskaičiuoja naršyklė: lankytojai per-mod raktų neskaito.
 */
import type { WorkshopNeed, WorkshopNeedsResult } from './workshop-api.ts';

export interface ModNeeds {
  /** Modo ID → [patikros diena nuo 1970-01-01, reikalingų modų ID; null = Workshop'e nėra]. */
  checked: Record<string, [day: number, needs: string[] | null]>;
  /** Patikrinto arba reikalingo modo ID → [vardas, dydis baitais]. */
  info: Record<string, [name: string, sizeBytes: number | null]>;
}

export const MOD_NEEDS_KEY = 'cache:mod-needs:reforger';
/** Tiek populiariausių modų sekame; jų reikalingi modai pridedami papildomai. */
export const NEEDS_MAX_RANK = 3000;
export const MAX_CHECKS = 500;
const RECHECK_DAYS = 7;
const DROP_DAYS = 30;
const CONCURRENCY = 5;
const MAX_FAILURES = 5;
const MAX_DURATION_MS = 120_000;

export type LiveMods = Map<string, { name: string; sizeBytes: number | null }>;

function neededIds(checked: ModNeeds['checked']): Set<string> {
  return new Set(Object.values(checked).flatMap(([, needs]) => needs ?? []));
}

export function dayNumber(now: Date): number {
  return Math.floor(now.getTime() / 86_400_000);
}

/** Nauji modai pagal eilę, po jų — seniausiai tikrinti. */
export function pickModsToCheck(rankedIds: string[], existing: ModNeeds | null, today: number): string[] {
  const checked = existing?.checked ?? {};
  const wanted = new Set([...rankedIds.map((id) => id.toUpperCase()), ...neededIds(checked)]);
  const fresh = [...wanted].filter((id) => !checked[id]);
  const stale = [...wanted]
    .filter((id) => checked[id] && today - checked[id][0] >= RECHECK_DAYS)
    .sort((a, b) => checked[a][0] - checked[b][0]);
  return [...fresh, ...stale].slice(0, MAX_CHECKS);
}

/** `info` lieka tik patikrintiems ir reikalingiems modams; seniai netikrinti išmetami. */
export function mergeModNeeds(
  existing: ModNeeds | null,
  results: Map<string, WorkshopNeed[] | null>,
  today: number,
  live: LiveMods = new Map()
): ModNeeds {
  const checked: ModNeeds['checked'] = {};
  for (const [id, entry] of Object.entries(existing?.checked ?? {})) {
    if (today - entry[0] < DROP_DAYS) checked[id] = entry;
  }
  const known: ModNeeds['info'] = { ...existing?.info };
  for (const [id, needs] of results) {
    checked[id] = [today, needs?.map((need) => need.id) ?? null];
    for (const need of needs ?? []) {
      known[need.id] = [need.name, need.sizeBytes ?? known[need.id]?.[1] ?? null];
    }
  }
  const info: ModNeeds['info'] = {};
  for (const id of new Set([...Object.keys(checked), ...neededIds(checked)])) {
    const mod = live.get(id);
    const old = known[id];
    if (mod) info[id] = [mod.name, mod.sizeBytes || old?.[1] || null];
    else if (old) info[id] = old;
  }
  return { checked, info };
}

/** Klaida nieko neįrašo: modas lieka eilėje kitam run'ui. */
export async function collectModNeeds(
  ids: string[],
  fetchNeeds: (id: string) => Promise<WorkshopNeedsResult>
): Promise<{ results: Map<string, WorkshopNeed[] | null>; failures: number }> {
  const results = new Map<string, WorkshopNeed[] | null>();
  const deadline = Date.now() + MAX_DURATION_MS;
  let failures = 0;
  for (let i = 0; i < ids.length && failures < MAX_FAILURES && Date.now() < deadline; i += CONCURRENCY) {
    await Promise.all(
      ids.slice(i, i + CONCURRENCY).map(async (id) => {
        const result = await fetchNeeds(id);
        if (result.status === 'error') failures++;
        else results.set(id, result.status === 'ok' ? result.needs : null);
      })
    );
  }
  return { results, failures };
}
