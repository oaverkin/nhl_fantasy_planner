// League data: schedule, roster, free agents, stats, acquisitions made.
class LeagueData {
  constructor() {
    this.schedule = new Schedule({});
    this.roster = [];
    this.skaters = [];
    this.goalies = [];
    this.planned = [];      // planned to be added but missing from the waiver lists (still free)
    this.taken = {};        // { player id: team name }: planned players taken by other teams
    this.stats = {};
    this.searches = {};     // { search text: [players] }: found on request, including other teams' players (ot)
    this.searchStats = {};  // stats of the found players: survives a data refresh
    this.acq = { cur: null, used: {} };
    this.drops = [];        // dropped this week: { name, pos, team, date }
    this.dayStats = {};     // { date: { name: [day stats..., slot] } }
    this.opp = { m: {}, t: {}, p: {} };   // opponents: { m: {matchup: id}, t: {id: {n, r}}, p: {date: {id: lineup}} }
    this.score = { m: {}, rec: {} };   // matchup scores: { m: {matchup: {t, w, v, r}}, rec: {id: [name, W, L, T, seed]} }
    this.games = {};        // { team: { date: [opponent, home, game id, state, own goals, opponent's, OT/SO] } }
    this.dataEnd = DEFAULT_DATA_END;
    this.histStart = null;  // the date schedule and history start from (usually the start of the previous matchup)
    this.timestamp = null;
    this.teamName = 'Ваша команда';   // replaced by the ESPN name after a sync
    this.teamId = null;
  }

  /** The built-in snapshot (data/snapshot.js) until the first sync. */
  static fromSnapshot() {
    const d = new LeagueData();
    d.schedule = new Schedule(SNAPSHOT_TEAMS);
    d.roster = SnapshotParser.roster(SNAPSHOT_ROSTER);
    d.skaters = SnapshotParser.freeAgents(SNAPSHOT_SKATERS);
    d.goalies = SnapshotParser.freeAgents(SNAPSHOT_GOALIES);
    d.stats = SnapshotParser.stats(SNAPSHOT_STATS);
    d.acq = SNAPSHOT_ACQ;
    d.drops = SnapshotParser.drops(SNAPSHOT_DROPS);
    return d;
  }

  /** Whether the received data has all the needed fields. */
  static isValid(d) {
    return !!(d && d.roster && d.sk && d.g && d.teams && d.start);
  }

  /** Applies ESPN data in the server answer format (/api/data). */
  apply(d) {
    this.schedule = new Schedule(d.teams);
    this.stats = { ...this.searchStats, ...(d.st || {}) };
    // out is the date the player leaves the roster from (the drop is made on ESPN but applied from tomorrow)
    this.roster = d.roster.map(a => ({ name: a[0], pos: +a[1], team: +a[2], ir: !!a[3], acq: a[4] || '', out: a[5] || '' }));
    const agent = LeagueData.agent;
    this.skaters = d.sk.map(agent);
    this.goalies = d.g.map(agent);
    this.planned = (d.pa || []).map(agent);
    this.taken = d.pt || {};
    this.dataEnd = DateUtil.addDays(d.start, FORECAST_DAYS - 1);
    this.histStart = d.hs || d.start;
    if (d.acq && d.acq.cur != null) {
      this.acq = { cur: d.acq.cur, used: d.acq.used || {} };
      if (typeof d.acq.rate === 'number') this.acq = { ...this.acq, rate: d.acq.rate, pp: d.acq.pp };
    }
    this.drops = (d.dr || []).map(a => ({ name: a[0], pos: +a[1], team: +a[2], date: a[3] }));
    this.dayStats = d.ds || {};
    this.games = d.gm || {};
    this.opp = { m: {}, t: {}, p: {}, ...(d.op || {}) };
    this.score = { m: {}, rec: {}, ...(d.sc || {}) };
    this.timestamp = d.ts || null;
    if (d.tn) this.teamName = d.tn;
    if (d.tid) this.teamId = d.tid;
  }

  /** A free agent row from the server; the eighth element (for search results) is the owner team. */
  static agent(a) {
    const p = { name: a[0], pos: +a[1], team: +a[2], own: +a[3], inj: a[4], wv: !!a[5], id: a[6] || undefined };
    if (a[7]) p.ot = a[7];
    return p;
  }

  /** Stores the /api/search answer for a search text (lower case). */
  addSearch(query, d) {
    this.searches[query] = (d.p || []).map(LeagueData.agent);
    Object.assign(this.searchStats, d.st || {});
    Object.assign(this.stats, d.st || {});
  }

  /** Players found for a text: the exact answer, or until it arrives, a filter of the last shorter one. */
  searchResults(query) {
    if (this.searches[query]) return this.searches[query];
    const prev = Object.keys(this.searches).filter(k => query.startsWith(k)).sort((x, y) => y.length - x.length)[0];
    return prev ? this.searches[prev].filter(p => p.name.toLowerCase().includes(query)) : [];
  }

  /** A player to add to the plan: a free agent or a search result (including another team's player). */
  findPlayer(name) {
    return this.findAvailable(name) || Object.values(this.searches).flat().find(x => x.name === name);
  }

  /** Players dropped during the week who are no longer on the roster: "ghosts" to count the days they played. */
  dropsFor(weekStart, weekEnd) {
    const onRoster = new Set(this.roster.map(r => r.name));
    return this.drops
      .filter(x => x.date >= weekStart && x.date <= weekEnd && !onRoster.has(x.name))
      .map(x => ({ name: x.name, pos: x.pos, team: x.team, ir: false, ir0: false, added: false, dropped: true, dropFrom: x.date, locked: true }));
  }

  /** A team's game on a day: [opponent, home, game id, state, own goals, opponent's, OT/SO] or undefined. */
  gameOf(team, iso) { return (this.games[team] || {})[iso]; }

  /** A free agent by name (skater or goalie), including planned ones outside the lists. */
  findAvailable(name) {
    return [...this.skaters, ...this.goalies, ...this.planned].find(x => x.name === name);
  }

  /** Whether there is a schedule for this date (fallbackStart is the start if the server did not send one). */
  hasSchedule(iso, fallbackStart = '') {
    return iso <= this.dataEnd && iso >= (this.histStart || fallbackStart);
  }

  /** A day without games for every team inside the period that has a schedule (a holiday). */
  isOffDay(iso, fallbackStart) {
    return this.hasSchedule(iso, fallbackStart) && !this.schedule.hasAnyGame(iso);
  }

  /** My team's lineups by day from box scores: { date: [[name, pos, team, slot, played]] }. */
  myLineups() {
    const me = String(this.teamId), out = {};
    Object.keys(this.opp.p || {}).forEach(iso => { if (this.opp.p[iso][me]) out[iso] = this.opp.p[iso][me]; });
    return out;
  }
}
