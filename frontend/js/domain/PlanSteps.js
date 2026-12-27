// What is left to do on ESPN: the planned moves of all unfinished weeks as a list of days.
class PlanSteps {
  /**
   * @param weeks [{ start, plan }] unfinished weeks in order, their plans already carry over earlier weeks
   * @param roster the current ESPN roster: a move ESPN already shows is not a step any more
   * @param today today (ET)
   * @returns [{ iso, week, late, steps: [{ kind, player, due, late }] }] by date; kind is drop, ir, unir or add.
   *  iso is the first day the move counts from, due the last day to make it: waivers are claimed a day earlier.
   */
  static days(weeks, roster, today) {
    const days = new Map(), seen = new Set(), now = new Map(roster.map(r => [r.name, r]));
    weeks.forEach(({ start, plan }) => plan.players.forEach(player => {
      PlanSteps._moves(player, start).filter(m => !PlanSteps._done(m.kind, now.get(player.name))).forEach(move => {
        // an IR move is not carried between weeks: planned on two of them, it is still one step
        const key = move.kind + ' ' + player.name;
        if ((move.kind === 'ir' || move.kind === 'unir') && seen.has(key)) return;
        seen.add(key);
        const due = move.kind === 'add' && player.wv ? DateUtil.addDays(move.iso, -1) : move.iso;
        if (!days.has(move.iso)) days.set(move.iso, { iso: move.iso, week: start, late: false, steps: [] });
        const day = days.get(move.iso), late = due < today;
        day.steps.push({ kind: move.kind, player, due, late });
        day.late = day.late || late;
      });
    }));
    const order = ['drop', 'ir', 'unir', 'add'];   // first make room, then add
    const list = [...days.values()].sort((a, b) => a.iso < b.iso ? -1 : 1);
    list.forEach(d => d.steps.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)));
    return list;
  }

  /**
   * Cancels a planned move. An add goes with its drop, on the later weeks too.
   * @param weeks [{ start, plan }] as in days()
   * @param start the week of the move
   * @returns { name, kind, withDrop, rows: [{ start, i, row }] }: rows are what restore() puts back; null if there is no such move.
   */
  static cancel(weeks, start, name, kind) {
    const here = weeks.find(w => w.start === start), of = w => w.plan.players.findIndex(p => p.name === name && !p.locked);
    const i = here ? of(here) : -1;
    if (i < 0 || !PlanSteps._moves(here.plan.players[i], start).some(m => m.kind === kind)) return null;
    const later = weeks.filter(w => w.start >= start && of(w) >= 0);
    const rows = later.map(w => ({ start: w.start, i: of(w), row: { ...w.plan.players[of(w)] } }));
    if (kind === 'add') {
      later.filter(w => w === here || w.plan.players[of(w)].carried).forEach(w => w.plan.remove(of(w)));
    } else if (kind === 'drop') {
      here.plan.undrop(i);
    } else {   // an IR move planned on several weeks is one step
      later.forEach(w => w.plan.cancelIR(of(w)));
    }
    return { name, kind, withDrop: kind === 'add' && rows.some(r => r.row.dropped), rows };
  }

  /** Puts a cancelled move back into the plans. */
  static restore(weeks, cancelled) {
    cancelled.rows.forEach(({ start, i, row }) => {
      const w = weeks.find(x => x.start === start);
      if (!w) return;
      const list = w.plan.players, now = list.findIndex(p => p.name === row.name);
      if (now >= 0) list[now] = { ...row }; else list.splice(i, 0, { ...row });
    });
  }

  /** Marks the step days that leave too many players on the roster: day.over = how many there are (0: within the limit).
   *  weeks: [{ week: Week, plan }], the same plans the steps were made from. */
  static markOver(days, weeks, today) {
    const over = new Map(weeks.flatMap(({ week, plan }) => PlanSummary.overDays(plan.players, week, today)).map(x => [x.iso, x.n]));
    days.forEach(d => { d.over = over.get(d.iso) || 0; });
    return days;
  }

  /** The planned moves of a plan row: one, or an add and a drop of the same player. Locked rows are already done on ESPN. */
  static _moves(p, weekStart) {
    if (p.locked) return [];
    const moves = [];
    if (p.added) moves.push({ kind: 'add', iso: p.from || weekStart });
    if (p.dropped) moves.push({ kind: 'drop', iso: p.dropFrom || weekStart });
    if (!moves.length && p.irAt) moves.push({ kind: p.ir ? 'ir' : 'unir', iso: p.irAt });
    return moves;
  }

  /** Whether the ESPN roster (the player's row in it, if any) already shows the move. */
  static _done(kind, row) {
    if (kind === 'add') return !!row;
    if (kind === 'drop') return false;   // a drop made on ESPN comes as a locked row; a carried add is not on the roster yet
    return !!row && !!row.ir === (kind === 'ir');
  }
}
