import { test } from 'node:test';
import assert from 'node:assert';
import {
  buildScenarioRanking,
  classifyScenarioGroup,
  modNamesScenario,
  resolveScenarioMod,
  scenarioKey,
  UNKNOWN_SCENARIO,
} from '../web/functions/lib/scenario-ranking.ts';
import { matchOfficialScenario } from '../web/functions/lib/official-scenarios.ts';

test('scenarioKey — trims and falls back to unknown', () => {
  assert.strictEqual(scenarioKey('  Conflict  '), 'Conflict');
  assert.strictEqual(scenarioKey(null), UNKNOWN_SCENARIO);
  assert.strictEqual(scenarioKey('   '), UNKNOWN_SCENARIO);
});

test('buildScenarioRanking — ranks by total players and picks top server by SQE', () => {
  const ranking = buildScenarioRanking([
    { id: '1', name: 'Alpha', players: 40, maxPlayers: 64, scenarioName: 'Conflict', sqeRank: 5, mods: [] },
    { id: '2', name: 'Beta', players: 20, maxPlayers: 64, scenarioName: 'Conflict', sqeRank: 2, mods: [] },
    { id: '3', name: 'Gamma', players: 30, maxPlayers: 32, scenarioName: 'Escalation', sqeRank: 1, mods: [] },
  ]);

  assert.strictEqual(ranking.length, 2);
  assert.strictEqual(ranking[0].name, 'Conflict');
  assert.strictEqual(ranking[0].rank, 1);
  assert.strictEqual(ranking[0].totalPlayers, 60);
  assert.strictEqual(ranking[0].serverCount, 2);
  assert.strictEqual(ranking[0].topServer?.id, '2');
  assert.strictEqual(ranking[1].name, 'Escalation');
  assert.strictEqual(ranking[1].rank, 2);
});

test('matchOfficialScenario — #AR- Everon Conflict', () => {
  const match = matchOfficialScenario('#AR-Campaign_ScenarioName_Everon');
  assert.ok(match);
  assert.strictEqual(match?.slug, 'conflict-everon');
});

test('resolveScenarioMod — workshop scenario mod on all group servers', () => {
  const modId = '61557578724DBE60';
  const servers = [
    {
      id: '1',
      name: 'A',
      players: 10,
      maxPlayers: 64,
      scenarioName: 'WCS_Serhiivka',
      mods: [
        { id: modId, name: 'WCS_Serhiivka' },
        { id: 'AAA', name: 'RHS' },
      ],
    },
    {
      id: '2',
      name: 'B',
      players: 20,
      maxPlayers: 64,
      scenarioName: 'WCS_Serhiivka',
      mods: [
        { id: modId, name: 'WCS_Serhiivka' },
        { id: 'BBB', name: 'ACE' },
      ],
    },
    {
      id: '3',
      name: 'C',
      players: 5,
      maxPlayers: 64,
      scenarioName: 'Other',
      mods: [{ id: modId, name: 'WCS_Serhiivka' }],
    },
  ];

  const global = new Map<string, number>([
    [modId, 3],
    ['AAA', 1],
    ['BBB', 1],
  ]);

  const resolved = resolveScenarioMod(servers.slice(0, 2), global);
  assert.ok(resolved);
  assert.strictEqual(resolved?.modId, modId);
  assert.strictEqual(resolved?.confidence, 1);
});

test('classifyScenarioGroup — official before workshop', () => {
  const result = classifyScenarioGroup(
    '#AR-Campaign_ScenarioName_Everon',
    [{ id: '1', name: 'S', players: 1, maxPlayers: 32, scenarioName: '#AR-Campaign_ScenarioName_Everon', mods: [{ id: 'X', name: 'RHS' }] }],
    new Map([['X', 100]]),
  );
  assert.strictEqual(result.kind, 'official');
  assert.strictEqual(result.officialSlug, 'conflict-everon');
});

test('buildScenarioRanking — enriches workshop and official kinds', () => {
  const ranking = buildScenarioRanking([
    {
      id: '1',
      name: 'S1',
      players: 50,
      maxPlayers: 64,
      scenarioName: 'WCS_Serhiivka',
      mods: [{ id: '61557578724DBE60', name: 'WCS_Serhiivka' }],
    },
    {
      id: '2',
      name: 'S2',
      players: 30,
      maxPlayers: 64,
      scenarioName: '#AR-Campaign_ScenarioName_Everon',
      mods: [],
    },
  ]);

  const workshop = ranking.find((r) => r.name === 'WCS_Serhiivka');
  const official = ranking.find((r) => r.name === '#AR-Campaign_ScenarioName_Everon');

  assert.strictEqual(workshop?.kind, 'workshop');
  assert.strictEqual(workshop?.modId, '61557578724DBE60');
  assert.strictEqual(official?.kind, 'official');
  assert.strictEqual(official?.officialSlug, 'conflict-everon');
});

test('modNamesScenario — accepts the scenario mod, rejects helper mods and shared clan tags', () => {
  for (const [mod, scenario] of [
    ['WCS_Serhiivka', '[WCS] Serhiivka - North/South #1'],
    ['WCS_Everon', '[WCS] New Everon - North/South #1'],
    ['SH-Orlivka-AAS', 'Orlivka-AAS'],
    ['CIE_DonAir', 'DonAirConflict'],
    ['NEXTGEN FRANCE - VOTE MAP', 'NEXTGEN FRANCE - VOTE MAP'],
    ['Командующий', 'Командующий - Колгуев'],
  ]) assert.ok(modNamesScenario(mod, scenario), `${mod} / ${scenario}`);
  for (const [mod, scenario] of [
    ['SH-TempFixes', 'Novobakhmutivka-RAAS-NW-SE'],
    ['WTP Server Tools', 'WTP Everon Conflict V+ N/S'],
    ['WIU_Tablet', 'WIU | Krynki'],
    ['SAS_CORE_LICENSING', 'SAS Serhiivka N - S'],
    ['HardcoreRankAccess', 'Mala Tokmachka'],
    ['TWS Arsenal no drones', 'TWS Krynky Deepstate'],
    ['NarcosVehicles2', 'Narcos Life Alpha'],
  ]) assert.ok(!modNamesScenario(mod, scenario), `${mod} / ${scenario}`);
});

test('buildScenarioRanking — keeps the server\'s own scenario name', () => {
  const server = (scenarioName: string, mod: string) => ({
    id: scenarioName, name: 'S', players: 5, maxPlayers: 64, scenarioName, mods: [{ id: mod, name: mod }],
  });
  const [helper, own] = [
    server('Novobakhmutivka-RAAS', 'SH-TempFixes'),
    server('[WCS] Serhiivka #1', 'WCS_Serhiivka'),
  ].map((s) => buildScenarioRanking([s])[0]!);
  assert.deepEqual([helper.kind, helper.modId, helper.displayName], ['unknown', undefined, undefined]);
  assert.deepEqual([own.kind, own.modId, own.displayName], ['workshop', 'WCS_Serhiivka', undefined]);
});

test('buildScenarioRanking — Arma 3 ignores Reforger missions and map mods', () => {
  const [entry] = buildScenarioRanking([{
    id: '1', name: 'S', players: 5, maxPlayers: 64, scenarioName: 'lythium · JCIC Training',
    mods: [{ id: 'L', name: 'LYTHIUM' }],
  }], 'arma3');
  assert.equal(entry!.kind, 'unknown');
});
