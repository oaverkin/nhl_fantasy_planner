// Week links in the side menu (real links, so a week can be opened in a new browser tab): "Тур 14 (28 Декабря – 3 Января)"; the running one is marked "текущий".
class WeekTabs {
  constructor(app) { this.app = app; }

  render() {
    const a = this.app, current = a.calendar.weekContaining(a.today, a.weeks);
    Html.byId('weeks').innerHTML = a.shownWeeks().map(w => {
      return `<a href="${a.nav.hrefFor(a.nav.current, w)}" aria-current="${w === a.week.start}" class="${w === a.week.start ? 'on' : ''}" data-w="${w}">${a.calendar.title(w)}<small>${w === current ? 'текущий · ' : ''}${a.limits.gameDays(w)} игр. дн. · лимит ${a.limits.limit(w)}</small>${this.vsHtml(w)}</a>`;
    }).join('');
    if (this.shown !== a.week.start) SectionNav.reveal(Html.byId('weeks'));
    this.shown = a.week.start;
  }

  /** "vs Соперник · 64:64" by this week's plan; empty if the opponent is unknown. */
  vsHtml(w) {
    const a = this.app, opp = a.compare.opponentOf(w), days = opp && a.compareFor(w);
    if (!days) return '';
    const t = MatchupCompare.totals(days);
    return `<small class="vs">vs ${Html.text(opp.name)} · ${t.me.sk}:${t.op.sk}</small>`;
  }
}
