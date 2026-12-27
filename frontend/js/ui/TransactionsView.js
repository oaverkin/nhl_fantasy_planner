// The "Transactions" section: adds, drops and trades of the whole league with filters, and the number of new ones in the menu.
// New are those made after the latest one seen in the section (App.txSeen); opening it makes the number zero.
class TransactionsView {
  static PAGE = 100;    // rows shown at once

  constructor(app) {
    this.app = app;
    this.filter = { kind: '', team: 0, ...Transactions.defaultRange() };
    this.recent = null;     // the answer for the default days: the number of new ones comes from it
    this.data = null;       // the answer for the days chosen
    this.error = '';
    this.loading = false;
    this.limit = TransactionsView.PAGE;
    this.newSince = null;   // what was seen before the section was opened: later ones stay marked while it is on screen; null: not opened yet
    this.asked = 0;         // number of the last request: a late answer to an older one is ignored
  }

  get onScreen() { return this.app.nav.current === 'tx' && !document.hidden; }

  bind() {
    const f = this.filter;
    Html.byId('txTeam').addEventListener('change', e => this.setFilter({ team: +e.target.value }));
    ['from', 'to'].forEach(k => Html.byId(k === 'from' ? 'txFrom' : 'txTo').addEventListener('change', e => {
      this.setFilter({ [k]: e.target.value || Transactions.defaultRange()[k] }, true);
    }));
    Html.byId('txKinds').addEventListener('click', e => {
      const b = e.target.closest('button[data-kind]');
      if (b && b.dataset.kind !== f.kind) this.setFilter({ kind: b.dataset.kind });
    });
    Html.byId('txReset').addEventListener('click', () => this.setFilter({ kind: '', team: 0, ...Transactions.defaultRange() }, true));
    Html.byId('txList').addEventListener('click', e => {
      if (!e.target.closest('[data-txmore]')) return;
      this.limit += TransactionsView.PAGE;
      this.render();
    });
    document.addEventListener('visibilitychange', () => this.look());
  }

  setFilter(change, days = false) {
    Object.assign(this.filter, change);
    this.limit = TransactionsView.PAGE;
    if (days) this.load();
    else this.render();
  }

  /** The section comes on screen. */
  open() {
    this.newSince = this.app.txSeen;
    this.render();
    this.look();
    if (this.app.live && !this.loading) this.refresh();
  }

  /** After every sync with ESPN and when the section is opened: looks for new ones. */
  async refresh() {
    if (!this.app.live) return;
    const today = Transactions.defaultRange(), f = this.filter;
    // the day has changed since the page was opened: the default days move with it
    if (this.range && f.from === this.range.from && f.to === this.range.to) Object.assign(f, today);
    this.range = today;
    await this.load(true);
  }

  /** Asks for the days chosen; recent: also for the default ones. */
  async load(recent = !this.recent) {
    const n = ++this.asked, f = this.filter, d = Transactions.defaultRange();
    const same = f.from === d.from && f.to === d.to;
    this.error = f.from > f.to ? 'Дата «с» позже даты «по».' : '';
    this.loading = !this.error;
    this.render();
    try {
      const api = this.app.liveApi;
      if (recent) {
        const r = await api.fetchTransactions(d.from, d.to);
        this.recent = r;
        if (!this.app.txSeen) this.app.setTxSeen(Transactions.newest(r.tx));   // the first time: nothing to compare with
        if (this.newSince === null && this.app.nav.current === 'tx') this.newSince = this.app.txSeen;   // the page was loaded at this section
      }
      if (!this.error) {
        const data = same ? this.recent : await api.fetchTransactions(f.from, f.to);
        if (n === this.asked) this.data = data;
      }
    } catch (e) {
      if (n === this.asked) this.error = e.message;
    }
    if (n !== this.asked) return;
    this.loading = false;
    this.render();
    this.look();
  }

  /** What is on screen now counts as seen. */
  look() {
    if (this.onScreen && this.recent) this.app.setTxSeen(Transactions.newest(this.recent.tx));
    this.renderCount();
  }

  renderCount() {
    const n = this.recent ? Transactions.countNew(this.recent.tx, this.app.txSeen) : 0;
    Html.byId('txCount').textContent = n || '';
  }

