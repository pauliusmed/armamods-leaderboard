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

  // Nuosekliai: visi serverių shard'ai kartu (~70–80 MB teksto + parse) vieni
  // pasiekdavo 128 MB izoliato ribą. Išlieka tik id + lastChangedAt.
  const entities: SitemapEntityRef[] = [];
  for (let i = 0; i < meta.chunks; i++) {
    const text = await kv.get(`${base}:${i}`, 'text');
    if (!text) continue;
    try {
      entities.push(...extractEntitiesFromChunkJson(text));
    } catch {
      // Skip corrupt shard rather than failing the whole sitemap.
    }
  }
  return entities;
}
