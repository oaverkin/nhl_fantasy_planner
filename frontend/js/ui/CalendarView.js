// "NHL calendar" section («Календарь НХЛ»): NHL teams by the days of the matchup. A cell is coloured by whether
// my plan has a free slot that day; a click on a day keeps the teams playing then, a click on a team opens
// my and the opponent's players of it and its best free agents.
const CALENDAR_NARROW = '(max-width:900px)';

class CalendarView {
  constructor(app) {
    this.app = app;
    this.sort = 'sk';
    this.days = new Set();   // ISO dates of the matchup on screen
    this.open = 0;           // the NHL team opened
    window.matchMedia(CALENDAR_NARROW).addEventListener('change', () => this.render());
  }

  onClick(e) {
    const b = e.target.closest('button[data-cal]');
    if (!b) return;
    const [what, value] = b.dataset.cal.split(':');
    if (what === 'agents') { this.app.showTeamAgents(+value); return; }
    if (what === 'sort') this.sort = value;
    else if (what === 'day') { if (!this.days.delete(value)) this.days.add(value); }
    else if (what === 'clear') this.days.clear();
    else if (what === 'team') this.open = this.open === +value ? 0 : +value;
    this.render();
    const again = Html.byId('calendar').querySelector(`[data-cal="${b.dataset.cal}"]`);
    if (again) again.focus({ preventScroll: true });   // the table was rebuilt: the keyboard stays where it was
  }

  /** Draws the section; nothing is calculated while another one is on screen. */
  render() {
    const a = this.app;
    if (a.nav.current !== 'cal') return;
    this.narrow = window.matchMedia(CALENDAR_NARROW).matches;   // phones: the gain goes right after the team
    const cal = this.cal = new NhlCalendar({
      data: a.data, calc: a.calc, week: a.week, players: a.plan.players, today: a.today,
      opponent: NhlGames.oppPlayers(a.compare.opponentOf(a.week.start)),
    });
    this.days.forEach(iso => { if (!cal.days.some(d => d.iso === iso && d.open)) this.days.delete(iso); });
    const rows = cal.list([...this.days], this.sort);
    Html.byId('calendar').innerHTML = this.filterHtml(rows.length) +
      `<div class="card tablecard"><div class="scroll"><table class="cal"><thead>${this.headHtml()}</thead>` +
      `<tbody>${this.countsHtml()}${rows.map((r, i) => this.rowHtml(r, i)).join('')}</tbody></table></div></div>`;
  }

  /** Puts a row together: the team, the days, the totals and the gain (before the days on a narrow screen). */
  columns(team, days, totals, gain) { return team + (this.narrow ? gain + days + totals : days + totals + gain); }

  filterHtml(n) {
    if (!this.days.size) return '<p class="note cal-flt">Нажмите на день, чтобы оставить команды, которые в него играют, или на команду, чтобы увидеть игроков.</p>';
    const names = [...this.days].sort().map(iso => this.app.week.dayLabel(iso)).join(', ');
    return `<p class="cal-flt">Играют ${this.days.size > 1 ? 'во все дни' : 'в день'} ${names}: команд — <b>${n}</b> <button type="button" class="link" data-cal="clear:">Показать все</button></p>`;
  }

  headHtml() {
    const th = (key, label, title, cls = '') => `<th class="${cls}${this.sort === key ? ' on' : ''}"${this.sort === key ? ' aria-sort="' + (key === 'name' ? 'ascending' : 'descending') + '"' : ''}>` +
      `<button type="button" data-cal="sort:${key}" title="${title}">${label}${this.sort === key ? ' ↓' : ''}</button></th>`;
    const days = this.cal.days.map(d => `<th class="${this.dayClass(d)}"><button type="button" data-cal="day:${d.iso}" aria-pressed="${this.days.has(d.iso)}"${d.open ? ' title="Оставить команды, которые играют в этот день"' : ' disabled'}>${d.wd}<small>${d.dom}</small></button></th>`).join('');
    return '<tr>' + this.columns(th('name', 'Команда', 'Сортировать по названию', 'tm'), days,
      th('games', 'Игр', 'Игр команды за тур') + th('light', 'Лёгк.', 'Осталось игр в лёгкие дни: играет не больше половины команд НХЛ') +
      th('mine', 'Мои', 'Моих игроков в команде (по плану тура)') + th('theirs', 'Соп.', 'Игроков соперника по туру'),
      th('sk', 'Полевой', 'Прирост: сколько игр в слотах добавит полевой игрок этой команды', 'gain') +
      th('g', 'Вратарь', 'Прирост: сколько игр в слотах добавит вратарь этой команды', 'gain')) + '</tr>';
  }

