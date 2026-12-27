// The window of "Update the lineup on ESPN": warns that the site will change, lists the changes by day in all matchups that
// are not over, whichever is on screen, sends them only after a confirmation and shows what was applied. Only where the server allows it (App.canWrite).
class EspnUpdateDialog extends EspnDialog {
  constructor(app) {
    super(app, 'espnUpdate');
    this.weeks = [];      // App.openPlans, each with days: EspnUpdate.day of the days with something to show, and error: why it was not read
    this.off = new Set(); // days the user has unticked
  }

  get title() { return 'Обновить состав на ESPN'; }

  /** Reads the lineups from ESPN again, so that the list is the difference with the site as it is now. */
  async open() {
    const a = this.app;
    if (this.busy) return;
    this.off.clear();
    this._show('Читаю текущую расстановку с ESPN…');
    const failed = await a.refreshLineups(a.openPlans().map(w => w.week));
    this.busy = false;
    this.weeks = a.openPlans().map(w => ({ ...w, error: failed[w.start] || '', days: failed[w.start] ? [] : this._days(w) }));
    this._review();
    this._focusCancel();
  }

  _days(w) {
    const a = this.app;
    return w.week.days.map(d => a.lineupDay(d.iso, false, w)).filter(Boolean).map(d => EspnUpdate.day(d, a.moves.day(d.iso)))
      .filter(d => d.changes.length || d.skipped.length);
  }

  static sendable(w) { return w.days.filter(d => d.changes.length && !d.blocked); }

  chosenOf(w) { return EspnUpdateDialog.sendable(w).filter(d => !this.off.has(d.iso)); }

  static count(days) { return days.reduce((s, d) => s + d.changes.length, 0); }

  _review() {
    const a = this.app, n = this.weeks.reduce((s, w) => s + EspnUpdateDialog.count(this.chosenOf(w)), 0);
    const list = this.weeks.map(w => this._weekHtml(w)).join('');
    if (!this.weeks.some(w => EspnUpdateDialog.sendable(w).length)) return this._draw(list || '<p>На ESPN уже такая расстановка, менять нечего.</p>', EspnDialog.CLOSE);
    this._draw(`<p class="eu-warn"><b>Эти изменения будут сделаны на сайте ESPN в вашей команде ${Html.text(a.data.teamName)}.</b> Меняются только слоты игроков: никто не добавляется и не убирается.</p>${list}`,
      `<button type="button" data-eu="close">Отмена</button><button type="button" class="pri" data-eu="send"${n ? '' : ' disabled'}>Обновить на ESPN: ${n} ${EspnUpdateDialog.plural(n)}</button>`);
  }

  /** A matchup: a tick for all its days, the days, and what could not be read; '' if there is nothing to say. */
  _weekHtml(w) {
    const a = this.app, can = EspnUpdateDialog.sendable(w), n = EspnUpdateDialog.count(can);
    const unread = w.error ? [] : w.week.days.filter(d => d.iso >= a.today && !a.data.lineups[d.iso]).map(d => DayPanel.dayLong(d.iso));
    const bad = w.error ? `Не удалось прочитать расстановку: ${Html.text(w.error)}` : unread.length ? `ESPN не отдал расстановку: ${unread.join(', ')}. Эти дни не отправятся.` : '';
    if (!w.days.length && !bad) return '';
    const title = `<b>${w.week.title}</b>${n ? ` · ${n} ${EspnUpdateDialog.plural(n)}` : ''}`;
    return `<div class="eu-week">${n ? `<label><input type="checkbox" data-euweek="${w.start}"${this.chosenOf(w).length === can.length ? ' checked' : ''}> ${title}</label>` : title}</div>` +
      w.days.map(d => EspnUpdateDialog.dayHtml(d, !this.off.has(d.iso))).join('') + (bad ? `<p class="eu-bad">${bad}</p>` : '');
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

  /** A request per matchup, the last one first, as the server does with the days: ESPN copies a day to the days after it.
   *  After a failed request the rest is not sent: it is not known what ESPN has now. */
  async send() {
    const weeks = this.weeks.map(w => ({ week: w.week, days: this.chosenOf(w) })).filter(w => w.days.length);
    if (this.busy || !weeks.length) return;
    this.busy = true;
    const html = day => weeks.map(w => `<div class="eu-week"><b>${w.week.title}</b></div>${w.days.map(day).join('')}`).join('');
    this._draw(html(d => EspnUpdateDialog.dayHtml(d, true, { ok: 1 }).replace('<span class="tag">применено</span>', '')),
      '<span class="note">Отправляю на ESPN, не закрывайте страницу…</span>');
    const out = {};
    let error = '';
    for (const { days } of [...weeks].reverse()) {
      let got = {};
      const was = error;
      if (!was) try { got = (await this.app.liveApi.updateLineup(EspnUpdate.body(days))).days || {}; } catch (e) { error = e.message; }
      days.forEach(d => { out[d.iso] = got[d.iso] || { error: was ? 'не отправлялось' : error ? 'неизвестно, могло примениться' : 'нет ответа' }; });
    }
    // whatever the answer was, show ESPN's lineup as it is now; moves made there are no longer the plan's (LineupMoves.settle)
    await this.app.refreshLineups(this.app.openPlans().map(w => w.week));   // if it fails, the note under the table tells
    this.busy = false;
    const failed = Object.values(out).some(x => !x.ok || x.warn);
    this._draw((error ? `<p class="eu-bad">Ошибка: ${Html.text(error)}. Часть изменений могла примениться: нажмите «Проверить снова».</p>` : '') + html(d => EspnUpdateDialog.dayHtml(d, true, out[d.iso])),
      (failed ? '<button type="button" data-eu="again">Проверить снова</button>' : '') + EspnDialog.CLOSE);
    this._focusCancel();
  }

  onChange(e) {
    const { euday, euweek } = e.target.dataset, w = this.weeks.find(x => x.start === euweek);
    if (!euday && !w) return;
    (euday ? [euday] : EspnUpdateDialog.sendable(w).map(d => d.iso)).forEach(iso => { if (e.target.checked) this.off.delete(iso); else this.off.add(iso); });
    this._review();
    this.part('eu-body').querySelector(euday ? `[data-euday="${euday}"]` : `[data-euweek="${euweek}"]`).focus();
  }
}
