// My lineup of one day as it is set on ESPN: who is in which slot, who plays, and who sits on the bench for nothing.
// Only for showing and checking: the plan's numbers are still counted for the best lineup (SlotCalculator).
class EspnLineup {
  /**
   * @returns null if the day's lineup is unknown, otherwise { past, rows, byName, real, best, lost }.
   *  rows: [{ name, id, pos, team, slot, plays, inj, out, lost }] in ESPN's order of slots; inj: injury status (not for past days);
   *  out: injured, does not play;
   *  lost: sits on the bench with a game although there is room for him.
   *  real: how many play in slots, best: how many could (past days cannot change, so it is the same number there).
   */
  static day(data, iso, today) {
    const past = iso < today, src = past ? data.myLineups()[iso] : data.lineups[iso];
    if (!src) return null;
    const rows = src.map(([name, pos, team, slot, x, id]) => {
      const p = { name, id, pos: +pos, team: +team, slot, plays: data.schedule.gameDates(+team).includes(iso), out: false, lost: false };
      if (past) p.played = !!x;                                   // box score rows: played 1/0
      else { p.inj = x || ''; p.out = NOT_PLAYING_INJURIES.includes(x); }   // current rows: injury status
      // ESPN locks a player in his place once his game starts
      p.started = !past && p.plays && !!(data.gameOf(p.team, iso) || [])[3];
      return p;
    }).sort(EspnLineup.compare);
    if (!past) return EspnLineup.count({ past, rows });
    const real = rows.filter(p => EspnLineup.inSlot(p) && p.played).length;
    return { past, rows, byName: new Map(rows.map(p => [p.name, p])), real, best: real, lost: [] };
  }

  /** Counts a day that is not over from its rows: fills byName, real, best and lost (also used by PlanLineup). */
  static count(day) {
    const rows = day.rows, inSlot = rows.filter(EspnLineup.inSlot);
    day.byName = new Map(rows.map(p => [p.name, p]));
    const playing = inSlot.filter(p => p.plays && !p.out), free = playing.filter(p => !p.started);
    const bench = rows.filter(p => p.slot === BENCH_SLOT_ID && p.plays && !p.out && !p.started);
    const room = EspnLineup._room(inSlot.filter(p => p.started)), locked = playing.length - free.length;
    const now = EspnLineup._fill(free, room);
    day.real = playing.length;
    day.best = Math.max(day.real, locked + EspnLineup._fill([...free, ...bench], room));
    if (day.best > day.real) bench.forEach(p => { p.lost = EspnLineup._fill([...free, p], room) > now; });
    day.lost = rows.filter(p => p.lost);
    return day;
  }

  static inSlot(p) { return p.slot !== BENCH_SLOT_ID && p.slot !== IR_SLOT_ID; }

  /** The kind of a slot as in SlotCalculator.seats: C, LW, RW and F are all 'F'. */
  static kind(slot) { return { 4: 'D', 5: 'G', 6: 'U', 7: 'bench', 8: 'ir' }[slot] || 'F'; }

  static slotName(slot) { return SLOT_NAMES[slot] || '?'; }

  /** Slots by kind without those held by players whose games have started. */
  static _room(started) {
    const room = { F: SLOT_LIMITS.F, D: SLOT_LIMITS.D, U: SLOT_LIMITS.U, G: SLOT_LIMITS.G };
    started.forEach(p => { room[p.slot === UTIL_SLOT_ID ? 'U' : PlayerRules.group(p)]--; });
    return room;
  }

  /** How many of the players fit into the slots. */
  static _fill(players, room) {
    const n = { F: 0, D: 0, G: 0 };
    players.forEach(p => { n[PlayerRules.group(p)]++; });
    const f = Math.min(n.F, room.F), d = Math.min(n.D, room.D);
    return f + d + Math.min(room.U, n.F - f + n.D - d) + Math.min(n.G, room.G);
  }

  /** Rows by slot, then those with a game first. */
  static compare(a, b) { return (EspnLineup._order(a) - EspnLineup._order(b)) || (b.plays - a.plays) || a.name.localeCompare(b.name); }

  /** ESPN's order: F (C, LW, RW), D, UTIL, then the bench and IR; goalies have their own table. */
  static _order(p) { return { 4: 1, 6: 2, 7: 3, 8: 4 }[p.slot] || 0; }
}
