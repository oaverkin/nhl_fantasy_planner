// Matchup score card in the right column of the plan; a click opens the "score by category" section.
class ScoreCard {
  constructor(app) { this.app = app; }

  render() {
    const a = this.app, card = Html.byId('scoreCard'), box = Html.byId('scoreDetail');
    const found = MatchupScore.pick(a.data, a.calendar, a.week.start, a.today);
    card.hidden = box.hidden = !found;
    Html.byId('scoreEmpty').hidden = !!found;
    if (!found) return;
    card.innerHTML = ScoreCard.cardHtml(found, a.compareFor(found.start), a.calendar, a.today);
    Html.byId('scoreTable').innerHTML = this.tableHtml(found.score);
  }

  /** The card's content, also in the owner's panel. found: MatchupScore.pick; days: MatchupCompare.days or null. */
  static cardHtml(found, days, calendar, today) {
    const s = found.score, cur = today >= found.start && today <= calendar.end(found.start);
    const rec = MatchupScore.recordText(s.op);
    const head = s.upcoming ? 'Матч не начался' : cur ? 'Матч недели' : 'Итог матча';
    return `<h3>${head}, ${calendar.rangeLabel(found.start)}</h3>` +
      `<span class="score"><b class="${s.me.wlt[0] > s.op.wlt[0] ? 'lead' : ''}" title="Ваш счёт по категориям">${MatchupScore.wltText(s.me.wlt)}</b>` +
      `<i class="ops" title="Счёт соперника по категориям">${MatchupScore.wltText(s.op.wlt)}</i>` +
      `<span class="o">vs <b>${Html.text(s.op.name)}</b>${rec ? `<br>${rec}` : ''}</span></span>` + ScoreCard.gamesHtml(days) +
      '<span class="more">Счёт по категориям</span>';
  }

  /** Games in slots for the week, mine against the opponent's, as a bar. */
  static gamesHtml(days) {
    if (!days) return '';
    const t = MatchupCompare.totals(days), sum = t.me.sk + t.op.sk || 1;
    return `<span class="meter"><i style="width:${(t.me.sk / sum * 100).toFixed(1)}%"></i></span>` +
      `<span class="o">Игр в слотах: <b>${t.me.sk}</b> против ${t.op.sk}</span>`;
  }

  tableHtml(s) {
    const sk = MATCHUP_SKATER_LABELS, gl = MATCHUP_GOALIE_LABELS, all = sk.concat(gl);
    const head = `<tr><th></th><th></th><th colspan="${sk.length}" class="grp">Полевые</th><th colspan="${gl.length}" class="grp gk">Вратари</th></tr>` +
      '<tr><th></th><th class="wl">Счёт</th>' + all.map((l, i) => `<th class="${i === sk.length ? 'gk' : ''}">${l}</th>`).join('') + '</tr>';
    // as on ESPN: the team with its season record and standing, then the overall score of the matchup
    const row = (side, who) => {
      const rec = MatchupScore.recordText(side);
      return `<tr class="${who}"><td class="tn">${Html.text(side.name)}${rec ? `<small>(${rec})</small>` : ''}</td>` +
        `<td class="wl">${MatchupScore.wltText(side.wlt)}</td>` + cells(side, who) + '</tr>';
    };
    const cells = (side, who) => all.map((l, i) => {
      const cls = [i === sk.length ? 'gk' : '', MatchupScore.won(s, who, i) ? 'win' : ''].filter(Boolean).join(' ');
      return `<td class="${cls}">${MatchupScore.format(l, side.vals[i])}</td>`;
    }).join('');
    return head + row(s.me, 'me') + row(s.op, 'op');
  }
}
