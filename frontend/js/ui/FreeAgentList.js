// List of free agents and waivers with the gain in games in slots.
class FreeAgentList {
  constructor(app) {
    this.app = app;
    this.reversed = false;   // a second click on the sorted column header turns the order around
  }

  /** A click on a column header: sort by it, or turn the order around if it is sorted by it already. */
  sortBy(key) {
    const sel = Html.byId('sort');
    if (sel.value === key) this.reversed = !this.reversed;
    else { sel.value = key; this.reversed = false; }
  }

  /** Filter values from the panel. */
  filters() {
    return {
      kind: Html.byId('kind').value,
      pos: Html.byId('posf').value,
      sort: Html.byId('sort').value,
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
      if (f.kind !== 'g' && f.pos && PlayerRules.group(p) !== f.pos) return false;
      if (f.query && !p.name.toLowerCase().includes(f.query)) return false;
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

  /** Sort options: gain, games, ownership and season stats (separate for skaters and goalies). */
  syncSortOptions() {
    const sel = Html.byId('sort'), kind = Html.byId('kind').value;
    if (sel.dataset.kind === kind) return;
    const prev = sel.value;
    sel.dataset.kind = kind;
    sel.innerHTML = '<option value="delta">По приросту игр</option><option value="games">По числу игр</option><option value="own">По % владения</option>' +
      '<optgroup label="Статистика сезона">' + FreeAgentList.labels(kind).map((l, i) => `<option value="s${i}">${l}</option>`).join('') + '</optgroup>';
    sel.value = FreeAgentList.statIndex(prev) < 0 ? prev : 'delta';   // a stat number means different things for skaters and goalies
  }

  /** Draws the list, returns the names of the players shown. */
  render() {
    this.syncSortOptions();
    const a = this.app, f = this.filters();
    Html.byId('posf').disabled = f.kind === 'g';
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

  /** The best adds by gain for the plan's side column (healthy skaters, no filters), and the menu counter. */
  renderTop() {
    const a = this.app, limitReached = this.limitReached();
    const list = this.entries({ kind: 'sk', pos: '', sort: 'delta', query: '', hideInjured: true, favOnly: false }).slice(0, 5);
    Html.byId('faCount').textContent = a.data.skaters.length + a.data.goalies.length || '';
    Html.byId('faTop').innerHTML = list.length ? list.map(({ p, delta }) =>
      `<div class="mini"><div class="n">${Html.text(p.name)}<small>${RosterTable.metaHtml(p, a.data, ` · ${p.own}%`)}</small></div>` +
      `<b class="${delta > 0 ? 'pos' : 'neg'}">${delta > 0 ? '+' : ''}${delta}</b>` +
      `<button class="add" type="button" data-a="add" data-name="${Html.escapeAttr(p.name)}" ${limitReached ? 'disabled title="Добавлений на эту неделю больше нет"' : 'title="Добавить в план"'}>+</button></div>`).join('')
      : '<p class="note">Свободных агентов пока нет: обновите данные с ESPN.</p>';
  }

  /** Message above the list (favorites limit). */
  noticeHtml() {
    const t = this.app.favNotice;
    return t ? `<div class="favnote" role="alert">${Html.text(t)}</div>` : '';
  }

  /** Favorites missing from the free agents (taken, already on the roster or another player type).
   *  Shown in the favorites-only mode so they can be removed from favorites. */
  missingFavorites(f) {
    const a = this.app, inRoster = new Set(a.plan.kept.map(p => p.name));
    const known = new Set([...a.data.skaters, ...a.data.goalies, ...a.data.planned].map(p => p.name));
    return a.favorites.names.filter(n => !known.has(n) && !inRoster.has(n)
      && (!f.query || n.toLowerCase().includes(f.query)));
  }

  missingHtml(name, nStats) {
    return `<tr class="gone"><td class="pl"><div class="n">${this.starHtml(name)}${Html.text(name)}</div><div class="m">сейчас нет среди свободных агентов</div></td>` +
      `<td colspan="${nStats + 2}"></td></tr>`;
  }

  /** Header: the season stats and the gain; a click on a column sorts by it. */
  headHtml(labels, f) {
    const arrow = key => f.sort === key ? (this.reversed ? ' ↑' : ' ↓') : '';
    const th = (key, text, cls, title) => `<th class="${cls}${f.sort === key ? ' on' : ''}"><button type="button" data-a="sort" data-sort="${key}" title="${title}">${text}${arrow(key)}</button></th>`;
    return '<thead><tr><th class="pl">Игрок</th>' +
      labels.map((l, i) => th('s' + i, l, 'st', 'Сортировать по ' + l)).join('') +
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

  rowHtml({ p, delta, games }, limitReached, f, labels) {
    const a = this.app, g = a.calc.gameIndexes(p);
    const dots = `<span class="dots">` + a.week.days.map((x, d) =>
      `<i class="${g.includes(d) ? 'on' : ''}" title="${x.wd}, ${x.dom} ${MONTHS[x.month]}${g.includes(d) ? ' — игра' : ''}"></i>`).join('') + `</span>`;
    const tags = (p.ot ? `<span class="tag t">у «${Html.text(p.ot)}»</span>` : '') +
      (p.wv ? '<span class="tag w">вейверы</span>' : '') + (p.inj ? `<span class="tag i">${p.inj}</span>` : '');
    const past = a.isPastWeek(a.week.start);
    const disabled = past ? 'disabled title="Неделя закончилась: в её план добавить нельзя"'
      : limitReached && !p.ot ? 'disabled title="Лимит добавлений на эту неделю исчерпан"' : '';
    const st = a.data.stats[p.name], idx = FreeAgentList.statIndex(f.sort);
    const cells = labels.map((l, i) => `<td class="st${i === idx ? ' on' : ''}">${st ? PlayerStatsView.format(l, st[i]) : '-'}</td>`).join('');
    return `<tr><td class="pl"><div class="n">${this.starHtml(p.name)}${p.name}${tags}</div><div class="m">${RosterTable.metaHtml(p, a.data, ` · ${games} игр · ${p.own}%`)}${dots}</div></td>` +
      cells + `<td class="dl${f.sort === 'delta' ? ' on' : ''}"><span class="delta ${delta > 0 ? 'pos' : 'neg'}">${delta > 0 ? '+' : ''}${delta}</span></td>` +
      `<td class="ad"><button class="add" type="button" data-a="add" data-name="${Html.escapeAttr(p.name)}" ${disabled}>+</button></td></tr>`;
  }
}
