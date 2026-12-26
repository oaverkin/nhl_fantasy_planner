// "Сводка" of the owner's panel: the running matchup's score, today and the plan's notes, as on the main page (same classes).
class OwnerSummary {
  /**
   * @param d { data: LeagueData, moves: LineupMoves }, settled by OwnerTasks.build
   * @param x { start, week, plan }: the running matchup, the first of OwnerTasks.build's weeks
   * @returns { found, days, today, notes }: MatchupScore.pick, MatchupCompare.days, today's one of them (null if none), texts
   */
  static build({ data, moves }, { start, week, plan }, calendar, today) {
    const days = new MatchupCompare(data, calendar, today).days(week, plan);
    const lineups = week.days.map(({ iso }) => PlanLineup.day(data, plan.players, iso, today, week.firstIso, moves.day(iso)));
    const notes = new PlanSummary(plan, new SlotCalculator(week, data), new AcquisitionLimit(calendar, data), today, lineups).warnings();
    if (week.days.some(({ iso }, d) => iso >= today && !lineups[d])) notes.push('Расстановка с ESPN загружена не полностью: травмированных в слотах проверить нельзя.');
    return { found: MatchupScore.pick(data, calendar, start, today), days, today: (days || []).find(q => q.today) || null, notes };
  }

  /** Three columns; the links open the sections of the main page. injured: { players } or { error }. */
  static html(s, injured, calendar, today) {
    const link = (section, cls, html) => `<a class="score-card${cls}" href="/#${section}" target="_blank" rel="noopener">${html}</a>`;
    return (s.found ? link('score', '', ScoreCard.cardHtml(s.found, s.days, calendar, today)) : '<div><h3>Матч недели</h3><p class="note">Соперник пока неизвестен</p></div>') +
      (s.today ? link('vs', ' today-card', TodayCard.html(s.today)) : '') +
      `<div class="notes"><h3>Замечания</h3>${WarningsBox.html(s.notes)}` +
      `<h3 class="ow-inj" id="injured">Травмированные</h3>${OwnerSummary.injuredHtml(injured, today)}</div>`;
  }

  /** Those who come back first at the top, unknown dates and the rest of the season at the end. */
  static injuredHtml({ players, error }, today) {
    if (error) return `<p class="ow-err" role="alert">Не удалось загрузить: ${Html.text(error)}</p>`;
    if (!players.length) return '<p class="note ow-none">Никого, кроме DTD</p>';
    const rank = p => (p.season ? '9999' : p.back || '9998');
    return [...players].sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0)).map(p =>
      `<div class="ow-us"><div><b>${Html.text(p.name)}</b> <span class="ow-tag b">${Html.text(p.inj)}</span></div><div class="r">` +
      `<small title="Когда объявлено">с ${p.since ? DateUtil.formatDay(p.since) : '—'}</small><small title="Возвращение, оценка ESPN">${OwnerSummary.backText(p, today)}</small></div></div>`).join('');
  }

  static backText({ back, season }, today) {
    if (season) return 'до конца сезона';
    if (!back) return 'срок неизвестен';
    return (back < today ? 'ожидался ' : '≈ ') + DateUtil.formatDay(back);
  }
}
