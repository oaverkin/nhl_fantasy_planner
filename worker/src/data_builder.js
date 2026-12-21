// The page's data for /api/data (backend/data_builder.py): my team, free agents, the NHL schedule,
// week history, opponents and the score. Independent ESPN requests run in parallel.
// Caches live in the Worker instance's memory: Cloudflare keeps an instance for a while, so they help,
// but any request may land on a fresh instance with empty caches.
import { EspnClient, EspnError } from './espn_client.js';
import { GameResults, Scoreboard } from './game_results.js';
import { MatchupScore } from './matchup_score.js';
import { MyTeam, acquisitionRule } from './my_team.js';
import { Opponents } from './opponents.js';
import { PlayerCard } from './player_card.js';
import { PlayerLists } from './players.js';
import { ScoringPeriods } from './scoring_periods.js';
import { FORECAST_DAYS } from './settings.js';
import { StatsPacker } from './stats_packer.js';
import { WeekHistory } from './week_history.js';
import { addDays, etDate, weekday } from './dates.js';

export class PlannerDataBuilder {
  static REUSE_MS = 300000;      // an auto-refresh gets the last result if it is this fresh
  static MAX_HISTORY_DAYS = 21;  // how far before the current Monday history may be asked
  static CARD_MS = 300000;       // a player's card is asked again after this long: stats change during games

  /** past: cache of finished days' box scores and transactions; they are the same for every team of a league,
   *  so the Worker passes one Map per league. */
  constructor(settings, client = new EspnClient(settings), gameResults = new GameResults(new Scoreboard()),
    past = new Map()) {
    this.s = settings;
    this.client = client;
    this.packer = new StatsPacker(settings.season);
    this.gameResults = gameResults;
    this.cache = {};               // team names
    this.players = new PlayerLists(settings, client, this.packer, this.cache);
    this.past = past;              // box scores and transactions of finished days
    this.oppRosters = new Map();   // opponents' rosters
    this.acqRule = null;           // acquisition limit rule: not re-read on auto-refresh
    this.last = null;              // {t, key, data} of the last build
    this.queue = Promise.resolve();   // one build at a time, like the Python lock
    this.schedule = null;          // NHL schedule of the last build: the player card takes dates from it
    this.card = new PlayerCard(settings, client, this.packer, (id) => this.players.teamLabel(id));
    this.cards = new Map();        // {player id: {t, card}}
  }

  /** A player's card for /api/player, kept CARD_MS; does not wait for a running build. */
  async playerCard(playerId, now = Date.now()) {
    for (const [k, v] of this.cards) if (now - v.t >= PlannerDataBuilder.CARD_MS) this.cards.delete(k);
    if (this.cards.has(playerId)) return this.cards.get(playerId).card;
    const schedule = this.schedule || await this.client.proSchedule();
    this.schedule = schedule;
    const card = await this.card.build(playerId, schedule, new ScoringPeriods(schedule), etDate(now));
    this.cards.set(playerId, { t: now, card });
    return card;
  }

  /** Name search for /api/search; see PlayerLists.search. */
  search(name) {
    return this.players.search(name);
  }

  /** Data for the page; with auto a result of the same request built less than REUSE_MS ago is reused. */
  build({ wantIds = [], histStart = null, auto = false, now = Date.now() } = {}) {
    const key = JSON.stringify([[...wantIds].sort((a, b) => a - b), histStart]);
    const run = this.queue.then(async () => {
      if (auto && this.last && this.last.key === key && now - this.last.t < PlannerDataBuilder.REUSE_MS) {
        return this.last.data;
      }
      const data = await this.doBuild(wantIds, histStart, auto, now);
      this.last = { t: now, key, data };
      return data;
    });
    this.queue = run.catch(() => {});
    return run;
  }

  async doBuild(wantIds, histStart, auto, now) {
    const c = this.client;
    const today = etDate(now);
    const start = addDays(today, -weekday(today));     // the week starts on Monday, ET
    const end = addDays(start, FORECAST_DAYS - 1);
    const hs = histStart && addDays(start, -PlannerDataBuilder.MAX_HISTORY_DAYS) <= histStart && histStart <= start
      ? histStart : start;
    const stats = {};
    const schedule = await c.proSchedule();
    this.schedule = schedule;
    const periods = new ScoringPeriods(schedule);
    const sp = periods.periodOf(today);

    // parts that need only the schedule start at once
    const gmP = safely(() => this.gameResults.build(schedule, hs, end, today), {}, 'NHL game results');
    const ruleP = !auto || this.acqRule === null
      ? safely(() => acquisitionRule(c), null, 'league settings') : Promise.resolve(null);
    const [rosterResp, nextResp, sk, g] = await Promise.all([
      c.teamRoster(sp),
      // roster for tomorrow's game day: moves ESPN applies only from then
      safely(() => {
        if (sp === null) throw new Error('no scoring period');
        return c.teamRoster(sp + 1);
      }, null, "tomorrow's roster"),
      this.players.skaters(stats),
      this.players.goalies(stats),
    ]);
    const me = new MyTeam(this.s, rosterResp, this.packer);
    const latest = (rosterResp.status || {}).latestScoringPeriod;
    const history = new WeekHistory(this.s, c, this.packer, periods, this.pastCache(periods, hs, latest));
    const acq = me.acquisitions();
    const roster = me.roster(stats, nextResp, addDays(today, 1));
    const cur = acq.cur;

    const matchupsP = cur ? safely(() => c.matchups(Opponents.periods(cur)), {}, 'league matchups') : Promise.resolve({});
    const listed = new Set([...sk, ...g].map((row) => row[6]));
    const [dr, ds, od, gm, rule, matchups, planned] = await Promise.all([
      safely(() => history.drops(latest, hs, today, me.playerIds(), stats), [], 'dropped players'),
      safely(() => history.dayStats(latest, hs, today), {}, 'stats by day'),
      safely(() => history.opponentToday(latest, hs, today), {}, "opponent's stats today"),
      gmP,
      ruleP,
      matchupsP,
      safely(() => this.players.planned(wantIds, listed, stats), [[], {}], 'planned players'),
    ]);
    this.acqRule = rule || this.acqRule;
    Object.assign(acq, this.acqRule || {});
    const op = await safely(() => new Opponents(this.s, c, this.oppRosters, this.packer).build(
      cur, (ids) => history.lineups(latest, hs, today, ids), matchups, !auto, stats), {}, 'opponents');
    const sc = await safely(() => new MatchupScore(this.s).build(cur, matchups), {}, 'matchup score');

    // the same keys and order as the Python server
    return {
      start, hs, ts: new Date(now).toISOString(), tid: this.s.teamId, tn: me.name, acq, roster, sk, g,
      teams: periods.gameDays(hs, end), st: stats, dr, ds, od, gm, op, sc, pa: planned[0], pt: planned[1],
    };
  }

  /** Cache of finished days; days before hs are dropped from it. None without latestScoringPeriod. */
  pastCache(periods, hs, latest) {
    const first = periods.periodOf(hs);
    if (first !== null) {
      for (const k of [...this.past.keys()]) if (+k.split(':')[1] < first) this.past.delete(k);
    }
    return latest ? this.past : null;
  }
}

/** Optional part of the data: on failure the page gets the default, and the log gets one warning line. */
export async function safely(fn, dflt, what) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof EspnError) console.warn(`ESPN: ${what} not loaded: ${e.message}`);
    else console.warn(`${what} not loaded: ${e.name}: ${e.message}`);
    return dflt;
  }
}
