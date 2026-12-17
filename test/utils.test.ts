import { test } from 'node:test';
import assert from 'node:assert';
import { findMatchingBrace } from '../web/functions/lib/json-scan.ts';

/**
 * 1. Frozen oracle: the pre-dedup char-loop implementation (identical copies
 * lived in worker.ts / server-lookup.ts / mod-lookup.ts / share-meta.ts).
 * The production function is imported from json-scan.ts above — this copy
 * exists ONLY as the equivalence reference for property tests, so a future
 * algorithm rewrite (e.g. indexOf-based) must match it exactly.
 */
function referenceFindMatchingBrace(text: string, openPos: number): number {
  let depth = 0;
  let inStr = false;
  for (let i = openPos; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && inStr) { i++; continue; }
    if (ch === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (ch === '{') depth++;
    if (ch === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

/**
 * 2. Trending math model under test (from scripts/collector.ts)
 * Computes the popularity score based on logarithmic activity and square root curves.
 */
function calculateTrendScore(currentRank: number, prevRank: number, currentPlayers: number, prevPlayers: number): number {
  const rankDelta = prevRank - currentRank;
  if (rankDelta === 0) return 0;
  
  const positionWeight = 100 / Math.sqrt(Math.min(currentRank, prevRank));
  const activityMultiplier = Math.log10(Math.max(currentPlayers, prevPlayers) + 1.1);
  return rankDelta * positionWeight * activityMultiplier;
}

/**
 * 3. Server Quality & Efficiency (SQE) scoring logic under test (from scripts/collector.ts)
 * Penalizes mod count bloat and rewards mod uniqueness compared to the network mean rank.
 */
function calculateSQEScore(players: number, modCount: number, avgRank: number, globalAvg: number, scalingFactor: number): number {
  const baseScore = (players * 5) - (modCount * 1);
  let uniquenessBonus = Math.floor((avgRank - globalAvg) / scalingFactor);
  uniquenessBonus = Math.min(100, Math.max(-100, uniquenessBonus));
  return baseScore + uniquenessBonus;
}

// ========================================================
// UNIT TESTS
// ========================================================

test('findMatchingBrace - correctly identifies matching JSON outer object closing brace', () => {
  const jsonStr = '{"id":"abc","name":"Test Mod","details":{"size":123,"version":"1.0"}}';
  const start = 0;
  const end = findMatchingBrace(jsonStr, start);
  assert.strictEqual(end, jsonStr.length - 1);
  assert.strictEqual(jsonStr[end], '}');
});

test('findMatchingBrace - handles quoted curly brackets inside strings gracefully without false positives', () => {
  const jsonStr = '{"id":"abc","name":"Bracket } in string","description":"{ nested string }"}';
  const start = 0;
  const end = findMatchingBrace(jsonStr, start);
  assert.strictEqual(jsonStr.substring(end), '}');
});

test('findMatchingBrace - escaped backslash/quote inside strings do not end the object early', () => {
  // JSON text {"a":"\\"} — value is a single backslash; a scanner that treats
  // the second backslash as escaping the closing quote would run past the end.
  const backslash = '{"a":"\\\\"}';
  assert.strictEqual(findMatchingBrace(backslash, 0), backslash.length - 1);
  // JSON text {"a":"\"}"} — value is quote+brace.
  const quoteBrace = String.raw`{"a":"\"}"}`;
  assert.strictEqual(findMatchingBrace(quoteBrace, 0), quoteBrace.length - 1);
  assert.strictEqual(findMatchingBrace('{"a":1', 0), -1);
});

test('findMatchingBrace - property: matches frozen oracle on generated JSON', () => {
  // Deterministic PRNG so failures reproduce exactly.
  function mulberry32(seed: number) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const rng = mulberry32(20261217);
  const CHARS = ['a', 'b', '{', '}', '"', '\\', '/', ' ', 'é', '{', '}'];
  const randString = () => Array.from({ length: Math.floor(rng() * 8) }, () => CHARS[Math.floor(rng() * CHARS.length)]).join('');
  const randValue = (depth: number): unknown => {
    const pick = rng();
    if (depth > 2 || pick < 0.35) return randString();
    if (pick < 0.5) return Math.floor(rng() * 1000);
    if (pick < 0.6) return rng() < 0.5;
    if (pick < 0.7) return null;
    if (pick < 0.85) return Array.from({ length: Math.floor(rng() * 3) }, () => randValue(depth + 1));
    const obj: Record<string, unknown> = {};
    for (let i = 0; i < Math.floor(rng() * 3); i++) obj[randString() || 'k'] = randValue(depth + 1);
    return obj;
  };

  for (let iter = 0; iter < 400; iter++) {
    const objs = Array.from({ length: 1 + Math.floor(rng() * 4) }, () => ({ id: randString(), v: randValue(0) }));
    const parts = objs.map((o) => JSON.stringify(o));
    const text = `[${parts.join(',')}]`;
    let offset = 1;
    for (let i = 0; i < objs.length; i++) {
      const start = offset;
      const expectedEnd = offset + parts[i].length - 1;
      assert.strictEqual(findMatchingBrace(text, start), expectedEnd, `iter ${iter} obj ${i}`);
      assert.strictEqual(findMatchingBrace(text, start), referenceFindMatchingBrace(text, start), `oracle iter ${iter} obj ${i}`);
      assert.deepStrictEqual(JSON.parse(text.slice(start, expectedEnd + 1)), objs[i]);
      offset += parts[i].length + 1;
    }
    // Truncated text (no closing bracket): both implementations must agree.
    const truncated = text.slice(0, text.length - 1);
    assert.strictEqual(findMatchingBrace(truncated, 1), referenceFindMatchingBrace(truncated, 1), `truncated iter ${iter}`);
  }
});

test('calculateTrendScore - gives higher velocity scores to top rank movements', () => {
  // Scenario A: Climbing 2 ranks in Top 10 (e.g. from 5 to 3)
  const scoreTop = calculateTrendScore(3, 5, 200, 180);
  
  // Scenario B: Climbing 2 ranks in Top 1000 (e.g. from 1002 to 1000)
  const scoreBottom = calculateTrendScore(1000, 1002, 200, 180);
  
  assert.ok(scoreTop > scoreBottom, 'Top-tier rank climb should score significantly higher than low-tier climb.');
});

test('calculateTrendScore - prioritizes highly active mods via log scaling', () => {
  // Scenario A: Mod with 500 active players climbing 10 spots
  const scoreActive = calculateTrendScore(90, 100, 500, 480);
  
  // Scenario B: Mod with 2 active players climbing 10 spots
  const scoreInactive = calculateTrendScore(90, 100, 2, 1);
  
  assert.ok(scoreActive > scoreInactive, 'Active player base should multiply trend scores.');
});

test('calculateSQEScore - correctly calculates standard server rating with positive uniqueness bonus', () => {
  const players = 40;
  const mods = 10;
  const avgRank = 8000;
  const globalAvg = 5000; // globalAvg / 100 = 50 scalingFactor
  const scalingFactor = 50; 
  
  const score = calculateSQEScore(players, mods, avgRank, globalAvg, scalingFactor);
  
  // baseScore = (40 * 5) - (10 * 1) = 200 - 10 = 190
  // uniquenessBonus = floor((8000 - 5000) / 50) = floor(3000 / 50) = 60
  // totalScore = 190 + 60 = 250
  assert.strictEqual(score, 250);
});

test('calculateSQEScore - caps the uniqueness bonus at +100', () => {
  const players = 10;
  const mods = 5;
  const avgRank = 15000;
  const globalAvg = 5000;
  const scalingFactor = 50; 
  
  const score = calculateSQEScore(players, mods, avgRank, globalAvg, scalingFactor);
  
  // baseScore = (10 * 5) - (5 * 1) = 50 - 5 = 45
  // uniquenessBonus = (15000 - 5000) / 50 = 200 -> clamped to 100
  // totalScore = 45 + 100 = 145
  assert.strictEqual(score, 145);
});

test('calculateSQEScore - caps the uniqueness penalty at -100', () => {
  const players = 10;
  const mods = 20;
  const avgRank = 100; // extremely common mods
  const globalAvg = 9000;
  const scalingFactor = 80; 
  
  const score = calculateSQEScore(players, mods, avgRank, globalAvg, scalingFactor);
  
  // baseScore = (10 * 5) - (20 * 1) = 50 - 20 = 30
  // uniquenessBonus = (100 - 9000) / 80 = -8900 / 80 = -111.25 -> floor to -112 -> clamps at -100
  // totalScore = 30 - 100 = -70
  assert.strictEqual(score, -70);
});

/**
 * 4. Co-deployment frequency calculation logic under test (from scripts/collector.ts)
 */
function calculateCoDeployment(
  modId: string,
  serverMods: { serverId: string; modId: string }[],
  servers: { id: string; mods: { id: string; name: string }[] }[]
) {
  const modToServersMap = new Map<string, string[]>();
  for (const sm of serverMods) {
    if (!modToServersMap.has(sm.modId)) {
      modToServersMap.set(sm.modId, []);
    }
    modToServersMap.get(sm.modId)!.push(sm.serverId);
  }

  const serverToModsMap = new Map<string, { id: string; name: string }[]>();
  for (const server of servers) {
    serverToModsMap.set(server.id, server.mods.map((m: any) => ({ id: m.id, name: m.name })));
  }

  const serverIds = modToServersMap.get(modId) || [];
  const freq = new Map<string, { name: string; count: number }>();
  
  for (const serverId of serverIds) {
    const otherMods = serverToModsMap.get(serverId) || [];
    for (const other of otherMods) {
      if (other.id === modId) continue;
      const existing = freq.get(other.id);
      if (existing) {
        existing.count++;
      } else {
        freq.set(other.id, { name: other.name, count: 1 });
      }
    }
  }

  return Array.from(freq.entries())
    .map(([id, data]) => ({ id, name: data.name, count: data.count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
}

test('calculateCoDeployment - correctly aggregates other mods on same servers and excludes self', () => {
  const serverMods = [
    { serverId: 'srv1', modId: 'mod_a' },
    { serverId: 'srv1', modId: 'mod_b' },
    { serverId: 'srv1', modId: 'mod_c' },
    { serverId: 'srv2', modId: 'mod_a' },
    { serverId: 'srv2', modId: 'mod_b' },
  ];

  const servers = [
    { id: 'srv1', mods: [{ id: 'mod_a', name: 'A' }, { id: 'mod_b', name: 'B' }, { id: 'mod_c', name: 'C' }] },
    { id: 'srv2', mods: [{ id: 'mod_a', name: 'A' }, { id: 'mod_b', name: 'B' }] }
  ];

  // For mod_a, B is on 2 servers, C is on 1 server. A should not be included.
  const coDeployed = calculateCoDeployment('mod_a', serverMods, servers);

  assert.strictEqual(coDeployed.length, 2);
  assert.strictEqual(coDeployed[0].id, 'mod_b');
  assert.strictEqual(coDeployed[0].count, 2);
  assert.strictEqual(coDeployed[1].id, 'mod_c');
  assert.strictEqual(coDeployed[1].count, 1);
  assert.ok(!coDeployed.find(x => x.id === 'mod_a'), 'Should exclude self.');
});

test('calculateCoDeployment - slices to top 5 descending', () => {
  const serverMods: { serverId: string; modId: string }[] = [];
  const modsOnSrv: { id: string; name: string }[] = [{ id: 'target', name: 'Target' }];
  for (let i = 1; i <= 8; i++) {
    modsOnSrv.push({ id: `mod_${i}`, name: `Mod ${i}` });
  }

  const servers = [{ id: 'srv1', mods: modsOnSrv }];

  // associate mods on srv1
  modsOnSrv.forEach(m => {
    serverMods.push({ serverId: 'srv1', modId: m.id });
  });

  const coDeployed = calculateCoDeployment('target', serverMods, servers);

  // Should have exactly 5 elements out of 8 potential co-deployed mods
  assert.strictEqual(coDeployed.length, 5);
});

