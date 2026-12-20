// Day panel: a click on a date in the header shows the players with games that day.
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

  static groupOrder(p) { return { F: 0, D: 1, G: 2 }[PlayerRules.group(p)]; }

  /** Two cells: opponent (linked to the team) and score (linked to the game, empty until played). */
  gameCells(team, iso) {
    const a = this.app, g = a.data.gameOf(team, iso);
    if (!g) return a.data.schedule.gameDates(team).includes(iso) ? '<td class="l dim">игра</td><td class="l"></td>' : '<td class="l"></td><td class="l"></td>';
    const [abbr, home, id, state, gf, ga, suffix] = g;
    const opp = `<a href="https://www.espn.com/nhl/team/_/name/${abbr.toLowerCase()}" target="_blank" rel="noopener">${home ? 'vs ' : '@'}${abbr}</a>`;
    if (!state) return `<td class="l">${opp}</td><td class="l"></td>`;
    const win = gf > ga;
    const text = (state === 2 ? (win ? 'W' : 'L') : 'идёт') + ' ' + gf + '-' + ga + (suffix ? ' ' + suffix : '');
    const cls = state === 2 ? (win ? 'win' : 'loss') : 'live';
    return `<td class="l">${opp}</td><td class="l"><a href="https://www.espn.com/nhl/game?gameId=${id}" target="_blank" rel="noopener" class="${cls}" title="Страница матча">${text}</a></td>`;
  }

  /** What to show in a player's row: { cells, tag } (cells = null without data). */
  statsFor(p, iso, goalie) {
    const a = this.app, g = a.data.gameOf(p.team, iso), played = (a.data.dayStats[iso] || {})[p.name];
    const cut = arr => goalie ? arr.slice(0, GOALIE_STAT_LABELS.length) : arr.slice(1, SKATER_STAT_LABELS.length);
    if (played) return { cells: cut(played), tag: 'матч' };
    if ((g && g[3] === 2) || (iso < a.today && g)) return { cells: null, tag: 'не играл' };
    const season = a.data.stats[p.name];
    return season ? { cells: goalie ? season : season.slice(1), tag: 'сезон' } : { cells: null, tag: 'нет данных' };
  }

  groupTable(iso, rows, goalie) {
    const a = this.app;
    const labels = goalie ? GOALIE_STAT_LABELS : SKATER_STAT_LABELS.slice(1);
    const list = rows.filter(p => (PlayerRules.group(p) === 'G') === goalie);
    if (!list.length) return '';
    let h = `<table class="st day"><tr><th class="l">${goalie ? 'Вратари' : 'Игроки'}</th><th class="l">Соп</th><th class="l">Счёт</th><th></th>` +
      labels.map(l => '<th>' + l + '</th>').join('') + '</tr>';
    const day = a.data.dayStats[iso];
    list.forEach((p, n) => {
      const { cells, tag } = this.statsFor(p, iso, goalie);
      const raw = day && day[p.name];
      const bench = raw && DayTotals.slotOf(raw) === BENCH_SLOT_ID;
      const dim = p.dropped && iso >= (p.dropFrom || '9') ? ' dm' : '';
      const note = tag === 'не играл' ? 'в протоколе матча статистики нет' : 'нажмите «Обновить данные»';
      h += `<tr class="${dim}${n % 2 ? '' : ' z'}"><td class="l">${PlayerCard.link(a.data, p.name)} <span class="pos">${POSITIONS[p.pos] || ''}</span>` +
        `${bench ? ' <span class="bn" title="На скамейке: в общий итог не входит">Б</span>' : ''}</td>${this.gameCells(p.team, iso)}` +
        `<td class="tg ${tag === 'матч' ? 'm' : ''}">${tag}</td>` +
        (cells ? labels.map((l, i) => '<td>' + PlayerStatsView.format(l, cells[i]) + '</td>').join('')
          : `<td colspan="${labels.length}" class="dim">${note}</td>`) + '</tr>';
    });
    return h + this.totalRow(iso, goalie, labels) + '</table>';
  }

  totalRow(iso, goalie, labels) {
    const t = DayTotals.compute(this.app.data.dayStats[iso], goalie);
    if (!t) return '';
    return `<tr class="tot"><td class="l">Общая (TOTALS)</td><td class="l"></td><td class="l"></td><td class="tg">${t.count} игр.</td>` +
      labels.map((l, i) => '<td>' + PlayerStatsView.format(l, t.values[i]) + '</td>').join('') + '</tr>';
  }

  panelHtml(iso, players) {
    const a = this.app, rows = this.playersOn(iso, players);
    const goalies = rows.filter(p => PlayerRules.group(p) === 'G').length;
    const body = rows.length
      ? '<div class="stwrap">' + this.groupTable(iso, rows, false) + this.groupTable(iso, rows, true) + '</div>'
      : '<div class="stwrap dim">В этот день у ваших игроков нет игр.</div>';
    const note = iso >= a.today ? 'Статистика сезона, матч ещё не сыгран.' : 'Статистика за матч; «сезон» — если игрок в этот день ещё не играл.';
    return `<tr class="dayrow"><td colspan="${RosterTable.colCount(a.week.days)}"><div class="dayhead"><b>${DayPanel.dayLong(iso)}</b> · игроков с играми: ${rows.length} ` +
      `(${rows.length - goalies} Полевые / ${goalies} Вратари) <span class="dim">· ${note}</span> ` +
      `<button type="button" class="sx" data-a="closeday" data-date="${iso}">×</button></div>${body}</td></tr>`;
  }
}
