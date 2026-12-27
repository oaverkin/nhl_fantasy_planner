// Player rows outside my roster: free agents, waivers, planned players (backend/players.py).
import { INJURY } from './opponents.js';
import { WAIVER_STATUS } from './settings.js';
import { pyRound, teamName } from './util.js';

const SKATER_SLOTS = [0, 1, 2, 4];
const GOALIE_SLOTS = [5];

export class PlayerLists {
  static SKATERS_LIMIT = 300;
  static GOALIES_LIMIT = 50;
  static WAIVERS_LIMIT = 50;
  static SEARCH_LIMIT = 25;

  /** cache.teamNames: league team names by id, kept for the life of the Worker instance. */
  constructor(settings, client, packer, cache = {}) {
    this.s = settings;
    this.client = client;
    this.packer = packer;
    this.cache = cache;
  }

  skaters(stats) { return this.freeAgents(SKATER_SLOTS, PlayerLists.SKATERS_LIMIT, stats); }

  goalies(stats) { return this.freeAgents(GOALIE_SLOTS, PlayerLists.GOALIES_LIMIT, stats); }

  /** The top `limit` by percent owned plus every player on waivers. */
  async freeAgents(slots, limit, stats) {
    const [top, waivers] = await Promise.all([
      this.client.freeAgents(slots, limit),
      this.client.freeAgents(slots, PlayerLists.WAIVERS_LIMIT, [WAIVER_STATUS]),
    ]);
    const entries = top.players || [];
    const seen = new Set(entries.map((e) => e.id));
    for (const e of waivers.players || []) {
      if (!seen.has(e.id)) {
        seen.add(e.id);
        entries.push(e);
      }
    }
    return entries.map((e) => this.row(e, stats));
  }

  /** [name, position, NHL team, % owned, injury, waivers 1/0, id]; season stats go into stats. */
  row(entry, stats) {
    const q = entry.player;
    this.packer.put(stats, q);
    const own = pyRound(((q.ownership || {}).percentOwned || 0) * 10) / 10;
    return [q.fullName, q.defaultPositionId, q.proTeamId, own, INJURY[q.injuryStatus] || '',
      entry.status === WAIVER_STATUS ? 1 : 0, entry.id || q.id];
  }

  /** Planned players missing from the free-agent lists: [still free rows, {id: team name of the taker}]. */
  async planned(wantIds, listed, stats) {
    const ids = wantIds.filter((i) => !listed.has(i));
    if (!ids.length) return [[], {}];
    const free = [];
    const taken = {};
    for (const e of (await this.client.playersByIds(ids)).players || []) {
      if (e.status === 'FREEAGENT' || e.status === WAIVER_STATUS) {
        free.push(this.row(e, stats));
      } else if (e.onTeamId && e.onTeamId !== this.s.teamId) {
        taken[String(e.id)] = await this.teamLabel(e.onTeamId);
        this.packer.put(stats, e.player || {});
      }
    }
    return [free, taken];
  }

  /** Name search among all league players except mine: rows like sk/g plus the owner team's name
   *  ('' for a free agent). Runs only when the page asks. */
  async search(name) {
    const rows = [];
    const stats = {};
    for (const e of (await this.client.searchPlayers(name, PlayerLists.SEARCH_LIMIT)).players || []) {
      const owner = e.onTeamId || 0;
      if (e.status === 'ONTEAM' && owner === this.s.teamId) continue;
      if (!['FREEAGENT', WAIVER_STATUS, 'ONTEAM'].includes(e.status) || !('fullName' in (e.player || {}))) continue;
      rows.push([...this.row(e, stats), e.status === 'ONTEAM' ? await this.teamLabel(owner) : '']);
    }
    return { p: rows, st: stats };
  }

  async teamLabel(teamId) {
    return (await this.leagueTeams()).get(teamId) || `команда ${teamId}`;
  }

  /** Map {id: league team name}; the team list is asked once per Worker instance. */
  async leagueTeams() {
    if (!this.cache.teamNames) {
      this.cache.teamNames = new Map((await this.client.teams()).map((t) => [t.id, teamName(t)]));
    }
    return this.cache.teamNames;
  }
}
