// The owner's panel (owner.html, address /owner): blocks with information only, nothing here changes the lineup or the plan.
// Each block loads by itself, so one that failed does not hide the others.
class OwnerPage {
  constructor() {
    this.api = new LiveApi();
    this.calendar = new LeagueCalendar(MATCHUPS);
    this.today = DateUtil.todayET();
    this.weeks = this.calendar.weeksFrom(this.today, WEEKS_SHOWN, '9999');   // the running matchup and the next two
    this.shown = null;       // start of the finished matchup in the log, or null for the current ones
    this.tasks = null;       // { list, ctx, failed } as last loaded
    this.only = '';          // the part of the tasks to show: 'planned', 'todo', 'full' or '' for all
    this.log = null;         // the log's groups as last loaded
    this.logOnly = '';       // rows of the log to show: 'roster', 'move' or '' for all
    this.busy = 0;
  }

  start() {
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-week]');
      if (b) { this.shown = b.dataset.week || null; this.loadLog(); }
      const f = e.target.closest('[data-only]');
      if (f) this.filterTasks(f.dataset.only);
      const g = e.target.closest('[data-log]');
      if (g) this.filterLog(g.dataset.log);
      const x = e.target.closest('[data-error]');
      if (x) { x.disabled = true; this.loadErrors(() => this.api.markOwnerError(+x.dataset.error, +x.dataset.last, !!x.dataset.fixed)); }
    });
    Html.byId('refresh').addEventListener('click', () => this.load(false));
    Html.byId('lead').innerHTML = `<span>${this.calendar.title(this.weeks[0])}</span><span>только просмотр: на ESPN ничего не меняет</span>`;
    this.load();
  }

  /** auto: ESPN answers up to 5 minutes old will do. */
  load(auto = true) { return Promise.all([this.loadPlan(auto), this.loadLog(), this.loadResults(), this.loadErrors(), this.loadUsers()]); }

  /** The finished matchup before the ones in the log now, or null at the start of the season. */
  previous() {
    const i = this.calendar.matchups.findIndex(m => m[1] === (this.shown || this.weeks[0]));
    return i > 0 ? this.calendar.matchups[i - 1][1] : null;
  }

  async loadLog() {
    const shown = this.shown, weeks = shown ? [shown] : this.weeks;
    this.renderTabs();
    await this.block('log', async () => {
      const { log } = await this.api.fetchOwnerLog(weeks[0], this.calendar.end(weeks[weeks.length - 1]));
      const groups = OwnerLog.groups(log, weeks, this.calendar);
      if (this.shown === shown) this.log = groups;
      return OwnerLog.html(groups, this.calendar, this.logOnly);
    }, () => this.shown === shown);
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
      if (d.team) Html.byId('teamName').textContent = d.team;
      Html.byId('recCount').textContent = s.record;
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
    const lineups = w => this.api.fetchOwnerLineups(w, calendar.end(w), auto).catch(e => { failed.push([w, e.message]); return { lu: {} }; });
    const [d, ...days] = await Promise.all([this.api.fetchOwnerPlan(calendar.historyStart(today, WEEKS_SHOWN, WEEKS_PAST), auto), ...weeks.map(lineups)]);
    const data = new LeagueData(), moves = new LineupMoves(d.plans[MOVES_FILE_KEY]);
    data.apply(d.data);
    data.lineups = Object.assign({}, ...days.map(x => x.lu));
    const found = OwnerTasks.build({ data, plans: PlanRepository.fromRaw(d.plans), moves, status: d.status }, weeks, calendar, today);
    return { d, data, moves, found, failed };
  }

  loadSummary(plan) {
    const asked = this.api.fetchOwnerInjured().catch(e => ({ error: e.message }));   // the rest is shown without it
    return this.block('summary', async () => {
      const [x, injured] = await Promise.all([plan, asked]), { calendar, today } = this;
      Html.byId('injCount').textContent = (injured.players || []).length || '';
      return OwnerSummary.html(OwnerSummary.build(x, x.found.weeks[0], calendar, today), injured, calendar, today);
    });
  }

  loadTasks(plan) {
    return this.block('tasks', async () => {
      const { d, data, found, failed } = await plan, { calendar, today } = this;
      const { times } = await this.api.stampOwnerTasks([...found.todo, ...found.full].map(x => x.key));
      const list = OwnerTasks.order(found, { ...d.times, ...times });
      // a full bench is a choice, not something to fix: not in the menu's number
      Html.byId('taskCount').textContent = list.planned.length + list.todo.length || '';
      document.querySelectorAll('[data-only]').forEach(b => { b.lastElementChild.textContent = list[b.dataset.only].length; });
      this.tasks = { list, ctx: { calendar, today, league: d.league, team: data.teamId }, failed: failed.map(([w, why]) => `<p class="ow-err" role="alert">Расстановка тура ${calendar.matchupId(w)} не загружена: ${Html.text(why)}</p>`).join('') };
      return this.tasksHtml();
    });
  }

  tasksHtml() { return this.tasks.failed + OwnerTasks.html(this.tasks.list, this.tasks.ctx, this.only); }

  /** One part of the tasks; the same button again shows all of them. */
  filterTasks(only) {
    this.only = this.pressed('only', this.only === only ? '' : only);
    if (this.tasks) this.refill('tasksBody', this.tasksHtml());
  }

  loadErrors(ask = () => this.api.fetchOwnerErrors()) {
    return this.block('errors', async () => {
      const { errors } = await ask();
      Html.byId('errCount').textContent = errors.filter(x => !x.fixed).length || '';
      return SiteErrors.html(errors);
    });
  }

  loadUsers() {
    return this.block('users', async () => {
      const d = await this.api.fetchOwnerUsers();
      Html.byId('userCount').textContent = SiteUsers.count(d);
      return SiteUsers.html(d);
    });
  }

  /** Fills a block with make(); what was there stays until the new data comes. wanted: the answer is still the one to show. */
  async block(name, make, wanted = () => true) {
    const box = Html.byId(name + 'Body'), button = Html.byId('refresh');
    this.busy++;
    button.disabled = true;
    button.textContent = 'Загружаю…';
    box.setAttribute('aria-busy', 'true');
    let html;
    try {
      html = await make();
    } catch (e) {
      html = `<p class="ow-err" role="alert">Не удалось загрузить: ${Html.text(e.message)}</p>`;
    }
    if (wanted()) {
      box.innerHTML = html;
      box.removeAttribute('aria-busy');
    }
    if (--this.busy) return;
    button.disabled = false;
    button.textContent = 'Обновить';
    Html.byId('updated').textContent = 'Обновлено ' + OwnerLog.time(Date.now());
  }

  renderTabs() {
    const id = w => this.calendar.matchupId(w), prev = this.previous(), first = id(this.weeks[0]), last = id(this.weeks[this.weeks.length - 1]);
    const tab = (week, text, on) => `<button type="button" data-week="${week}" class="${on ? 'on' : ''}" aria-pressed="${on}">${text}</button>`;
    Html.byId('logTabs').innerHTML = (prev ? tab(prev, '← Тур ' + id(prev), false) : '') + (this.shown ? tab(this.shown, 'Тур ' + id(this.shown), true) : '') +
      tab('', first === last ? 'Тур ' + first : `Туры ${first}–${last}`, !this.shown);
  }
}
