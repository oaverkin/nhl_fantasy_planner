// Summary numbers of the week's plan for the tiles and warnings.
class PlanSummary {
  constructor(plan, calc, limits, today) {
    const P = plan.players, week = calc.week;
    this.total = calc.weekTotal(P);
    this.bench = calc.benchTotal(P);
    // Days with games on the bench: { iso, past, sk, g, G }, G = goalies with a game that day.
    this.benchDays = calc.days(P).map((c, d) => ({ iso: week.days[d].iso, past: week.days[d].iso < today, sk: c.benchSk, g: c.benchG, G: c.G }))
      .filter(x => x.sk + x.g);
    this.benchAhead = this.benchDays.filter(x => !x.past).reduce((s, x) => s + x.sk + x.g, 0);   // can still be fixed
    this.remaining = calc.remaining(P, today);
    this.used = limits.used(week.start);
    this.planned = plan.plannedAdds;
    this.adds = this.used + this.planned;
    this.limit = limits.limit(week.start);
    this.activeCount = plan.active.length;
    this.irCount = plan.irPlayers.length;
    this.overDays = PlanSummary.overDays(P, week, today);
  }

  get addsOver() { return this.adds > this.limit; }
  get activeOver() { return this.activeCount > SLOT_LIMITS.ACTIVE; }
  get irOver() { return this.irCount > SLOT_LIMITS.IR; }

  /** Days from today on with too many players on the roster (added before someone is dropped): [{ iso, n }]. */
  static overDays(players, week, today) {
    return week.days.filter(d => d.iso >= today)
      .map(({ iso }) => ({ iso, n: players.filter(p => PlayerRules.presentOn(p, iso, week.firstIso) && !PlayerRules.isIR(p, iso)).length }))
      .filter(x => x.n > SLOT_LIMITS.ACTIVE);
  }

  /** «Пт 25 декабря» */
  static dayLabel(iso) { return WEEKDAYS[DateUtil.weekdayIndex(iso)] + ' ' + DateUtil.formatDay(iso); }

  /** Warning texts. */
  warnings() {
    const m = [];
    if (this.addsOver) {
      m.push(`Добавлений ${this.adds} (${this.used} уже сделано + ${this.planned} в плане), а лимит на эту неделю — ${this.limit}. Уберите ${this.adds - this.limit} из плана.`);
    }
    if (this.activeOver) m.push(`В составе ${this.activeCount} игроков при максимуме ${SLOT_LIMITS.ACTIVE}. Уберите кого-то или переместите в IR.`);
    else if (this.overDays.length) {   // the week ends within the limit, but some days on the way do not
      const { iso, n } = this.overDays[0];
      m.push(`${PlanSummary.dayLabel(iso)}: в составе ${n} игроков при максимуме ${SLOT_LIMITS.ACTIVE}. Добавьте игрока позже или уберите кого-то раньше.`);
    }
    if (this.irOver) m.push(`В IR ${this.irCount} игроков, мест только ${SLOT_LIMITS.IR}.`);
    // only today and later: past days can't be changed
    this.benchDays.filter(x => !x.past).forEach(x => {
      const day = PlanSummary.dayLabel(x.iso);
      if (x.g) m.push(`${day}: играют ${x.G} вратаря при ${SLOT_LIMITS.G} слотах G, ${x.g} сядет на скамейку.`);
      if (x.sk) m.push(`${day}: ${x.sk} ${x.sk === 1 ? 'полевой с игрой не влезает' : 'полевых с игрой не влезают'} в слоты F/D/UTIL и ${x.sk === 1 ? 'сядет' : 'сядут'} на скамейку.`);
    });
    return m;
  }
}
