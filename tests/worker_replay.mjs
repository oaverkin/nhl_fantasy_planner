// Replays ESPN answers recorded by tests/test_worker_parity.py through the Worker's data builder
// and prints its results as JSON. Usage: node tests/worker_replay.mjs fixture.json
// A run is a build ({want, from, auto}), today's score ({live}), my ESPN lineups ({lineups}), the league's transactions ({tx}), a name search ({search}) or a player card ({card}).
import { readFileSync } from 'node:fs';
import { PlannerDataBuilder } from '../worker/src/data_builder.js';
import { GameResults } from '../worker/src/game_results.js';

const fixture = JSON.parse(readFileSync(process.argv[2], 'utf-8'));
const missing = [];

function replay(answers, name, args) {
  const key = name + JSON.stringify(args);
  if (!(key in answers)) {
    missing.push(key);
    throw new Error('not recorded: ' + key);
  }
  return structuredClone(answers[key]);
}

/** A client with the Worker's method names that answers from the recording (Python method names as keys). */
function replayClient(answers) {
  const r = (name, args) => Promise.resolve().then(() => replay(answers, name, args));
  return {
    requests: 0,
    teamRoster: (sp) => r('team_roster', [sp ?? null]),
    freeAgents: (slots, limit, statuses = ['FREEAGENT', 'WAIVERS']) => r('free_agents', [slots, limit, statuses]),
    proSchedule: () => r('pro_schedule', []),
    leagueSettings: () => r('league_settings', []),
    boxScore: (sp) => r('box_score', [sp]),
    transactions: (sp) => r('transactions', [sp]),
    matchups: (periods) => r('matchups', [periods]),
    teamLineup: (tid) => r('team_lineup', [tid]),
    playersByIds: (ids) => r('players_by_ids', [ids]),
    teams: () => r('teams', []),
    searchPlayers: (name, limit) => r('search_players', [name, limit]),
    playerCard: (id, sp) => r('player_card', [id, sp ?? null]),
  };
}

const out = [];
for (const sc of fixture.scenarios) {
  const settings = { leagueId: 1069086703, teamId: 8, season: 2027, espnS2: '', swid: '' };
  const board = { get: async (day) => replay(sc.answers, 'board', [day]) };
  const builder = new PlannerDataBuilder(settings, replayClient(sc.answers), new GameResults(board));
  let data = null;
  for (const run of sc.runs) {
    if ('search' in run) data = await builder.search(run.search);
    else if ('tx' in run) data = await builder.transactions(...run.tx, fixture.now);
    else if ('live' in run) data = await builder.live(fixture.now);
    else if ('lineups' in run) data = await builder.lineups(...run.lineups, false, fixture.now);
    else if ('card' in run) data = await builder.playerCard(run.card, fixture.now);
    else data = await builder.build({ wantIds: run.want, histStart: run.from, auto: run.auto, now: fixture.now });
  }
  const { ts, ...rest } = data;
  out.push(rest);
}
process.stdout.write(JSON.stringify({ results: out, missing }));
