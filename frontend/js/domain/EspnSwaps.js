// The planned adds and drops to make on ESPN right now, as two independent lists. ESPN makes a move at once and cannot put
// it off, so only the moves whose day has come are shown; the later ones stay in the "What to do" block. Made from the plan
// steps and RosterWriter.check (what ESPN has right now). With a full roster an add is sent in one request with a chosen
// drop (requests), so that nobody is lost if the player to add has just been taken.
class EspnSwaps {
  static MAX_REQUESTS = 7;   // RosterWriter.MAX_SWAPS

  /**
   * @param days PlanSteps.days
   * @param check { roster: [[id, name, slot, droppable]], used: { matchup: adds }, players: { id: { st, team } }, day, next }
   * @param idOf (player) => his ESPN id, or undefined
   * @param limits AcquisitionLimit
   * @param today today (ET)
   */
  constructor(days, check, idOf, limits, today) {
    this.roster = new Map(check.roster.map(([id, name, slot, ok]) => [id, { id, name, ir: slot === IR_SLOT_ID, ok: !!ok }]));
    this.used = check.used;
    this.limits = limits;
    this.today = today;
    this.day = check.day;      // the date a move made now counts from
    this.next = check.next;    // when it becomes the day after: the start of the day's first NHL game (ms), or null
    // every planned move, a row each: { id, name, player, iso, why, on }; why: the reason it cannot be made
    this.allAdds = [];
    this.allDrops = [];        // also ir: he frees no place; keptFor: the name of the unavailable player he was to make room for
    this.allGone = [];         // planned drops who are not on the ESPN roster any more: [{ name, iso }]
    this.allWaiting = [];      // planned drops who are not on ESPN yet: [{ name, iso }]
    EspnSwaps.moves(days).forEach(({ iso, adds, drops }) => {
      drops.forEach(p => {
        const id = idOf(p), now = this.roster.get(id);
        if (now) this.allDrops.push({ id, name: p.name, player: p, iso, ir: now.ir, on: false, why: now.ok ? '' : 'ESPN не разрешает сбрасывать этого игрока' });
        else (p.added || p.carried ? this.allWaiting : this.allGone).push({ name: p.name, iso });
      });
      adds.forEach(p => {
        const id = idOf(p);
        this.allAdds.push({ id, name: p.name, player: p, iso, on: false, why: EspnSwaps.why(p, id, check.players[id]) });
      });
    });
    this.ticked = new Set();   // rows already ticked at first: the user's choice is kept when more rows appear
    this._tick();
  }

  /** The planned adds and drops by day: [{ iso, adds: [player], drops: [player] }]. */
  static moves(days) {
    const of = (d, kind) => d.steps.filter(s => s.kind === kind).map(s => s.player);
    return days.map(d => ({ iso: d.iso, adds: of(d, 'add'), drops: of(d, 'drop') })).filter(d => d.adds.length || d.drops.length);
  }

  /** Why the player cannot be added, or ''. now: his place on ESPN. */
  static why(player, id, now) {
    if (!id || !now) return 'не удалось найти его на ESPN: обновите данные';
    if (player.ot && now.st === 'taken') return `он в команде «${now.team}»: обмен делается на сайте ESPN`;
    return { free: '', mine: 'уже в вашем составе', taken: `его уже забрала команда «${now.team}»`,
      waivers: 'сейчас на вейверах: оставьте заявку на сайте ESPN' }[now.st] ?? 'сейчас недоступен на ESPN';
  }

  // --- what is shown ---

  /** The last planned date that is shown: the day a move made now counts from. On the last day of a matchup with no adds
   *  left also the next day: its adds can be prepared and sent when the new limit opens. */
  get until() {
    const now = this.day > this.today ? this.day : this.today, next = DateUtil.addDays(now, 1);
    return this.lastDay && this._left(this.day) < 1 && this.allAdds.some(r => !r.why && r.iso <= next) ? next : now;
  }

  _shown(rows) { const until = this.until; return rows.filter(r => r.iso <= until); }

  /** Those who can be added first. */
  get adds() { return this._shown(this.allAdds).sort((a, b) => !!a.why - !!b.why); }
  get drops() { return this._shown(this.allDrops); }
  get gone() { return this._shown(this.allGone); }
  get waiting() { return this._shown(this.allWaiting); }

  /** The planned moves for later: { n, iso: the date of the nearest one or '' }. */
  get later() {
    const until = this.until, rows = [...this.allAdds, ...this.allDrops, ...this.allWaiting].filter(r => r.iso > until);
    return { n: rows.length, iso: rows.map(r => r.iso).sort()[0] || '' };
  }

