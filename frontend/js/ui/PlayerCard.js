// Player card: a pop-up like the one on the ESPN site. Opens on a click on a player's name, asks the server
// for the player (/api/player): who he is, season and last 7 days totals in all league categories, game log.
class PlayerCard {
  constructor(app) {
    this.app = app;
    this.name = null;       // the player shown, or null while closed
    this.card = null;       // the server answer, null while loading
    this.error = '';
    this.more = false;      // the game log shows LOG_MORE rows instead of LOG_SHORT
    this.opener = null;     // the element that had the focus: it gets it back on close
    this.asked = 0;         // number of the last request: a late answer for another player is ignored
  }

  static get LOG_SHORT() { return 5; }   // as on ESPN: 5 games, 15 after "Show more"
  static get LOG_MORE() { return 15; }

  /** The player's name as a button that opens his card; plain text when there is no id for him. data: anything with idOf(name). */
  static link(data, name, text = Html.text(name)) {
    const id = data && data.idOf(name);
    if (!id) return text;
    return `<button type="button" class="plink" data-a="card" data-name="${Html.escapeAttr(name)}" data-id="${id}" title="Карточка игрока">${text}</button>`;
  }

  static boldLink(data, name) { return `<b>${PlayerCard.link(data, name)}</b>`; }

  /** Game log columns: the season ones without GP (GS for goalies), time on ice of one game is TOI. */
  static logLabels(goalie) {
    return (goalie ? GOALIE_STAT_LABELS : SKATER_STAT_LABELS).slice(1).map(l => l === 'ATOI' ? 'TOI' : l);
  }

  /** «20.12». */
  static dateText(iso) { return iso.slice(8, 10) + '.' + iso.slice(5, 7); }

  /** The opponent as on ESPN: «WPG» at home, «@WPG» away. */
  static oppText(row) { return (row[2] ? '' : '@') + row[1]; }

  /** A value as in the ESPN pop-up: like the page's columns, but a zero plus-minus is «+0». */
  static format(label, v) { return label === '+/-' && v === 0 ? '+0' : PlayerStatsView.format(label, v); }

  /** Rows of the log shown: the short list or the long one. */
  static visibleLog(log, more) { return (log || []).slice(0, more ? PlayerCard.LOG_MORE : PlayerCard.LOG_SHORT); }

  async open(name, id = this.app.data.idOf(name)) {
    if (!id) return;
    this.opener = document.activeElement;
    Object.assign(this, { name, card: null, error: '', more: false });
    const ask = ++this.asked;
    this.render();
    Html.byId('playerCard').hidden = false;
    Html.byId('pcClose').focus();
    try {
      const card = await this.app.liveApi.fetchPlayer(id);
      if (ask === this.asked && this.name === name) { this.card = card; this.render(); }
    } catch (e) {
      if (ask !== this.asked || this.name !== name) return;
      this.error = e instanceof TypeError ? 'Сервер не отвечает: запустите python run.py.' : e.message;
      this.render();
    }
  }

  close() {
    if (!this.name) return;
    this.name = null;
    this.asked++;
    Html.byId('playerCard').hidden = true;
    if (this.opener && this.opener.isConnected) this.opener.focus();
  }

  get isOpen() { return !!this.name; }

  toggleMore() { this.more = !this.more; this.render(); }

  render() {
    const c = this.card, body = Html.byId('pcBody');
    if (!c) {
      body.innerHTML = `<h2 id="pcName" class="pc-name">${Html.text(this.name)}</h2>` +
        `<p class="note">${this.error ? 'Не удалось загрузить карточку: ' + Html.text(this.error) : 'Загружаю с ESPN…'}</p>`;
      return;
    }
    body.innerHTML = this.headHtml(c) + this.statsHtml(c) + this.logHtml(c);
  }

  /** What ESPN tells of the injury: { when, what } to go after and under the status, '' where nothing is known. */
  static injuryText(injury, today) {
    if (!injury) return { when: '', what: '' };
    const { type, back, season } = injury;
    const when = season ? 'до конца сезона' : !back ? '' : (back < today ? 'ожидался ' : 'вернётся примерно ') + DateUtil.formatDay(back);
    return { when, what: Object.hasOwn(INJURY_TYPES, type) ? INJURY_TYPES[type] : type };
  }

