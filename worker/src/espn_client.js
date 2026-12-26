// ESPN client (backend/espn_client.py): GET requests only, it never changes anything on the site.
import { ESPN_API, ESPN_NEWS_API } from './settings.js';

/** An ESPN request error with a message the user can understand. */
export class EspnError extends Error {}

export class EspnClient {
  constructor(settings, fetchFn = (...a) => fetch(...a)) {
    this.s = settings;
    this.fetch = fetchFn;
    this.base = ESPN_API + settings.season;
    this.league = `${this.base}/segments/0/leagues/${settings.leagueId}`;
    this.requests = 0;    // subrequests made: the Workers plan limits them per request
  }

  /** keys: false for a public address that is not about the league. */
  async get(url, filt, keys = true) {
    const headers = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' };
    // a league open for viewing needs no keys; they are a fallback set as Worker secrets
    if (keys && this.s.espnS2 && this.s.swid) headers.Cookie = `espn_s2=${this.s.espnS2}; SWID=${this.s.swid}`;
    // a header takes ASCII only: other letters of a searched name go as \uXXXX, as Python's json.dumps writes them
    if (filt !== undefined) {
      headers['x-fantasy-filter'] = JSON.stringify(filt)
        .replace(/[^\x00-\x7e]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    }
    this.requests++;
    let r;
    try {
      r = await this.fetch(url, { headers });
    } catch (e) {
      // Cloudflare's own limit, not ESPN: say so, the fix is in the Workers plan, not in the network
      if (/too many subrequests/i.test(e.message)) {
        throw new EspnError('Превышен лимит запросов Cloudflare на одно обновление. Нужен план Workers Paid.');
      }
      throw new EspnError(`Нет связи с ESPN: ${e.message}`);
    }
    if (r.status === 401 || r.status === 403) {
      throw new EspnError(`ESPN отклонил запрос (${r.status}). Лига закрыта для просмотра, `
        + 'или ключи espn_s2 и SWID в настройках Worker устарели.');
    }
    if (!r.ok) throw new EspnError(`ESPN ответил ошибкой ${r.status}.`);
    try {
      return await r.json();
    } catch (e) {
      throw new EspnError('ESPN прислал ответ, который не удалось прочитать.');
    }
  }

  /** My roster for a scoring period (see the Python docstring on why the period is given). */
  teamRoster(scoringPeriod) {
    const url = `${this.league}?forTeamId=${this.s.teamId}&view=mRoster&view=mTeam&view=mStatus`;
    return this.get(url + (scoringPeriod ? `&scoringPeriodId=${scoringPeriod}` : ''));
  }

  /** League name (settings.name) and its teams, for the team picker. */
  leagueTeams() {
    return this.get(`${this.league}?view=mTeam&view=mSettings`);
  }

  async teams() {
    return ((await this.get(`${this.league}?view=mTeam`)) || {}).teams || [];
  }

  /** Player filter part: only season-total actual stats (halves the answer). */
  seasonStatsOnly() {
    return {
      filterStatsForExternalIds: { value: [this.s.season] },
      filterStatsForSourceIds: { value: [0] },
      filterStatsForSplitTypeIds: { value: [0] },
    };
  }

  freeAgents(slotIds, limit, statuses = ['FREEAGENT', 'WAIVERS']) {
    const f = { players: { ...this.seasonStatsOnly(), filterStatus: { value: [...statuses] },
      filterSlotIds: { value: slotIds },
      sortPercOwned: { sortPriority: 1, sortAsc: false },
      limit, offset: 0 } };
    return this.get(`${this.league}?view=kona_player_info`, f);
  }

  proSchedule() {
    return this.get(`${this.base}?view=proTeamSchedules_wl`);
  }

  leagueSettings() {
    return this.get(`${this.league}?view=mSettings`);
  }

  boxScore(scoringPeriod) {
    return this.get(`${this.league}?view=mBoxscore&scoringPeriodId=${scoringPeriod}`);
  }

  transactions(scoringPeriod) {
    return this.get(`${this.league}?view=mTransactions2&scoringPeriodId=${scoringPeriod}`);
  }

  /** League matchups in the given periods: opponents and the category score from one answer. */
  matchups(periods) {
    const f = { schedule: { filterMatchupPeriodIds: { value: [...periods] } } };
    return this.get(`${this.league}?view=mMatchupScore&view=mScoreboard&view=mTeam`, f);
  }

  teamLineup(teamId) {
    return this.get(`${this.league}?view=mRoster&view=mTeam&forTeamId=${teamId}`);
  }

  /** Players of any status whose first or last name starts with name. */
  searchPlayers(name, limit) {
    const f = { players: { ...this.seasonStatsOnly(), filterName: { value: name },
      sortPercOwned: { sortPriority: 1, sortAsc: false },
      limit, offset: 0 } };
    return this.get(`${this.league}?view=kona_player_info`, f);
  }

  /** A player (or several: an array of ids) as in ESPN's player card pop-up: season and last 7 days totals, single games, ownership. */
  playerCard(playerId, scoringPeriod) {
    const s = this.s.season;
    const f = { players: { filterIds: { value: [playerId].flat() },
      filterStatsForTopScoringPeriodIds: { value: EspnClient.CARD_GAMES, additionalValue: [`00${s}`, `01${s}`] } } };
    const url = `${this.league}?view=kona_playercard`;
    return this.get(url + (scoringPeriod ? `&scoringPeriodId=${scoringPeriod}` : ''), f);
  }

  /** News about a player since before the season, the newest first: {feed: [{headline, published, ...}]}. */
  playerNews(playerId) {
    return this.get(`${ESPN_NEWS_API}?playerId=${playerId}&days=300&limit=100`, undefined, false);
  }

  static CARD_GAMES = 82;   // single games in the player card answer: a whole season, as the ESPN site asks

  playersByIds(ids) {
    const f = { players: { ...this.seasonStatsOnly(), filterIds: { value: [...ids] } } };
    return this.get(`${this.league}?view=kona_player_info`, f);
  }
}
