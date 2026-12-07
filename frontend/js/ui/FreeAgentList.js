// Список свободных агентов и вейверов с приростом игр в слотах.
class FreeAgentList {
  constructor(app) { this.app = app; }

  /** Значения фильтров с панели. */
  filters() {
    return {
      kind: Html.byId('kind').value,
      pos: Html.byId('posf').value,
      sort: Html.byId('sort').value,
      query: Html.byId('q').value.trim().toLowerCase(),
      hideInjured: Html.byId('hideInj').checked,
    };
  }

  /** Отфильтрованный и отсортированный список [{p, delta, games}] (не больше 60). */
  entries(f) {
    const a = this.app, P = a.plan.players, base = a.calc.weekTotal(P);
    const inRoster = new Set(a.plan.kept.map(p => p.name));
    const own = f.kind === 'g' ? a.data.goalies : a.data.skaters, names = new Set(own.map(p => p.name));
    const found = f.query ? a.data.searchResults(f.query).filter(p => (p.pos === 5) === (f.kind === 'g') && !names.has(p.name)) : [];
    const pool = [...own, ...found];
    const list = pool.filter(p => {
      if (inRoster.has(p.name)) return false;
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

  /** Подписи статистики для выбранного типа игроков: у полевых 16, у вратарей 8. */
  static labels(kind) { return kind === 'g' ? GOALIE_STAT_LABELS : SKATER_STAT_LABELS; }

  /** Номер выбранной статы в сортировке («s3» → 3) или -1, если сортировка по другому признаку. */
  static statIndex(sort) { return /^s\d+$/.test(sort) ? +sort.slice(1) : -1; }

  /** Чем меньше, тем лучше: пропущенные голы и среднее пропущенных. */
  static lowerIsBetter(label) { return label === 'GAA' || label === 'GA'; }

  comparator(f) {
    const stats = this.app.data.stats, idx = FreeAgentList.statIndex(f.sort);
    if (idx >= 0) {
      const asc = FreeAgentList.lowerIsBetter(FreeAgentList.labels(f.kind)[idx]);
      const val = e => { const a = stats[e.p.name]; return a && a[idx] != null ? +a[idx] : null; };
      return (x, y) => {
        const u = val(x), v = val(y);
        if (u == null || v == null) return u == null && v == null ? 0 : u == null ? 1 : -1;   // без статы в конец
        return (asc ? u - v : v - u) || (y.delta - x.delta);
      };
    }
    return (x, y) => f.sort === 'own' ? y.p.own - x.p.own
      : f.sort === 'games' ? (y.games - x.games) || (y.delta - x.delta)
        : (y.delta - x.delta) || (y.games - x.games) || (y.p.own - x.p.own);
  }

  /** Список сортировок: прирост, игры, владение и статистика сезона (своя для полевых и для вратарей). */
  syncSortOptions() {
    const sel = Html.byId('sort'), kind = Html.byId('kind').value;
    if (sel.dataset.kind === kind) return;
    const prev = sel.value;
    sel.dataset.kind = kind;
    sel.innerHTML = '<option value="delta">По приросту игр</option><option value="games">По числу игр</option><option value="own">По % владения</option>' +
      '<optgroup label="Статистика сезона">' + FreeAgentList.labels(kind).map((l, i) => `<option value="s${i}">${l}</option>`).join('') + '</optgroup>';
    sel.value = FreeAgentList.statIndex(prev) < 0 ? prev : 'delta';   // номер статы у полевых и вратарей значит разное
  }

  /** Рисует список, возвращает имена показанных игроков. */
  render() {
    this.syncSortOptions();
    const a = this.app, f = this.filters();
    Html.byId('posf').disabled = f.kind === 'g';
    const list = this.entries(f);
    const limitReached = a.isPastWeek(a.week.start)
      || a.limits.used(a.week.start) + a.plan.plannedAdds >= a.limits.limit(a.week.start);
    Html.byId('fa').innerHTML = (list.length
      ? list.map(e => this.rowHtml(e, limitReached, f)).join('')
      : '<p class="note">Никого не найдено по этим фильтрам.</p>') + this.searchNoteHtml(f);
    return list.map(x => x.p.name);
  }

  /** Подпись о поиске на ESPN: идёт или не удался. */
  searchNoteHtml(f) {
    const s = this.app.searchState;
    if (!s || s.q !== f.query) return '';
    return `<p class="note">${s.error ? 'Поиск на ESPN не удался: ' + Html.text(s.error) : 'Ищу игроков других команд на ESPN…'}</p>`;
  }

  /** Значение выбранной для сортировки статы: « · PTS 24». */
  statValueHtml(p, f) {
    const idx = FreeAgentList.statIndex(f.sort);
    if (idx < 0) return '';
    const label = FreeAgentList.labels(f.kind)[idx], a = this.app.data.stats[p.name];
    return ` · <b class="sv">${label} ${a ? PlayerStatsView.format(label, a[idx]) : '—'}</b>`;
  }

  rowHtml({ p, delta, games }, limitReached, f) {
    const a = this.app, g = a.calc.gameIndexes(p);
    const dots = `<span class="dots">` + a.week.days.map((x, d) =>
      `<i class="${g.includes(d) ? 'on' : ''}" title="${x.wd}, ${x.dom} ${MONTHS[x.month]}${g.includes(d) ? ' — игра' : ''}"></i>`).join('') + `</span>`;
    const tags = (p.ot ? `<span class="tag t">у «${Html.text(p.ot)}»</span>` : '') +
      (p.wv ? '<span class="tag w">вейверы</span>' : '') + (p.inj ? `<span class="tag i">${p.inj}</span>` : '');
    const past = a.isPastWeek(a.week.start);
    const disabled = past ? 'disabled title="Неделя закончилась: в её план добавить нельзя"'
      : limitReached && !p.ot ? 'disabled title="Лимит добавлений на эту неделю исчерпан"' : '';
    const stats = a.statsToggle.has(p.name, 'f') ? `<div class="fstat">${PlayerStatsView.html(a.data.stats, p.name, p.pos)}</div>` : '';
    return `<div class="fa"><div><div class="n">${a.statsToggle.buttonHtml(p.name, 'f')}${p.name}${tags}</div><div class="m">${POSITIONS[p.pos]} · ${a.data.schedule.abbr(p.team)} · ${games} игр · ${p.own}%${this.statValueHtml(p, f)}${dots}</div></div><div class="delta ${delta > 0 ? 'pos' : 'neg'}">${delta > 0 ? '+' : ''}${delta}</div><button class="add" type="button" data-a="add" data-name="${Html.escapeAttr(p.name)}" ${disabled}>+</button>${stats}</div>`;
  }
}
