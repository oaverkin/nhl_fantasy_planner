// The window of "Сделать замены на ESPN": reads from ESPN where the players are now, shows the planned swaps whose day
// has come, lets the user choose whom to drop and sends the ticked ones only after a confirmation. Only with App.canWrite.
class EspnSwapsDialog extends EspnDialog {
  constructor(app) {
    super(app, 'espnSwaps');
    this.swaps = null;   // EspnSwaps
  }

  get title() { return 'Сделать замены на ESPN'; }

  async open() {
    const a = this.app;
    if (this.busy) return;
    this._show('Проверяю на ESPN, свободны ли игроки…');
    const days = a.planSteps(), idOf = p => p.id || a.data.idOf(p.name);
    const ids = EspnSwaps.due(days, a.today).filter(s => s.kind === 'add').map(s => idOf(s.player)).filter(Boolean);
    let check = null, error = '';
    try { check = await a.liveApi.checkSwaps(ids); } catch (e) { error = e.message; }
    this.busy = false;
    if (error) {
      this._draw(`<p class="eu-bad">Не удалось проверить игроков: ${Html.text(error)}</p>`, EspnDialog.CLOSE);
    } else {
      this.swaps = new EspnSwaps(days, a.today, check, idOf);
      this.later = EspnSwaps.later(days, a.today);
      this._review();
    }
    this._focusCancel();
  }

  _review() {
    const s = this.swaps, a = this.app, n = s.chosen.length, any = s.rows.some(r => !s.blocked(r));
    const list = s.rows.map((r, i) => EspnSwapsDialog.rowHtml(s, r, i)).join('') +
      (s.gone.length ? `<p class="note">Уже не в вашем составе: ${s.gone.map(x => Html.text(x)).join(', ')}.</p>` : ''), later = EspnSwapsDialog.laterHtml(this.later);
    if (!any) return this._draw((s.rows.length ? '' : '<p>Замен, которые можно сделать сегодня, нет.</p>') + list + later, EspnDialog.CLOSE);
    const limit = a.limits.limit(a.defaultWeekStart()), full = s.noRoom;
    const notes = (full ? `<p class="eu-bad">Для ${Html.text(full)} нет места в составе: выберите, кого сбросить вместо него.</p>` : '') +
      (s.adds && s.used + s.adds > limit ? `<p class="eu-bad">Лимит добавлений в этом туре: ${s.used} из ${limit} уже использовано. ESPN может отказать.</p>` : '');
    this._draw(`<p class="eu-warn"><b>Замены будут сделаны на сайте ESPN сразу, в вашей команде ${Html.text(a.data.teamName)}.</b> Отменить их нельзя: сброшенный игрок уходит на вейверы, и его может забрать другая команда. После начала первого матча дня замена считается со следующего дня.</p>${list}${notes}${later}`,
      `<button type="button" data-eu="close">Отмена</button><button type="button" class="pri" data-eu="send"${n && !full ? '' : ' disabled'}>Отправить на ESPN: ${n}</button>`);
  }

  /** One swap: a tick, who is added and whom to drop for him. */
  static rowHtml(s, r, i) {
    const why = s.blocked(r), name = id => Html.text(s.roster.get(id).name);
    const tick = why ? '<span>' : `<label><input type="checkbox" data-eson="${i}"${r.on ? ' checked' : ''}> `, end = why ? '</span>' : '</label>';
    if (!r.add) {
      return `<div class="eu-day${r.on ? '' : ' off'}"><div class="eu-pair">${tick}Сбросить <b>${name(r.drop)}</b>${end}</div>` +
        `<p class="${why ? 'eu-bad' : 'note'}">${why ? EspnSwapsDialog.sentence(why) : 'Никого не берём взамен. Отметьте, если это нужно.'}</p></div>`;
    }
    const options = s.drops.map(id => `<option value="${id}"${id === r.drop ? ' selected' : ''}>${name(id)}</option>`).join('');
    const drop = why ? '' : `<label>сбросить <select data-esdrop="${i}">${options}<option value=""${r.drop === null ? ' selected' : ''}>никого</option></select></label>`;
    return `<div class="eu-day${r.on && !why ? '' : ' off'}"><div class="eu-pair">${tick}Взять <b>${Html.text(r.add.name)}</b>${end}${drop}</div>` +
      (why ? `<p class="eu-bad">${EspnSwapsDialog.sentence(why)}${r.drop !== null ? ` ${name(r.drop)} остаётся в составе.` : ''}</p>` : '') + '</div>';
  }

  static sentence(why) { return Html.text(why[0].toUpperCase() + why.slice(1)) + '.'; }

  static laterHtml(later) {
    if (!later.length) return '';
    const part = (word, names) => names.length ? [`${word} ${names.map(x => Html.text(x)).join(', ')}`] : [];
    return '<h3 class="eu-sub">Позже</h3><p class="note">ESPN делает замену сразу, поэтому отправить её можно только в её день.</p>' +
      later.map(d => `<p class="note"><b>${DayPanel.dayLong(d.iso)}:</b> ${[...part('взять', d.adds), ...part('сбросить', d.drops)].join('; ')}</p>`).join('');
  }

  /** The sent swap in words, with ESPN's answer if there is one. */
  static resultHtml(s, r, result) {
    const drop = r.drop === null ? '' : `${r.add ? 'сбросить' : 'Сбросить'} <b>${Html.text(s.roster.get(r.drop).name)}</b>`;
    const text = [r.add ? `Взять <b>${Html.text(r.add.name)}</b>` : '', drop].filter(Boolean).join(', ');
    return `<div class="eu-day">${text} ` + (!result ? '' : result.ok ? '<span class="tag">сделано</span>' : `<p class="eu-bad">${Html.text(result.error)}</p>`) + '</div>';
  }

  async send() {
    const s = this.swaps, rows = s && s.chosen, a = this.app;
    if (this.busy || !rows || !rows.length || s.noRoom) return;
    this.busy = true;
    this._draw(rows.map(r => EspnSwapsDialog.resultHtml(s, r)).join(''), '<span class="note">Отправляю на ESPN, не закрывайте страницу…</span>');
    let out = null, error = '';
    try { out = (await a.liveApi.sendSwaps(EspnSwaps.body(rows))).swaps; } catch (e) { error = e.message; }
    this.busy = false;
    const done = i => (out && out[i]) || { error: 'нет ответа' }, failed = error || rows.some((r, i) => !done(i).ok);
    this._draw((error ? `<p class="eu-bad">Ошибка: ${Html.text(error)}. Часть замен могла примениться: нажмите «Проверить снова».</p>` : '') +
      rows.map((r, i) => EspnSwapsDialog.resultHtml(s, r, error ? null : done(i))).join(''),
      (failed ? '<button type="button" data-eu="again">Проверить снова</button>' : '') + EspnDialog.CLOSE);
    this._focusCancel();
    a.liveSync(false);   // the roster, the plan and the lineup as they are now
  }

  onChange(e) {
    const { eson, esdrop } = e.target.dataset, s = this.swaps;
    if (eson) s.rows[+eson].on = e.target.checked;
    else if (esdrop) s.setDrop(+esdrop, e.target.value ? +e.target.value : null);
    else return;
    this._review();
    this.root.querySelector(eson ? `[data-eson="${eson}"]` : `[data-esdrop="${esdrop}"]`).focus();
  }
}
