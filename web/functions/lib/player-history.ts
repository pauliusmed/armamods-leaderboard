/**
 * Bendras žaidėjų skaičius per visus sekamus serverius — vienas KV raktas žaidimui.
 *
 * Kolektorius kas run'ą prideda vieną tašką, Worker'is raktą tik perduoda.
 * Iš `history:daily` sumos atkurti negalima: ten saugomas kiekvieno serverio
 * dienos pikas, o skirtingu metu pasiektų pikų suma būtų per didelė.
 */
import { UNKNOWN_SCENARIO, type ScenarioKind } from './scenario-ranking.ts';

export type PlayerHistoryGame = 'reforger' | 'arma3';

/** [unix sekundės, žaidėjai, žaidėjai serveriuose su modais (null = nežinoma)] */
export type PlayerPoint = [time: number, players: number, modded: number | null];
/** [UTC data, dienos pikas, piko unix sekundės] */
export type PlayerDay = [date: string, peak: number, peakTime: number];

export interface PlayerScenario {
  /** Tikslus BattleMetrics vardas — juo atidaromas scenarijų puslapis. */
  name: string;
  displayName?: string;
  players: number;
  servers: number;
  kind?: ScenarioKind;
  modId?: string;
  officialSlug?: string;
}

export interface PlayerSnapshot {
  time: number;
  players: number;
  modded: number;
  servers: number;
  /** Serveriai, kuriuose dabar yra bent vienas žaidėjas. */
  activeServers: number;
  scenarios: PlayerScenario[];
}

export interface PlayerHistory {
  latest: PlayerSnapshot;
  points: PlayerPoint[];
  days: PlayerDay[];
}

/** 45 d. po 12 taškų: užtenka 30 d. grafikui ir palyginimui su praėjusiu mėnesiu. */
export const MAX_POINTS = 540;
export const MAX_DAYS = 800;
/** Pakartotinis run'as per šį laiką pakeičia paskutinį tašką, o ne prideda naują. */
const REPLACE_WITHIN_S = 30 * 60;

export function playerHistoryKey(game: PlayerHistoryGame): string {
  return `cache:player-history:${game}`;
}

export function buildPlayerSnapshot(
  servers: Array<{ players?: number | null; mods?: unknown[] | null }>,
  scenarios: Array<{
    name: string;
    displayName?: string;
    totalPlayers: number;
    serverCount: number;
    kind?: ScenarioKind;
    modId?: string;
    officialSlug?: string;
  }>,
  now: Date
): PlayerSnapshot {
  let players = 0;
  let modded = 0;
  let activeServers = 0;
  for (const server of servers) {
    const count = server.players ?? 0;
    if (count <= 0) continue;
    players += count;
    activeServers++;
    if (server.mods?.length) modded += count;
  }
  return {
    time: Math.floor(now.getTime() / 1000),
    players,
    modded,
    servers: servers.length,
    activeServers,
    scenarios: scenarios
      .filter((s) => s.name !== UNKNOWN_SCENARIO && s.totalPlayers > 0)
      .sort((a, b) => b.totalPlayers - a.totalPlayers)
      .slice(0, 5)
      .map((s) => ({
        name: s.name,
        displayName: s.displayName,
        players: s.totalPlayers,
        servers: s.serverCount,
        kind: s.kind,
        modId: s.modId,
        officialSlug: s.officialSlug,
      })),
  };
}

/** Pirmam paleidimui: tikslios sumos iš valandinių serverių snapshot'ų (~1 para). */
export function pointsFromHourly(
  hourly: Array<{ time?: string; servers?: Record<string, { players?: number }> }>
): PlayerPoint[] {
  const points: PlayerPoint[] = [];
  for (const entry of hourly) {
    const time = Math.floor(Date.parse(entry.time ?? '') / 1000);
    const servers = Object.values(entry.servers ?? {});
    if (!Number.isFinite(time) || !servers.length) continue;
    points.push([time, servers.reduce((sum, s) => sum + (s.players ?? 0), 0), null]);
  }
  return points.sort((a, b) => a[0] - b[0]);
}

export function appendPlayerSnapshot(
  existing: Pick<PlayerHistory, 'points' | 'days'> | null,
  latest: PlayerSnapshot
): PlayerHistory {
  const points = (existing?.points ?? []).filter((p) => p[0] < latest.time - REPLACE_WITHIN_S);
  points.push([latest.time, latest.players, latest.modded]);

  const days = new Map((existing?.days ?? []).map((d) => [d[0], d]));
  // Naujam raktui dienos suskaičiuojamos iš visų taškų, kitaip — tik iš naujo.
  for (const [time, players] of existing?.days.length ? points.slice(-1) : points) {
    const date = new Date(time * 1000).toISOString().slice(0, 10);
    const day = days.get(date);
    if (!day || players > day[1]) days.set(date, [date, players, time]);
  }

  return {
    latest,
    points: points.slice(-MAX_POINTS),
    days: [...days.values()].sort((a, b) => a[0].localeCompare(b[0])).slice(-MAX_DAYS),
  };
}
