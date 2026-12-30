// One week's plan: the roster with adds, drops and IR. Kept in localStorage.
class WeekPlan {
  constructor(players = []) { this.players = players; }

  /** The current ESPN roster. Players who arrived during the week count from their arrival date;
   *  players dropped this week (drops) stay in the list as "ghosts" until the drop day; a player gone from
   *  the week's first day played no day of it and is not shown at all.
   *  weekEnd is for moves ESPN applies tomorrow: a player arriving after the week's end is not in it,
   *  a player leaving after its end plays the whole week. */
  static fresh(roster, weekStart, drops = [], weekEnd = '9999-12-31') {
    return new WeekPlan([...WeekPlan._rosterRows(roster, weekStart, weekEnd), ...drops.filter(g => WeekPlan._playedIn(g, weekStart)).map(g => ({ ...g }))]);
  }

  /** The plan of a week that is not over: the saved one (or a fresh one if fresh) from the current roster, with players dropped
   *  during the week and with adds, drops and IR moves planned on earlier (not finished) weeks.
   *  plans: { week: WeekPlan }, weeks: starts of the weeks in order, data: LeagueData. */
  static forWeek(start, { plans, weeks, data, calendar, today }, fresh = false) {
    const end = calendar.end(start), drops = data.dropsFor(start, end);
    const earlier = weeks.filter(w => w < start && !calendar.isPast(w, today)).map(w => plans[w]);
    const base = (!fresh && plans[start]) || WeekPlan.fresh(data.roster, start, drops, end);
    return base.withDrops(drops, data.roster, start, end).carryFrom(earlier, data.roster, start, end);
  }

  /** A dropped player's ghost has days in the week: he left after its first day. */
  static _playedIn(ghost, weekStart) { return ghost.dropFrom > weekStart; }

  static _rosterRows(roster, weekStart, weekEnd) {
    return roster.map(p => WeekPlan._fromRoster(p, weekStart, weekEnd)).filter(Boolean);
  }

  /** A plan row from a roster row, or null if the player is not on the roster this week. */
  static _fromRoster(p, weekStart, weekEnd = '9999-12-31') {
    if (p.acq && p.acq > weekEnd) return null;
    if (p.out && p.out <= weekStart) return null;
    const row = { ...p, ir0: p.ir, from: (p.acq && p.acq > weekStart) ? p.acq : undefined, added: false, dropped: false };
    delete row.out;
    if (p.out && p.out <= weekEnd) { row.dropped = true; row.dropFrom = p.out; row.locked = true; }   // already done on ESPN
    return row;
  }

  /** A past week as it was on ESPN: roster by day from box scores (lineups: { date: rows
   *  [name, pos, team, slot, played] }). Players who came and left during the week get "from day" and
   *  "dropped from day", an IR change gets irAt. All rows are locked: the past cannot change. null without data. */
  static fromLineups(week, lineups) {
    const byName = new Map();
    week.days.forEach(({ iso }) => (lineups[iso] || []).forEach(([name, pos, team, slot]) => {
      if (!byName.has(name)) byName.set(name, { name, pos: +pos, team: +team, days: [] });
      byName.get(name).days.push({ iso, ir: slot === IR_SLOT_ID });
    }));
    if (!byName.size) return null;
    return new WeekPlan([...byName.values()].map(({ name, pos, team, days }) => {
      const first = days[0], last = days[days.length - 1];
      const p = { name, pos, team, ir: last.ir, ir0: first.ir, added: false, dropped: false, locked: true };
      if (first.iso > week.firstIso) p.from = first.iso;
      if (last.iso < week.lastIso) { p.dropped = true; p.dropFrom = DateUtil.addDays(last.iso, 1); }
      if (p.ir !== p.ir0) {
        let k = days.length - 1;
        while (k > 0 && days[k - 1].ir === p.ir) k--;
        p.irAt = days[k].iso;
      }
      return p;
    }));
  }

  /** A copy of the plan where nothing can change (for a past week without box score data). */
  locked() {
    return new WeekPlan(this.players.map(p => { const q = { ...p, locked: true }; delete q.edit; return q; }));
  }

  /**
   * Brings drops already made on ESPN into a saved plan: drops (ghosts of players gone during the week) and
   * roster players ESPN lets go later this week (roster, with weekStart/weekEnd). What ESPN did wins over the plan:
   * a planned drop of the same player is replaced by the locked ESPN row with ESPN's date.
   * A player gone from the week's first day played no day of it: his row is removed.
   */
  withDrops(drops, roster = [], weekStart = '', weekEnd = '9999-12-31') {
    const leaving = roster.map(p => WeekPlan._fromRoster(p, weekStart, weekEnd)).filter(p => p && p.locked);
    [...drops, ...leaving].forEach(g => {
      const k = this.players.findIndex(p => p.name === g.name && !p.added);
      if (!WeekPlan._playedIn(g, weekStart)) { if (k >= 0) this.players.splice(k, 1); }
      else if (k < 0) this.players.push({ ...g });
      else if (!this.players[k].locked) this.players[k] = { ...g };
    });
    return this;
  }

