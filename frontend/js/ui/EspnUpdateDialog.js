// The window of "Обновить состав на ESPN": warns that the site will change, lists the changes by day, sends them only
// after a confirmation and shows what was applied. Only where the server allows it (App.canWrite).
class EspnUpdateDialog extends EspnDialog {
  constructor(app) {
    super(app, 'espnUpdate');
    this.days = [];       // EspnUpdate.day of the week on screen, only days with something to show
    this.off = new Set(); // days the user has unticked
  }

  get title() { return 'Обновить состав на ESPN · ' + this.app.week.title; }

  /** Reads the lineup from ESPN again, so that the list is the difference with the site as it is now. */
  async open() {
    const a = this.app;
    if (this.busy) return;
    this.off.clear();
    this._show('Читаю текущую расстановку с ESPN…');
    let error = '';
    try { await a.refreshLineups(); } catch (e) { error = e.message; }
    this.busy = false;
    if (error) return this._draw(`<p class="eu-bad">Не удалось прочитать расстановку: ${Html.text(error)}</p>`, EspnDialog.CLOSE);
    this.days = a.week.days.map(d => a.lineupDay(d.iso)).filter(Boolean).map(d => EspnUpdate.day(d, a.moves.day(d.iso)))
      .filter(d => d.changes.length || d.skipped.length);
    this._review();
    this._focusCancel();
  }

  get chosen() { return this.days.filter(d => d.changes.length && !d.blocked && !this.off.has(d.iso)); }

  _review() {
    const n = this.chosen.reduce((s, d) => s + d.changes.length, 0), any = this.days.some(d => d.changes.length && !d.blocked);
    const a = this.app, unread = a.week.days.filter(d => d.iso >= a.today && !a.data.lineups[d.iso]).map(d => DayPanel.dayLong(d.iso));
    const list = this.days.map(d => EspnUpdateDialog.dayHtml(d, !this.off.has(d.iso))).join('') +
      (unread.length ? `<p class="eu-bad">ESPN не отдал расстановку: ${unread.join(', ')}. Эти дни не отправятся.</p>` : '');
    if (!any) return this._draw((list || '<p>На ESPN уже такая расстановка, менять нечего.</p>'), EspnDialog.CLOSE);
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
      (failed ? '<button type="button" data-eu="again">Проверить снова</button>' : '') + EspnDialog.CLOSE);
    this._focusCancel();
  }

  onChange(e) {
    const iso = e.target.dataset.euday;
    if (!iso) return;
    if (e.target.checked) this.off.delete(iso); else this.off.add(iso);
    this._review();
    this.part('eu-body').querySelector(`[data-euday="${iso}"]`).focus();
  }
}
