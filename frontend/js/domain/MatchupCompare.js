// Day-by-day comparison with the opponent: how many players play in slots and how many sit on the bench.
// Past days as they were (lineups from the ESPN box score), today the opponent's current lineup,
// future days his today's roster in the best lineup. My days are counted from the week's plan.
// IR does not count at all. An injured player outside IR (OUT, IR, SUSP) does not play and goes to the bench; DTD plays.
class MatchupCompare {
  constructor(data, calendar, today) {
    this.data = data;
    this.calendar = calendar;
    this.today = today;
  }

  /** The opponent in the week's matchup: { id, name, roster }, or null without data. */
  opponentOf(weekStart) {
    const op = this.data.opp, id = op.m[String(this.calendar.matchupId(weekStart))];
    const t = id != null && op.t[String(id)];
    return t ? { id: String(id), name: t.n, roster: t.r } : null;
  }

  /**
   * Week days: [{ iso, past, today, me: side, op: side }]; null if the opponent is unknown.
   * Side: { sk, g, benchSk, benchG, names: [{ name, why }] }, why: bench | inj | over | g3.
   */
  days(week, plan) {
    const opp = this.opponentOf(week.start);
    if (!opp) return null;
    const calc = new SlotCalculator(week, this.data), me = String(this.data.teamId);
    return week.days.map((day, d) => {
      const past = this.data.opp.p[day.iso] || {};
      const mine = day.iso < this.today && past[me]
        ? this._fromLineup(past[me], day.iso) : this._fromPlan(calc, plan.players, d);
      let theirs;
      if (day.iso < this.today && past[opp.id]) theirs = this._fromLineup(past[opp.id], day.iso);
      else if (day.iso === this.today) theirs = this._fromCurrent(opp.roster, day.iso);
      else theirs = this._fromBest(calc, opp.roster, day.iso, d);
      return { iso: day.iso, past: day.iso < this.today, today: day.iso === this.today, me: mine, op: theirs };
    });
  }

  /** The week's total by side: { me: {sk, g, bench}, op: {...} }. */
  static totals(days) {
    const sum = k => days.reduce((a, x) => ({
      sk: a.sk + x[k].sk, g: a.g + x[k].g, bench: a.bench + x[k].benchSk + x[k].benchG,
    }), { sk: 0, g: 0, bench: 0 });
    return { me: sum('me'), op: sum('op') };
  }

  static _side() { return { sk: 0, g: 0, benchSk: 0, benchG: 0, names: [] }; }

  _plays(team, iso) { return this.data.schedule.gameDates(team).includes(iso); }

  static _out(inj) { return NOT_PLAYING_INJURIES.includes(inj); }

  /** My day by the plan: the same lineup as in the roster table. */
  _fromPlan(calc, players, d) {
    const c = calc.day(players, d), s = MatchupCompare._side();
    s.sk = c.fF + c.fD + c.util; s.g = c.fG; s.benchSk = c.benchSk; s.benchG = c.benchG;
    if (c.benchSk) s.names.push({ name: null, why: 'over', n: c.benchSk });
    if (c.benchG) s.names.push({ name: null, why: 'g3', n: c.benchG });
    return s;
  }

  /** A past day from the box score: rows [name, pos, team, slot, played]. */
  _fromLineup(rows, iso) {
    const s = MatchupCompare._side();
    rows.forEach(([name, pos, team, slot, played]) => {
      const g = pos === GOALIE_ID;
      if (slot === IR_SLOT_ID) return;
      if (slot === BENCH_SLOT_ID) {
        if (this._plays(team, iso)) { g ? s.benchG++ : s.benchSk++; s.names.push({ name, why: 'bench' }); }
      } else if (played) {
        g ? s.g++ : s.sk++;
      }
    });
    return s;
  }

  /** The opponent today: his current lineup. Rows [name, pos, team, slot, injury]. */
  _fromCurrent(rows, iso) {
    const s = MatchupCompare._side();
    rows.forEach(([name, pos, team, slot, inj]) => {
      if (slot === IR_SLOT_ID || !this._plays(team, iso)) return;
      const g = pos === GOALIE_ID, out = MatchupCompare._out(inj);
      if (slot === BENCH_SLOT_ID) {
        g ? s.benchG++ : s.benchSk++;
        s.names.push({ name, why: out ? 'inj' : 'bench' });
      } else if (!out) {
        g ? s.g++ : s.sk++;
      }
    });
    return s;
  }

  /** The opponent's future day: injured players on the bench, the rest in the best lineup. */
  _fromBest(calc, rows, iso, d) {
    const s = MatchupCompare._side(), healthy = [];
    rows.forEach(([name, pos, team, slot, inj]) => {
      if (slot === IR_SLOT_ID || !this._plays(team, iso)) return;
      if (MatchupCompare._out(inj)) {
        pos === GOALIE_ID ? s.benchG++ : s.benchSk++;
        s.names.push({ name, why: 'inj' });
      } else {
        healthy.push({ name, pos, team, ir: false, added: false, dropped: false });
      }
    });
    const c = this._fromPlan(calc, healthy, d);
    s.sk = c.sk; s.g = c.g; s.benchSk += c.benchSk; s.benchG += c.benchG;
    s.names.push(...c.names);
    return s;
  }
}
