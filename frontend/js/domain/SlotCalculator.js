// Slot filling by day: how many games land in slots and how many on the bench.
class SlotCalculator {
  constructor(week, data) {
    this.week = week;
    this.data = data;
  }

  gameIndexes(player) { return this.data.schedule.gameIndexes(player.team, this.week); }

  /** Slot state on day number d. */
  day(players, d) {
    const L = SLOT_LIMITS, iso = this.week.days[d].iso, c = { F: 0, D: 0, G: 0 };
    players.forEach(p => {
      if (PlayerRules.presentOn(p, iso, this.week.firstIso) && !PlayerRules.isIR(p, iso) && this.gameIndexes(p).includes(d)) {
        c[PlayerRules.group(p)]++;
      }
    });
    const fF = Math.min(c.F, L.F), fD = Math.min(c.D, L.D);
    const util = Math.min(L.U, (c.F - fF) + (c.D - fD));
    const fG = Math.min(c.G, L.G);
    return {
      F: c.F, D: c.D, G: c.G, fF, fD, util, fG,
      benchSk: c.F + c.D - fF - fD - util, benchG: c.G - fG,
      freeSk: L.F + L.D + L.U - fF - fD - util, freeG: L.G - fG,
      played: fF + fD + util + fG,
    };
  }

  /** Whether one more player with a game that day would get a slot: { F, D, G } by the day's state. */
  static roomFor(c) {
    const util = c.util < SLOT_LIMITS.U;
    return { F: c.fF < SLOT_LIMITS.F || util, D: c.fD < SLOT_LIMITS.D || util, G: c.freeG > 0 };
  }

  days(players) { return this.week.days.map((_, d) => this.day(players, d)); }

  weekTotal(players) { return this.week.days.reduce((s, _, d) => s + this.day(players, d).played, 0); }

  benchTotal(players) {
    return this.week.days.reduce((s, _, d) => { const c = this.day(players, d); return s + c.benchSk + c.benchG; }, 0);
  }

  /** Games in slots over the remaining (not played) days. */
  remaining(players, today) {
    return this.week.days.reduce((a, x, d) => a + (x.iso < today ? 0 : this.day(players, d).played), 0);
  }

  /** How many games in slots a player adds or brings (the difference with the roster without him). */
  contribution(players, player) {
    const without = players.map(q => q === player ? { ...q, dropped: true } : q);
    return this.weekTotal(players) - this.weekTotal(without);
  }
}
