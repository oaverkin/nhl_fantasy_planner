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

  /** Three columns; the links open the sections of the main page. */
  static html(s, calendar, today) {
    const link = (section, cls, html) => `<a class="score-card${cls}" href="/#${section}" target="_blank" rel="noopener">${html}</a>`;
    return (s.found ? link('score', '', ScoreCard.cardHtml(s.found, s.days, calendar, today)) : '<div><h3>Матч недели</h3><p class="note">Соперник пока неизвестен</p></div>') +
      (s.today ? link('vs', ' today-card', TodayCard.html(s.today)) : '') +
      `<div class="notes"><h3>Замечания</h3>${WarningsBox.html(s.notes)}</div>`;
  }
}
