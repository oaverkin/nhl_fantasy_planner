// The week as a coach's line sheet: every day is a rink with the league's slots (9 F, 6 D, 2 UTIL, 2 G),
// a puck in a slot that has a game, an empty circle in a free one. Follows the plan, like the table's total rows.
class WeekBoard {
  constructor(app) { this.app = app; }

  /** Slot groups from top to bottom: label, slots, how many are filled that day. */
  static get GROUPS() {
    return [['F', SLOT_LIMITS.F, c => c.fF], ['D', SLOT_LIMITS.D, c => c.fD], ['UTIL', SLOT_LIMITS.U, c => c.util], ['G', SLOT_LIMITS.G, c => c.fG]];
  }

  render() {
    const a = this.app, box = Html.byId('weekBoard');
    box.hidden = !a.plan.players.length;
    if (box.hidden) return;
    const calcs = a.calc.days(a.plan.players);
    box.innerHTML = `<div class="wb">${a.week.days.map((d, i) => this.dayHtml(d, calcs[i])).join('')}</div>` +
      '<p class="wb-key"><span><i class="pk on"></i>игра в слоте</span><span><i class="pk"></i>место свободно</span><span><i class="pk bn"></i>игра на скамейке</span></p>';
  }

  dayHtml(d, c) {
    const a = this.app, off = a.data.isOffDay(d.iso, a.defaultWeekStart());
    const all = SLOT_LIMITS.F + SLOT_LIMITS.D + SLOT_LIMITS.U + SLOT_LIMITS.G, bench = c.benchSk + c.benchG;
    const cls = [d.iso < a.today ? 'past' : d.iso === a.today ? 'today' : '', off ? 'off' : ''].join(' ');
    const head = `<div class="wb-h"><b>${d.dom}</b> ${d.wd}</div>`;
    if (off) return `<div class="wb-d ${cls}">${head}<div class="rink"><span>Пауза в НХЛ</span></div></div>`;
    const groups = WeekBoard.GROUPS.map(([label, n, filled]) =>
      `<div class="wb-g ${label.toLowerCase()}"><small>${label}</small><span>${WeekBoard.pucks(filled(c), n)}</span></div>`).join('');
    const free = c.freeSk + c.freeG;
    return `<div class="wb-d ${cls}">${head}<div class="rink" aria-hidden="true">${groups}</div>` +
      `<div class="wb-f"><b>${c.played}</b> из ${all}${free ? '' : '<span>, полно</span>'}` +
      `${bench ? `<span class="wb-b"><i class="pk bn"></i>${bench}<span> на скамейке</span></span>` : ''}</div></div>`;
  }

  static pucks(on, n) { return Array.from({ length: n }, (_, i) => `<i class="pk${i < on ? ' on' : ''}"></i>`).join(''); }
}
