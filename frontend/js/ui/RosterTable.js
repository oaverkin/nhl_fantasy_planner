// Roster table: player rows by day and the slot total rows.
class RosterTable {
  constructor(app) { this.app = app; }

  /** Columns of the table: player, season stats, days, games, gain, actions (the day panel spans them all). */
  static colCount(days) { return 1 + SKATER_STAT_LABELS.length + days.length + 3; }

  /** Season stat cells next to the name: skaters 16, goalies 8 (the rest stay empty). */
  static statCells(stats, p) {
    const labels = p.pos === GOALIE_ID ? GOALIE_STAT_LABELS : SKATER_STAT_LABELS, s = stats[p.name];
    return labels.map((l, i) => `<td class="st${i === 0 ? ' s0' : ''}" data-c="${i}">${s ? PlayerStatsView.format(l, s[i]) : '-'}</td>`).join('') +
      (SKATER_STAT_LABELS.length > labels.length ? `<td class="stgap" colspan="${SKATER_STAT_LABELS.length - labels.length}"></td>` : '');
  }

  /** Draws the table, returns the names of all players shown. */
  render(summary) {
    const a = this.app, P = a.plan.players, days = a.week.days, today = a.today;
    const cols = RosterTable.colCount(days), nSt = SKATER_STAT_LABELS.length;
    const past = iso => iso < today;
    this.espn = days.map(d => EspnLineup.day(a.data, d.iso, today));   // as set on ESPN; null: unknown
    this.lineups = days.map((d, k) => a.lineupDay(d.iso) || this.espn[k]);   // with the plan's moves; a past day as it was
    const sections = [['F', 'Нападающие'], ['D', 'Защитники'], ['G', 'Вратари']];

    const statHead = labels => labels.map((l, i) => `<th class="st${i === 0 ? ' s0' : ''}" data-c="${i}">${l}</th>`).join('') +
      (nSt > labels.length ? `<th class="stgap" colspan="${nSt - labels.length}"></th>` : '');
    let h = `<thead><tr><th class="name">Игрок</th>${statHead(SKATER_STAT_LABELS)}` +
      days.map((d, k) => {
        const off = a.data.isOffDay(d.iso, a.defaultWeekStart());
        const open = a.dayPanel.has(d.iso) ? ' open' : '';
        return `<th class="dh${k === 0 ? " d0" : ""}${past(d.iso) ? " past" : ""}${off ? ' off' : ''}${open}" data-date="${d.iso}" title="Игроки и статистика за ${d.dom} ${MONTHS[d.month]}">${d.wd}<small>${d.dom}</small>${off ? '<small>пауза</small>' : ''}</th>`;
      }).join('') + `<th>Игр</th><th>Вклад</th><th class="acts"></th></tr></thead><tbody>` + a.dayPanel.html(P);

    sections.forEach(([g, label]) => {
      // goalies have their own stats: their section row carries the column names
      h += g === 'G'
        ? `<tr class="sect sh"><td>${label}</td>${statHead(GOALIE_STAT_LABELS)}<td class="d0" colspan="${cols - 1 - nSt}"></td></tr>`
        : `<tr class="sect"><td colspan="${cols}">${label}</td></tr>`;
      P.filter(p => PlayerRules.group(p) === g && !p.ir).forEach((p, n) => { h += this.rowHtml(p, P.indexOf(p), n); });
    });
    const irRows = P.filter(p => p.ir);
    if (irRows.length) {
      h += `<tr class="sect"><td colspan="${cols}">IR</td></tr>`;
      irRows.forEach((p, n) => { h += this.rowHtml(p, P.indexOf(p), n); });
    }
    h += `</tbody><tfoot>` + this.footerHtml(summary) + `</tfoot>`;
    Html.byId('grid').innerHTML = h;
    const note = Html.byId('lineupNote'), error = a.lineups.error;
    note.hidden = !error || a.isPastWeek(a.week.start);
    note.textContent = 'Слоты с ESPN не загрузились: ' + error;
    return P.map(p => p.name);
  }

