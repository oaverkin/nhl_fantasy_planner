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
