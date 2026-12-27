// The summary of "Главная" (HomeSection): the running matchup's score, today with its rink and the plan's notes, as on the main page (same classes).
class OwnerSummary {
  /**
   * @param d { data: LeagueData, moves: LineupMoves }, settled by OwnerTasks.build
   * @param x { start, week, plan }: the running matchup, the first of OwnerTasks.build's weeks
   * @returns { found, days, today, rink, notes, hurt }: MatchupScore.pick, MatchupCompare.days, today's one of them (null if none),
   *  today's rink (markup, '' if the matchup has no such day or the NHL has a break), texts, names of the players in them
   */
  static build({ data, moves }, { start, week, plan }, calendar, today) {
    const days = new MatchupCompare(data, calendar, today).days(week, plan);
    const lineups = week.days.map(({ iso }) => PlanLineup.day(data, plan.players, iso, today, week.firstIso, moves.day(iso)));
    const calc = new SlotCalculator(week, data), summary = new PlanSummary(plan, calc, new AcquisitionLimit(calendar, data), today, lineups), notes = summary.warnings();
    if (week.days.some(({ iso }, d) => iso >= today && !lineups[d])) notes.push('Расстановка с ESPN загружена не полностью: травмированных в слотах проверить нельзя.');
    const d = week.days.findIndex(x => x.iso === today), lineup = lineups[d] || EspnLineup.day(data, today, today);
    const rink = d < 0 || data.isOffDay(today, start) ? '' : WeekBoard.rinkHtml(calc.day(plan.players, d), WeekBoard.tips(data, calc, plan.players, lineup, today, d));
    return { found: MatchupScore.pick(data, calendar, start, today), days, today: (days || []).find(q => q.today) || null, rink, notes, hurt: summary.injured.map(x => x.name) };
  }

  /** Three columns; the links open the other sections. injured: { players } or { error }; data: LeagueData with the players' ids. */
  static html(s, injured, calendar, today, data) {
    return (s.found ? `<a class="score-card" href="#score">${ScoreCard.cardHtml(s.found, s.days, calendar, today)}</a>` : '<div><h3>Матч недели</h3><p class="note">Соперник пока неизвестен</p></div>') +
      OwnerSummary.todayHtml(s, today, data) +
      `<div class="notes"><h3>Замечания</h3>${WarningsBox.html(s.notes, m => OwnerSummary.noteHtml(m, s.hurt, data))}` +
      `<h3 class="ow-inj">Травмированные</h3>${OwnerSummary.injuredHtml(injured, today)}</div>`;
  }

  static todayHtml(s, today, data) {
    if (!s.today && !s.rink) return '';
    return `<div class="score-card today-card ow-today"><div>${s.today ? TodayCard.html(s.today, data) : `<h3>Сегодня, ${PlanSummary.dayLabel(today)}</h3>`}</div>` +
      (s.rink ? `<div class="wb-d today">${s.rink}</div>` : '') + '</div>';
  }

  /** A note starts with the player's name if it is about one: «Name (IR) сейчас не играет…». */
  static noteHtml(text, names, data) {
    const name = names.find(n => text.startsWith(n + ' ('));
    return name ? PlayerCard.link(data, name) + Html.text(text.slice(name.length)) : Html.text(text);
  }

  /** Those who come back first at the top, unknown dates and the rest of the season at the end. */
  static injuredHtml({ players, error }, today) {
    if (error) return `<p class="ow-err" role="alert">Не удалось загрузить: ${Html.text(error)}</p>`;
    if (!players.length) return '<p class="note ow-none">Никого, кроме DTD</p>';
    const rank = p => (p.season ? '9999' : p.back || '9998');
    return [...players].sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0)).map(p =>
      `<div class="ow-us"><div>${PlayerCard.boldLink({ idOf: () => p.id }, p.name)} <span class="ow-tag b">${Html.text(p.inj)}</span></div><div class="r">` +
      `<small title="Когда объявлено">с ${p.since ? DateUtil.formatDay(p.since) : '—'}</small><small title="Возвращение, оценка ESPN">${OwnerSummary.backText(p, today)}</small></div></div>`).join('');
  }

  static backText({ back, season }, today) {
    if (season) return 'до конца сезона';
    if (!back) return 'срок неизвестен';
    return (back < today ? 'ожидался ' : '≈ ') + DateUtil.formatDay(back);
  }
}
