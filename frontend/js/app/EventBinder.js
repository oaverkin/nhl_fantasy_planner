// Connects page event handlers to app actions.
class EventBinder {
  constructor(app) { this.app = app; }

  bind() {
    const a = this.app;
    document.addEventListener('click', e => this.onButton(e));
    document.addEventListener('click', e => this.onDayCell(e));
    Html.byId('grid').addEventListener('click', e => this.onDayHeader(e));
    Html.byId('weeks').addEventListener('click', e => {
      const b = e.target.closest('a[data-w]');
      if (!b || EventBinder.opensElsewhere(e)) return;
      e.preventDefault();
      if (a.nav.current === 'cal') a.calendarView.setOutlook(false);   // a matchup chosen: back from the outlook to it
      if (b.dataset.w !== a.week.start) a.switchWeek(b.dataset.w);
      if (a.nav.weekSection !== a.nav.current) a.nav.show(a.nav.weekSection);
    });
    a.rinkTip.bind();
    a.home.bind();
    a.ownerPanel.bind();
    a.slotMenu.bind();
    a.transactions.bind();
    Html.byId('scoreCard').addEventListener('click', () => a.nav.show('score'));
    Html.byId('todayCard').addEventListener('click', () => a.nav.show('vs'));
    Html.byId('nhlGames').addEventListener('click', e => {
      const b = e.target.closest('button[data-game]');
      if (b) a.nhl.toggle(+b.dataset.game);
    });
    Html.byId('nhlDays').addEventListener('click', e => {
      const b = e.target.closest('button[data-nday]');
      if (b) a.nhl.setDay(+b.dataset.nday);
    });
    Html.byId('calendar').addEventListener('click', e => a.calendarView.onClick(e));
    Html.byId('nav').addEventListener('click', e => {
      const b = e.target.closest('a[data-sec]');
      if (!b || EventBinder.opensElsewhere(e)) return;
      e.preventDefault();
      a.nav.show(b.dataset.sec);
    });
    Html.byId('posf').addEventListener('click', e => {
      const b = e.target.closest('button[data-pos]');
      if (b) { a.agents.setPos(b.dataset.pos); a.renderAgents(); }
    });
    Html.byId('dayf').addEventListener('click', e => {
      const b = e.target.closest('button[data-fday]');
      if (b) { a.agents.toggleDay(b.dataset.fday); a.renderAgents(); }
    });
    ['teamf', 'q', 'hideInj', 'favOnly'].forEach(id =>
      Html.byId(id).addEventListener(id === 'q' ? 'input' : 'change', () => a.renderAgents()));
    Html.byId('q').addEventListener('input', () => a.scheduleSearch());
    Html.byId('reset').addEventListener('click', () => a.resetPlan());
    Html.byId('syncBtn').addEventListener('click', () => a.syncPanel.onSyncButton());
    // the player card closes with Esc or a click outside it
    Html.byId('playerCard').addEventListener('click', e => { if (e.target === e.currentTarget) a.playerCard.close(); });
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (a.espnUpdate.isOpen) a.espnUpdate.close();
      else if (a.espnSwaps.isOpen) a.espnSwaps.close();
      else if (a.playerCard.isOpen) a.playerCard.close();
      else if (a.teamPicker.isOpen) a.teamPicker.close();
    });
    [a.espnUpdate, a.espnSwaps].forEach(d => {
      Html.byId(d.id).addEventListener('click', e => d.onClick(e));
      Html.byId(d.id).addEventListener('change', e => d.onChange(e));
    });
    // cloud version: the league and team picker (the first choice cannot be closed without choosing)
    Html.byId('teamChange').addEventListener('click', () => a.teamPicker.open(false));
    Html.byId('tpLeague').addEventListener('change', () => a.teamPicker.fillTeams());
    Html.byId('tpSave').addEventListener('click', () => a.teamPicker.save());
    Html.byId('tpClose').addEventListener('click', () => a.teamPicker.close());
    Html.byId('teamPicker').addEventListener('click', e => { if (e.target === e.currentTarget) a.teamPicker.close(); });
    document.addEventListener('mouseover', e => this.onStatColumn(e, true));
    document.addEventListener('mouseout', e => this.onStatColumn(e, false));
  }

  /** Ctrl, Shift or Cmd + click on a link: the browser opens a new tab or window itself
   *  (the middle button does not send a click event at all). */
  static opensElsewhere(e) { return e.ctrlKey || e.metaKey || e.shiftKey || e.altKey; }

  /** Under the cursor a season stat column (G, PTS...) is highlighted top to bottom: roster and free agents. */
  onStatColumn(e, on) {
    const cell = e.target.closest('[data-c]');
    if (!cell) return;
    const table = cell.closest('table');
    table.querySelectorAll(`[data-c="${cell.dataset.c}"]`).forEach(c => c.classList.toggle('hc', on));
  }

  /** Row buttons: add, drop, IR, cancel, restore, favorite, column sort, player card. */
  onButton(e) {
    const b = e.target.closest('button[data-a]');
    if (!b) return;
    const a = this.app, action = b.dataset.a, i = +b.dataset.i;
    if (action === 'card') { a.playerCard.open(b.dataset.name, b.dataset.id); return; }
    if (action === 'cardmore') { a.playerCard.toggleMore(); return; }
    if (action === 'cardclose') { a.playerCard.close(); return; }
    if (action === 'sort') { a.agents.sortBy(b.dataset.sort); a.renderAgents(); return; }
    if (action === 'fav') { a.toggleFavorite(b.dataset.name); return; }
    if (action === 'lufill') { a.fillLineup(b.dataset.date ? [b.dataset.date] : undefined); return; }
    if (action === 'espnupdate') { a.espnUpdate.open(); return; }
    if (action === 'espnswaps') { a.espnSwaps.open(); return; }
    if (action === 'stepcancel') { a.cancelStep(b.dataset.w, b.dataset.name, b.dataset.kind); return; }
    if (action === 'stepsfold') { a.stepsStrip.toggle(b.dataset.w); return; }
    if (action === 'steprestore') { a.restoreStep(); return; }
    if (action === 'lureset') { a.resetLineup(); return; }
    if (action === 'closeday') { a.dayPanel.close(b.dataset.date); a.render(); return; }
    a.cancelled = null;   // the plan is changed by hand: the message about the cancelled move is over
    if (action === 'add') {
      a.plan.add(a.data.findPlayer(b.dataset.name), a.week, a.today);
    } else {
      if (!a.plan.players[i]) return;
      if (action === 'drop') a.plan.drop(i, a.week, a.today);
      else if (action === 'undrop') a.plan.undrop(i);
      else if (action === 'remove') a.plan.remove(i);
      else if (action === 'ir') a.plan.toggleIR(i, a.week, a.today);
    }
    a.render();
  }

  /** A click on a date in the header expands or collapses that day's player list. */
  onDayHeader(e) {
    const th = e.target.closest('th.dh');
    if (!th) return;
    this.app.dayPanel.toggle(th.dataset.date);
    this.app.render();
  }

  /** A click on a day in a player's row changes the add, drop or IR date. */
  onDayCell(e) {
    const td = e.target.closest('td[data-day]');
    if (!td) return;
    const a = this.app;
    a.plan.setDay(+td.dataset.i, td.dataset.day);
    a.render();
  }
}
