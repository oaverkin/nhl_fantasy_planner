// The planned adds and drops as swaps to make on ESPN: "add X, drop Y" is one request there, so Y is dropped only if X is
// really added. Made from the plan steps and RosterWriter.check (what ESPN has right now). ESPN makes a swap at once,
// whatever its date in the plan: the date only decides which swaps are ticked at first.
class EspnSwaps {
  /**
   * @param days PlanSteps.days
   * @param check { roster: [[id, name, slot, droppable]], used: { matchup: adds }, players: { id: { st, team } }, day, next }
   * @param idOf (player) => his ESPN id, or undefined
   * @param limits AcquisitionLimit
   */
  constructor(days, check, idOf, limits) {
    this.roster = new Map(check.roster.map(([id, name, slot, ok]) => [id, { id, name, ir: slot === IR_SLOT_ID, ok: !!ok }]));
    this.used = check.used;
    this.limits = limits;
    this.day = check.day;      // the date a swap made now counts from
    this.next = check.next;    // when it becomes the day after: the start of the day's first NHL game (ms), or null
    this.rows = [];            // { add: { id, name, iso, why } or null, drop: id or null, on }; why: the reason he cannot be added
    this.gone = [];            // names of the planned drops that are not on the ESPN roster any more
    this.waiting = [];         // planned drops of players who are not on ESPN yet: [{ name, iso }]
    this.planned = [];         // ids of the planned drops, offered first in every swap
    this.dropDates = new Map();   // id of a planned drop => its date in the plan
    const lone = [], until = this.mustWait(1) ? DateUtil.addDays(this.day, 1) : this.day;
    EspnSwaps.moves(days).forEach(({ iso, adds, drops }) => {
      const free = [];
      drops.forEach(p => {
        const id = idOf(p);
        if (this.roster.has(id)) { free.push({ id, pos: p.pos }); this.dropDates.set(id, iso); }
        else if (p.added || p.carried) this.waiting.push({ name: p.name, iso });
        else this.gone.push(p.name);
      });
      this.planned.push(...free.map(d => d.id));
      // whoever can be added gets a drop first; of the same position if there is one
      adds.map(p => ({ id: idOf(p), name: p.name, pos: p.pos, iso, why: EspnSwaps.why(p, idOf(p), check.players[idOf(p)]) }))
        .sort((a, b) => !!a.why - !!b.why).forEach(add => {
          const drop = free.splice(Math.max(0, free.findIndex(d => d.pos === add.pos)), 1)[0];
          this.rows.push({ add, drop: drop ? drop.id : null, on: !add.why && iso <= until });
        });
      lone.push(...free);
    });
    this.rows.sort((a, b) => !!a.add.why - !!b.add.why);   // those who can be added first
    lone.forEach(d => this.rows.push({ add: null, drop: d.id, on: false }));   // a drop alone only if the user ticks it
  }

  /** The planned adds and drops by day: [{ iso, adds: [player], drops: [player] }]. */
  static moves(days) {
    const of = (d, kind) => d.steps.filter(s => s.kind === kind).map(s => s.player);
    return days.map(d => ({ iso: d.iso, adds: of(d, 'add'), drops: of(d, 'drop') })).filter(d => d.adds.length || d.drops.length);
  }

  /** The plan only drops players: nobody is to be added. */
  static onlyDrops(days) {
    const moves = EspnSwaps.moves(days);
    return moves.length > 0 && moves.every(d => !d.adds.length);
  }

  /** Why the player cannot be added, or ''. now: his place on ESPN. */
  static why(player, id, now) {
    if (!id || !now) return 'не удалось найти его на ESPN: обновите данные';
    if (player.ot && now.st === 'taken') return `он в команде «${now.team}»: обмен делается на сайте ESPN`;
    return { free: '', mine: 'уже в вашем составе', taken: `его уже забрала команда «${now.team}»`,
      waivers: 'сейчас на вейверах: оставьте заявку на сайте ESPN' }[now.st] ?? 'сейчас недоступен на ESPN';
  }

  // --- the acquisition limit ---

  /** Start of the matchup a swap made now counts in, or undefined out of the season. */
  get week() { return this.limits.calendar.weekContaining(this.day, Object.keys(this.limits.calendar.byStart)); }

  get limit() { return this.limits.limit(this.week); }

  /** Adds left in that matchup. */
  get left() { return this.week ? Math.max(0, this.limit - (this.used[this.limits.calendar.matchupId(this.week)] || 0)) : Infinity; }

  /** The matchup's last day before its first game: when that starts, adds go into the next matchup's limit. */
  get lastDay() { return !!this.next && !!this.week && this.day === this.limits.calendar.end(this.week); }

  /** So many adds can only be made after the first game. */
  mustWait(adds = this.adds) { return this.lastDay && adds > this.left; }

  /** The day's first game has started. */
  turn() {
    this.day = DateUtil.addDays(this.day, 1);
    this.next = null;
  }

  // --- the user's choice ---

  /** Whom to drop: { planned: [ids], others: [ids] }, the whole roster. */
  get drops() { return { planned: this.planned, others: [...this.roster.keys()].filter(id => !this.planned.includes(id)) }; }

  /** Sets who is dropped in the row (null: nobody). A player taken from another row leaves his place to the one he replaces. */
  setDrop(i, id) {
    const row = this.rows[i], was = row.drop, other = this.rows.find(r => r !== row && r.drop === id && id !== null);
    if (was === id) return;
    row.drop = id;
    if (other) other.drop = was;
    else if (was !== null) this.rows.push({ add: null, drop: was, on: false });
    this.rows = this.rows.filter(r => r.add || this.planned.includes(r.drop));   // nobody else is left as a drop alone
  }

  /** Swaps are sent from the top down: the most wanted player goes first. */
  moveUp(i) { if (i > 0) this.rows.splice(i - 1, 2, this.rows[i], this.rows[i - 1]); }

  blocked(row) {
    if (row.add && row.add.why) return row.add.why;
    return row.drop !== null && !this.roster.get(row.drop).ok ? `ESPN не разрешает сбрасывать игрока ${this.roster.get(row.drop).name}` : '';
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