  /** Two rows above the teams: NHL games of the day and my free slots. */
  countsHtml() {
    const days = this.cal.days, cells = fn => days.map(d => `<td class="${this.dayClass(d)}">${fn(d)}</td>`).join('');
    const free = (n, label, title) => `<span class="${n ? 'free' : 'full'}" title="${title}">${n}${label}</span>`;
    return '<tr class="cnt">' + this.columns('<td class="tm">Матчей НХЛ</td>',
      cells(d => d.light ? `<b class="light" title="Лёгкий день: играет не больше половины команд">${d.games}</b>` : d.games || '–'),
      '<td colspan="4"></td>', '<td colspan="2" class="cap">прирост игр</td>') + '</tr>' +
      '<tr class="cnt">' + this.columns('<td class="tm">У меня свободно</td>',
        cells(d => d.open ? free(d.freeSk, '', 'Свободных мест для полевых') + free(d.freeG, 'G', 'Свободных мест для вратарей') : ''),
        '<td colspan="4"></td>', '<td colspan="2"></td>') + '</tr>';
  }

  dayClass(d) { return ['cd', d.past ? 'past' : '', d.today ? 'today' : '', this.days.has(d.iso) ? 'pick' : ''].filter(Boolean).join(' '); }

  rowHtml(r, i) {
    const open = this.open === r.id, past = this.app.isPastWeek(this.app.week.start);
    const badge = (l, cls) => `<td>${l.length ? `<b class="${cls}">${l.length}</b>` : ''}</td>`;
    const gain = (n, title = '') => `<td class="gain"${title ? ` title="${title}"` : ''}>${past ? '' : CalendarView.deltaHtml(n)}</td>`;
    const team = `<td class="tm"><button type="button" data-cal="team:${r.id}" aria-expanded="${open}" title="${Html.escapeAttr(r.name)}: игроки">` +
      `<img src="https://a.espncdn.com/i/teamlogos/nhl/500/${r.abbr.toLowerCase()}.png" alt="" width="22" height="22"><span>${this.narrow ? r.abbr : Html.text(r.name)}</span></button></td>`;
    return `<tr class="${i % 2 ? '' : 'z'}${open ? ' open' : ''}">` + this.columns(team,
      r.cells.map((c, d) => `<td class="${this.dayClass(this.cal.days[d])}">${c ? CalendarView.gameHtml(c) : ''}</td>`).join(''),
      `<td class="sum">${r.games}</td><td>${r.light || ''}</td>${badge(r.mine, 'me')}${badge(r.theirs, 'op')}`,
      gain(NhlCalendar.skaterGain(r), r.gain.F !== r.gain.D ? `Нападающий +${r.gain.F}, защитник +${r.gain.D}` : '') + gain(r.gain.G)) +
      '</tr>' + (open ? this.detailHtml(r, past) : '');
  }

  static deltaHtml(n) { return `<span class="delta ${n > 0 ? 'pos' : 'neg'}">${n > 0 ? '+' : ''}${n}</span>`; }

  static gameHtml(c) {
    const room = c.room, sk = room && (room.F || room.D);
    const [cls, hint] = !room ? ['done', 'Сыграно'] : room.F && room.D ? ['fit', 'Есть место полевому игроку']
      : sk ? ['part', room.F ? 'Есть место только нападающему' : 'Есть место только защитнику'] : ['none', 'Для полевых мест нет: сядет на скамейку'];
    const goalie = !room ? '' : room.G ? '; вратарю место есть' : '; вратарю места нет';
    return `<span class="gm ${cls}${c.second ? ' b2b' : ''}" title="${hint}${goalie}${c.second ? '; второй матч за два дня' : ''}">${c.opp ? (c.home ? '' : '@') + Html.text(c.opp) : 'игра'}</span>`;
  }

  /** The opened team: my players, the opponent's, and its free agents with the gain and the add button. */
  detailHtml(r, past) {
    const a = this.app, link = p => `${PlayerCard.link(a.data, p.name)} <b>${PlayerRules.group(p)}</b>`;
    const names = l => l.length ? l.map(p => `<li>${link(p)}${p.ir ? '<span class="tag d">IR</span>' : ''}</li>`).join('') : '<li class="none">никого</li>';
    const limit = a.agents.limitReached();
    const agents = past ? '' : [['sk', 'PTS', 5], ['g', 'W', 2]].flatMap(([kind, stat, max]) =>
      a.agents.entries({ kind, pos: '', days: [], team: r.id, sort: 'delta', query: '', hideInjured: true, favOnly: false }).slice(0, max)
        .map(e => {
          const st = a.data.stats[e.p.name], v = st && st[FreeAgentList.labels(kind).indexOf(stat)];
          return `<li><span>${link(e.p)}${e.p.wv ? '<span class="tag w">вейверы</span>' : ''}${RosterTable.injuryTag(e.p.inj)}</span>` +
            `<small>${v == null ? '-' : PlayerStatsView.format(stat, v)} ${stat}</small><small>${e.p.own}%</small>${CalendarView.deltaHtml(e.delta)}${a.agents.addButtonHtml(e.p, limit)}</li>`;
        })).join('');
    return `<tr class="det"><td colspan="${r.cells.length + 7}"><div class="det-in"><section><h3>Мои</h3><ul>${names(r.mine)}</ul></section>` +
      `<section><h3>У соперника</h3><ul>${names(r.theirs)}</ul></section>` +
      (past ? '' : `<section><h3>Свободные агенты</h3><ul class="fa">${agents || '<li class="none">никого</li>'}</ul>` +
        `<button type="button" class="link" data-cal="agents:${r.id}">Все агенты команды →</button></section>`) + '</div></td></tr>';
  }
}