  footerHtml(summary) {
    const a = this.app, days = a.week.days, today = a.today, P = a.plan.players;
    const calcs = a.calc.days(P);
    const past = d => days[d].iso < today ? ' past' : '';
    const gap = `<td class="stgap" colspan="${SKATER_STAT_LABELS.length}"></td>`;
    const ahead = d => days[d].iso >= today && !a.data.isOffDay(days[d].iso, a.defaultWeekStart());   // a free slot can still be used
    const line = (label, fn, cls) => `<tr class="sum"><td class="name">${label}</td>${gap}` +
      calcs.map((c, d) => `<td class="${cls ? cls(c, d) : ''}${past(d)}${d ? '' : ' d0'}">${fn(c)}</td>`).join('') + `<td></td><td></td><td></td></tr>`;
    let h = '';
    h += line('F играют (из 9)', c => c.F);
    h += line('D играют (из 6)', c => c.D);
    h += line('All Skaters играют (из 17)', c => c.F + c.D);
    h += line('UTIL занято (из 2)', c => c.util);
    h += line('G играют (из 2)', c => c.G, c => c.benchG ? 'bad' : '');
    h += line('Свободно слотов (F/D/UTIL)', c => c.freeSk, (c, d) => c.freeSk && ahead(d) ? 'ok' : '');
    h += line('Свободно G', c => c.freeG, (c, d) => c.freeG && ahead(d) ? 'ok' : '');
    h += line('Скамейка (игроков с игрой)', c => c.benchSk + c.benchG, c => (c.benchSk + c.benchG) ? 'bad' : '');
    h += `<tr class="sum"><td class="name">Игр в слотах за день (план)</td>${gap}` +
      calcs.map((c, d) => `<td class="${(past(d) + (d ? '' : ' d0')).trim()}"><b>${c.played}</b></td>`).join('') + `<td><b>${summary.total}</b></td><td></td><td></td></tr>`;
    if (this.lineups.some(x => x && x.rows.some(r => r.moved))) {
      h += this.lineupRowHtml(this.lineups, 'В слотах по расстановке', 'С вашими перестановками; после черты — сколько могло бы играть', gap, past);
    }
    h += this.lineupRowHtml(this.espn, 'В слотах на ESPN', 'Как расстановка стоит на ESPN сейчас; после черты — сколько могло бы играть', gap, past);
    const left = calcs.map((c, d) => days[d].iso < today ? 0 : c.played);
    h += `<tr class="sum"><td class="name">Игр в слотах за день (осталось)</td>${gap}` +
      left.map((v, d) => `<td class="${(past(d) + (d ? '' : ' d0')).trim()}"><b>${v}</b></td>`).join('') + `<td><b>${left.reduce((x, y) => x + y, 0)}</b></td><td></td><td></td></tr>`;
    return h;
  }

  /** A total row of lineups (EspnLineup or PlanLineup days): how many play in slots, and after a slash how many could, if more. */
  lineupRowHtml(L, label, title, gap, past) {
    if (!L.some(Boolean)) return '';
    const text = (real, best) => `<b>${real}</b>` + (real < best ? '/' + best : '');
    const sum = k => L.reduce((n, x) => n + x[k], 0), known = L.every(Boolean);   // no week total with unknown days
    return `<tr class="sum"><td class="name" title="${title}">${label}</td>${gap}` +
      L.map((x, d) => `<td class="${x && x.real < x.best ? 'bad' : ''}${past(d)}${d ? '' : ' d0'}">${x ? text(x.real, x.best) : ''}</td>`).join('') +
      (known ? `<td class="${sum('real') < sum('best') ? 'bad' : ''}">${text(sum('real'), sum('best'))}</td>` : '<td></td>') + '<td></td><td></td></tr>';
  }

