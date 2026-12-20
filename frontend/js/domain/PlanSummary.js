// Summary numbers of the week's plan for the tiles and warnings.
class PlanSummary {
  constructor(plan, calc, limits, today) {
    const P = plan.players, week = calc.week;
    this.total = calc.weekTotal(P);
    this.bench = calc.benchTotal(P);
    this.remaining = calc.remaining(P, today);
    this.used = limits.used(week.start);
    this.planned = plan.plannedAdds;
    this.adds = this.used + this.planned;
    this.limit = limits.limit(week.start);
    this.activeCount = plan.active.length;
    this.irCount = plan.irPlayers.length;
  }

  get addsOver() { return this.adds > this.limit; }
  get activeOver() { return this.activeCount > SLOT_LIMITS.ACTIVE; }
  get irOver() { return this.irCount > SLOT_LIMITS.IR; }

  /** Warning texts. */
  warnings() {
    const m = [];
    if (this.addsOver) {
      m.push(`Добавлений ${this.adds} (${this.used} уже сделано + ${this.planned} в плане), а лимит на эту неделю — ${this.limit}. Уберите ${this.adds - this.limit} из плана.`);
    }
    if (this.activeOver) m.push(`В составе ${this.activeCount} игроков при максимуме ${SLOT_LIMITS.ACTIVE}. Уберите кого-то или переместите в IR.`);
    if (this.irOver) m.push(`В IR ${this.irCount} игроков, мест только ${SLOT_LIMITS.IR}.`);
    return m;
  }
}
