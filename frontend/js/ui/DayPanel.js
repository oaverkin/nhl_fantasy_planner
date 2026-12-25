// Day panel: a click on a date in the header shows the whole roster of that day by slots, as on ESPN
// (without ESPN's lineup, the players with games).
// Played games: opponent, score and game stats, with the total at the bottom (like TOTALS in the ESPN box score).
// Games not played yet: opponent and season stats.
class DayPanel {
  constructor(app) {
    this.app = app;
    this.open = new Set();
  }

  has(iso) { return this.open.has(iso); }

  toggle(iso) { this.has(iso) ? this.open.delete(iso) : this.open.add(iso); }

  close(iso) { this.open.delete(iso); }

  /** Panel rows for the open days (they come first in the table body). */
  html(players) {
    return this.app.week.days.filter(d => this.has(d.iso)).map(d => this.panelHtml(d.iso, players)).join('');
  }

  static dayLong(iso) {
    const d = DateUtil.parse(iso);
    return WEEKDAYS[DateUtil.weekdayIndex(iso)] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()];
  }

  /** Plan players who are on the roster that day (not in IR) and whose team has a game. */
  playersOn(iso, players) {
    const a = this.app, first = a.week.firstIso;
    return players
      .filter(p => PlayerRules.presentOn(p, iso, first) && !PlayerRules.isIR(p, iso) && a.data.schedule.gameDates(p.team).includes(iso))
      .sort((x, y) => (DayPanel.groupOrder(x) - DayPanel.groupOrder(y)) || x.name.localeCompare(y.name));
  }

  /** The day's rows in the order of slots; of a day to come also those on ESPN's roster who are off it by the plan (gone). */
  static lineupRows(lineup) {
    return [...lineup.rows, ...(lineup.gone || []).map(r => ({ ...r, gone: true }))].sort(EspnLineup.compare);
  }

  /** The slot cell: a button with the slot menu if the player can be moved. */
  static slotCell(p, iso, past) {
    const name = EspnLineup.slotName(p.slot), can = !past && !p.gone && PlanLineup.movable(p);
    const note = past || p.gone ? '' : p.espn === null ? 'на ESPN нет' : p.moved ? 'на ESPN: ' + EspnLineup.slotName(p.espn) : '';
    return `<td class="l slot s${p.slot}">${can ? `<button type="button" class="slotb" data-lu="${iso}" data-name="${Html.escapeAttr(p.name)}" title="Выбрать слот">${name}</button>` : name}` +
      `${note ? ` <small>${note}</small>` : ''}</td>`;
  }

  static groupOrder(p) { return { F: 0, D: 1, G: 2 }[PlayerRules.group(p)]; }

  /** Two cells: opponent (linked to the team) and score (linked to the game, empty until played). */
  gameCells(team, iso) {
    const a = this.app, g = a.data.gameOf(team, iso);
    if (!g) return a.data.schedule.gameDates(team).includes(iso) ? '<td class="l dim">игра</td><td class="l"></td>' : '<td class="l"></td><td class="l"></td>';
    const [abbr, home, id, state, gf, ga, suffix] = g;
    const opp = `<a href="https://www.espn.com/nhl/team/_/name/${abbr.toLowerCase()}" target="_blank" rel="noopener">${home ? 'vs ' : '@'}${abbr}</a>`;
    if (!state) return `<td class="l">${opp}</td><td class="l">${g[7] ? DayPanel.startTime(g[7]) : ''}</td>`;
    const win = gf > ga;
    const text = (state === 2 ? (win ? 'W' : 'L') : 'идёт') + ' ' + gf + '-' + ga + (suffix ? ' ' + suffix : '');
    const cls = state === 2 ? (win ? 'win' : 'loss') : 'live';
    return `<td class="l">${opp}</td><td class="l"><a href="https://www.espn.com/nhl/game?gameId=${id}" target="_blank" rel="noopener" class="${cls}" title="Страница матча">${text}</a></td>`;
  }

  /** Game start by the user's clock. */
  static startTime(ms) { return new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); }

  /** What to show in a player's row: { cells, tag } (cells = null without data). */
  statsFor(p, iso, goalie) {
    const a = this.app, g = a.data.gameOf(p.team, iso), played = (a.data.dayStats[iso] || {})[p.name];
    const cut = arr => goalie ? arr.slice(0, GOALIE_STAT_LABELS.length) : arr.slice(1, SKATER_STAT_LABELS.length);
    if (played) return { cells: cut(played), tag: 'матч' };
    if ((g && g[3] === 2) || (iso < a.today && g)) return { cells: null, tag: 'не играл' };
    const season = a.data.stats[p.name];
    return season ? { cells: goalie ? season : season.slice(1), tag: 'сезон' } : { cells: null, tag: 'нет данных' };
  }

  /** lineup: the day's lineup (PlanLineup.day, a past day EspnLineup.day) or null; with it the table starts with the slot column. */
  groupTable(iso, rows, goalie, lineup) {
    const a = this.app;
    const labels = goalie ? GOALIE_STAT_LABELS : SKATER_STAT_LABELS.slice(1);
    const list = rows.filter(p => (PlayerRules.group(p) === 'G') === goalie);
    if (!list.length) return '';
    let h = `<table class="st day${lineup ? ' es' : ''}"><tr>${lineup ? '<th class="l">Слот</th>' : ''}<th class="l">${goalie ? 'Вратари' : 'Игроки'}</th><th class="l">Соп</th><th class="l">Счёт</th><th></th>` +
      labels.map(l => '<th>' + l + '</th>').join('') + '</tr>';
    const day = a.data.dayStats[iso];
    list.forEach((p, n) => {
      const { cells, tag } = this.statsFor(p, iso, goalie);
      const raw = day && day[p.name];
      const idle = lineup && !p.plays, noStats = idle && lineup.past;   // a past day without a game: nothing to show
      const bench = !lineup && raw && DayTotals.slotOf(raw) === BENCH_SLOT_ID;
      const dim = p.gone || (p.dropped && iso >= (p.dropFrom || '9')) ? ' dm' : '';
      const sep = lineup && n && list[n - 1].slot !== p.slot ? ' sep' : '';
      const slot = lineup ? DayPanel.slotCell(p, iso, lineup.past) : '';
      const inj = iso < a.today ? '' : p.inj ?? a.data.injuryOf(p.name);   // the status is known only for now
      const marks = RosterTable.injuryTag(inj) + (p.lost ? ' <span class="tag r">играет, есть место</span>' : '') + (p.gone ? ' <span class="tag d">убран в плане</span>' : '');
      const note = tag === 'не играл' ? 'в протоколе матча статистики нет' : 'нажмите «Обновить данные»';
      h += `<tr class="${dim}${sep}${p.lost ? ' lost' : ''}${idle ? ' idle' : ''}${n % 2 ? '' : ' z'}">${slot}<td class="l">${PlayerCard.link(a.data, p.name)} <span class="pos">${POSITIONS[p.pos] || ''}</span>` +
        `${bench ? ' <span class="bn" title="На скамейке: в общий итог не входит">Б</span>' : ''}${marks}</td>${idle ? '<td class="l dim">--</td><td class="l"></td>' : this.gameCells(p.team, iso)}` +
        (noStats ? `<td class="tg"></td><td colspan="${labels.length}"></td>` : `<td class="tg ${tag === 'матч' ? 'm' : ''}">${tag}</td>` +
        (cells ? labels.map((l, i) => '<td>' + PlayerStatsView.format(l, cells[i]) + '</td>').join('')
          : `<td colspan="${labels.length}" class="dim">${note}</td>`)) + '</tr>';
    });
    return h + this.totalRow(iso, goalie, labels, lineup) + '</table>';
  }

  totalRow(iso, goalie, labels, lineup) {
    const t = DayTotals.compute(this.app.data.dayStats[iso], goalie);
    if (!t) return '';
    return `<tr class="tot">${lineup ? '<td></td>' : ''}<td class="l">Общая (TOTALS)</td><td class="l"></td><td class="l"></td><td class="tg">${t.count} игр.</td>` +
      labels.map((l, i) => '<td>' + PlayerStatsView.format(l, t.values[i]) + '</td>').join('') + '</tr>';
  }

  /** The line about the lineup in the panel header; espn: the same day as set on ESPN. */
  static lineupNote(x, espn) {
    if (x.past) return `в слотах сыграли: ${x.real}`;
    const where = x.rows.some(r => r.moved) ? `в слотах: ${x.real} (на ESPN: ${espn.real})` : `в слотах: ${x.real}`;
    if (x.real === x.best) return `<span class="tag">${where}, больше не поставить</span>`;
    return `<span class="tag r">${where}, можно ${x.best}</span> на скамейке с игрой: ${x.lost.map(p => Html.text(p.name)).join(', ')}`;
  }

  panelHtml(iso, players) {
    const a = this.app, espn = EspnLineup.day(a.data, iso, a.today), lineup = a.lineupDay(iso) || espn;
    const all = lineup ? DayPanel.lineupRows(lineup) : this.playersOn(iso, players);
    const rows = lineup ? all.filter(p => p.plays && p.slot !== IR_SLOT_ID && !p.gone) : all;   // for the counts
    const goalies = rows.filter(p => PlayerRules.group(p) === 'G').length;
    const body = all.length
      ? '<div class="stwrap">' + this.groupTable(iso, all, false, lineup) + this.groupTable(iso, all, true, lineup) + '</div>'
      : '<div class="stwrap dim">В этот день у ваших игроков нет игр.</div>';
    const note = iso >= a.today ? 'Статистика сезона, матч ещё не сыгран.' : 'Статистика за матч; «сезон» — если игрок в этот день ещё не играл.';
    return `<tr class="dayrow"><td colspan="${RosterTable.colCount(a.week.days)}"><div class="dayhead"><b>${DayPanel.dayLong(iso)}</b> · игроков с играми: ${rows.length} ` +
      `(${rows.length - goalies} Полевые / ${goalies} Вратари) ${lineup ? '· ' + DayPanel.lineupNote(lineup, espn) + ' ' : ''}<span class="dim">· ${note}</span> ` +
      (lineup && lineup.lost.length ? `<button type="button" class="add" data-a="lufill" data-date="${iso}">Расставить этот день</button> ` : '') +
      `<button type="button" class="sx" data-a="closeday" data-date="${iso}">×</button></div>${body}</td></tr>`;
  }
}