  /**
   * The slot of a player with a game that day by the plan's lineup: { cls, attr, title } for his cell; a click on it
   * opens the slot menu (data-lu). A day that does not count (off: not on the roster) has no slot: his position (F, D, G).
   * While ESPN's lineup is loading: a pale position. Empty (just "game") if it did not load.
   */
  slotOf(p, d, off) {
    const x = !off && this.lineups[d] && this.lineups[d].byName.get(p.name);
    if (!x && (off || p.added || p.carried)) return { cls: ' sl', attr: ` data-s="${PlayerRules.group(p)}"`, title: '' };
    if (!x && this.app.lineupsPending()) return { cls: ' sl wait', attr: ` data-s="${PlayerRules.group(p)}"`, title: 'Слот на ESPN загружается' };
    if (!x) return { cls: '', attr: '', title: '' };
    const bench = x.slot === BENCH_SLOT_ID, name = EspnLineup.slotName(x.slot), lineup = this.lineups[d];
    const click = !lineup.past && !p.edit && PlanLineup.movable(x);
    return {
      cls: ' sl' + (x.lost ? ' lost' : bench ? ' bench' : x.slot === IR_SLOT_ID ? ' irs' : '') + (x.moved ? ' chg' : '') + (click ? ' clk' : ''),
      attr: ` data-s="${name}"` + (click ? ` data-lu="${lineup.iso}" data-name="${Html.escapeAttr(p.name)}"` : ''),
      title: [RosterTable.slotTitle(x, name, bench), click ? 'Нажмите, чтобы выбрать слот' : x.started ? 'Матч начался, слот не изменить' : ''].filter(Boolean).join('. '),
    };
  }

  static slotTitle(x, name, bench) {
    if (x.espn === null) return (bench ? 'В плане на скамейке' : 'Слот в плане: ' + name) + ', на ESPN игрока ещё нет';
    if (x.moved) return `Слот в плане: ${name}, на ESPN: ${EspnLineup.slotName(x.espn)}`;
    return x.lost ? 'На ESPN на скамейке, хотя играет и место есть' : bench ? 'На ESPN на скамейке' : 'Слот на ESPN: ' + name;
  }

  /** n: the row's number in its section; every other row is shaded, starting with the first (as on ESPN). */
  rowHtml(p, i, n = 0) {
    const a = this.app, days = a.week.days, first = a.week.firstIso, g = a.calc.gameIndexes(p);
    const contrib = ((!p.dropped || (p.added && !p.locked)) && !p.ir)
      ? (v => `<span class="num ${v === 0 ? 'neg' : ''}">${v}</span>`)(a.calc.contribution(a.plan.players, p))
      : '';
    const cells = days.map((x, d) => {
      const mv = PlayerRules.moveOn(p, x.iso, first), plays = g.includes(d);
      const dim = mv.away || (PlayerRules.isIR(p, x.iso) && !p.ir);
      const slot = plays ? this.slotOf(p, d, dim) : { cls: '', attr: '', title: '' };
      const pick = WeekPlan.canSet(p, x.iso);
      const cls = (plays ? (dim ? 'gx' : 'g') : '') + (d ? '' : ' d0') + (x.iso < a.today ? ' past' : '') + (pick ? ' clk' : '') + slot.cls +
        (mv.away ? ' away' : '') + (mv.gone ? ' gone' : '') + (mv.move ? ' mv ' + mv.move : '');
      const title = [mv.move ? `${mv.move === 'out' ? 'Убран' : 'Добавлен'} с ${x.wd} ${x.dom}` : '',
        slot.title, pick ? 'Нажмите, чтобы выбрать день' : ''].filter(Boolean).join('. ');
      return `<td class="${cls}" data-i="${i}"${slot.attr}${pick ? ` data-day="${x.iso}"` : ''}${title ? ` title="${title}"` : ''}>${plays ? 1 : ''}</td>`;
    }).join('');
    const counted = g.filter(d => PlayerRules.presentOn(p, days[d].iso, first) && !PlayerRules.isIR(p, days[d].iso)).length;
    const cls = [p.dropped ? 'dropped' : '', p.added ? 'added' : '', p.ir ? 'ir' : '', n % 2 ? '' : 'z'].join(' ');
    // icons instead of words keep the actions column narrow; the words are in the tooltip and for screen readers
    const icon = (action, sign, text) => `<button type="button" class="ico" data-a="${action}" data-i="${i}" title="${text}" aria-label="${text}">${sign}</button>`;
    const btnDrop = p.added ? icon('remove', '✕', 'Отменить добавление') + this.dropAddedHtml(p, i, icon)
      : p.dropped ? icon('undrop', '↺', 'Вернуть в состав') : icon('drop', '✕', 'Убрать из состава');
    const btnIr = !p.dropped && p.pos !== GOALIE_ID ? `<button type="button" data-a="ir" data-i="${i}">${p.ir ? 'Из IR' : 'IR'}</button>` : '';
    return `<tr class="${cls}"><td class="name"><span class="pn">${PlayerCard.link(a.data, p.name)}${RosterTable.metaHtml(p, a.data)}</span>${this.tagsHtml(p)}</td>` +
      RosterTable.statCells(a.data.stats, p) + `${cells}<td class="num">${counted}</td><td>${contrib}</td><td class="acts"><div class="row-actions">${p.locked ? '' : btnDrop + btnIr}</div></td></tr>`;
  }

