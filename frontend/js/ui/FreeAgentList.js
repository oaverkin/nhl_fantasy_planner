// List of free agents and waivers with the gain in games in slots.
class FreeAgentList {
  constructor(app) {
    this.app = app;
    this.pos = '';           // position filter: '' all skaters, F, D or G
    this.days = new Set();   // day filter: ISO dates of the week on screen; a player must have a game on every one
    this.sort = 'delta';     // sorted column: delta, games, own or s<stat number>
    this.reversed = false;   // a second click on the sorted column header turns the order around
  }

  /** A click on a column header: sort by it, or turn the order around if it is sorted by it already. */
  sortBy(key) {
    if (this.sort === key) this.reversed = !this.reversed;
    else { this.sort = key; this.reversed = false; }
  }

  /** A click on a position. A stat number means different things for skaters and goalies, so between
   *  them a sort by a stat goes back to the gain. */
  setPos(pos) {
    if ((pos === 'G') !== (this.pos === 'G') && FreeAgentList.statIndex(this.sort) >= 0) {
      this.sort = 'delta';
      this.reversed = false;
    }
    this.pos = pos;
  }

  /** A click on a day: select it or clear it. */
  toggleDay(iso) {
    if (!this.days.delete(iso)) this.days.add(iso);
  }

  /** A day worth filtering by: not over yet and with NHL games. */
  dayAvailable(iso) { return iso >= this.app.today && this.app.data.schedule.hasAnyGame(iso); }

  /** Forgets selected days that can no longer be chosen: another week is open, the day is over, the schedule changed. */
  pruneDays() {
    this.days.forEach(iso => {
      if (!this.app.week.contains(iso) || !this.dayAvailable(iso)) this.days.delete(iso);
    });
  }

  /** Filter values from the panel. */
  filters() {
    return {
      kind: this.pos === 'G' ? 'g' : 'sk',
      pos: this.pos,
      days: [...this.days],
      team: +Html.byId('teamf').value,   // 0: all teams
      sort: this.sort,
      query: Html.byId('q').value.trim().toLowerCase(),
      hideInjured: Html.byId('hideInj').checked,
      favOnly: Html.byId('favOnly').checked,
    };
  }

  /** The filtered and sorted list [{p, delta, games}] (at most 60). */
  entries(f) {
    const a = this.app, P = a.plan.players, base = a.calc.weekTotal(P);
    const inRoster = new Set(a.plan.kept.map(p => p.name));
    const own = f.kind === 'g' ? a.data.goalies : a.data.skaters, names = new Set(own.map(p => p.name));
    const found = f.query ? a.data.searchResults(f.query).filter(p => (p.pos === 5) === (f.kind === 'g') && !names.has(p.name)) : [];
    const pool = [...own, ...found];
    const list = pool.filter(p => {
      if (inRoster.has(p.name)) return false;
      if (f.favOnly && !a.favorites.has(p.name)) return false;
      if (f.hideInjured && (p.inj === 'OUT' || p.inj === 'IR')) return false;
      if (f.team && p.team !== f.team) return false;
      if (f.pos && PlayerRules.group(p) !== f.pos) return false;
      if (f.query && !p.name.toLowerCase().includes(f.query)) return false;
      if (f.days.length && !this.playsOnAll(p, f.days)) return false;
      return true;
    }).map(p => {
      const from = a.week.addFrom(p, a.today);
      const withP = [...P, { ...p, added: true, dropped: false, ir: false, from }];
      return {
        p, delta: a.calc.weekTotal(withP) - base,
        games: a.calc.gameIndexes(p).filter(d => a.week.days[d].iso >= from).length,
      };
    });
    list.sort(this.comparator(f));
    return list.slice(0, 60);
  }

  /** The player has a game on every one of the days and can already be added by then (waivers: from tomorrow). */
  playsOnAll(p, days) {
    const a = this.app, from = a.week.addFrom(p, a.today), dates = a.data.schedule.gameDates(p.team);
    return days.every(iso => iso >= from && dates.includes(iso));
  }

  /** Stat labels for the selected player type: 16 for skaters, 8 for goalies. */
  static labels(kind) { return kind === 'g' ? GOALIE_STAT_LABELS : SKATER_STAT_LABELS; }

  /** Number of the stat selected for sorting ('s3' -> 3), or -1 if the sort is by something else. */
  static statIndex(sort) { return /^s\d+$/.test(sort) ? +sort.slice(1) : -1; }

  /** Lower is better: goals against and goals against average. */
  static lowerIsBetter(label) { return label === 'GAA' || label === 'GA'; }

  comparator(f) {
    const c = this.baseComparator(f);
    return this.reversed ? (x, y) => c(y, x) : c;
  }

