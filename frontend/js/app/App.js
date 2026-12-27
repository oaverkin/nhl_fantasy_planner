// Main class: holds the state (data, week, plan) and redraws the interface.
class App {
  constructor() {
    this.today = DateUtil.todayET();
    this.calendar = new LeagueCalendar(MATCHUPS);
    this.data = LeagueData.fromSnapshot();
    this.limits = new AcquisitionLimit(this.calendar, this.data);
    this.planRepo = new PlanRepository();
    this.syncRepo = new SyncRepository();
    this.lineupRepo = new LineupRepository();
    this.favRepo = new FavoritesRepository();
    this.favorites = this.favRepo.load();
    this.movesRepo = new MovesRepository();
    this.moves = this.movesRepo.load();   // slots chosen on the page (LineupMoves)
    this.txSeen = LocalStore.read(STORAGE_KEYS.txSeen, 0);   // when the latest transaction seen was made (ms), 0: never looked
    this.cancelled = null;  // the move just cancelled in "What to do" (PlanSteps.cancel), can be put back
    this.staleMoves = [];   // moves just forgotten because ESPN has changed since: [{ iso, name, slot, espn }]
    this.favNotice = '';     // message under the agent list filters (for example about the favorites limit)
    this.liveApi = new LiveApi();
    this.planSync = new PlanSync(this);
    this.dayPanel = new DayPanel(this);
    this.compare = new MatchupCompare(this.data, this.calendar, this.today);
    this.live = false;
    this.canWrite = false;  // the server can change the lineup and the roster on ESPN (the local version; online only the site owner's team)
    this.lastSync = 0;      // time of the last successful ESPN refresh (ms)
    this.syncing = false;
    this.connecting = true;   // until the server has answered on page load (or has not)
    this.lineups = App.lineupState(true);   // replaced by every sync

    this.weekTabs = new WeekTabs(this);
    this.tiles = new SummaryTiles();
    this.warnings = new WarningsBox();
    this.roster = new RosterTable(this);
    this.lineupBar = new LineupBar(this);
    this.slotMenu = new SlotMenu(this);
    this.espnUpdate = new EspnUpdateDialog(this);
    this.espnSwaps = new EspnSwapsDialog(this);
    this.matchupPanel = new MatchupPanel(this);
    this.scoreCard = new ScoreCard(this);
    this.nhl = new NhlScores(this);
    this.todayCard = new TodayCard(this);
    this.rinkTip = new RinkTip();
    this.weekBoard = new WeekBoard(this);
    this.stepsStrip = new StepsStrip(this);
    this.agents = new FreeAgentList(this);
    this.calendarView = new CalendarView(this);
    this.transactions = new TransactionsView(this);
    this.playerCard = new PlayerCard(this);
    this.syncPanel = new SyncPanel(this);
    this.home = new HomeSection(this);         // the site owner's sections
    this.ownerPanel = new OwnerSection(this);
    this.nav = new SectionNav(this);
    this.askedDay = this.nav.startDay;   // the day from the address: its panel is opened and brought into view
    this.account = new Account(this);
    this.teamPicker = new TeamPicker(this);

    this.weeks = [];
    this.rosterShown = [];
    this.agentsShown = [];
    this._restore();
  }

  /** ESPN lineups since the last sync. asked: weeks loaded or loading; loading: weeks still on the way. */
  static lineupState(auto) { return { asked: new Set(), loading: new Set(), auto, error: '' }; }

  /** Whether the lineups of the week on screen may still come: a missing slot is not an error yet. */
  lineupsPending() { return this.connecting || this.syncing || this.lineups.loading.has(this.week.start); }

  /** Data from the previous sync and the saved plans. */
  _restore() {
    this._pickWeeks();
    const saved = this.syncRepo.load();
    if (saved) { this.data.apply(saved); this._pickWeeks(); }
    this.data.lineups = this.lineupRepo.load(this.data.teamId, this.today);
    this.plans = this.planRepo.load();
    this.setWeek(this.weekOrDefault(this.nav.startWeek));   // the week from the address
    this.plan = this.planFor(this.week.start);
  }

