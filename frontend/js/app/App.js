// Главный класс: хранит состояние (данные, неделя, план) и перерисовывает интерфейс.
class App {
  constructor() {
    this.today = DateUtil.todayET();
    this.calendar = new LeagueCalendar(MATCHUPS);
    this.data = LeagueData.fromSnapshot();
    this.limits = new AcquisitionLimit(this.calendar, this.data);
    this.planRepo = new PlanRepository();
    this.syncRepo = new SyncRepository();
    this.favRepo = new FavoritesRepository();
    this.favorites = this.favRepo.load();
    this.favNotice = '';     // сообщение под фильтрами списка агентов (например, о лимите избранных)
    this.liveApi = new LiveApi();
    this.planSync = new PlanSync(this);
    this.dayPanel = new DayPanel(this);
    this.compare = new MatchupCompare(this.data, this.calendar, this.today);
    this.statsToggle = new StatsToggle();
    this.live = false;
    this.lastSync = 0;      // время последнего успешного обновления с ESPN (мс)
    this.syncing = false;

    this.weekTabs = new WeekTabs(this);
    this.tiles = new SummaryTiles();
    this.warnings = new WarningsBox();
    this.roster = new RosterTable(this);
    this.matchupPanel = new MatchupPanel(this);
    this.scoreCard = new ScoreCard(this);
    this.agents = new FreeAgentList(this);
    this.syncPanel = new SyncPanel(this);

    this.weeks = [];
    this.rosterShown = [];
    this.agentsShown = [];
    this._restore();
  }

  /** Данные из прошлой синхронизации и сохранённые планы. */
  _restore() {
    this._pickWeeks();
    const saved = this.syncRepo.load();
    if (saved) { this.data.apply(saved); this._pickWeeks(); }
    this.plans = this.planRepo.load();
    this.setWeek(this.defaultWeekStart());
    this.plan = this.planFor(this.week.start);
  }

  /** Убранные на этой неделе игроки, которых нет в составе. */
  dropsFor(start) { return this.data.dropsFor(start, this.calendar.end(start)); }

  /** Неделя уже закончилась: показываем как было, без изменений. */
  isPastWeek(start) { return this.calendar.isPast(start, this.today); }

  /** План недели: сохранённый (или свежий, если fresh) из текущего состава, с убранными за неделю игроками
   *  и с добавлениями и сбросами, запланированными на предыдущих (не закончившихся) неделях.
   *  Прошедшая неделя строится по расстановкам из боксскоров ESPN. */
  planFor(start, fresh = false) {
    if (this.isPastWeek(start)) return this.pastPlan(start);
    const drops = this.dropsFor(start);
    const earlier = this.weeks.filter(w => w < start && !this.isPastWeek(w)).map(w => this.plans[w]);
    const end = this.calendar.end(start);
    const base = (!fresh && this.plans[start]) || WeekPlan.fresh(this.data.roster, start, drops, end);
    return base.withDrops(drops).carryFrom(earlier, this.data.roster, start, end);
  }

  /** Прошедшая неделя: состав по дням с ESPN; если боксскоров нет, сохранённый план (только просмотр). */
  pastPlan(start) {
    const week = new Week(start, this.calendar);
    const plan = WeekPlan.fromLineups(week, this.data.myLineups())
      || this.plans[start] || WeekPlan.fresh(this.data.roster, start, this.dropsFor(start), this.calendar.end(start));
    return plan.locked();
  }

  /** Подменяет все планы (например, прочитанные из файла) и пересчитывает текущий. */
  replacePlans(plans) {
    this.plans = plans;
    this.plan = this.planFor(this.week.start);
  }

  /** Подменяет избранных (прочитанных из файла). */
  replaceFavorites(favs) {
    this.favorites = favs;
    this.favRepo.save(favs);
  }

  /** Отмечает игрока избранным или снимает отметку; при лимите показывает сообщение. */
  toggleFavorite(name) {
    const r = this.favorites.toggle(name);
    this.favNotice = r === 'full'
      ? `В избранном уже ${FAVORITES_MAX} игроков — это максимум. Уберите кого-нибудь (нажмите ★), чтобы добавить нового.` : '';
    if (r !== 'full') {
      this.favRepo.save(this.favorites);
      this.planSync.push();
    }
    this.renderAgents();
  }

  /** Сравнение с соперником по дням недели (по её плану) или null, если соперник неизвестен. */
  compareFor(start) {
    const cur = start === this.week.start;
    return this.compare.days(cur ? this.week : new Week(start, this.calendar), cur ? this.plan : this.planFor(start));
  }

  _pickWeeks() { this.weeks = this.calendar.weeksFrom(this.today, WEEKS_SHOWN, this.data.dataEnd, WEEKS_PAST); }

  defaultWeekStart() {
    return this.calendar.weekContaining(this.today, this.weeks) || this.weeks.find(w => !this.isPastWeek(w)) || this.weeks[0];
  }

  /** План текущей вкладки в общий список планов; прошедшие недели не сохраняются. */
  _keepPlan() { if (!this.isPastWeek(this.week.start)) this.plans[this.week.start] = this.plan; }

  setWeek(start) {
    this.week = new Week(start, this.calendar);
    this.calc = new SlotCalculator(this.week, this.data);
  }

  // --- действия ---
  switchWeek(start) {
    this._keepPlan();
    this.setWeek(start);
    this.plan = this.planFor(start);
    this.render();
  }

  resetPlan() {
    this.plan = this.planFor(this.week.start, true);
    this.render();
  }

