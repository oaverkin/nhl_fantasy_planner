// "Today" card above the roster: today's games in slots, mine against the opponent's, and who sits on the bench.
// Always about today (the current matchup), whatever week is selected; a click opens the opponent section.
class TodayCard {
  constructor(app) { this.app = app; }

  render() {
    const a = this.app, card = Html.byId('todayCard');
    const start = a.calendar.weekContaining(a.today, a.weeks);
    const x = start && (a.compareFor(start) || []).find(d => d.today);
    card.hidden = !x;
    if (x) card.innerHTML = TodayCard.html(x);
  }

  /** The card's content. x: today in MatchupCompare.days; data: given where the card is not a button itself (the Home section),
   *  then the players and the section it leads to are links. */
  static html(x, data) {
    const me = x.me.sk + x.me.g, op = x.op.sk + x.op.g;
    const lead = me > op ? 'pos' : me < op ? 'neg' : '';
    const bench = [['у вас', x.me], ['у соперника', x.op]].filter(([, s]) => s.names.length)
      .map(([who, s]) => `<span class="o">Скамейка ${who}: ${s.names.map(n => MatchupPanel.nameText(n, data)).join(', ')}</span>`).join('');
    return `<h3>Сегодня, ${PlanSummary.dayLabel(x.iso)}</h3>` +
      (me + op
        ? `<span class="score"><b class="${lead}">${me} : ${op}</b><span class="o">игр в слотах<br>вы : соперник</span></span>` +
          `<span class="o">Полевые <b>${x.me.sk}</b> : ${x.op.sk} · вратари <b>${x.me.g}</b> : ${x.op.g}</span>` +
          (bench || '<span class="o">Все с игрой стоят в слотах</span>')
        : '<span class="o">Сегодня у обеих команд игр нет</span>') +
      (data ? '<a class="more" href="#vs">Против соперника</a>' : '<span class="more">Против соперника</span>');
  }
}