  /** Players dropped this week who are no longer on the roster. */
  dropsFor(start) { return this.data.dropsFor(start, this.calendar.end(start)); }

  /** The week is over: shown as it was, without changes. */
  isPastWeek(start) { return this.calendar.isPast(start, this.today); }

  /** The week's plan (WeekPlan.forWeek); a past week is built from the lineups in ESPN box scores. */
  planFor(start, fresh = false) {
    return this.isPastWeek(start) ? this.pastPlan(start) : WeekPlan.forWeek(start, this, fresh);
  }

  /** A past week: roster by day from ESPN; without box scores, the saved plan (view only). */
  pastPlan(start) {
    const week = new Week(start, this.calendar);
    const plan = WeekPlan.fromLineups(week, this.data.myLineups())
      || this.plans[start] || WeekPlan.fresh(this.data.roster, start, this.dropsFor(start), this.calendar.end(start));
    return plan.locked();
  }

  /** Opens the panel of the day from the address (#plan/week/day) and scrolls to the roster. Done again when the fresh lineup
   *  has come (last), as the blocks above change their height, unless the reader has already done something. */
  _openAskedDay(last = false) {
    const iso = this.askedDay;
    if (last) this.askedDay = '';
    if (!iso || this.nav.current !== 'plan' || !this.week.contains(iso)) return;
    if (!this.dayPanel.has(iso)) { this.dayPanel.toggle(iso); this.render(); }
    Html.byId('grid').closest('.card').scrollIntoView();
    if (!last) ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach(e => window.addEventListener(e, () => { this.askedDay = ''; }, { once: true, passive: true }));
  }

  /** Replaces all plans (for example read from the file) and recalculates the current one. */
  replacePlans(plans) {
    this.cancelled = null;
    this.plans = plans;
    this.plan = this.planFor(this.week.start);
  }

  /** Replaces the favorites (read from the file). */
  replaceFavorites(favs) {
    this.favorites = favs;
    this.favRepo.save(favs);
  }

  /** Marks a player as favorite or unmarks him; at the limit shows a message. */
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

  /** The transactions made up to t (ms) have been seen: kept with the plans, never goes back. */
  setTxSeen(t) {
    if (t <= this.txSeen) return;
    this.txSeen = t;
    LocalStore.write(STORAGE_KEYS.txSeen, t);
    this.planSync.push();
  }

  /** Day-by-day comparison with the opponent (by the week's plan), or null if the opponent is unknown. */
  compareFor(start) {
    const cur = start === this.week.start;
    return this.compare.days(cur ? this.week : new Week(start, this.calendar), cur ? this.plan : this.planFor(start));
  }

  /** Planned moves not made on ESPN yet, by day, for all weeks that are not over (see PlanSteps). */
  planSteps() {
    const weeks = this.openPlans();
    return PlanSteps.markOver(PlanSteps.days(weeks, this.data.roster, this.today), weeks, this.today);
  }

  /** The weeks that are not over with their plans: [{ start, week, plan }]. */
  openPlans() {
    this._keepPlan();   // later weeks carry over the moves of the week on screen
    return this.weeks.filter(w => !this.isPastWeek(w))
      .map(w => ({ start: w, week: new Week(w, this.calendar), plan: w === this.week.start ? this.plan : this.planFor(w) }));
  }

  /** Cancels a planned move from "What to do", on any week. */
  cancelStep(start, name, kind) {
    const done = PlanSteps.cancel(this.openPlans(), start, name, kind);
    if (done) this._stepsChanged(done);
  }

  /** Puts back the move just cancelled. */
  restoreStep() {
    if (!this.cancelled) return;
    const weeks = this.openPlans();
    PlanSteps.restore(weeks, this.cancelled);
    // a week without a saved plan is made anew each time: keep the ones changed
    weeks.filter(w => this.cancelled.rows.some(r => r.start === w.start)).forEach(w => { this.plans[w.start] = w.plan; });
    this._stepsChanged(null);
  }

  _stepsChanged(cancelled) {
    this.cancelled = cancelled;
    this.plan = this.planFor(this.week.start);   // what it carries over may have changed
    this.render();
    this.stepsStrip.focus();
  }

