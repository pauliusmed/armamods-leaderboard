/**
 * Lokalus žaidimo tipas (tas pats 'reforger' | 'arma3' kaip api/cliento
 * GameType) — importas iš api klientės tempia axios/db į scripts tipų
 * grafiką ir laužo CI typecheck'ą, kai šį modulį importuoja testai.
 */
export type FeaturedGame = 'reforger' | 'arma3';

export type FeaturedServer = {
  id: string;
  game: FeaturedGame;
  /** Paskutinė apmokėta diena (data-only = įskaitytinai visą UTC dieną); pasibaigęs = neberodomas automatiškai. Be datos = rankinis valdymas (senas elgesys). */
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
  game: FeaturedGame,
  now: Date = new Date(),
  servers: readonly FeaturedServer[] = FEATURED_SERVERS
): boolean {
  return servers.some((f) => {
    if (f.id !== serverId || f.game !== game) return false;
    if (!f.expiresAt) return true;
    const parsed = Date.parse(f.expiresAt);
    if (!Number.isFinite(parsed)) return false;
    // Data-only forma (`2027-02-01`) reiškia paskutinę validžią dieną įskaitytinai,
    // todėl galioja iki kitos dienos pradžios UTC; pilnas ISO = tikslus momentas.
    const end = /^\d{4}-\d{2}-\d{2}$/.test(f.expiresAt) ? parsed + 86_400_000 : parsed;
    return end > now.getTime();
  });
}
