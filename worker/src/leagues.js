// Names and teams of the leagues users may choose, for the team picker (/api/teams, /api/me).
// One ESPN request per league (mTeam + mSettings), kept in memory for a while.
import { EspnClient } from './espn_client.js';
import { teamName } from './util.js';

export class LeagueDirectory {
  static TTL_MS = 600000;

  /** makeClient(leagueId): an EspnClient for that league (replaced in tests). */
  constructor(makeClient) {
    this.makeClient = makeClient;
    this.cache = new Map();     // {league id: {t, info promise}}
  }

  static forEnv(env, settingsFor) {
    return new LeagueDirectory((id) => new EspnClient(settingsFor(env, id, 1)));
  }

  /** {id, name, teams: [{id, name, abbrev}]} sorted by team name; ESPN errors are thrown (EspnError). */
  info(leagueId, now = Date.now()) {
    const hit = this.cache.get(leagueId);
    if (hit && now - hit.t < LeagueDirectory.TTL_MS) return hit.p;
    const p = this.makeClient(leagueId).leagueTeams().then((j) => ({
      id: leagueId,
      name: ((j || {}).settings || {}).name || `Лига ${leagueId}`,
      teams: ((j || {}).teams || []).map((t) => ({ id: t.id, name: teamName(t) || `Команда ${t.id}`, abbrev: t.abbrev || '' }))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
    }));
    this.cache.set(leagueId, { t: now, p });
    p.catch(() => { if (this.cache.get(leagueId)?.p === p) this.cache.delete(leagueId); });
    return p;
  }
}
