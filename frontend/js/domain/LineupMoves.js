// Slots chosen on the page, by day: { date: { player name: ESPN slot id } }. Only what differs from the lineup set
// on ESPN is kept, so a refresh lays the moves over the fresh lineup (see PlanLineup). Stored next to the plans.
class LineupMoves {
  constructor(raw = {}) {
    this.days = {};
    Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}).forEach(([iso, day]) => {
      if (!/^\d{4}-\d\d-\d\d$/.test(iso) || !day || typeof day !== 'object') return;
      this.set(iso, Object.fromEntries(Object.entries(day).filter(([, slot]) => Number.isInteger(slot) && SLOT_NAMES[slot])));
    });
  }

  day(iso) { return this.days[iso] || {}; }

  set(iso, moves) {
    if (Object.keys(moves).length) this.days[iso] = moves; else delete this.days[iso];
  }

  clear(isos) { isos.forEach(iso => { delete this.days[iso]; }); }

  /** Forgets finished days: nothing can be moved there. */
  dropPast(today) { this.clear(Object.keys(this.days).filter(iso => iso < today)); }

  /** After a fresh ESPN lineup: a move already made there is done. Otherwise it would come back as a new one
   *  if the player is moved again on ESPN. rows: a day of LeagueData.lineups. */
  settle(iso, rows) {
    const now = new Map((rows || []).map(r => [r[0], r[3]]));
    this.set(iso, Object.fromEntries(Object.entries(this.day(iso))
      .filter(([name, slot]) => !now.has(name) || EspnLineup.kind(now.get(name)) !== EspnLineup.kind(slot))));
  }

  toJSON() { return this.days; }
}