  /** Принимает данные ESPN и переносит на них план. Возвращает Set сообщений об изменениях. */
  applySyncData(d, auto) {
    if (!LeagueData.isValid(d)) {
      throw new Error('В ответе сервера не хватает полей, перезапустите программу (python run.py)');
    }
    const prevRoster = this.data.roster;
    const upcoming = this.weeks.filter(w => !this.isPastWeek(w));
    const prevLimits = this.limits.limitsOf(upcoming);
    this._keepPlan();
    const prevPlans = { ...this.plans };
    this.data.apply(d);
    this._pickWeeks();
    const { plans, report } = PlanMerger.merge(prevPlans, prevRoster, this.data, this.calendar, this.today);
    this.limitChanges(prevLimits).forEach(m => report.add(m));
    this.plans = plans;
    this.setWeek(this.weeks.includes(this.week.start) ? this.week.start : this.defaultWeekStart());
    this.plan = this.planFor(this.week.start);
    this.syncRepo.save(d);
    this.syncPanel.showReport(report, auto);
    this.syncPanel.showSynced(d.ts);
    this.render();
    return report;
  }

  /** Сообщения о неделях, у которых после обновления с ESPN изменился лимит добавлений
   *  (поменялось расписание, правило лиги или способ расчёта). */
  limitChanges(prevLimits) {
    const now = this.limits.limitsOf(Object.keys(prevLimits));
    return Object.keys(prevLimits).filter(w => now[w] !== prevLimits[w]).map(w =>
      `Лимит добавлений на ${this.calendar.rangeLabel(w)}: ${now[w]} (было ${prevLimits[w]}), ${this.limits.gameDays(w)} игр. дн.`);
  }

  /** id игроков, запланированных к добавлению на всех не закончившихся неделях. */
  plannedIds() {
    const ids = new Set();
    this._keepPlan();
    Object.keys(this.plans).filter(w => !this.isPastWeek(w)).map(w => this.plans[w]).forEach(w => (w && w.players || [])
      .forEach(p => { if (p.added && !p.dropped && p.id) ids.add(p.id); }));
    return [...ids];
  }

  /** С какой даты просить у сервера историю: начало первой (прошедшей) вкладки. */
  historyStart() {
    return this.weeks[0];
  }

  async liveSync(auto) {
    if (this.syncing) return;
    this.syncing = true;
    this.syncPanel.setBusy(true);
    try {
      this.applySyncData(await this.liveApi.fetchData(this.plannedIds(), this.historyStart(), auto), auto);
      this.lastSync = Date.now();
    } catch (e) {
      this.syncPanel.showError(e.message);
    } finally {
      this.syncing = false;
      this.syncPanel.setBusy(false);
    }
  }

  /** Автообновление: только когда вкладка на экране и с прошлого обновления прошло AUTO_SYNC_MS.
   *  Свёрнутая или фоновая вкладка запросов к ESPN не делает; при возврате к ней данные обновятся, если устарели. */
  autoSync() {
    if (!document.hidden && Date.now() - this.lastSync >= AUTO_SYNC_MS) this.liveSync(true);
  }

  /** Если сервер отвечает, загружает планы и включает синхронизацию с ESPN. */
  async detectLive() {
    if (!(await this.liveApi.isAvailable())) return;
    this.live = true;
    try { await this.planSync.load(true); } catch (e) { this.syncPanel.showPlansInfo('Файл планов недоступен: ' + e.message, true); }
    this.render();
    // on page load the server may hand back data another tab got less than 5 minutes ago (auto = reuse allowed)
    this.liveSync(true);
    setInterval(() => this.autoSync(), AUTO_SYNC_CHECK_MS);
    document.addEventListener('visibilitychange', () => this.autoSync());
    this.planSync.watch();
  }

  // --- отрисовка ---
  render() {
    Html.byId('title').textContent = this.week.title;
    Html.byId('teamName').textContent = this.data.teamName;
    Html.byId('reset').hidden = this.isPastWeek(this.week.start);   // прошедшую неделю сбрасывать нечего
    this.weekTabs.render();
    this.scoreCard.render();
    const summary = new PlanSummary(this.plan, this.calc, this.limits, this.today);
    this.tiles.render(summary);
    this.warnings.render(summary, this.data.roster.length === 0);
    this.matchupPanel.render();
    this.rosterShown = this.roster.render(summary);
    this.agentsShown = this.agents.render();
    this.statsToggle.updateAllButtons(this.rosterShown, this.agentsShown);
    this.save();
  }

  /** Строка поиска, по которой стоит спросить сервер: от SEARCH_MIN_CHARS символов, ещё не искали. */
  searchQuery() {
    const q = Html.byId('q').value.trim().toLowerCase();
    return this.live && q.length >= SEARCH_MIN_CHARS && !this.data.searches[q] ? q : '';
  }

  /** Поиск игроков всех команд на ESPN: только когда пользователь набрал фамилию, с паузой после ввода. */
  scheduleSearch() {
    clearTimeout(this.searchTimer);
    const q = this.searchQuery();
    if (!q) return;
    this.searchTimer = setTimeout(async () => {
      this.searchState = { q, error: '' };
      this.renderAgents();
      try {
        this.data.addSearch(q, await this.liveApi.searchPlayers(q));
        this.searchState = null;
      } catch (e) {
        this.searchState = { q, error: e.message };
      }
      this.renderAgents();
    }, SEARCH_DELAY_MS);
  }

  /** Перерисовывает только список агентов (фильтры). */
  renderAgents() {
    this.agentsShown = this.agents.render();
    this.statsToggle.updateAllButtons(this.rosterShown, this.agentsShown);
  }

  save() {
    if (!this.data.roster.length) return;   // данных ещё нет: пустой план не сохраняем
    this._keepPlan();
    this.planRepo.save(this.plans);
    this.planSync.push();
  }

  start() {
    if (this.data.timestamp) this.syncPanel.showStoredTime(this.data.timestamp);
    this.render();
    this.detectLive();
  }
}
