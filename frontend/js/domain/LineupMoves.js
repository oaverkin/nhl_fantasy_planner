// Slots chosen on the page, by day: { date: { player name: ESPN slot id } }. Only what differs from the lineup set
// on ESPN is kept, so a refresh lays the moves over the fresh lineup (see PlanLineup). Stored next to the plans.
// Each move remembers the slot ESPN had when it was made: if ESPN's slot has changed since, ESPN wins (see settle).
class LineupMoves {
  /** raw: the saved form, { date: { name: [slot, slot on ESPN then] } }; just a slot in plans saved before that was kept. */
  constructor(raw = {}) {
    this.days = {};
    this.was = {};    // { date: { name: ESPN's slot when the move was made } }
    Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}).forEach(([iso, day]) => {
      if (!/^\d{4}-\d\d-\d\d$/.test(iso) || !day || typeof day !== 'object') return;
      const rows = Object.entries(day).map(([name, x]) => [name, ...(Array.isArray(x) ? x : [x])]).filter(([, slot]) => LineupMoves._slot(slot));
      this.set(iso, Object.fromEntries(rows), Object.fromEntries(rows.map(([name, , was]) => [name, was])));
    });
  }

  static _slot(x) { return Number.isInteger(x) && !!SLOT_NAMES[x]; }

  day(iso) { return this.days[iso] || {}; }

  /** was: { name: ESPN's slot now }; without a slot (a player not on ESPN's roster yet) the move does not depend on it. */
  set(iso, moves, was = {}) {
    delete this.days[iso];
    delete this.was[iso];
    if (!Object.keys(moves).length) return;
    this.days[iso] = moves;
    this.was[iso] = Object.fromEntries(Object.keys(moves).filter(name => LineupMoves._slot(was[name])).map(name => [name, was[name]]));
  }

  clear(isos) { isos.forEach(iso => this.set(iso, {})); }

  /** Forgets finished days: nothing can be moved there. */
  dropPast(today) { this.clear(Object.keys(this.days).filter(iso => iso < today)); }

  /**
   * After a fresh ESPN lineup (rows: a day of LeagueData.lineups) forgets the moves already made there and those of
   * players whom ESPN has in another slot than when the move was made: what was done on ESPN is newer.
   * @returns the latter: [{ name, slot: the forgotten one, espn: the slot on ESPN }]
   */
  settle(iso, rows) {
    const now = new Map((rows || []).map(r => [r[0], r[3]])), was = this.was[iso] || {}, keep = {}, stale = [];
    const same = (a, b) => EspnLineup.kind(a) === EspnLineup.kind(b);
    Object.entries(this.day(iso)).forEach(([name, slot]) => {
      const espn = now.get(name);
      if (!now.has(name)) keep[name] = slot;
      else if (same(espn, slot)) return;
      else if (name in was && !same(espn, was[name])) stale.push({ name, slot, espn });
      else keep[name] = slot;
    });
    this.set(iso, keep, was);
    return stale;
  }

  toJSON() {
    return Object.fromEntries(Object.entries(this.days).map(([iso, day]) => [iso, Object.fromEntries(
      Object.entries(day).map(([name, slot]) => [name, name in this.was[iso] ? [slot, this.was[iso][name]] : slot]))]));
  }
}