  render() {
    this.renderCount();
    if (this.app.nav.current !== 'tx') return;
    const f = this.filter, d = Transactions.defaultRange(), data = this.data;
    document.querySelectorAll('#txKinds [data-kind]').forEach(b => {
      b.classList.toggle('on', b.dataset.kind === f.kind);
      b.setAttribute('aria-pressed', b.dataset.kind === f.kind);
    });
    Html.byId('txFrom').value = f.from;
    Html.byId('txTo').value = f.to;
    Html.byId('txFrom').max = Html.byId('txTo').max = d.to;
    Html.byId('txReset').hidden = !f.kind && !f.team && f.from === d.from && f.to === d.to;
    if (data) Html.byId('txTeam').innerHTML = TransactionsView.teamOptions(data.teams, f.team);
    Html.byId('txTrades').hidden = !data || !!data.trades;
    const list = Html.byId('txList');
    list.setAttribute('aria-busy', this.loading);
    if (this.error) list.innerHTML = `<p class="empty">Не удалось показать транзакции: ${Html.text(this.error)}</p>`;
    else if (data) list.innerHTML = this.listHtml(Transactions.filter(data.tx, f));
    else list.innerHTML = `<p class="empty">${this.loading || this.app.connecting ? 'Загружаю с ESPN…' : 'Транзакции ещё не загружены: обновите данные с ESPN.'}</p>`;
  }

  static teamOptions(teams, chosen) {
    const list = Object.entries(teams).sort((a, b) => a[1].localeCompare(b[1]));
    return '<option value="0">Все команды</option>' +
      list.map(([id, name]) => `<option value="${id}"${+id === chosen ? ' selected' : ''}>${Html.text(name)}</option>`).join('');
  }

  listHtml(tx) {
    if (!tx.length) return `<p class="empty">${this.loading ? 'Загружаю с ESPN…' : 'За эти дни таких транзакций нет.'}</p>`;
    const days = Transactions.byDay(tx.slice(0, this.limit)).map(({ day, rows }) =>
      `<h2 class="tx-day">${DateUtil.formatDay(day)}<small>${WEEKDAYS[DateUtil.weekdayIndex(day)]}</small></h2><ul>${rows.map(x => this.rowHtml(x)).join('')}</ul>`).join('');
    const rest = tx.length - this.limit;
    return days + (rest > 0 ? `<button type="button" data-txmore>Показать ещё ${Math.min(rest, TransactionsView.PAGE)}</button>` : '');
  }

  rowHtml(x) {
    const d = new Date(x.t), teams = Transactions.teams(x), isNew = this.newSince && x.t > this.newSince;
    const name = id => (this.data.teams[id] || `команда ${id}`), mine = this.app.data.teamId;
    const moves = Transactions.moves(x).map(m => `<p>${this.moveHtml(x, m, name)}</p>`).join('') ||
      '<p><span class="step-ic a" aria-hidden="true">⇄</span><span>Обмен принят, игроки скрыты</span></p>';
    return `<li class="tx-r${isNew ? ' new' : ''}"><time datetime="${d.toISOString()}">${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}</time>` +
      `<div class="tx-tm">${teams.map(id => (id === mine ? `<b>${Html.text(name(id))}</b>` : Html.text(name(id)))).join(' ⇄ ')}` +
      `${isNew ? '<span class="tx-new">новая</span>' : ''}</div><div class="tx-m">${moves}</div></li>`;
  }

  moveHtml(x, m, name) {
    const p = this.data.players[m.id], app = this.app;
    const who = p ? PlayerCard.boldLink({ idOf: () => m.id }, p[0]) : `<b>игрок ${m.id}</b>`;
    const nhl = p ? app.data.schedule.abbr(p[2]) : '?';
    const about = [p && POSITIONS[p[1]], nhl !== '?' && nhl, m.kind === 'add' && x.h === 'wv' && 'с вейверов'].filter(Boolean).join(' · ');
    const [icon, cls, text] = { add: ['+', 'a', 'Добавлен'], drop: ['✕', 'r', 'Убран'], trade: ['⇄', 'a', 'Обмен:'] }[m.kind];
    return `<span class="step-ic ${cls}" aria-hidden="true">${icon}</span><span>${text} ${who}${m.kind === 'trade' ? ' → ' + Html.text(name(m.to)) : ''}` +
      `${about ? ` <small>${Html.text(about)}</small>` : ''}</span>`;
  }
}
