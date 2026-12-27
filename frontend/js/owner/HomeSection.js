// The Home section: the running matchup, today, tasks, ESPN's log and the season's results. Only for the site owner and always about
// the default team, whatever team is chosen. Nothing here changes the lineup or the plan.
class HomeSection extends OwnerBlocks {
  static FRESH_MS = 300000;   // the blocks that do not depend on the plan are not asked for again sooner

  constructor(app) {
    super(app, 'home');
    this.calendar = app.calendar;
    this.shown = null;       // start of the finished matchup in the log, or null for the current ones
    this.tasks = null;       // { list, ctx, failed } as last loaded
    this.only = '';          // the part of the tasks to show: 'planned', 'todo', 'full' or '' for all
    this.log = null;         // the log's groups as last loaded
    this.logOnly = '';       // rows of the log to show: 'roster', 'move' or '' for all
    this.injured = null;     // the request for the injured, kept while it is fresh
    this.loadedAt = 0;       // when everything was last asked for (ms)
  }

  onClick(e) {
    const b = e.target.closest('[data-week]');
    if (b) { this.shown = b.dataset.week || null; this.loadLog(); }
    const f = e.target.closest('[data-only]');
    if (f) this.filterTasks(f.dataset.only);
    const g = e.target.closest('[data-log]');
    if (g) this.filterLog(g.dataset.log);
  }

  /** The section comes on screen: the summary and the tasks follow the plan, which may have just been changed. */
  open() {
    if (Date.now() - this.loadedAt >= HomeSection.FRESH_MS || DateUtil.todayET() !== this.today) this.load();
    else this.loadPlan(true);
  }

  /** auto: ESPN answers up to 5 minutes old will do. */
  load(auto = true) {
    this.loadedAt = Date.now();
    this.injured = null;
    this.today = DateUtil.todayET();
    this.weeks = this.calendar.weeksFrom(this.today, WEEKS_SHOWN, '9999');   // the running matchup and the next two
    Html.byId('homeLead').textContent = this.calendar.title(this.weeks[0]);
    return Promise.all([this.loadPlan(auto), this.loadLog(), this.loadResults()]);
  }

  /** The finished matchup before the ones in the log now, or null at the start of the season. */
  previous() {
    const i = this.calendar.matchups.findIndex(m => m[1] === (this.shown || this.weeks[0]));
    return i > 0 ? this.calendar.matchups[i - 1][1] : null;
  }

  async loadLog() {
    const weeks = this.shown ? [this.shown] : this.weeks;
    this.renderTabs();
    await this.block('log', async current => {
      const { log } = await this.api.fetchOwnerLog(weeks[0], this.calendar.end(weeks[weeks.length - 1]));
      const groups = OwnerLog.groups(log, weeks, this.calendar);
      if (current()) this.log = groups;
      return OwnerLog.html(groups, this.calendar, this.logOnly);
    });
  }

  /** One kind of the log's rows; the same button again shows all of them. */
  filterLog(only) {
    this.logOnly = this.pressed('log', this.logOnly === only ? '' : only);
    if (this.log) this.refill('logBody', OwnerLog.html(this.log, this.calendar, this.logOnly));
  }

  /** Marks the filter button data-<name>="value" as pressed and the others as not. */
  pressed(name, value) {
    document.querySelectorAll(`[data-${name}]`).forEach(b => {
      const on = b.dataset[name] === value;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    });
    return value;
  }

  refill(id, html) {
    const box = Html.byId(id);
    box.innerHTML = html;
    box.scrollTop = 0;
  }

  loadResults() {
    return this.block('results', async () => {
      const d = await this.api.fetchOwnerResults(this.calendar.matchupId(this.weeks[0])), s = SeasonResults.build(d.r);
      return SeasonResults.html(s);
    });
  }

  /** The summary and the tasks are worked out from the same data, asked for once. */
  loadPlan(auto) {
    const plan = this.fetchPlan(auto);
    return Promise.all([this.loadSummary(plan), this.loadTasks(plan)]);
  }

  /** { d: the answer of /api/owner/plan, data, moves, found: OwnerTasks.build, failed: [[week, why]] without a lineup }. */
  async fetchPlan(auto) {
    const failed = [], { calendar, today, weeks } = this;
    await this.app.planSync.flush();   // the plans come from the server: a change made a moment ago must be there
    const lineups = w => this.api.fetchOwnerLineups(w, calendar.end(w), auto).catch(e => { failed.push([w, e.message]); return { lu: {} }; });
    const [d, ...days] = await Promise.all([this.api.fetchOwnerPlan(calendar.historyStart(today, WEEKS_SHOWN, WEEKS_PAST), auto), ...weeks.map(lineups)]);
    const data = new LeagueData(), moves = new LineupMoves(d.plans[MOVES_FILE_KEY]);
    data.apply(d.data);
    data.lineups = Object.assign({}, ...days.map(x => x.lu));
    const found = OwnerTasks.build({ data, plans: PlanRepository.fromRaw(d.plans), moves, status: d.status }, weeks, calendar, today);
    return { d, data, moves, found, failed };
  }

  loadSummary(plan) {
    // the rest is shown without it; a failed answer is asked for again the next time
    const asked = this.injured || (this.injured = this.api.fetchOwnerInjured().catch(e => { this.injured = null; return { error: e.message }; }));
    return this.block('summary', async () => {
      const [x, injured] = await Promise.all([plan, asked]), { calendar, today } = this;
      return OwnerSummary.html(OwnerSummary.build(x, x.found.weeks[0], calendar, today), injured, calendar, today, x.data);
    });
  }

  loadTasks(plan) {
    return this.block('tasks', async current => {
      const { d, data, found, failed } = await plan, { calendar, today } = this;
      const { times } = await this.api.stampOwnerTasks([...found.todo, ...found.full].map(x => x.key));
      const list = OwnerTasks.order(found, { ...d.times, ...times });
      const tasks = { list, ctx: { calendar, today, league: d.league, team: data.teamId, data }, failed: failed.map(([w, why]) => `<p class="ow-err" role="alert">Расстановка тура ${calendar.matchupId(w)} не загружена: ${Html.text(why)}</p>`).join('') };
      if (!current()) return '';
      this.tasks = tasks;
      // a full bench is a choice, not something to fix: not in the menu's number
      Html.byId('taskCount').textContent = list.planned.length + list.todo.length || '';
      document.querySelectorAll('[data-only]').forEach(b => { b.lastElementChild.textContent = list[b.dataset.only].length; });
      return this.tasksHtml();
    });
  }

  tasksHtml() { return this.tasks.failed + OwnerTasks.html(this.tasks.list, this.tasks.ctx, this.only); }

  /** One part of the tasks; the same button again shows all of them. */
  filterTasks(only) {
    this.only = this.pressed('only', this.only === only ? '' : only);
    if (this.tasks) this.refill('tasksBody', this.tasksHtml());
  }

  renderTabs() {
    const id = w => this.calendar.matchupId(w), prev = this.previous(), first = id(this.weeks[0]), last = id(this.weeks[this.weeks.length - 1]);
    const tab = (week, text, on) => `<button type="button" data-week="${week}" class="${on ? 'on' : ''}" aria-pressed="${on}">${text}</button>`;
    Html.byId('logTabs').innerHTML = (prev ? tab(prev, '← Тур ' + id(prev), false) : '') + (this.shown ? tab(this.shown, 'Тур ' + id(this.shown), true) : '') +
      tab('', first === last ? 'Тур ' + first : `Туры ${first}–${last}`, !this.shown);
  }
}
