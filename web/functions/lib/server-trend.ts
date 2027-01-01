/**
 * Modo serverių skaičius per paskutines 7 pilnas dienas (dienos pikai).
 *
 * Šiandiena neįtraukiama: jos pikas dar auga, todėl grafikas kiekvieną rytą
 * rodytų kritimą. Duomenys — `history:daily`, kurį kolektorius ir taip skaito.
 */
export interface DailyModHistory {
  /** UTC data, YYYY-MM-DD. */
  time: string;
  mods?: Record<string, { s?: number }>;
}

export const TREND_DAYS = 7;
/** Žemiau esantys modai stulpelio negauna, kad sąrašas KV neišaugtų. */
export const TREND_MAX_RANK = 3000;
/** Iš mažiau dienų krypties nerodome. */
const MIN_DAYS = 3;

export function attachServerTrends(
  mods: Array<{ id: string; overallRank: number; serverTrend?: number[] }>,
  history: DailyModHistory[],
  now: Date
): number {
  const today = now.toISOString().slice(0, 10);
  const from = new Date(now.getTime() - TREND_DAYS * 86_400_000).toISOString().slice(0, 10);
  const days = history
    .filter((day) => day.time >= from && day.time < today && day.mods)
    .sort((a, b) => a.time.localeCompare(b.time));
  if (days.length < MIN_DAYS) return 0;

  let attached = 0;
  for (const mod of mods) {
    if (mod.overallRank > TREND_MAX_RANK) continue;
    // Dienos įrašas yra, o modo jame nėra — tą dieną jo neturėjo nė vienas serveris.
    mod.serverTrend = days.map((day) => day.mods?.[mod.id]?.s ?? 0);
    attached++;
  }
  return attached;
}
