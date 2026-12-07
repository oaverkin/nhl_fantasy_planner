// Вкладки недель: «Прошлая», «Текущая», «Следующая», «Через 2 нед.»...
class WeekTabs {
  constructor(app) { this.app = app; }

  render() {
    const a = this.app, cur = a.weeks.findIndex(w => a.today >= w && a.today <= a.calendar.end(w));
    Html.byId('weeks').innerHTML = a.weeks.map((w, i) => {
      const label = cur < 0 ? 'Неделя ' + (i + 1) : i === cur ? 'Текущая' : i < cur ? (i === cur - 1 ? 'Прошлая' : (cur - i) + ' нед. назад')
        : i === cur + 1 ? 'Следующая' : 'Через ' + (i - cur) + ' нед.';
      return `<button type="button" role="tab" aria-selected="${w === a.week.start}" class="${w === a.week.start ? 'on' : ''}" data-w="${w}">${label}<small>${a.calendar.rangeLabel(w)} · ${a.limits.gameDays(w)} игр. дн. · лимит ${a.limits.limit(w)}</small>${this.vsHtml(w)}</button>`;
    }).join('');
  }

  /** «vs Соперник · 64:64» по плану этой недели; пусто, если соперник неизвестен. */
  vsHtml(w) {
    const a = this.app, opp = a.compare.opponentOf(w), days = opp && a.compareFor(w);
    if (!days) return '';
    const t = MatchupCompare.totals(days);
    return `<small class="vs">vs ${Html.text(opp.name)} · ${t.me.sk}:${t.op.sk}</small>`;
  }
}
