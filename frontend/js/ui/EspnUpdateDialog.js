// The window of "Обновить состав на ESPN": warns that the site will change, lists the changes by day, sends them only
// after a confirmation and shows what was applied. Only where the server allows it (App.canWrite).
class EspnUpdateDialog {
  constructor(app) {
    this.app = app;
    this.days = [];       // EspnUpdate.day of the week on screen, only days with something to show
    this.off = new Set(); // days the user has unticked
    this.busy = false;
    this.opener = null;
  }

  get isOpen() { return !Html.byId('espnUpdate').hidden; }

  /** Reads the lineup from ESPN again, so that the list is the difference with the site as it is now. */
  async open() {
    const a = this.app;
    if (this.busy) return;
    if (!this.isOpen) this.opener = document.activeElement;
    this.off.clear();
    Html.byId('espnUpdate').hidden = false;
    this.busy = true;
    this._draw('<p class="note">Читаю текущую расстановку с ESPN…</p>', '');
    Html.byId('euClose').focus();
    let error = '';
    try { await a.refreshLineups(); } catch (e) { error = e.message; }
    this.busy = false;
    if (error) return this._draw(`<p class="eu-bad">Не удалось прочитать расстановку: ${Html.text(error)}</p>`, EspnUpdateDialog.CLOSE);
    this.days = a.week.days.map(d => a.lineupDay(d.iso)).filter(Boolean).map(d => EspnUpdate.day(d, a.moves.day(d.iso)))
      .filter(d => d.changes.length || d.skipped.length);
    this._review();
    this._focusCancel();
  }

  static CLOSE = '<button type="button" data-eu="close">Закрыть</button>';

  get chosen() { return this.days.filter(d => d.changes.length && !d.blocked && !this.off.has(d.iso)); }

  _review() {
    const n = this.chosen.reduce((s, d) => s + d.changes.length, 0), any = this.days.some(d => d.changes.length && !d.blocked);
    const a = this.app, unread = a.week.days.filter(d => d.iso >= a.today && !a.data.lineups[d.iso]).map(d => DayPanel.dayLong(d.iso));
    const list = this.days.map(d => EspnUpdateDialog.dayHtml(d, !this.off.has(d.iso))).join('') +
      (unread.length ? `<p class="eu-bad">ESPN не отдал расстановку: ${unread.join(', ')}. Эти дни не отправятся.</p>` : '');
    if (!any) return this._draw((list || '<p>На ESPN уже такая расстановка, менять нечего.</p>'), EspnUpdateDialog.CLOSE);
    this._draw(`<p class="eu-warn"><b>Эти изменения будут сделаны на сайте ESPN в вашей команде ${Html.text(a.data.teamName)}.</b> Меняются только слоты игроков: никто не добавляется и не убирается.</p>${list}`,
      `<button type="button" data-eu="close">Отмена</button><button type="button" class="pri" data-eu="send"${n ? '' : ' disabled'}>Обновить на ESPN: ${n} ${EspnUpdateDialog.plural(n)}</button>`);
  }

  static plural(n) {
    const d = n % 10, h = n % 100;
    return d === 1 && h !== 11 ? 'изменение' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'изменения' : 'изменений';
  }

  /** One day: a tick to leave it out, the moves, and what will not be sent. result: the server's answer for the day. */
  static dayHtml(d, on, result = null) {
    const n = d.changes.length, slot = s => EspnLineup.slotName(s), title = DayPanel.dayLong(d.iso);
    const count = n ? ` · ${n} ${EspnUpdateDialog.plural(n)}` : '';
    const state = !result ? '' : result.ok ? '<span class="tag">применено</span>' + (result.warn ? `<p class="eu-bad">${Html.text(result.warn)}</p>` : '') : `<p class="eu-bad">Не применено: ${Html.text(result.error)}</p>`;
    const head = result || !n || d.blocked ? `<b>${title}</b>${count} ${state}`
      : `<label><input type="checkbox" data-euday="${d.iso}"${on ? ' checked' : ''}> <b>${title}</b>${count}</label>`;
    return `<div class="eu-day${on ? '' : ' off'}">${head}` + (d.blocked ? `<p class="eu-bad">Не будет отправлено: ${Html.text(d.blocked)}.</p>` : '') +
      (n ? `<ul>${d.changes.map(c => `<li>${Html.text(c.name)}: ${slot(c.from)} → <b>${slot(c.to)}</b></li>`).join('')}</ul>` : '') +
      (d.skipped.length && !result ? `<p class="note">Не будет отправлено: ${d.skipped.map(s => `${Html.text(s.name)} (${Html.text(s.why)})`).join(', ')}.</p>` : '') +
      (d.lost.length && !result ? `<p class="note">Останутся на скамейке, хотя играют и место есть: ${d.lost.map(x => Html.text(x)).join(', ')}.</p>` : '') + '</div>';
  }

  async send() {
    const days = this.chosen;
    if (this.busy || !days.length) return;
    this.busy = true;
    this._draw(days.map(d => EspnUpdateDialog.dayHtml(d, true, { ok: 1 }).replace('<span class="tag">применено</span>', '')).join(''),
      '<span class="note">Отправляю на ESPN, не закрывайте страницу…</span>');
    let out = null, error = '';
    try { out = (await this.app.liveApi.updateLineup(EspnUpdate.body(days))).days; } catch (e) { error = e.message; }
    // whatever the answer was, show ESPN's lineup as it is now; moves made there are no longer the plan's (LineupMoves.settle)
    try { await this.app.refreshLineups(); } catch (e) { /* the note under the table tells */ }
    this.busy = false;
    const done = d => (out && out[d.iso]) || { error: 'нет ответа' }, failed = error || days.some(d => !done(d).ok || done(d).warn);
    this._draw((error ? `<p class="eu-bad">Ошибка: ${Html.text(error)}. Часть изменений могла примениться: нажмите «Проверить снова».</p>` : days.map(d => EspnUpdateDialog.dayHtml(d, true, done(d))).join('')),
      (failed ? '<button type="button" data-eu="again">Проверить снова</button>' : '') + EspnUpdateDialog.CLOSE);
    this._focusCancel();
  }

  onClick(e) {
    if (e.target === e.currentTarget) return this.close();
    const b = e.target.closest('[data-eu]');
    if (!b) return;
    if (b.dataset.eu === 'send') this.send();
    else if (b.dataset.eu === 'again') this.open();
    else this.close();
  }

  onDay(e) {
    const iso = e.target.dataset.euday;
    if (!iso) return;
    if (e.target.checked) this.off.delete(iso); else this.off.add(iso);
    this._review();
    Html.byId('euBody').querySelector(`[data-euday="${iso}"]`).focus();
  }

  /** Not while ESPN is being asked: the result must be seen. */
  close() {
    if (this.busy) return;
    Html.byId('espnUpdate').hidden = true;
    if (this.opener && this.opener.isConnected) this.opener.focus();
  }

  _focusCancel() { const b = Html.byId('euBtns').querySelector('[data-eu="close"]'); if (b) b.focus(); }

  _draw(body, buttons) {
    Html.byId('euTitle').textContent = 'Обновить состав на ESPN · ' + this.app.week.title;
    Html.byId('euBody').innerHTML = body;
    Html.byId('euBtns').innerHTML = buttons;
    Html.byId('euClose').disabled = this.busy;
  }
}