  /** Who sat on the bench with a game on past days of the week: { iso: [names] }, from ESPN box scores. */
  benchNames() {
    const out = {};
    (this.compareFor(this.week.start) || []).forEach(x => {
      if (!x.past) return;
      const names = x.me.names.filter(n => n.name).map(n => n.name);
      if (names.length) out[x.iso] = names;
    });
    return out;
  }

  _pickWeeks() { this.weeks = this.calendar.weeksFrom(this.today, WEEKS_SHOWN, this.data.dataEnd, WEEKS_PAST); }

  defaultWeekStart() {
    return this.calendar.weekContaining(this.today, this.weeks) || this.weeks.find(w => !this.isPastWeek(w)) || this.weeks[0];
  }

  /** The weeks the menu lists in the section on screen. */
  shownWeeks() { return this.weeks.filter(w => this.nav.allows(this.nav.current, w)); }

  /** The week itself if it is in the menu, otherwise the default one. */
  weekOrDefault(start) { return this.shownWeeks().includes(start) ? start : this.defaultWeekStart(); }

  /** The current tab's plan into the plan list; past weeks are not saved. */
  _keepPlan() { if (!this.isPastWeek(this.week.start)) this.plans[this.week.start] = this.plan; }

  setWeek(start) {
    this.week = new Week(start, this.calendar);
    this.calc = new SlotCalculator(this.week, this.data);
  }

  // --- actions ---
  switchWeek(start) {
    this._keepPlan();
    this.setWeek(start);
    this.staleMoves = [];
    this.plan = this.planFor(start);
    this.loadLineups();   // before the render, so that it knows the slots are on the way
    this.render();
  }

  resetPlan() {
    this.cancelled = null;
    this.plan = this.planFor(this.week.start, true);
    this.render();
  }

  /** The lineup of a day of the week on screen as planned (PlanLineup), or null: a past day or ESPN's is unknown.
   *  onEspn: without the slots chosen on the page; of: another week with its plan (openPlans). */
  lineupDay(iso, onEspn = false, of = this) {
    return PlanLineup.day(this.data, of.plan.players, iso, this.today, of.week.firstIso, onEspn ? {} : this.moves.day(iso));
  }

  /** Puts a player into a slot for one day; swap: the player who leaves it. */
  setSlot(iso, name, slot, swap) {
    const day = this.lineupDay(iso);
    if (day && PlanLineup.move(day, name, slot, swap)) this._keepMoves([day]);
  }

  /** Seats everyone who plays on the given days of the week on screen (all days by default). */
  fillLineup(isos = this.week.days.map(d => d.iso)) {
    const days = isos.map(iso => this.lineupDay(iso)).filter(Boolean);
    days.forEach(PlanLineup.fill);
    this._keepMoves(days);
  }

  /** Forgets the slots chosen on the page for the week on screen. */
  resetLineup() {
    this.staleMoves = [];
    this.moves.clear(this.week.days.map(d => d.iso));
    this.render();
  }

  _keepMoves(days) {
    this.staleMoves = [];   // the user has seen the message and moved on
    days.forEach(day => this.moves.set(day.iso, PlanLineup.moves(day), PlanLineup.espnSlots(day)));
    this.render();
  }

  /** Takes ESPN data and carries the plan over to it. Returns a Set of change messages. */
  applySyncData(d, auto) {
    if (!LeagueData.isValid(d)) {
      throw new Error('В ответе сервера не хватает полей, перезапустите программу (python run.py)');
    }
    this.cancelled = null;
    const prevRoster = this.data.roster;
    // a running week without a schedule has only a guessed limit: nothing to compare the real one with
    const upcoming = this.weeks.filter(w => !this.isPastWeek(w) && this.calendar.end(w) <= this.data.dataEnd);
    const prevLimits = this.limits.limitsOf(upcoming);
    this._keepPlan();
    const prevPlans = { ...this.plans };
    this.data.apply(d);
    this._pickWeeks();
    const { plans, report } = PlanMerger.merge(prevPlans, prevRoster, this.data, this.calendar, this.today);
    this.limitChanges(prevLimits).forEach(m => report.add(m));
    this.plans = plans;
    this.setWeek(this.weekOrDefault(this.week.start));
    this.plan = this.planFor(this.week.start);
    this.syncRepo.save(d);
    this.syncPanel.showReport(report, auto);
    this.syncPanel.showSynced(d.ts);
    this.render();
    return report;
  }