  /** The button that drops a player who is only planned to be added: on a day after he comes, or takes that back. */
  dropAddedHtml(p, i, icon) {
    if (p.dropped) return icon('undrop', '↺', 'Не сбрасывать, оставить в составе');
    if (!WeekPlan.firstDrop(p, this.app.week, this.app.today)) return '';   // he comes on the week's last day
    return `<button type="button" data-a="drop" data-i="${i}" title="Сбросить в этом же туре: день можно выбрать">Сбросить</button>`;
  }

  /**
   * The line under the name, as on ESPN: team and slot group, «DAL F»; the exact position (LW, C...) in the tooltip.
   * extra: more text after it (games, ownership in the free agent list).
   */
  static metaHtml(p, data, extra = '') {
    return `<span class="meta" title="${POSITIONS[p.pos] || ''}">${data.schedule.abbr(p.team)} <b>${PlayerRules.group(p)}</b>${extra}</span>`;
  }

  /** The injury status mark: DTD amber (may play), OUT, IR and SUSP red; '' for a healthy player. */
  static injuryTag(inj) {
    if (!inj) return '';
    return `<span class="tag ${NOT_PLAYING_INJURIES.includes(inj) ? 'i' : 'w'}" title="${INJURY_TITLES[inj] || ''}">${Html.text(inj)}</span>`;
  }

  /** Marks in the name: injury (the current one, so not on past weeks), added (planned or already on ESPN), waivers, dropped, from which day he is here, from which day on IR (or moved on an earlier week). */
  tagsHtml(p) {
    const w = this.app.week, first = w.firstIso, mark = m => p.edit === m ? ' ✎' : '';
    return (this.app.isPastWeek(w.start) ? '' : RosterTable.injuryTag(this.app.data.injuryOf(p.name))) +
      (p.added || (p.from && p.from > first) ? '<span class="tag">добавлен</span>' : '') +
      (p.carried ? '<span class="tag">добавлен ранее</span>' : '') +
      (p.ot && p.added ? `<span class="tag t">у «${Html.text(p.ot)}»</span>` : '') +
      (p.wv && p.added ? '<span class="tag w">вейверы</span>' : '') +
      (p.from && p.from > first ? `<span class="tag d">с ${w.dayLabel(p.from)}${mark('from')}</span>` : '') +
      (p.dropped ? '<span class="tag x">убран</span>' : '') +
      (p.dropped && p.dropFrom && p.dropFrom > first ? `<span class="tag d">с ${w.dayLabel(p.dropFrom)}${mark('drop')}</span>` : '') +
      (p.irAt ? `<span class="tag r">${p.ir ? 'IR' : 'из IR'} с ${w.dayLabel(p.irAt)}${mark('ir')}</span>`
        : p.irCarried ? `<span class="tag r">${p.ir ? 'в IR ранее' : 'из IR ранее'}</span>` : '');
  }
}