  /** Carries over what is planned on earlier weeks (earlier: their plans in order):
   *  players dropped there are no longer shown here, players added there are on the roster from the week's start,
   *  players moved to IR or back there are so from the week's start.
   *  Carried adds are marked carried: if the action was cancelled on the earlier week,
   *  the next call returns everything to the ESPN roster. */
  carryFrom(earlier, roster, weekStart, weekEnd = '9999-12-31') {
    const dropped = new Set(), added = new Map(), ir = new Map();   // ir: { name: in IR after the earlier weeks }
    earlier.forEach(w => (w && w.players || []).forEach(p => {
      if (p.locked) return;   // already happened on ESPN, the roster reflects it
      if (p.dropped) ir.delete(p.name); else if (p.added || p.irAt) ir.set(p.name, !!p.ir);
      if (p.dropped) { dropped.add(p.name); added.delete(p.name); }
      else if (p.added) { added.set(p.name, p); dropped.delete(p.name); }
    }));
    const gone = new Set(roster.filter(r => r.out && r.out <= weekStart).map(r => r.name));   // left on ESPN before the week
    this.players = this.players.filter(p =>
      p.added || p.locked || (!gone.has(p.name) && !dropped.has(p.name) && !(p.carried && !added.has(p.name))));
    WeekPlan._rosterRows(roster, weekStart, weekEnd).forEach(r => {
      if (!dropped.has(r.name) && !this.players.some(p => p.name === r.name)) this.players.push(r);
    });
    added.forEach((p, name) => {
      if (this.players.some(q => q.name === name)) return;
      this.players.push({ name, id: p.id, pos: p.pos, team: p.team, ir: false, ir0: false, added: false, dropped: false, carried: true });
    });
    this._startIR(ir, roster);
    return this;
  }

  /** Whether each player starts the week in IR: as the earlier weeks leave him (moved: { name: in IR }), otherwise as on ESPN.
   *  irCarried marks a state ESPN does not have yet. The week's own move to the state he is already in is not a move any more. */
  _startIR(moved, roster) {
    const real = new Map(roster.map(r => [r.name, !!r.ir]));
    this.players.forEach(p => {
      if (p.locked || p.added) return;
      delete p.irCarried;
      if (!moved.has(p.name) && !real.has(p.name)) return;
      const ir = moved.has(p.name) ? moved.get(p.name) : real.get(p.name);
      if (ir !== !!real.get(p.name)) p.irCarried = true;
      p.ir0 = ir;
      if (p.irAt && !!p.ir !== ir) return;
      p.ir = ir;
      delete p.irAt;
      if (p.edit === 'ir') delete p.edit;
    });
  }

  static fromJSON(o) { return o && o.players ? new WeekPlan(o.players) : null; }

  toJSON() { return { players: this.players }; }

  // --- queries ---
  get kept() { return this.players.filter(p => !p.dropped); }
  get active() { return this.kept.filter(p => !p.ir); }
  get irPlayers() { return this.kept.filter(p => p.ir); }
  /** Adds from free agents, those dropped later in the week too: the add is used up all the same.
   *  Another team's player (ot, a trade) does not use the limit. */
  get plannedAdds() { return this.players.filter(p => p.added && !p.ot).length; }

  /** Something is planned here that ESPN does not have: an add, a drop or an IR move (done on ESPN = locked). */
  get changed() { return this.players.some(p => !p.locked && !!(p.added || p.dropped || p.irAt)); }

  /** On the roster by the plan, or added and dropped again this week: he cannot be added a second time. */
  has(name) { return this.players.some(p => p.name === name && (!p.dropped || (p.added && !p.locked))); }

  // --- actions ---
  add(pool, week, today) {
    if (!pool || this.has(pool.name)) return;
    const p = {
      name: pool.name, id: pool.id, pos: pool.pos, team: pool.team, ir: false, ir0: false,
      added: true, dropped: false, wv: pool.wv, from: week.addFrom(pool, today), edit: 'from',
    };
    if (pool.ot) p.ot = pool.ot;   // another league team's player: into the plan through a trade
    this.players.push(p);
  }

  /** The first day the player can be dropped from: a planned add plays one day at least. '' if that is after the week. */
  static firstDrop(p, week, today) {
    const day = week.defaultDay(today), next = p.added && p.from ? DateUtil.addDays(p.from, 1) : day;
    const first = next > day ? next : day;
    return first > week.lastIso ? '' : first;
  }

  drop(i, week, today) {
    const p = this.players[i], from = WeekPlan.firstDrop(p, week, today);
    if (!from) return;
    p.dropped = true; p.dropFrom = from; p.edit = 'drop';
  }

  undrop(i) {
    const p = this.players[i];
    p.dropped = false; delete p.dropFrom;
    if (p.added) p.edit = 'from';   // his add day can be moved again
    else if (p.edit === 'drop') delete p.edit;
  }

  /** Cancelling an add: removes the player from the plan entirely. */
  remove(i) { this.players.splice(i, 1); }

  toggleIR(i, week, today) {
    const p = this.players[i];
    if (!p.irAt) { p.ir0 = p.ir; p.irAt = week.defaultDay(today); }
    p.ir = !p.ir;
    if (p.ir === p.ir0) { delete p.irAt; if (p.edit === 'ir') delete p.edit; } else p.edit = 'ir';
  }

  /** Cancels a planned IR move. */
  cancelIR(i) {
    const p = this.players[i];
    if (!p.irAt) return;
    p.ir = !p.ir; delete p.irAt;
    if (p.edit === 'ir') delete p.edit;
  }

  /** Whether the date the player is "editing" can be moved to that day: a planned add is dropped after he comes. */
  static canSet(p, iso) { return !!p.edit && !(p.edit === 'drop' && p.added && p.from && iso <= p.from); }

  /** Sets the date for what the player is "editing" now (add, drop or IR). */
  setDay(i, iso) {
    const p = this.players[i];
    if (!p || !WeekPlan.canSet(p, iso)) return;
    if (p.edit === 'from') p.from = iso;
    else if (p.edit === 'drop') p.dropFrom = iso;
    else if (p.edit === 'ir') p.irAt = iso;
  }
}