  /** Messages about weeks whose acquisition limit changed after the ESPN refresh
   *  (the schedule, the league rule or the way of counting changed). */
  limitChanges(prevLimits) {
    const now = this.limits.limitsOf(Object.keys(prevLimits));
    return Object.keys(prevLimits).filter(w => now[w] !== prevLimits[w]).map(w =>
      `Лимит добавлений на ${this.calendar.rangeLabel(w)}: ${now[w]} (было ${prevLimits[w]}), ${this.limits.gameDays(w)} игр. дн.`);
  }

  /** Ids of players planned to be added on all weeks that are not over. */
  plannedIds() {
    const ids = new Set();
    this._keepPlan();
    Object.keys(this.plans).filter(w => !this.isPastWeek(w)).map(w => this.plans[w]).forEach(w => (w && w.players || [])
      .forEach(p => { if (p.added && p.id) ids.add(p.id); }));
    return [...ids];
  }

  /** The date to ask the server for history from: the start of the first (past) tab. That tab may be missing
   *  until the sync (no schedule for it yet), so the date comes from the calendar, not from the tabs. */
  historyStart() {
    return this.calendar.historyStart(this.today, WEEKS_SHOWN, WEEKS_PAST);
  }

  async liveSync(auto) {
    if (this.syncing) return;
    this.syncing = true;
    this.syncPanel.setBusy(true);
    let failed = false;
    try {
      this.applySyncData(await this.liveApi.fetchData(this.plannedIds(), this.historyStart(), auto), auto);
      this.lastSync = Date.now();
      this.lineups = App.lineupState(auto);   // ask again: the lineup may have changed on ESPN
      this.loadLineups();
    } catch (e) {
      failed = true;
      this.syncPanel.showError(e.message);
    } finally {
      this.syncing = false;
      this.syncPanel.setBusy(false);
    }
    this.transactions.refresh();
    if (failed) this.render();   // the slots are not coming: no longer shown as loading
  }

  /** Loads the ESPN lineups of the week on screen, once per sync; the page does not wait for them. If ESPN does
   *  not answer, the table shows games without slots and a note; opening the week again retries. */
  async loadLineups() {
    const state = this.lineups, { start, days, firstIso, lastIso } = this.week;
    if (!this.live || this.isPastWeek(start) || state.asked.has(start)) return;
    state.asked.add(start);
    state.loading.add(start);
    const isos = days.map(d => d.iso);
    let lu = {};
    try {
      lu = (await this.liveApi.fetchLineups(firstIso, lastIso, state.auto)).lu;
      state.error = '';
    } catch (e) {
      state.asked.delete(start);
      state.error = e.message;
    }
    state.loading.delete(start);
    if (state !== this.lineups) return;   // a newer sync has asked again
    this._takeLineups(isos, lu);
    if (!state.error) this.lineupRepo.save(this.data.teamId, this.data.lineups, this.today);
    this.render();
    this._openAskedDay(true);
  }

  _takeLineups(isos, lu) {
    this.data.setLineups(isos, lu);
    isos.forEach(iso => {
      if (lu[iso]) this.staleMoves.push(...this.moves.settle(iso, lu[iso]).map(x => ({ iso, ...x })));
    });
  }

  /** Reads the lineups of the weeks (Week) from ESPN right now. Returns { start of a week: error } for those not read. */
  async refreshLineups(weeks) {
    const failed = {};
    await Promise.all(weeks.map(async ({ start, days, firstIso, lastIso }) => {
      try {
        const { lu } = await this.liveApi.fetchLineups(firstIso, lastIso, false);
        this._takeLineups(days.map(d => d.iso), lu);
      } catch (e) { failed[start] = e.message; }
    }));
    this.lineupRepo.save(this.data.teamId, this.data.lineups, this.today);
    this.render();
    return failed;
  }

