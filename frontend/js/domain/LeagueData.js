// Данные лиги: расписание, состав, свободные агенты, статистика, сделанные добавления.
class LeagueData {
  constructor() {
    this.schedule = new Schedule({});
    this.roster = [];
    this.skaters = [];
    this.goalies = [];
    this.planned = [];      // запланированные к добавлению, но не попавшие в списки вейверов (ещё свободны)
    this.taken = {};        // { id игрока: название команды } — запланированных забрали другие команды
    this.stats = {};
    this.searches = {};     // { строка поиска: [игроки] } — найденные по запросу, в том числе у других команд (ot)
    this.searchStats = {};  // статистика найденных: переживает обновление данных
    this.acq = { cur: null, used: {} };
    this.drops = [];        // убранные на этой неделе: { name, pos, team, date }
    this.dayStats = {};     // { дата: { имя: [статы за день..., слот] } }
    this.opp = { m: {}, t: {}, p: {} };   // соперники: { m: {матч: id}, t: {id: {n, r}}, p: {дата: {id: расстановка}} }
    this.score = { m: {}, rec: {} };   // счёт матчей: { m: {матч: {t, w, v, r}}, rec: {id: [название, В, П, Н, место]} }
    this.games = {};        // { команда: { дата: [соперник, дома, id игры, состояние, голы свои, чужие, OT/SO] } }
    this.dataEnd = DEFAULT_DATA_END;
    this.histStart = null;  // с какой даты есть расписание и история (обычно начало прошлого матча)
    this.timestamp = null;
    this.teamName = 'Ваша команда';   // после синхронизации заменяется названием из ESPN
    this.teamId = null;
  }

  /** Встроенный снимок (data/snapshot.js), пока нет синхронизации. */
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

  /** Есть ли в присланных данных все нужные поля. */
  static isValid(d) {
    return !!(d && d.roster && d.sk && d.g && d.teams && d.start);
  }

  /** Подставляет данные ESPN в формате ответа сервера (/api/data). */
  apply(d) {
    this.schedule = new Schedule(d.teams);
    this.stats = { ...this.searchStats, ...(d.st || {}) };
    // out — дата, с которой игрок уходит из состава (сброс на ESPN уже сделан, но проводится с завтрашнего дня)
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

  /** Строка свободного агента с сервера; восьмой элемент (у найденных поиском) — команда-владелец. */
  static agent(a) {
    const p = { name: a[0], pos: +a[1], team: +a[2], own: +a[3], inj: a[4], wv: !!a[5], id: a[6] || undefined };
    if (a[7]) p.ot = a[7];
    return p;
  }

  /** Запоминает ответ /api/search для строки поиска (в нижнем регистре). */
  addSearch(query, d) {
    this.searches[query] = (d.p || []).map(LeagueData.agent);
    Object.assign(this.searchStats, d.st || {});
    Object.assign(this.stats, d.st || {});
  }

  /** Найденные поиском игроки для строки: точный ответ или, пока его нет, отбор из последнего более короткого. */
  searchResults(query) {
    if (this.searches[query]) return this.searches[query];
    const prev = Object.keys(this.searches).filter(k => query.startsWith(k)).sort((x, y) => y.length - x.length)[0];
    return prev ? this.searches[prev].filter(p => p.name.toLowerCase().includes(query)) : [];
  }

  /** Игрок для добавления в план: свободный агент или найденный поиском (в том числе у другой команды). */
  findPlayer(name) {
    return this.findAvailable(name) || Object.values(this.searches).flat().find(x => x.name === name);
  }

  /** Убранные в течение недели игроки, которых уже нет в составе: «призраки» для учёта сыгранных дней. */
  dropsFor(weekStart, weekEnd) {
    const onRoster = new Set(this.roster.map(r => r.name));
    return this.drops
      .filter(x => x.date >= weekStart && x.date <= weekEnd && !onRoster.has(x.name))
      .map(x => ({ name: x.name, pos: x.pos, team: x.team, ir: false, ir0: false, added: false, dropped: true, dropFrom: x.date, locked: true }));
  }

  /** Игра команды в день: [соперник, дома, id игры, состояние, голы свои, чужие, OT/SO] или undefined. */
  gameOf(team, iso) { return (this.games[team] || {})[iso]; }

  /** Свободный агент по имени (полевой или вратарь), в том числе запланированный вне списков. */
  findAvailable(name) {
    return [...this.skaters, ...this.goalies, ...this.planned].find(x => x.name === name);
  }

  /** Есть ли расписание на эту дату (fallbackStart — начало, если сервер его не прислал). */
  hasSchedule(iso, fallbackStart = '') {
    return iso <= this.dataEnd && iso >= (this.histStart || fallbackStart);
  }

  /** День без игр у всех команд внутри периода, для которого есть расписание (праздник). */
  isOffDay(iso, fallbackStart) {
    return this.hasSchedule(iso, fallbackStart) && !this.schedule.hasAnyGame(iso);
  }

  /** Расстановки своей команды по дням из боксскоров: { дата: [[имя, поз, команда, слот, сыграл]] }. */
  myLineups() {
    const me = String(this.teamId), out = {};
    Object.keys(this.opp.p || {}).forEach(iso => { if (this.opp.p[iso][me]) out[iso] = this.opp.p[iso][me]; });
    return out;
  }
}