  /** Ticks the rows shown for the first time. For every player who cannot be added one drop stays unticked. */
  _tick() {
    const fresh = rows => rows.filter(r => !this.ticked.has(r)), adds = fresh(this.adds), drops = fresh(this.drops);
    const spare = drops.filter(r => !r.why && !r.ir);
    [...adds, ...drops].forEach(r => { r.on = !r.why; this.ticked.add(r); });
    adds.forEach(add => {   // those who can be added come first and take their drops
      const drop = EspnSwaps._take(spare, add);
      if (drop && add.why) Object.assign(drop, { on: false, keptFor: add.name });
    });
  }

  /** Takes a drop for the add out of the list: of the same position if there is one. */
  static _take(drops, add) { return drops.splice(Math.max(0, drops.findIndex(d => d.player.pos === add.player.pos)), 1)[0]; }

  // --- the acquisition limit ---

  _week(day) { return this.limits.calendar.weekContaining(day, Object.keys(this.limits.calendar.byStart)); }

  /** Adds left in the matchup of the day; no limit out of the season. */
  _left(day) {
    const week = this._week(day);
    return week ? Math.max(0, this.limits.limit(week) - (this.used[this.limits.calendar.matchupId(week)] || 0)) : Infinity;
  }

  /** The matchup's last day before its first game: when that starts, adds go into the next matchup's limit. */
  get lastDay() { const week = this._week(this.day); return !!this.next && !!week && this.day === this.limits.calendar.end(week); }

  /** The chosen moves can only be made after the first game: they are for the next day or need the next limit. */
  get mustWait() {
    return this.lastDay && (this.chosenAdds.length > this._left(this.day) || [...this.chosenAdds, ...this.chosenDrops].some(r => r.iso > this.day));
  }

  /** The limit the chosen adds go into: { week, limit, left: before them }; week is undefined out of the season. */
  get budget() {
    const day = this.mustWait ? DateUtil.addDays(this.day, 1) : this.day, week = this._week(day);
    return { week, limit: week ? this.limits.limit(week) : Infinity, left: this._left(day) };
  }

  /** The day's first game has started. */
  turn() {
    this.day = DateUtil.addDays(this.day, 1);
    this.next = null;
    this._tick();
  }

  // --- the user's choice ---

  get chosenAdds() { return this.adds.filter(r => r.on && !r.why); }
  get chosenDrops() { return this.drops.filter(r => r.on && !r.why); }

  set(id, on) { const row = [...this.adds, ...this.drops].find(r => r.id === id); if (row) row.on = on; }

  /** Adds are sent from the top down: the most wanted player goes first. */
  moveUp(id) {
    const shown = this.adds, i = shown.findIndex(r => r.id === id), all = this.allAdds;
    if (i < 1) return;
    const a = all.indexOf(shown[i - 1]), b = all.indexOf(shown[i]);
    [all[a], all[b]] = [all[b], all[a]];
  }

  get _active() { return [...this.roster.values()].filter(p => !p.ir).length; }

  /** Players on the roster after the chosen moves, without IR. */
  get rosterAfter() { return this._active + this.chosenAdds.length - this.chosenDrops.filter(r => !r.ir).length; }

  /** What to send, in order: [{ add: row or null, drop: row or null }]. While there is a free place a player is added alone,
   *  then together with a drop. The drops left go last. */
  get requests() {
    const drops = this.chosenDrops, room = drops.filter(r => !r.ir);
    let free = SLOT_LIMITS.ACTIVE - this._active;
    const out = this.chosenAdds.map(add => ({ add, drop: free-- > 0 ? null : EspnSwaps._take(room, add) || null }));
    return [...out, ...drops.filter(d => !out.some(r => r.drop === d)).map(drop => ({ add: null, drop }))];
  }

  /** Why the chosen moves cannot be sent: 'room', 'moves', 'many' or ''. */
  get problem() {
    if (this.chosenAdds.length && this.rosterAfter > SLOT_LIMITS.ACTIVE) return 'room';
    if (this.chosenAdds.length > this.budget.left) return 'moves';
    return this.requests.length > EspnSwaps.MAX_REQUESTS ? 'many' : '';
  }

  static body(requests) { return { swaps: requests.map(r => ({ add: r.add ? r.add.id : null, drop: r.drop ? r.drop.id : null })) }; }
}