  headHtml(c) {
    const d = this.app.data, [first, ...rest] = c.name.split(' ');
    const owner = c.st === 'T' ? (c.owner || 'другая команда') : c.st === 'W' ? 'вейверы' : 'свободный агент';
    const { when, what } = PlayerCard.injuryText(c.injury, this.app.today);
    const status = c.inj ? `<span class="dot ${c.inj === 'DTD' ? 'a' : 'r'}"></span>${c.inj}${when ? ' · ' + when : ''}` +
      (what ? `<small class="pc-inj">${Html.text(what)}</small>` : '') : '<span class="dot g"></span>здоров';
    const change = c.ownCh ? ` <small>(${c.ownCh > 0 ? '+' : ''}${c.ownCh})</small>` : ' <small>(+0)</small>';
    return `<div class="pc-head">` +
      `<img class="pc-photo" alt="" src="https://a.espncdn.com/i/headshots/nhl/players/full/${c.id}.png" onerror="this.remove()">` +
      `<div class="pc-who"><h2 id="pcName" class="pc-name">${c.num ? `<span class="num">#${Html.text(c.num)}</span>` : ''}` +
      `${Html.text(first)} <b>${Html.text(rest.join(' ') || '')}</b></h2>` +
      `<dl><dt>Команда НХЛ</dt><dd>${d.schedule.abbr(c.team)}</dd>` +
      `<dt>Позиция</dt><dd>${PlayerRules.group(c)} <span class="dim">${POSITIONS[c.pos] || ''}</span></dd>` +
      `<dt>Владелец</dt><dd>${Html.text(owner)}</dd><dt>Статус</dt><dd>${status}</dd></dl></div>` +
      `<div class="pc-nums"><div><h3>Место по позиции</h3><b>${c.rank || '—'}</b></div>` +
      `<div><h3>% в составах</h3><b>${c.own}</b>${change}</div></div></div>`;
  }

  statsHtml(c) {
    const labels = c.pos === GOALIE_ID ? GOALIE_STAT_LABELS : SKATER_STAT_LABELS;
    const row = (title, s) => `<tr><td class="l">${title}</td>` +
      labels.map((l, i) => `<td>${s ? PlayerCard.format(l, s[i]) : '—'}</td>`).join('') + '</tr>';
    return `<h3 class="pc-sec">Статистика</h3><div class="scroll"><table class="pc-t"><tr><th class="l"></th>` +
      labels.map(l => `<th>${l}</th>`).join('') + '</tr>' + row('Сезон', c.season) + row('Последние 7 дней', c.l7) + '</table></div>';
  }

  logHtml(c) {
    const goalie = c.pos === GOALIE_ID, labels = PlayerCard.logLabels(goalie), all = c.log || [];
    if (!all.length) return '<h3 class="pc-sec">Журнал игр</h3><p class="note">Игр в этом сезоне пока нет.</p>';
    const fmt = (l, v) => PlayerCard.format(l === 'TOI' ? 'ATOI' : l, v);
    const rows = PlayerCard.visibleLog(all, this.more).map(r => {
      const today = r[0] === this.app.today ? ' class="td"' : '';
      return `<tr${today}><td class="l">${PlayerCard.dateText(r[0])}</td><td class="l">${PlayerCard.oppText(r)}</td>` +
        labels.map((l, i) => `<td>${r[3] ? fmt(l, r[3][i + 1]) : '—'}</td>`).join('') + '</tr>';
    }).join('');
    const more = all.length > PlayerCard.LOG_SHORT
      ? `<button type="button" class="link pc-more" data-a="cardmore">${this.more ? 'Свернуть' : 'Показать ещё'}</button>` : '';
    return `<h3 class="pc-sec">Журнал игр</h3><div class="scroll"><table class="pc-t"><tr><th class="l">Дата</th><th class="l">Соп.</th>` +
      labels.map(l => `<th>${l}</th>`).join('') + '</tr>' + rows + '</table></div>' + more;
  }
}
