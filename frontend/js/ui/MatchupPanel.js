// "Against the opponent" panel: for each week day my games in slots against the opponent's games, and the bench.
// A full bar: all skater slots and a little room for the bench
const VS_BAR_MAX = SLOT_LIMITS.F + SLOT_LIMITS.D + SLOT_LIMITS.U + 2;

class MatchupPanel {
  constructor(app) { this.app = app; }

  render() {
    const a = this.app, box = Html.byId('vsPanel'), days = a.compareFor(a.week.start);
    const opp = a.compare.opponentOf(a.week.start);
    box.style.display = days ? '' : 'none';
    Html.byId('vsEmpty').hidden = !!days;
    if (!days) return;
    const t = MatchupCompare.totals(days);
    Html.byId('vsTitle').textContent = 'Против соперника: ' + opp.name;
    Html.byId('vsDays').innerHTML = days.map((x, i) => this.dayHtml(x, a.week.days[i])).join('') + this.weekHtml(t);
  }

  dayHtml(x, day) {
    const cls = 'vsd' + (x.past ? ' past' : '') + (x.today ? ' today' : '');
    return `<div class="${cls}"><div class="vh">${day.wd} ${day.dom}${x.today ? ' · сегодня' : ''}</div>` +
      this.barHtml(x.me, 'me') + this.barHtml(x.op, 'op') +
      `<div class="vdf ${MatchupPanel.cls(x.me.sk, x.op.sk)}">${MatchupPanel.sign(x.me.sk - x.op.sk)}</div>` +
      `<div class="vgl">Вратари ${x.me.g}${MatchupPanel.extra(x.me.benchG)} : ${x.op.g}${MatchupPanel.extra(x.op.benchG)}</div>` +
      this.benchHtml(x) + '</div>';
  }

  barHtml(side, who) {
    const w = n => (Math.min(n, VS_BAR_MAX) / VS_BAR_MAX * 100).toFixed(1) + '%';
    return `<div class="vbar" title="${who === 'me' ? 'Мои' : 'Соперник'}: ${side.sk} в слотах, ${side.benchSk} на скамейке">` +
      `<b>${side.sk}</b><span class="tr"><i class="${who}" style="width:${w(side.sk)}"></i><i class="bn" style="width:${w(side.benchSk)}"></i></span>` +
      `<span class="bnn">${side.benchSk ? '+' + side.benchSk : ''}</span></div>`;
  }

  benchHtml(x) {
    const lines = [['я', x.me], ['соп.', x.op]]
      .filter(([, s]) => s.names.length)
      .map(([who, s]) => `<span>${who}:</span> ${s.names.map(n => MatchupPanel.nameText(n, this.app.data)).join(', ')}`);
    return `<div class="vbl">${lines.length ? 'Скамейка<br>' + lines.join('<br>') : '<span>Скамейка: —</span>'}</div>`;
  }

  weekHtml(t) {
    return `<div class="vsd wk"><div class="vh">Неделя</div>` +
      `<div class="vbar"><b>${t.me.sk}</b><span class="dim">мои</span></div>` +
      `<div class="vbar"><b>${t.op.sk}</b><span class="dim">соп.</span></div>` +
      `<div class="vdf ${MatchupPanel.cls(t.me.sk, t.op.sk)}">${MatchupPanel.sign(t.me.sk - t.op.sk)}</div>` +
      `<div class="vgl">Вратари ${t.me.g} : ${t.op.g}</div>` +
      `<div class="vbl">Скамейка<br><span>я:</span> ${t.me.bench} &nbsp;<span>соп.:</span> ${t.op.bench}</div></div>`;
  }

  /** A bench name: the last name, a button to the player card when data is given (not inside the Today card,
   *  which is a button itself). */
  static nameText(n, data) {
    if (n.why === 'over') return `не влезли: ${n.n}`;
    if (n.why === 'g3') return `лишний вратарь: ${n.n}`;
    const text = Html.text(n.name.split(' ').slice(1).join(' ') || n.name);
    const last = data ? PlayerCard.link(data, n.name, text) : text;
    return n.why === 'inj' ? `${last} (травма)` : last;
  }

  static extra(n) { return n ? `<span class="neg">+${n}</span>` : ''; }

  static cls(a, b) { return a > b ? 'pos' : a < b ? 'neg' : ''; }

  static sign(v) { return v > 0 ? '+' + v : v < 0 ? String(v) : '='; }
}