  baseComparator(f) {
    const stats = this.app.data.stats, idx = FreeAgentList.statIndex(f.sort);
    if (idx >= 0) {
      const asc = FreeAgentList.lowerIsBetter(FreeAgentList.labels(f.kind)[idx]);
      const val = e => { const a = stats[e.p.name]; return a && a[idx] != null ? +a[idx] : null; };
      return (x, y) => {
        const u = val(x), v = val(y);
        if (u == null || v == null) return u == null && v == null ? 0 : u == null ? 1 : -1;   // no stat goes last
        return (asc ? u - v : v - u) || (y.delta - x.delta);
      };
    }
    return (x, y) => f.sort === 'own' ? y.p.own - x.p.own
      : f.sort === 'games' ? (y.games - x.games) || (y.delta - x.delta)
        : (y.delta - x.delta) || (y.games - x.games) || (y.p.own - x.p.own);
  }

  /** Marks the selected position. */
  syncPositions() {
    Html.byId('posf').querySelectorAll('button').forEach(b => {
      const on = b.dataset.pos === this.pos;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    });
  }

  /** Day buttons of the week; rebuilt only for another week, so a click keeps the keyboard focus. */
  syncDays() {
    this.pruneDays();
    const box = Html.byId('dayf'), week = this.app.week;
    if (box.dataset.week !== week.start) {
      box.dataset.week = week.start;
      box.innerHTML = week.days.map(d =>
        `<button type="button" data-fday="${d.iso}"><span>${d.wd}</span><b>${d.dom}</b></button>`).join('');
    }
    box.querySelectorAll('button').forEach(b => {
      const iso = b.dataset.fday, on = this.days.has(iso);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      b.disabled = !this.dayAvailable(iso);
      b.title = !b.disabled ? 'Показать игроков, у которых в этот день матч'
        : iso < this.app.today ? 'День уже прошёл' : 'В этот день нет матчей НХЛ';
    });
  }

  /** NHL teams in the drop-down; rebuilt only when the schedule brings another set of teams. */
  syncTeamOptions() {
    const sel = Html.byId('teamf'), teams = this.app.data.schedule.teamList(), key = teams.map(t => t.id).join();
    if (sel.dataset.key === key) return;
    const prev = sel.value;
    sel.dataset.key = key;
    sel.innerHTML = '<option value="">All Teams</option>' +
      teams.map(t => `<option value="${t.id}">${Html.text(t.name)}</option>`).join('');
    sel.value = teams.some(t => String(t.id) === prev) ? prev : '';
  }

  /** Draws the list, returns the names of the players shown. */
  render() {
    this.syncPositions();
    this.syncDays();
    this.syncTeamOptions();
    const a = this.app, f = this.filters();
    const list = this.entries(f), limitReached = this.limitReached();
    Html.byId('favCount').textContent = `(${a.favorites.size}/${FAVORITES_MAX})`;
    const missing = f.favOnly ? this.missingFavorites(f) : [];
    const labels = FreeAgentList.labels(f.kind);
    Html.byId('fa').innerHTML = this.noticeHtml() + (list.length || missing.length
      ? `<div class="scroll"><table class="fat">${this.headHtml(labels, f)}<tbody>` +
        list.map(e => this.rowHtml(e, limitReached, f, labels)).join('') +
        missing.map(n => this.missingHtml(n, labels.length)).join('') + '</tbody></table></div>'
      : `<p class="note">${f.favOnly && !a.favorites.size ? 'В избранном пока никого: нажмите ☆ у игрока.' : 'Никого не найдено по этим фильтрам.'}</p>`)
      + this.searchNoteHtml(f);
    return list.map(x => x.p.name);
  }

  /** No more adds this week: it is over or the acquisition limit is used up. */
  limitReached() {
    const a = this.app;
    return a.isPastWeek(a.week.start) || a.limits.used(a.week.start) + a.plan.plannedAdds >= a.limits.limit(a.week.start);
  }

  /** The number of free agents next to the menu item. */
  renderCount() {
    const d = this.app.data;
    Html.byId('faCount').textContent = d.skaters.length + d.goalies.length || '';
  }

  /** Message above the list (favorites limit). */
  noticeHtml() {
    const t = this.app.favNotice;
    return t ? `<div class="favnote" role="alert">${Html.text(t)}</div>` : '';
  }

  /** Favorites missing from the free agents (taken, already on the roster or another player type).
   *  Shown in the favorites-only mode so they can be removed from favorites. Their NHL team is unknown,
   *  so a team or day filter hides them. */
  missingFavorites(f) {
    if (f.team || f.days.length) return [];
    const a = this.app, inRoster = new Set(a.plan.kept.map(p => p.name));
    const known = new Set([...a.data.skaters, ...a.data.goalies, ...a.data.planned].map(p => p.name));
    return a.favorites.names.filter(n => !known.has(n) && !inRoster.has(n)
      && (!f.query || n.toLowerCase().includes(f.query)));
  }

