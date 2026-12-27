// Summary numbers of the week's plan for the tiles and warnings.
class PlanSummary {
  /** lineups: PlanLineup days of the week (null: over or not loaded); only for the note about the injured, not for the numbers. */
  constructor(plan, calc, limits, today, lineups = []) {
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
    this.injured = PlanSummary.injuredInSlots(lineups);
  }

  get addsOver() { return this.adds > this.limit; }
  get activeOver() { return this.activeCount > SLOT_LIMITS.ACTIVE; }
  /** The fullest day still ahead, { iso, n }, if it is over the limit and above the week's final count; otherwise null. */
  get worstDay() {
    const worst = this.overDays.reduce((a, x) => !a || x.n > a.n ? x : a, null);
    return worst && worst.n > this.activeCount ? worst : null;
  }
  get irOver() { return this.irCount > SLOT_LIMITS.IR; }

  /** Days from today on with too many players on the roster (added before someone is dropped): [{ iso, n }]. */
  static overDays(players, week, today) {
    return week.days.filter(d => d.iso >= today)
      .map(({ iso }) => ({ iso, n: players.filter(p => PlayerRules.presentOn(p, iso, week.firstIso) && !PlayerRules.isIR(p, iso)).length }))
      .filter(x => x.n > SLOT_LIMITS.ACTIVE);
  }

  /**
   * Who takes a slot on a day of his team's game but does not play (OUT, IR, SUSP): [{ name, inj, days: [iso] }].
   * Not after the game has started: he cannot be moved any more.
   */
  static injuredInSlots(lineups) {
    const out = new Map();
    lineups.filter(Boolean).forEach(day => day.rows
      .filter(r => EspnLineup.inSlot(r) && r.plays && r.out && !r.started)
      .forEach(r => {
        if (!out.has(r.name)) out.set(r.name, { name: r.name, inj: r.inj, days: [] });
        out.get(r.name).days.push(day.iso);
      }));
    return [...out.values()];
  }

  /** Neighbouring over-limit days with the same count as one range: [{ from, to, n }]. */
  static overRanges(overDays) {
    const out = [];
    overDays.forEach(({ iso, n }) => {
      const last = out[out.length - 1];
      if (last && last.n === n && DateUtil.addDays(last.to, 1) === iso) last.to = iso;
      else out.push({ from: iso, to: iso, n });
    });
    return out;
  }

  /** A range of days with weekdays, the month once at the end; a single day is a plain day label. */
  static rangeLabel(from, to) {
    if (from === to) return PlanSummary.dayLabel(from);
    const sameMonth = from.slice(0, 7) === to.slice(0, 7);
    return (sameMonth ? PlanSummary.shortLabel(from) : PlanSummary.dayLabel(from)) + ' – ' + PlanSummary.dayLabel(to);
  }

  /** Weekday and day of the month. */
  static shortLabel(iso) { return WEEKDAYS[DateUtil.weekdayIndex(iso)] + ' ' + DateUtil.parse(iso).getUTCDate(); }

  /** Weekday, day and month. */
  static dayLabel(iso) { return WEEKDAYS[DateUtil.weekdayIndex(iso)] + ' ' + DateUtil.formatDay(iso); }

  /** Warning texts, plain (not markup). */
  warnings() {
    const m = [];
    if (this.addsOver) {
      m.push(`Добавлений ${this.adds} (${this.used} уже сделано + ${this.planned} в плане), а лимит на эту неделю — ${this.limit}. Уберите ${this.adds - this.limit} из плана.`);
    }
    if (this.activeOver) m.push(`В составе ${this.activeCount} игроков при максимуме ${SLOT_LIMITS.ACTIVE}. Уберите кого-то или переместите в IR.`);
    else {   // the week ends within the limit, but some days on the way may not
      PlanSummary.overRanges(this.overDays).forEach(({ from, to, n }) =>
        m.push(`${PlanSummary.rangeLabel(from, to)}: в составе ${n} игроков при максимуме ${SLOT_LIMITS.ACTIVE}. Добавьте игрока позже или уберите кого-то раньше.`));
    }
    if (this.irOver) m.push(`В IR ${this.irCount} игроков, мест только ${SLOT_LIMITS.IR}.`);
    this.injured.forEach(({ name, inj, days }) =>
      m.push(`${name} (${inj}) сейчас не играет, но стоит в слоте: ${days.map(PlanSummary.dayLabel).join(', ')}. Посадите его на скамейку или переведите в IR.`));
    // only today and later: past days can't be changed
    this.benchDays.filter(x => !x.past).forEach(x => {
      const day = PlanSummary.dayLabel(x.iso);
      if (x.g) m.push(`${day}: играют ${x.G} вратаря при ${SLOT_LIMITS.G} слотах G, ${x.g} сядет на скамейку.`);
      if (x.sk) m.push(`${day}: ${x.sk} ${x.sk === 1 ? 'полевой с игрой не влезает' : 'полевых с игрой не влезают'} в слоты F/D/UTIL и ${x.sk === 1 ? 'сядет' : 'сядут'} на скамейку.`);
    });
    return m;
  }
}
