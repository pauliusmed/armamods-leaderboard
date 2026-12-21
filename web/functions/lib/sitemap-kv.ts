/**
 * Load entity refs (id + lastChangedAt) from sharded KV list keys (mods / servers).
 */
import {
  extractEntitiesFromChunkJson,
  kvListBaseKey,
  type SitemapEntityRef,
  type SitemapGame,
} from './sitemap';

export async function loadListEntitiesFromKv(
  kv: KVNamespace,
  kind: 'mods' | 'servers',
  game: SitemapGame
): Promise<SitemapEntityRef[]> {
  const base = kvListBaseKey(kind, game);
  const meta = (await kv.get(`${base}:meta`, 'json')) as { chunks?: number } | null;
  if (!meta?.chunks || meta.chunks < 1) return [];

  const texts = await Promise.all(
    Array.from({ length: meta.chunks }, (_, i) => kv.get(`${base}:${i}`, 'text'))
  );

  const entities: SitemapEntityRef[] = [];
  for (const text of texts) {
    if (!text) continue;
    try {
      entities.push(...extractEntitiesFromChunkJson(text));
    } catch {
      // Skip corrupt shard rather than failing the whole sitemap.
    }
  }
  return entities;
}
