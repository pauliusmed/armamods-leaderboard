import type { GameType } from '../api/client';

export type FeaturedServer = {
  id: string;
  game: GameType;
  /** ISO data, kada baigiasi apmokėtas laikotarpis; pasibaigęs = neberodomas automatiškai. Be datos = rankinis valdymas (senas elgesys). */
  expiresAt?: string;
};

/**
 * Paid featured placements — MANUAL config, updated when a PayPal payment lands.
 * Got payment → add server ID + expiresAt (the paid-through date) and commit.
 * Expired entries hide themselves; remove them when convenient.
 * Never affects organic rankings — FEATURED is a separate, clearly-marked section.
 * Pricing and terms: see private docs-private/MONETIZATION.md (not in public repo).
 */
export const FEATURED_SERVERS: readonly FeaturedServer[] = [
  // { id: '39080633', game: 'reforger', expiresAt: '2026-11-01' },
];

export function isFeaturedServer(
  serverId: string,
  game: GameType,
  now: Date = new Date(),
  servers: readonly FeaturedServer[] = FEATURED_SERVERS
): boolean {
  return servers.some((f) => {
    if (f.id !== serverId || f.game !== game) return false;
    if (!f.expiresAt) return true;
    const expires = Date.parse(f.expiresAt);
    return Number.isFinite(expires) && expires > now.getTime();
  });
}
