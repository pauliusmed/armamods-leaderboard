/**
 * Module-level TTL cache for small, write-rarely KV values.
 *
 * KV analytics rodo, kad brangiausi reads yra tie patys `meta`/indeksų raktai,
 * skaitomi kiekviename requeste (health — 8 raktai, server lookup — index +
 * meta, chunked data — meta). Šis helper'is laiko juos Worker'io izoliato
 * atmintyje trumpą TTL, todėl pakartotiniai requestai nebekartoja KV read'ų.
 *
 * Saugumas: talpinami tik maži agreguoti objektai (meta, indeksai). Dideli
 * shard'ai/history blokai čia NEDEDAMI — jiems naudojamas Cache API.
 */

type CacheEntry<T> = { at: number; value: T };

const DEFAULT_MAX_ENTRIES = 200;
/** Kiek ilgiausiai laukiama kito kvietimo, kol pradedama krauti pačiam. */
const LOAD_WAIT_MS = 2000;
const POLL_MS = 10;
const store = new Map<string, CacheEntry<unknown>>();
/** Šiuo metu kraunami raktai → žyma. Tik paprastos reikšmės, jokių Promise. */
const loading = new Map<string, { at: number }>();

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Grąžina cache'intą reikšmę arba įkelia per `loader`.
 *
 * Tarp requestų dalinamės tik jau gautomis reikšmėmis, NE Promise'ais: Workers
 * aplinkoje Promise gali užbaigti tik jį sukūręs requestas. Jei lankytojas
 * nutraukia užklausą, bendras Promise lieka nebaigtas ir griauna visus kitus
 * to izoliato requestus (503). Lygiagretūs kvietimai laukia reikšmės savo
 * taimeriu, todėl papildomų KV read'ų nėra; jei ji neateina — krauna patys.
 */
export async function cached<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const startedAt = Date.now();
  for (;;) {
    const hit = store.get(key) as CacheEntry<T> | undefined;
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const other = loading.get(key);
    const now = Date.now();
    if (!other || now - other.at >= LOAD_WAIT_MS || now - startedAt >= LOAD_WAIT_MS) break;
    await sleep(POLL_MS);
  }

  const mark = { at: Date.now() };
  loading.set(key, mark);
  try {
    const value = await loader();
    store.set(key, { at: Date.now(), value });
    prune();
    return value;
  } finally {
    if (loading.get(key) === mark) loading.delete(key);
  }
}

function prune(): void {
  while (store.size > DEFAULT_MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

/** Testams ir diagnostikai — išvalo visą cache'ą arba tik pasirinktą prefiksą. */
export function clearModuleCache(prefix?: string): void {
  if (!prefix) {
    store.clear();
    loading.clear();
    return;
  }
  for (const key of [...store.keys()]) {
    if (key.startsWith(prefix)) store.delete(key);
  }
  for (const key of [...loading.keys()]) {
    if (key.startsWith(prefix)) loading.delete(key);
  }
}
