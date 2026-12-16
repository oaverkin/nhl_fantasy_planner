// Подключение обработчиков событий страницы к действиям приложения.
class EventBinder {
  constructor(app) { this.app = app; }

  bind() {
    const a = this.app;
    document.addEventListener('click', e => this.onButton(e));
    document.addEventListener('click', e => this.onDayCell(e));
    Html.byId('grid').addEventListener('click', e => this.onDayHeader(e));
    Html.byId('weeks').addEventListener('click', e => {
      const b = e.target.closest('button[data-w]');
      if (b && b.dataset.w !== a.week.start) a.switchWeek(b.dataset.w);
    });
    Html.byId('scoreCard').addEventListener('click', () => a.scoreCard.toggle());
    ['kind', 'posf', 'sort', 'q', 'hideInj', 'favOnly'].forEach(id =>
      Html.byId(id).addEventListener(id === 'q' ? 'input' : 'change', () => a.renderAgents()));
    Html.byId('q').addEventListener('input', () => a.scheduleSearch());
    Html.byId('openRoster').addEventListener('click', () => { a.statsToggle.toggleAll(a.rosterShown, 'r'); a.render(); });
    Html.byId('openFA').addEventListener('click', () => { a.statsToggle.toggleAll(a.agentsShown, 'f'); a.render(); });
    Html.byId('reset').addEventListener('click', () => a.resetPlan());
    Html.byId('syncBtn').addEventListener('click', () => a.syncPanel.onSyncButton());
  }

  /** Кнопки в строках: «+», «Убрать», «IR», «Отменить», «Вернуть», «+/−» статистики. */
  onButton(e) {
    const b = e.target.closest('button[data-a]');
    if (!b) return;
    const a = this.app, action = b.dataset.a, i = +b.dataset.i;
    if (action === 'stat') { a.statsToggle.toggle(b.dataset.name, b.dataset.c); a.render(); return; }
    if (action === 'fav') { a.toggleFavorite(b.dataset.name); return; }
    if (action === 'closeday') { a.dayPanel.close(b.dataset.date); a.render(); return; }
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

  /** Клик по дате в шапке раскрывает или сворачивает список игроков этого дня. */
  onDayHeader(e) {
    const th = e.target.closest('th.dh');
    if (!th) return;
    this.app.dayPanel.toggle(th.dataset.date);
    this.app.render();
  }

  /** Клик по дню в строке игрока меняет дату добавления, сброса или IR. */
  onDayCell(e) {
    const td = e.target.closest('td[data-day]');
    if (!td) return;
    const a = this.app;
    a.plan.setDay(+td.dataset.i, td.dataset.day);
    a.render();
  }
}
