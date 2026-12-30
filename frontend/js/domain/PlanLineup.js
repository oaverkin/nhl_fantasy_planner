// The lineup of one day in the plan: the one set on ESPN, changed by the planned roster moves (drops, adds, IR) and by
// the slots chosen on the page (LineupMoves). Today and later days only. The plan's totals do not depend on it: they are
// counted for the best lineup (SlotCalculator).
class PlanLineup {
  /**
   * @param moves { name: slot } for the day (LineupMoves.day)
   * @returns null for a past day or without ESPN's lineup, otherwise the same as EspnLineup.day, and in each row
   *  espn: the slot on ESPN, null for a player who is only in the plan; moved: the slot differs from ESPN's.
   *  gone: ESPN rows of players who are off the roster that day by the plan.
   */
  static day(data, players, iso, today, weekFirstIso, moves = {}) {
    const real = iso < today ? null : EspnLineup.day(data, iso, today);
    if (!real) return null;
    const rows = [], seen = new Set();
    players.forEach(p => {
      if (seen.has(p.name) || !PlayerRules.presentOn(p, iso, weekFirstIso)) return;
      seen.add(p.name);
      const x = real.byName.get(p.name);
      // a planned IR move wins over ESPN, otherwise ESPN's lineup of that very day does
      const ir = p.irAt || p.irCarried || !x ? PlayerRules.isIR(p, iso) : x.slot === IR_SLOT_ID;
      const row = x ? { ...x, espn: x.slot } : PlanLineup._planned(data, p, iso, today);
      if (ir) row.slot = IR_SLOT_ID; else if (!x || x.slot === IR_SLOT_ID) row.slot = BENCH_SLOT_ID;
      row.base = row.slot;
      rows.push(row);
    });
    PlanLineup._apply(rows, moves);
    const gone = real.rows.filter(x => !seen.has(x.name)).map(x => ({ ...x, espn: x.slot, lost: false }));
    return PlanLineup._done({ past: false, iso, rows, gone });
  }

  /** A row of a player who is not on the ESPN roster that day yet. */
  static _planned(data, p, iso, today) {
    const inj = data.injuryOf(p.name), plays = data.schedule.gameDates(p.team).includes(iso);
    return {
      name: p.name, pos: p.pos, team: p.team, slot: BENCH_SLOT_ID, espn: null, plays, inj, out: NOT_PLAYING_INJURIES.includes(inj),
      started: plays && iso <= today && !!(data.gameOf(p.team, iso) || [])[3],
    };
  }

  /** Lays the chosen slots over the rows. Those that do not fit any more (the roster has changed) are left out. */
  static _apply(rows, moves) {
    const byName = new Map(rows.map(r => [r.name, r])), chosen = [];
    Object.entries(moves).forEach(([name, slot]) => {
      const r = byName.get(name);
      if (!r || !PlanLineup.movable(r) || !PlanLineup.kinds(r).includes(EspnLineup.kind(slot))) return;
      r.slot = slot;
      chosen.push(r);
    });
    // over the limit: the last ones moved into the slot go back; that may fill another slot, so check again
    for (let over = true; over;) {
      const k = chosen.findLastIndex(r => r.slot !== r.base && PlanLineup._free(rows, EspnLineup.kind(r.slot)) < 0);
      over = k >= 0;
      if (over) { chosen[k].slot = chosen[k].base; chosen.splice(k, 1); }
    }
    // a planned player nobody has placed yet takes a free slot by himself
    rows.filter(r => r.espn === null && !chosen.includes(r) && PlanLineup._wants(r)).forEach(r => {
      const kind = PlanLineup._slotKinds(r).find(x => PlanLineup._free(rows, x) > 0);
      if (kind) r.slot = PlanLineup.SLOT_OF[kind];
    });
  }

  /** Counts the day again after its rows changed. */
  static _done(day) {
    day.rows.forEach(r => { r.lost = false; r.moved = r.espn !== null && EspnLineup.kind(r.slot) !== EspnLineup.kind(r.espn); });
    return EspnLineup.count(day);
  }

  static get SLOT_OF() { return { F: 3, D: 4, G: 5, U: UTIL_SLOT_ID, bench: BENCH_SLOT_ID }; }

  /** Kinds of lineup slots the player may take, his own first. */
  static _slotKinds(p) { const g = PlayerRules.group(p); return g === 'G' ? ['G'] : [g, 'U']; }

