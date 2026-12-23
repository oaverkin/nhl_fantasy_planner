// League data: schedule, roster, free agents, stats, acquisitions made.
class LeagueData {
  constructor() {
    this.schedule = new Schedule({});
    this.roster = [];
    this.injuries = {};     // { name: DTD/OUT/IR/SUSP } of my roster; kept out of its rows so that saved plans do not copy it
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
    this.lineups = {};      // { date: [[name, pos, team, slot, injury, id]] }: my lineups set on ESPN, today and later (/api/lineups)
    this.oppDay = {};       // the same for the opponent of that day, yesterday and today
    this.opp = { m: {}, t: {}, p: {} };   // opponents: { m: {matchup: id}, t: {id: {n, r}}, p: {date: {id: lineup}} }
    this.score = { m: {}, rec: {} };   // matchup scores: { m: {matchup: {t, w, v, r}}, rec: {id: [name, W, L, T, seed]} }
    this.games = {};        // { team: { date: [opponent, home, game id, state, own goals, opponent's, OT/SO, start ms, clock] } }
    this.dataEnd = DEFAULT_DATA_END;
    this.histStart = null;  // the date schedule and history start from (usually the start of the previous matchup)
    this.timestamp = null;
    this.teamName = 'Ваша команда';   // replaced by the ESPN name after a sync
    this.teamId = null;
    this.ids = {};          // { player name: ESPN id } for the player card: every player the page shows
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
    this.injuries = {};
    // data saved in the browser before the injury was added has the id (a number) in its place
    d.roster.forEach(a => { if (a[6] && typeof a[6] === 'string') this.injuries[a[0]] = a[6]; });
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
    this.oppDay = d.od || {};
    this.games = d.gm || {};
    this.opp = { m: {}, t: {}, p: {}, ...(d.op || {}) };
    this.score = { m: {}, rec: {}, ...(d.sc || {}) };
    this.timestamp = d.ts || null;
    if (d.tn) this.teamName = d.tn;
    if (d.tid && this.teamId && d.tid !== this.teamId) this.lineups = {};   // another team now
    if (d.tid) this.teamId = d.tid;
    this.ids = LeagueData.idsOf(d);
    Object.values(this.searches).flat().forEach(p => { if (p.id) this.ids[p.name] = p.id; });
  }

  /** { name: id } from the server answer: the id ends the rows of the roster (8th), free agents (7th),
   *  dropped players (5th) and opponents' lineups (6th). Older answers without ids give an empty map. */
  static idsOf(d) {
    const ids = {}, put = (rows, k) => (rows || []).forEach(a => { if (a && a[k]) ids[a[0]] = a[k]; });
    (d.roster || []).forEach(a => put([a], a.length > 7 ? 7 : 6));   // 7-element rows: saved before the injury was added
    put(d.sk, 6); put(d.g, 6); put(d.pa, 6); put(d.dr, 4);
    const op = d.op || {};
    Object.values(op.t || {}).forEach(t => put(t.r, 5));
    Object.values(op.p || {}).forEach(day => Object.values(day).forEach(rows => put(rows, 5)));
    return ids;
  }

  /** The player's ESPN id for the card, or undefined (snapshot data, an old answer). */
  idOf(name) { return this.ids[name]; }

  /** The current injury status of a player on my roster, a free agent or a found player: DTD, OUT, IR, SUSP or ''. */
  injuryOf(name) { return this.injuries[name] || (this.findPlayer(name) || {}).inj || ''; }

  /** A free agent row from the server; the eighth element (for search results) is the owner team. */
  static agent(a) {
    const p = { name: a[0], pos: +a[1], team: +a[2], own: +a[3], inj: a[4], wv: !!a[5], id: a[6] || undefined };
    if (a[7]) p.ot = a[7];
    return p;
  }

  /** Stores the /api/search answer for a search text (lower case). */
  addSearch(query, d) {
    this.searches[query] = (d.p || []).map(LeagueData.agent);
    this.searches[query].forEach(p => { if (p.id) this.ids[p.name] = p.id; });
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

  /** Merges an /api/live answer: today's game rows and game stats. A part ESPN sent empty keeps what was there. */
  applyLive(d) {
    const day = d && d.day;
    if (!day) return;
    Object.entries(d.gm || {}).forEach(([team, days]) => {
      if (days[day]) (this.games[team] = this.games[team] || {})[day] = days[day];
    });
    if ((d.ds || {})[day]) this.dayStats[day] = d.ds[day];
    if ((d.od || {})[day]) this.oppDay[day] = d.od[day];
  }

  /** Takes an /api/lineups answer for the days: a day missing from it is unknown now, its old lineup is dropped. */
  setLineups(days, lu) {
    days.forEach(iso => { if (lu[iso]) this.lineups[iso] = lu[iso]; else delete this.lineups[iso]; });
  }

  /** My team's lineups by day from box scores: { date: [[name, pos, team, slot, played]] }. */
  myLineups() {
    const me = String(this.teamId), out = {};
    Object.keys(this.opp.p || {}).forEach(iso => { if (this.opp.p[iso][me]) out[iso] = this.opp.p[iso][me]; });
    return out;
  }
}
