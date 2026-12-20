// Roster table: player rows by day and the slot total rows.
class RosterTable {
  constructor(app) { this.app = app; }

  /** Draws the table, returns the names of all players shown. */
  render(summary) {
    const a = this.app, P = a.plan.players, days = a.week.days, today = a.today;
    const cols = days.length + 4;
    const past = iso => iso < today;
    const sections = [['F', 'Нападающие'], ['D', 'Защитники'], ['G', 'Вратари']];

    let h = `<thead><tr><th class="name">Игрок</th>` +
      days.map(d => {
        const off = a.data.isOffDay(d.iso, a.defaultWeekStart());
        const open = a.dayPanel.has(d.iso) ? ' open' : '';
        return `<th class="dh${past(d.iso) ? " past" : ""}${off ? ' off' : ''}${open}" data-date="${d.iso}" title="Игроки и статистика за ${d.dom} ${MONTHS[d.month]}">${d.wd}<small>${d.dom}</small>${off ? '<small>пауза</small>' : ''}</th>`;
      }).join('') + `<th>Игр</th><th>Вклад</th><th></th></tr></thead><tbody>` + a.dayPanel.html(P);

    sections.forEach(([g, label]) => {
      h += `<tr class="sect"><td colspan="${cols}">${label}</td></tr>`;
      P.filter(p => PlayerRules.group(p) === g && !p.ir).forEach(p => { h += this.rowHtml(p, P.indexOf(p)); });
    });
    const irRows = P.filter(p => p.ir);
    if (irRows.length) {
      h += `<tr class="sect"><td colspan="${cols}">IR</td></tr>`;
      irRows.forEach(p => { h += this.rowHtml(p, P.indexOf(p)); });
    }
    h += `</tbody><tfoot>` + this.footerHtml(summary) + `</tfoot>`;
    Html.byId('grid').innerHTML = h;
    return P.map(p => p.name);
  }

  footerHtml(summary) {
    const a = this.app, days = a.week.days, today = a.today, P = a.plan.players;
    const calcs = a.calc.days(P);
    const past = d => days[d].iso < today ? ' past' : '';
    const line = (label, fn, cls) => `<tr class="sum"><td class="name">${label}</td>` +
      calcs.map((c, d) => `<td class="${cls ? cls(c) : ''}${past(d)}">${fn(c)}</td>`).join('') + `<td></td><td></td><td></td></tr>`;
    let h = '';
    h += line('F играют (из 9)', c => c.F);
    h += line('D играют (из 6)', c => c.D);
    h += line('UTIL занято (из 2)', c => c.util);
    h += line('G играют (из 2)', c => c.G, c => c.benchG ? 'bad' : '');
    h += line('Свободно слотов (F/D/UTIL)', c => c.freeSk, c => c.freeSk ? 'ok' : '');
    h += line('Свободно G', c => c.freeG, c => c.freeG ? 'ok' : '');
    h += line('Скамейка (игроков с игрой)', c => c.benchSk + c.benchG, c => (c.benchSk + c.benchG) ? 'bad' : '');
    h += `<tr class="sum"><td class="name">Игр в слотах за день</td>` +
      calcs.map((c, d) => `<td class="${past(d).trim()}"><b>${c.played}</b></td>`).join('') + `<td><b>${summary.total}</b></td><td></td><td></td></tr>`;
    const left = calcs.map((c, d) => days[d].iso < today ? 0 : c.played);
    h += `<tr class="sum"><td class="name">Игр в слотах за день (осталось)</td>` +
      left.map((v, d) => `<td class="${past(d).trim()}"><b>${v}</b></td>`).join('') + `<td><b>${left.reduce((x, y) => x + y, 0)}</b></td><td></td><td></td></tr>`;
    return h;
  }

  rowHtml(p, i) {
    const a = this.app, days = a.week.days, first = a.week.firstIso, g = a.calc.gameIndexes(p);
    const contrib = (!p.dropped && !p.ir)
      ? (v => `<span class="num ${v === 0 ? 'neg' : ''}">${v}</span>`)(a.calc.contribution(a.plan.players, p))
      : '';
    const cells = days.map((x, d) => {
      const present = PlayerRules.presentOn(p, x.iso, first), plays = g.includes(d);
      const dim = !present || (PlayerRules.isIR(p, x.iso) && !p.ir);
      const cls = (plays ? (dim ? 'gx' : 'g') : '') + (x.iso < a.today ? ' past' : '') + (p.edit ? ' clk' : '');
      const edit = p.edit ? `data-day="${x.iso}" title="Нажмите, чтобы выбрать день"` : '';
      return `<td class="${cls}" data-i="${i}" ${edit}>${plays ? 1 : ''}</td>`;
    }).join('');
    const counted = g.filter(d => PlayerRules.presentOn(p, days[d].iso, first) && !PlayerRules.isIR(p, days[d].iso)).length;
    const cls = [p.dropped ? 'dropped' : '', p.added ? 'added' : '', p.ir ? 'ir' : ''].join(' ');
    const btnDrop = p.dropped
      ? `<button type="button" data-a="undrop" data-i="${i}">Вернуть</button>`
      : `<button type="button" data-a="${p.added ? 'remove' : 'drop'}" data-i="${i}">${p.added ? 'Отменить' : 'Убрать'}</button>`;
    const btnIr = !p.dropped && p.pos !== GOALIE_ID ? `<button type="button" data-a="ir" data-i="${i}">${p.ir ? 'Из IR' : 'IR'}</button>` : '';
    const main = `<tr class="${cls}"><td class="name"><span class="pn">${a.statsToggle.buttonHtml(p.name, 'r')}${p.name}${RosterTable.metaHtml(p, a.data)}</span>${this.tagsHtml(p)}</td>${cells}<td class="num">${counted}</td><td>${contrib}</td><td><div class="row-actions">${p.locked ? '' : btnDrop + btnIr}</div></td></tr>`;
    return a.statsToggle.has(p.name, 'r')
      ? main + `<tr class="statrow"><td colspan="${days.length + 4}">${PlayerStatsView.html(a.data.stats, p.name, p.pos)}</td></tr>`
      : main;
  }

  /**
   * The line under the name, as on ESPN: team and slot group, «DAL F»; the exact position (LW, C...) in the tooltip.
   * extra: more text after it (games, ownership in the free agent list).
   */
  static metaHtml(p, data, extra = '') {
    return `<span class="meta" title="${POSITIONS[p.pos] || ''}">${data.schedule.abbr(p.team)} <b>${PlayerRules.group(p)}</b>${extra}</span>`;
  }

  /** Marks in the name: added, waivers, "с Чт 3", "убран с…", "IR с…". */
  tagsHtml(p) {
    const w = this.app.week, first = w.firstIso, mark = m => p.edit === m ? ' ✎' : '';
    return (p.added ? '<span class="tag">добавлен</span>' : '') +
      (p.carried ? '<span class="tag">добавлен ранее</span>' : '') +
      (p.ot && p.added ? `<span class="tag t">у «${Html.text(p.ot)}»</span>` : '') +
      (p.wv && p.added ? '<span class="tag w">вейверы</span>' : '') +
      (p.from && p.from > first ? `<span class="tag d">с ${w.dayLabel(p.from)}${mark('from')}</span>` : '') +
      (p.dropped && p.dropFrom && p.dropFrom > first ? `<span class="tag d">убран с ${w.dayLabel(p.dropFrom)}${mark('drop')}</span>` : '') +
      (p.irAt ? `<span class="tag r">${p.ir ? 'IR' : 'из IR'} с ${w.dayLabel(p.irAt)}${mark('ir')}</span>` : '');
  }
}
