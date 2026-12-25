// A player's card, like the pop-up on the ESPN site (backend/player_card.py):
// who he is, season and last 7 days totals, game log.
import { EspnError } from './espn_client.js';
import { INJURY } from './opponents.js';
import { GOALIE_POSITION_ID, SINGLE_PERIOD_SPLIT, WAIVER_STATUS } from './settings.js';
import { addDays, etDate } from './dates.js';
import { pyRound } from './util.js';

/** Python's truth test for an ESPN stats dict: missing or empty is false. */
const has = (s) => !!s && Object.keys(s).length > 0;

export class PlayerCard {
  static LOG_ROWS = 15;   // game log rows: the ESPN pop-up shows 5 and 15 after "Show more"

  /** teamLabel: async league team name by id. */
  constructor(settings, client, packer, teamLabel) {
    this.s = settings;
    this.client = client;
    this.packer = packer;
    this.teamLabel = teamLabel;
  }

  /** {id, name, num, pos, team, inj, injury, own, ownCh, rank, st, owner, season, l7, log}; see the Python docstring. */
  async build(playerId, schedule, periods, today) {
    const answer = await this.client.playerCard(playerId, periods.periodOf(today));
    const entry = (answer.players || []).find((e) => (e.id || (e.player || {}).id) === playerId);
    const p = (entry || {}).player;
    if (!p || !('fullName' in p)) throw new EspnError(`ESPN не нашёл игрока ${playerId}.`);
    const goalie = p.defaultPositionId === GOALIE_POSITION_ID;
    const sets = new Map();
    for (const z of p.stats || []) if (has(z.stats)) sets.set(z.id, z.stats);
    const pack = (s) => (has(s) ? this.packer.packRow(s, goalie) : null);
    const own = p.ownership || {};
    const status = entry.status || '';
    return {
      id: playerId,
      name: p.fullName,
      num: p.jersey || '',
      pos: p.defaultPositionId ?? null,
      team: p.proTeamId ?? null,
      inj: INJURY[p.injuryStatus] || '',
      injury: PlayerCard.injury(p),
      own: pyRound((own.percentOwned || 0) * 10) / 10,
      ownCh: pyRound((own.percentChange || 0) * 10) / 10,
      rank: ((entry.ratings || {})['0'] || {}).positionalRanking ?? null,
      st: status === WAIVER_STATUS ? 'W' : status === 'ONTEAM' ? 'T' : 'F',
      owner: status === 'ONTEAM' && entry.onTeamId ? await this.teamLabel(entry.onTeamId) : '',
      season: pack(sets.get(`00${this.s.season}`)),
      l7: pack(sets.get(`01${this.s.season}`)),
      log: this.gameLog(p, goalie, schedule, today),
    };
  }

  /** {type, back, season} of a player who is not healthy, or null; see the Python docstring. */
  static injury(p) {
    const d = p.injuryDetails || {};
    if (!Object.keys(d).length || !INJURY[p.injuryStatus]) return null;
    const back = d.expectedReturnDate || [];
    const out = {
      type: d.type || '',
      back: back.length === 3 ? back.map((x, i) => String(x).padStart(i ? 2 : 4, '0')).join('-') : '',
      season: !!d.outForSeason,
    };
    return out.type || out.back || out.season ? out : null;
  }

  gameLog(p, goalie, schedule, today) {
    // Maps, not objects: numeric keys must keep the answer's order, as Python dicts do
    const abbr = new Map();
    const games = new Map();     // {game id: [date, home team, away team]}
    for (const t of schedule.settings.proTeams) {
      abbr.set(t.id, t.abbrev ?? '?');
      for (const gl of Object.values(t.proGamesByScoringPeriod || {})) {
        for (const g of gl) games.set(String(g.id), [etDate(g.date), g.homeProTeamId, g.awayProTeamId]);
      }
    }
    // this season's single games the player played: {game id: [his team then, stats]}
    const played = new Map();
    for (const z of p.stats || []) {
      if (z.statSplitTypeId === SINGLE_PERIOD_SPLIT && z.seasonId === this.s.season && !z.statSourceId && has(z.stats)) {
        played.set(String(z.externalId), [z.proTeamId || p.proTeamId, z.stats]);
      }
    }
    const team = p.proTeamId;
    const rows = [];
    for (const [gid, [day, home, away]] of games) {
      let side;
      let stats;
      if (played.has(gid)) {
        side = played.get(gid)[0];     // a traded player's old games are with his old team
        stats = this.packer.packRow(played.get(gid)[1], goalie);
      } else if (team === home || team === away) {
        side = team;
        stats = null;
      } else {
        continue;
      }
      const opp = side === home ? away : home;
      rows.push([day, abbr.has(opp) ? abbr.get(opp) : '?', side === home ? 1 : 0, stats]);
    }
    // one game that is not over yet at most: today's, or tomorrow's when the team has no game today
    const last = rows.some((r) => r[0] === today) ? today : addDays(today, 1);
    // a stable sort, newest first, like Python's sorted(reverse=True)
    const log = rows.filter((r) => r[0] <= last).sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
    return log.slice(0, PlayerCard.LOG_ROWS);
  }
}
