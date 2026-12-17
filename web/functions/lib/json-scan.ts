/**
 * Surgical JSON extraction from collector-written shard text.
 *
 * Why not JSON.parse the whole shard: a shard is ~5 MB of one JSON array;
 * parsing it per request to find a single object would blow the CPU/RAM
 * budget. Callers instead locate `"id":"<id>"` with the native `indexOf`,
 * step back to the object's opening brace, and scan forward from there —
 * so this loop is bounded by one object, not the whole shard.
 *
 * This function previously existed as four identical copies (web/worker.ts,
 * server-lookup.ts, mod-lookup.ts, share-meta.ts). It is intentionally kept
 * byte-for-byte behaviour-identical: any future algorithm change must pass
 * the equivalence property tests in test/utils.test.ts against a frozen
 * reference implementation.
 */
export function findMatchingBrace(text: string, openPos: number): number {
  let depth = 0;
  let inStr = false;
  for (let i = openPos; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && inStr) {
      i++;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === '{') depth++;
    if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