  missingHtml(name, nStats) {
    return `<tr class="gone"><td class="pl">${this.starHtml(name)}<span class="pn">${PlayerCard.link(this.app.data, name)}</span><span class="meta">сейчас нет среди свободных агентов</span></td>` +
      `<td colspan="${nStats + 5}"></td></tr>`;
  }

  /** Header: the season stats, games, ownership and the gain; a click on a column sorts by it. */
  headHtml(labels, f) {
    const arrow = key => f.sort === key ? (this.reversed ? ' ↑' : ' ↓') : '';
    const th = (key, text, cls, title) => `<th class="${cls}${f.sort === key ? ' on' : ''}"${key[0] === 's' ? ` data-c="${key.slice(1)}"` : ''}><button type="button" data-a="sort" data-sort="${key}" title="${title}">${text}${arrow(key)}</button></th>`;
    return '<thead><tr><th class="pl">Игрок</th><th class="dw">Дни</th>' +
      labels.map((l, i) => th('s' + i, l, 'st' + (i ? '' : ' s0'), 'Сортировать по ' + l)).join('') +
      th('games', 'Игр', 'gm', 'Игр на этой неделе с дня добавления') + th('own', '%', 'ow', '% владения в лигах ESPN') +
      th('delta', 'Прирост', 'dl', 'На сколько игр в слотах вырастет неделя') + '<th class="ad"></th></tr></thead>';
  }

  /** Favorite button: ★ favorite, ☆ not. */
  starHtml(name) {
    const on = this.app.favorites.has(name);
    return `<button type="button" class="fav${on ? ' on' : ''}" data-a="fav" data-name="${Html.escapeAttr(name)}" aria-pressed="${on}" title="${on ? 'Убрать из избранного' : 'Добавить в избранное'}">${on ? '★' : '☆'}</button>`;
  }

  /** Caption about the ESPN search: running or failed. */
  searchNoteHtml(f) {
    const s = this.app.searchState;
    if (!s || s.q !== f.query) return '';
    return `<p class="note">${s.error ? 'Поиск на ESPN не удался: ' + Html.text(s.error) : 'Ищу игроков других команд на ESPN…'}</p>`;
  }

  /** The «+» button: adds the player to the plan of the week on screen. */
  addButtonHtml(p, limitReached) {
    const a = this.app;
    const past = a.isPastWeek(a.week.start);
    const disabled = past ? 'disabled title="Неделя закончилась: в её план добавить нельзя"'
      : limitReached && !p.ot ? 'disabled title="Лимит добавлений на эту неделю исчерпан"' : '';
    return `<button class="add" type="button" data-a="add" data-name="${Html.escapeAttr(p.name)}" ${disabled}>+</button>`;
  }

  rowHtml({ p, delta, games }, limitReached, f, labels) {
    const a = this.app, g = a.calc.gameIndexes(p);
    const dots = `<span class="dots">` + a.week.days.map((x, d) =>
      `<i class="${g.includes(d) ? 'on' : ''}" title="${x.wd}, ${x.dom} ${MONTHS[x.month]}${g.includes(d) ? ' — игра' : ''}"></i>`).join('') + `</span>`;
    const tags = (p.ot ? `<span class="tag t">у «${Html.text(p.ot)}»</span>` : '') +
      (p.wv ? '<span class="tag w">вейверы</span>' : '') + RosterTable.injuryTag(p.inj);
    const st = a.data.stats[p.name], idx = FreeAgentList.statIndex(f.sort);
    const cells = labels.map((l, i) => `<td class="st${i ? '' : ' s0'}${i === idx ? ' on' : ''}" data-c="${i}">${st ? PlayerStatsView.format(l, st[i]) : '-'}</td>`).join('');
    // one line, as in the roster: star, name, «NYR F», tags; then the week's game days in their own column
    return `<tr><td class="pl">${this.starHtml(p.name)}<span class="pn">${PlayerCard.link(a.data, p.name)}${RosterTable.metaHtml(p, a.data)}</span>${tags}</td><td class="dw">${dots}</td>` +
      cells + `<td class="gm${f.sort === 'games' ? ' on' : ''}">${games}</td><td class="ow${f.sort === 'own' ? ' on' : ''}">${p.own}</td>` +
      `<td class="dl"><span class="delta ${delta > 0 ? 'pos' : 'neg'}">${delta > 0 ? '+' : ''}${delta}</span></td>` +
      `<td class="ad">${this.addButtonHtml(p, limitReached)}</td></tr>`;
  }
}
