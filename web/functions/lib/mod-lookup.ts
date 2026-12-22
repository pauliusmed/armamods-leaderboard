import { findMatchingBrace } from './json-scan';

function modIdCandidates(modId: string): string[] {
  return [...new Set([modId, modId.toUpperCase(), modId.toLowerCase()])];
}

/** coDeployed entries only have id/name/count — not full leaderboard stats. */
export function isFullModRecord(obj: Record<string, unknown>, targetUpper: string): boolean {
  if (!obj.id || String(obj.id).toUpperCase() !== targetUpper) return false;
  return typeof obj.overallRank === 'number' || typeof obj.totalPlayers === 'number';
}

/**
 * Ieško mod'o shard'as po shard'o ir sustoja radus. Atmintyje laikomas tik vienas
 * ~5 MB tekstas — visų shard'ų `Promise.all` prisidėdavo prie `exceededMemory`.
 */
export async function findModInShards(
  kv: KVNamespace,
  baseKey: string,
  chunkCount: number,
  modId: string
): Promise<Record<string, unknown> | null> {
  for (let i = 0; i < chunkCount; i++) {
    const mod = extractModFromChunks([await kv.get(`${baseKey}:${i}`, 'text')], modId);
    if (mod) return mod;
  }
  return null;
}

/**
 * Randa pilną modo įrašą viename shard'e. Tas pats id pasitaiko ir kitų modų
 * `coDeployed` sąrašuose (tik id/name/count), todėl pirmas radinys netinka.
 */
export function extractModFromText(
  text: string,
  candidates: Iterable<string>
): Record<string, unknown> | null {
  for (const candidate of candidates) {
    const targetUpper = candidate.toUpperCase();
    const searchStr = `"id":"${candidate}"`;
    let idPos = text.indexOf(searchStr);

    while (idPos !== -1) {
      const startPos = text.lastIndexOf('{', idPos);
      const endPos = startPos === -1 ? -1 : findMatchingBrace(text, startPos);
      if (endPos !== -1) {
        try {
          const obj = JSON.parse(text.slice(startPos, endPos + 1)) as Record<string, unknown>;
          if (isFullModRecord(obj, targetUpper)) return obj;
        } catch {
          /* try next occurrence */
        }
      }
      idPos = text.indexOf(searchStr, idPos + searchStr.length);
    }
  }
  return null;
}

/** Parse one mod object from preloaded shard text (testable without KV). */
export function extractModFromChunks(
  chunksText: (string | null)[],
  modId: string
): Record<string, unknown> | null {
  for (const chunkText of chunksText) {
    const mod = chunkText ? extractModFromText(chunkText, modIdCandidates(modId)) : null;
    if (mod) return mod;
  }
  return null;
}
