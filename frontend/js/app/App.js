// Главный класс: хранит состояние (данные, неделя, план) и перерисовывает интерфейс.
class App {
  constructor() {
    this.today = DateUtil.todayET();
    this.calendar = new LeagueCalendar(MATCHUPS);
    this.data = LeagueData.fromSnapshot();
    this.limits = new AcquisitionLimit(this.calendar, this.data);
    this.planRepo = new PlanRepository();
    this.syncRepo = new SyncRepository();
    this.liveApi = new LiveApi();
    this.planSync = new PlanSync(this);
    this.dayPanel = new DayPanel(this);
    this.compare = new MatchupCompare(this.data, this.calendar, this.today);
    this.statsToggle = new StatsToggle();
    this.live = false;

    this.weekTabs = new WeekTabs(this);
    this.tiles = new SummaryTiles();
    this.warnings = new WarningsBox();
    this.roster = new RosterTable(this);
    this.matchupPanel = new MatchupPanel(this);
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

  /** План недели: сохранённый (или свежий, если fresh) из текущего состава, с убранными за неделю игроками
   *  и с добавлениями и сбросами, запланированными на предыдущих неделях. */
  planFor(start, fresh = false) {
    const drops = this.dropsFor(start);
    const earlier = this.weeks.filter(w => w < start).map(w => this.plans[w]);
    const base = (!fresh && this.plans[start]) || WeekPlan.fresh(this.data.roster, start, drops);
    return base.withDrops(drops).carryFrom(earlier, this.data.roster, start);
  }

  /** Подменяет все планы (например, прочитанные из файла) и пересчитывает текущий. */
  replacePlans(plans) {
    this.plans = plans;
    this.plan = this.planFor(this.week.start);
  }

  /** Сравнение с соперником по дням недели (по её плану) или null, если соперник неизвестен. */
  compareFor(start) {
    const cur = start === this.week.start;
    return this.compare.days(cur ? this.week : new Week(start, this.calendar), cur ? this.plan : this.planFor(start));
  }

  _pickWeeks() { this.weeks = this.calendar.weeksFrom(this.today, WEEKS_SHOWN, this.data.dataEnd); }

  defaultWeekStart() { return this.calendar.weekContaining(this.today, this.weeks) || this.weeks[0]; }

  setWeek(start) {
    this.week = new Week(start, this.calendar);
    this.calc = new SlotCalculator(this.week, this.data);
  }

  // --- действия ---
  switchWeek(start) {
    this.plans[this.week.start] = this.plan;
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
    const prevPlans = { ...this.plans, [this.week.start]: this.plan };
    this.data.apply(d);
    this._pickWeeks();
    const { plans, report } = PlanMerger.merge(prevPlans, prevRoster, this.data, this.calendar);
    this.plans = plans;
    this.setWeek(this.weeks.includes(this.week.start) ? this.week.start : this.defaultWeekStart());
    this.plan = this.planFor(this.week.start);
    this.syncRepo.save(d);
    this.syncPanel.showReport(report, auto);
    this.syncPanel.showSynced(d.ts);
    this.render();
    return report;
  }

  /** id игроков, запланированных к добавлению на всех неделях. */
  plannedIds() {
    const ids = new Set();
    [...Object.values(this.plans), this.plan].forEach(w => (w && w.players || [])
      .forEach(p => { if (p.added && !p.dropped && p.id) ids.add(p.id); }));
    return [...ids];
  }

  async liveSync(auto) {
    this.syncPanel.setBusy(true);
    try {
      this.applySyncData(await this.liveApi.fetchData(this.plannedIds()), auto);
    } catch (e) {
      this.syncPanel.showError(e.message);
    } finally {
      this.syncPanel.setBusy(false);
    }
  }

  /** Если сервер отвечает, загружает планы и включает синхронизацию с ESPN. */
  async detectLive() {
    if (!(await this.liveApi.isAvailable())) return;
    this.live = true;
    try { await this.planSync.load(true); } catch (e) { this.syncPanel.showPlansInfo('Файл планов недоступен: ' + e.message, true); }
    this.render();
    this.liveSync(false);
    setInterval(() => this.liveSync(true), AUTO_SYNC_MS);
    this.planSync.watch();
  }

  // --- отрисовка ---
  render() {
    Html.byId('title').textContent = this.week.title;
    Html.byId('teamName').textContent = this.data.teamName;
    this.weekTabs.render();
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
    this.plans[this.week.start] = this.plan;
    this.planRepo.save(this.plans);
    this.planSync.push();
  }

  start() {
    if (this.data.timestamp) this.syncPanel.showStoredTime(this.data.timestamp);
    this.render();
    this.detectLive();
  }
}
