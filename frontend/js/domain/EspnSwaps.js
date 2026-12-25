// The planned adds and drops whose day has come, as swaps to make on ESPN: "add X, drop Y" is one request there, so
// Y is dropped only if X is really added. Made from the plan steps and RosterWriter.check (what ESPN has right now).
class EspnSwaps {
  /**
   * @param days PlanSteps.days
   * @param check { roster: [[id, name, slot, droppable]], used, players: { id: { st, team } } }
   * @param idOf (player) => his ESPN id, or undefined
   */
  constructor(days, today, check, idOf) {
    this.roster = new Map(check.roster.map(([id, name, slot, ok]) => [id, { id, name, ir: slot === IR_SLOT_ID, ok: !!ok }]));
    this.used = check.used;
    this.rows = [];    // { add: { id, name, why } or null, drop: id or null, on }; why: the reason he cannot be added
    this.gone = [];    // names of the planned drops that are not on the ESPN roster any more
    const adds = [], drops = [];
    EspnSwaps.due(days, today).forEach(({ kind, player }) => {
      const id = idOf(player);
      if (kind === 'add') adds.push({ id, name: player.name, pos: player.pos, why: EspnSwaps.why(player, id, check.players[id]) });
      else if (this.roster.has(id)) drops.push({ id, pos: player.pos });
      else this.gone.push(player.name);
    });
    this.drops = drops.map(d => d.id);     // the choice in every swap
    // whoever can be added gets a drop first; of the same position if there is one
    [...adds].sort((a, b) => !!a.why - !!b.why).forEach(add => {
      const i = Math.max(0, drops.findIndex(d => d.pos === add.pos)), drop = drops.splice(i, 1)[0];
      this.rows.push({ add, drop: drop ? drop.id : null, on: !add.why });
    });
    drops.forEach(d => this.rows.push({ add: null, drop: d.id, on: false }));   // a drop alone only if the user ticks it
  }

  /** The add and drop steps that may be made on ESPN today: it makes them at once, not on a date. */
  static due(days, today) {
    return days.filter(d => d.iso <= today).flatMap(d => d.steps).filter(s => s.kind === 'add' || s.kind === 'drop');
  }

  /** The same steps of later days: [{ iso, adds: [names], drops: [names] }]. */
  static later(days, today) {
    const names = (d, kind) => d.steps.filter(s => s.kind === kind).map(s => s.player.name);
    return days.filter(d => d.iso > today).map(d => ({ iso: d.iso, adds: names(d, 'add'), drops: names(d, 'drop') }))
      .filter(d => d.adds.length || d.drops.length);
  }

  /** Why the player cannot be added, or ''. now: his place on ESPN. */
  static why(player, id, now) {
    if (!id || !now) return 'не удалось найти его на ESPN: обновите данные';
    if (player.ot && now.st === 'taken') return `он в команде «${now.team}»: обмен делается на сайте ESPN`;
    return { free: '', mine: 'уже в вашем составе', taken: `его уже забрала команда «${now.team}»`,
      waivers: 'сейчас на вейверах: оставьте заявку на сайте ESPN' }[now.st] ?? 'сейчас недоступен на ESPN';
  }

  /** Sets who is dropped in the row (null: nobody). A player taken from another row leaves his place to the one he replaces. */
  setDrop(i, id) {
    const row = this.rows[i], was = row.drop, other = this.rows.find(r => r !== row && r.drop === id && id !== null);
    if (was === id) return;
    row.drop = id;
    if (other) other.drop = was;
    else if (was !== null) this.rows.push({ add: null, drop: was, on: false });
    this.rows = this.rows.filter(r => r.add || r.drop !== null);
  }

  blocked(row) {
    if (row.add && row.add.why) return row.add.why;
    return row.drop !== null && !this.roster.get(row.drop).ok ? `ESPN не разрешает сбрасывать ${this.roster.get(row.drop).name}` : '';
  }

  /** The rows to send, in the order of sending: a drop alone goes last, so that it never comes before an add. */
  get chosen() {
    const rows = this.rows.filter(r => r.on && !this.blocked(r));
    return [...rows.filter(r => r.add), ...rows.filter(r => !r.add)];
  }

  get adds() { return this.chosen.filter(r => r.add).length; }

  /** The name of the first player to add there is no roster place for at his turn, or ''. */
  get noRoom() {
    let n = [...this.roster.values()].filter(p => !p.ir).length;
    for (const r of this.chosen) {
      if (r.drop !== null && !this.roster.get(r.drop).ir) n--;
      if (r.add && ++n > SLOT_LIMITS.ACTIVE) return r.add.name;
    }
    return '';
  }

  static body(rows) { return { swaps: rows.map(r => ({ add: r.add ? r.add.id : null, drop: r.drop })) }; }
}