  /** The same with the bench. */
  static kinds(p) { return [...PlanLineup._slotKinds(p), 'bench']; }

  /** ESPN locks a player once his game starts; IR is a roster move, not a lineup one. */
  static movable(r) { return !r.started && r.slot !== IR_SLOT_ID; }

  /** On the bench, though he plays that day and may still be moved. */
  static _wants(r) { return r.slot === BENCH_SLOT_ID && PlanLineup._active(r) && PlanLineup.movable(r); }

  static _active(r) { return r.plays && !r.out; }

  static _in(rows, kind) { return rows.filter(r => EspnLineup.kind(r.slot) === kind); }

  static _free(rows, kind) { return kind === 'bench' ? Infinity : SLOT_LIMITS[kind] - PlanLineup._in(rows, kind).length; }

  /**
   * Where the player can go: [{ slot, free, swap }]. free: the slot has room; otherwise swap is the row of the player who
   * leaves it (those without a game first). Empty if he cannot be moved.
   */
  static options(day, name) {
    const p = day.byName.get(name);
    if (!p || !PlanLineup.movable(p)) return [];
    return PlanLineup.kinds(p).filter(k => k !== EspnLineup.kind(p.slot)).flatMap(kind => {
      const slot = PlanLineup.SLOT_OF[kind];
      if (PlanLineup._free(day.rows, kind) > 0) return [{ slot, free: true, swap: null }];
      return PlanLineup._in(day.rows, kind).filter(PlanLineup.movable)
        .sort((a, b) => PlanLineup._active(a) - PlanLineup._active(b))
        .map(swap => ({ slot, free: false, swap }));
    });
  }

  /** Puts the player into the slot; the one he replaces (swap: name) takes his slot if he may, otherwise the bench. */
  static move(day, name, slot, swap = '') {
    const o = PlanLineup.options(day, name).find(x => x.slot === slot && (x.free || x.swap.name === swap));
    if (!o) return false;
    const p = day.byName.get(name);
    if (o.swap) o.swap.slot = PlanLineup.kinds(o.swap).includes(EspnLineup.kind(p.slot)) ? p.slot : BENCH_SLOT_ID;
    p.slot = slot;
    PlanLineup._done(day);
    return true;
  }

  /** Seats everyone who plays, as far as the slots allow, moving as few others as possible. */
  static fill(day) {
    const rows = day.rows, S = PlanLineup.SLOT_OF;
    const idle = kind => PlanLineup._in(rows, kind).filter(r => PlanLineup.movable(r) && !PlanLineup._active(r));
    /** Makes room in the slots of the kind: false if all are taken by those who play. */
    const open = kind => {
      if (PlanLineup._free(rows, kind) > 0) return true;
      const r = idle(kind)[0];
      if (r) r.slot = BENCH_SLOT_ID;
      return !!r;
    };
    const seat = r => {
      const kinds = PlanLineup._slotKinds(r);
      const kind = kinds.find(k => PlanLineup._free(rows, k) > 0) || kinds.find(open);
      if (kind) { r.slot = S[kind]; return; }
      if (!kinds.includes('U')) return;
      // UTIL is taken by a player of the other position who has room in his own slots
      const x = PlanLineup._in(rows, 'U').find(q => PlanLineup.movable(q) && PlayerRules.group(q) !== PlayerRules.group(r) && open(PlayerRules.group(q)));
      if (x) { x.slot = S[PlayerRules.group(x)]; r.slot = UTIL_SLOT_ID; }
    };
    // when there is no room for all, those not in doubt (DTD) go first
    rows.filter(PlanLineup._wants).sort((a, b) => !!a.inj - !!b.inj).forEach(seat);
    PlanLineup._done(day);
  }

  /** { name: slot on ESPN } of the day, for LineupMoves.set. */
  static espnSlots(day) { return Object.fromEntries(day.rows.filter(r => r.espn !== null).map(r => [r.name, r.espn])); }

  /** What to keep of the day (LineupMoves.set): slots that differ from ESPN's, and every slot of a planned player who plays. */
  static moves(day) {
    return Object.fromEntries(day.rows
      .filter(r => PlanLineup.movable(r) && (r.espn === null ? r.plays : EspnLineup.kind(r.slot) !== EspnLineup.kind(r.base)))
      .map(r => [r.name, r.slot]));
  }
}