  /** Auto-refresh: only while the tab is on screen and AUTO_SYNC_MS have passed since the last refresh.
   *  A minimized or background tab makes no ESPN requests; on return the data is refreshed if it is stale. */
  autoSync() {
    if (!document.hidden && Date.now() - this.lastSync >= AUTO_SYNC_MS) this.liveSync(true);
  }

  /** If the server answers, loads the plans and turns on ESPN sync. In the cloud the user's team comes first:
   *  until it is chosen (or if the page reloads for another team) nothing is loaded. */
  async detectLive() {
    const ping = await this.liveApi.ping();
    if (!ping || (ping.cloud && !(await this.account.start()))) {
      this.connecting = false;
      this.nav.setOwner(false);
      this.render();
      return;
    }
    this.live = true;
    this.canWrite = !!(ping.write || (this.account.me && this.account.me.write));
    if (this.canWrite) document.querySelectorAll('[data-write]').forEach(el => { el.hidden = false; });
    try { await this.planSync.load(true); } catch (e) { this.syncPanel.showPlansInfo('Планы недоступны: ' + e.message, true); }
    this.nav.setOwner(!!(this.account.me && this.account.me.owner));
    this.render();
    // on page load the server may hand back data another tab got less than 5 minutes ago (auto = reuse allowed)
    this.liveSync(true);
    this.connecting = false;   // from here on this.syncing tells
    setInterval(() => this.autoSync(), AUTO_SYNC_CHECK_MS);
    document.addEventListener('visibilitychange', () => this.autoSync());
    // today's score in the NHL section: the section itself decides whether it is time (games on, shown, on screen)
    setInterval(() => this.nhl.tick(), LIVE_POLL_MS / 4);
    document.addEventListener('visibilitychange', () => this.nhl.tick());
    this.planSync.watch();
  }

  // --- rendering ---
  render() {
    this.slotMenu.hide();   // the cell it belongs to is about to be replaced
    Html.byId('title').textContent = this.week.title;
    Html.byId('teamName').textContent = this.data.teamName;
    Html.byId('reset').hidden = this.isPastWeek(this.week.start);   // nothing to reset in a past week
    Html.byId('reset').disabled = !this.plan.changed;
    this.weekTabs.render();
    this.scoreCard.render();
    this.nhl.render();
    this.todayCard.render();
    const summary = new PlanSummary(this.plan, this.calc, this.limits, this.today, this.week.days.map(d => this.lineupDay(d.iso)));
    this.tiles.render(summary, this.benchNames());
    this.warnings.render(summary, this.data.roster.length === 0);
    this.weekBoard.render();
    this.stepsStrip.render();
    this.matchupPanel.render();
    this.rosterShown = this.roster.render(summary);
    this.lineupBar.render();
    this.agentsShown = this.agents.render();
    this.agents.renderCount();
    this.calendarView.render();
    this.transactions.render();
    this.nav.render();
    this.save();
  }

  /** Search text worth asking the server about: at least SEARCH_MIN_CHARS characters, not searched yet. */
  searchQuery() {
    const q = Html.byId('q').value.trim().toLowerCase();
    return this.live && q.length >= SEARCH_MIN_CHARS && !this.data.searches[q] ? q : '';
  }

  /** Search for players of all teams on ESPN: only once the user typed a name, with a pause after typing. */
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

  /** Opens the free agents of one NHL team, the other filters cleared. */
  showTeamAgents(team) {
    Html.byId('teamf').value = team;
    Html.byId('q').value = '';
    Html.byId('favOnly').checked = false;
    this.agents.setPos('');
    this.agents.days.clear();
    this.renderAgents();
    this.nav.show('agents');
  }

  /** Redraws only the agent list (filters). */
  renderAgents() {
    this.agentsShown = this.agents.render();
  }

  save() {
    if (!this.data.roster.length) return;   // no data yet: an empty plan is not saved
    this._keepPlan();
    this.planRepo.save(this.plans);
    this.moves.dropPast(this.today);
    this.movesRepo.save(this.moves);
    this.planSync.push();
  }

  start() {
    if (this.data.timestamp) this.syncPanel.showStoredTime(this.data.timestamp);
    this.render();
    this._openAskedDay();
    this.detectLive();
  }
}
