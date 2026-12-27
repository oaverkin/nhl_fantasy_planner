// The week as a coach's line sheet: every day is a rink with the league's slots (9 F, 6 D, 2 UTIL, 2 G),
// a puck in a slot that has a game, an empty circle in a free one. Follows the plan, like the table's total rows.
class WeekBoard {
  constructor(app) { this.app = app; }

  /** Slot groups from top to bottom: label, slots, the key in SlotCalculator.seats. */
  static get GROUPS() {
    return [['F', SLOT_LIMITS.F, 'F'], ['D', SLOT_LIMITS.D, 'D'], ['UTIL', SLOT_LIMITS.U, 'U'], ['G', SLOT_LIMITS.G, 'G']];
  }

  render() {
    const a = this.app, box = Html.byId('weekBoard');
    a.rinkTip.hide();   // its puck is about to be replaced
    box.hidden = !a.plan.players.length;
    if (box.hidden) return;
    const calcs = a.calc.days(a.plan.players);
    box.innerHTML = `<div class="wb">${a.week.days.map((d, i) => this.dayHtml(d, calcs[i], this.tipsFor(d.iso, i))).join('')}</div>` +
      '<p class="wb-key"><span><i class="pk on"></i>игра в слоте</span><span><i class="pk"></i>место свободно</span><span><i class="pk bn"></i>игра на скамейке</span></p>';
  }

  /** Tooltip texts of the players in each group: { F, D, U, G, bench }. */
  tipsFor(iso, d) {
    const a = this.app;
    return WeekBoard.tips(a.data, a.calc, a.plan.players, a.lineupDay(iso) || EspnLineup.day(a.data, iso, a.today), iso, d);
  }

  /** The same for any plan. calc: SlotCalculator of its week, d: the day's number in it; lineup: null if unknown, then without notes about ESPN. */
  static tips(data, calc, players, lineup, iso, d) {
    const row = p => lineup && lineup.byName.get(p.name);
    const seats = calc.seats(players, d, p => (row(p) ? EspnLineup.kind(row(p).slot) : ''));
    return Object.fromEntries(Object.entries(seats).map(([kind, list]) => [kind, list.map(p => {
      const x = row(p), g = data.gameOf(p.team, iso);
      const espn = x && (lineup.past ? x.slot : x.espn);   // null: not on the ESPN roster that day
      const note = !x ? '' : espn === null ? 'только в плане' : EspnLineup.kind(espn) === kind ? '' : 'на ESPN: ' + EspnLineup.slotName(espn);
      return WeekBoard.tip(p.name, data.schedule.abbr(p.team), g, note);
    })]));
  }

  /** «Lane Hutson · MTL vs BOS · on ESPN: Bench», in Russian; g: the game as in LeagueData.gameOf, may be unknown. */
  static tip(name, team, g, note) {
    return [name, team + (g ? (g[1] ? ' vs ' : ' @') + g[0] : ''), note].filter(Boolean).join(' · ');
  }

  /** All players of the day by slot, for a tap on the rink. */
  static dayTip(tips) {
    return [...WeekBoard.GROUPS.map(([label, , key]) => [label, tips[key]]), ['Bench', tips.bench]]
      .flatMap(([label, list]) => list.map(t => `${label}: ${t}`)).join('\n');
  }

  dayHtml(d, c, tips) {
    const a = this.app, off = a.data.isOffDay(d.iso, a.defaultWeekStart());
    const cls = [d.iso < a.today ? 'past' : d.iso === a.today ? 'today' : '', off ? 'off' : ''].join(' ');
    const head = `<div class="wb-h"><b>${d.dom}</b> ${d.wd}</div>`;
    if (off) return `<div class="wb-d ${cls}">${head}<div class="rink"><span>Пауза в НХЛ</span></div></div>`;
    return `<div class="wb-d ${cls}">${head}${WeekBoard.rinkHtml(c, tips)}</div>`;
  }

  /** The rink of a day with the count under it, also in the Home section. c: SlotCalculator.day */
  static rinkHtml(c, tips) {
    const all = SLOT_LIMITS.F + SLOT_LIMITS.D + SLOT_LIMITS.U + SLOT_LIMITS.G, bench = c.benchSk + c.benchG;
    const groups = WeekBoard.GROUPS.map(([label, n, key]) =>
      `<div class="wb-g ${label.toLowerCase()}"><small>${label}</small><span>${WeekBoard.pucks(tips[key], n)}</span></div>`).join('');
    const free = c.freeSk + c.freeG;
    return `<div class="rink" aria-hidden="true" data-day-tip="${Html.escapeAttr(WeekBoard.dayTip(tips))}">${groups}</div>` +
      `<div class="wb-f"><b>${c.played}</b> из ${all}${free ? '' : '<span>, полно</span>'}` +
      `${bench ? `<span class="wb-b" data-tip="${Html.escapeAttr(tips.bench.join('\n'))}"><i class="pk bn"></i>${bench}<span> на скамейке</span></span>` : ''}</div>`;
  }

  static pucks(tips, n) {
    return Array.from({ length: n }, (_, i) => (i < tips.length ? `<i class="pk on" data-tip="${Html.escapeAttr(tips[i])}"></i>` : '<i class="pk"></i>')).join('');
  }
}
