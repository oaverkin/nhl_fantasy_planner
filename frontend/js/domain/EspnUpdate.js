// What has to change on ESPN to get the plan's lineup of a day (PlanLineup): the moves to send and what cannot be sent.
class EspnUpdate {
  /**
   * @param day PlanLineup.day
   * @param moves the slots chosen for the day (LineupMoves.day)
   * @returns { iso, changes: [{ id, name, from, to }], skipped: [{ name, why }], blocked, lost: [names] }.
   *  blocked: why the whole day cannot be sent, or ''; lost: who stays on the bench with a game although there is room.
   */
  static day(day, moves = {}) {
    const changes = [], skipped = [];
    day.rows.forEach(r => {
      const chosen = moves[r.name];
      if (r.started && chosen !== undefined && r.espn !== null && EspnLineup.kind(chosen) !== EspnLineup.kind(r.espn)) skipped.push({ name: r.name, why: 'матч уже начался' });
      else if (r.espn === null) { if (EspnLineup.inSlot(r) && r.plays) skipped.push({ name: r.name, why: 'его ещё нет в составе на ESPN' }); }
      else if (!r.moved || r.slot === IR_SLOT_ID) return;   // IR is a roster move, it is in "Что сделать"
      else if (r.espn === IR_SLOT_ID) { if (EspnLineup.inSlot(r)) skipped.push({ name: r.name, why: 'сначала выведите его из IR на ESPN' }); }
      else if (!r.id) skipped.push({ name: r.name, why: 'неизвестен его номер на ESPN, обновите данные' });
      else changes.push({ id: r.id, name: r.name, from: r.espn, to: r.slot });
    });
    return { iso: day.iso, changes, skipped, blocked: changes.length ? EspnUpdate._blocked(day, changes) : '', lost: day.lost.map(r => r.name) };
  }

  /** ESPN still has the players the plan has dropped or put on IR; if they hold a slot somebody needs, the day does not fit. */
  static _blocked(day, changes) {
    const to = new Map(changes.map(c => [c.name, c.to]));
    const real = [...day.rows, ...day.gone].filter(r => r.espn !== null).map(r => ({ r, kind: EspnLineup.kind(to.get(r.name) ?? r.espn) }));
    for (const kind of Object.keys(PlanLineup.SLOT_OF).filter(k => k !== 'bench')) {
      const there = real.filter(x => x.kind === kind);
      if (there.length <= SLOT_LIMITS[kind]) continue;
      const holds = there.filter(x => x.r.slot === IR_SLOT_ID || day.gone.includes(x.r)).map(x => x.r.name);
      const slot = EspnLineup.slotName(PlanLineup.SLOT_OF[kind]);
      return holds.length ? `слот ${slot} на ESPN ещё занимает ${holds.join(', ')}: сначала уберите его там` : `в слоте ${slot} на ESPN не хватает места`;
    }
    return '';
  }

  /** The body of /api/espn/lineup for the chosen days. */
  static body(days) {
    return { days: Object.fromEntries(days.map(d => [d.iso, d.changes.map(({ id, from, to }) => ({ id, from, to }))])) };
  }
}
