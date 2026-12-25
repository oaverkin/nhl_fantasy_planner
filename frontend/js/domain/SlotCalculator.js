// Slot filling by day: how many games land in slots and how many on the bench.
class SlotCalculator {
  constructor(week, data) {
    this.week = week;
    this.data = data;
  }

  gameIndexes(player) { return this.data.schedule.gameIndexes(player.team, this.week); }

  /** Players who have a game on day number d and can take a slot: on the roster that day and not in IR. */
  playing(players, d) {
    const iso = this.week.days[d].iso;
    return players.filter(p => PlayerRules.presentOn(p, iso, this.week.firstIso) && !PlayerRules.isIR(p, iso) && this.gameIndexes(p).includes(d));
  }

  /** Slot state on day number d. */
  day(players, d) {
    const L = SLOT_LIMITS, c = { F: 0, D: 0, G: 0 };
    this.playing(players, d).forEach(p => { c[PlayerRules.group(p)]++; });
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

  /**
   * Who takes the slots counted by day(): { F, D, U, G, bench }, lists of players as long as fF, fD, util, fG and the bench.
   * kindOf(p): the player's place on ESPN ('F', 'D', 'U', 'G', 'bench', 'ir') or '' if unknown; he keeps it where the
   * plan's lineup allows, and those benched on ESPN are the last to get a slot.
   */
  seats(players, d, kindOf = () => '') {
    const c = this.day(players, d), out = { F: [], D: [], U: [], G: [], bench: [] }, over = [];
    const rank = (p, own) => ({ [own]: 0, U: 1, '': 2, bench: 3, ir: 4 })[kindOf(p)] ?? 2;
    const sorted = (list, own) => [...list].sort((a, b) => rank(a, own) - rank(b, own));
    const all = this.playing(players, d);
    [['F', c.fF], ['D', c.fD], ['G', c.fG]].forEach(([g, n]) => {
      let list = all.filter(p => PlayerRules.group(p) === g);
      if (g !== 'G') {   // UTIL on ESPN stays in UTIL if his own slots are full without him
        const keep = list.filter(p => kindOf(p) === 'U').slice(0, Math.min(list.length - n, c.util - out.U.length));
        out.U.push(...keep);
        list = list.filter(p => !keep.includes(p));
      }
      list = sorted(list, g);
      out[g] = list.slice(0, n);
      (g === 'G' ? out.bench : over).push(...list.slice(n));
    });
    const rest = sorted(over, 'U'), room = c.util - out.U.length;
    out.U.push(...rest.slice(0, room));
    out.bench.unshift(...rest.slice(room));
    return out;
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
