// Карточка счёта матча рядом с вкладками недель; по нажатию ниже раскрывается таблица категорий.
class ScoreCard {
  constructor(app) {
    this.app = app;
    this.open = false;
  }

  toggle() { this.open = !this.open; this.render(); }

  render() {
    const a = this.app, card = Html.byId('scoreCard'), box = Html.byId('scoreDetail');
    const found = MatchupScore.pick(a.data, a.calendar, a.week.start, a.today);
    card.hidden = !found;
    box.hidden = !found || !this.open;
    if (!found) return;
    const s = found.score, cur = a.today >= found.start && a.today <= a.calendar.end(found.start);
    card.setAttribute('aria-expanded', String(this.open));
    card.innerHTML = `<span class="sch">${cur ? 'Счёт матча' : 'Итог матча'} · ${a.calendar.rangeLabel(found.start)}` +
      `<span class="arr">${this.open ? '▲' : '▼'}</span></span>` +
      this.rowHtml(s.op, s.me) + this.rowHtml(s.me, s.op, true);
    if (this.open) Html.byId('scoreTable').innerHTML = this.tableHtml(s);
  }

  rowHtml(side, other, mine = false) {
    const lead = side.wlt[0] > other.wlt[0] ? ' lead' : '';
    const rec = MatchupScore.recordText(side);
    return `<span class="scr${mine ? ' me' : ''}"><span class="nm">${Html.text(side.name)}` +
      `${rec ? ` <small>(${rec})</small>` : ''}</span><b class="${lead}">${MatchupScore.wltText(side.wlt)}</b></span>`;
  }

  tableHtml(s) {
    const sk = MATCHUP_SKATER_LABELS, gl = MATCHUP_GOALIE_LABELS, all = sk.concat(gl);
    const head = `<tr><th></th><th colspan="${sk.length}" class="grp">Полевые</th><th colspan="${gl.length}" class="grp gk">Вратари</th></tr>` +
      '<tr><th></th>' + all.map((l, i) => `<th class="${i === sk.length ? 'gk' : ''}">${l}</th>`).join('') + '</tr>';
    const row = (side, who) => `<tr class="${who}"><td class="tn">${Html.text(side.name)}</td>` + all.map((l, i) => {
      const cls = [i === sk.length ? 'gk' : '', MatchupScore.won(s, who, i) ? 'win' : ''].filter(Boolean).join(' ');
      return `<td class="${cls}">${MatchupScore.format(l, side.vals[i])}</td>`;
    }).join('') + '</tr>';
    return head + row(s.op, 'op') + row(s.me, 'me');
  }
}
