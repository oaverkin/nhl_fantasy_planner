// The window of "Сделать замены на ESPN": reads from ESPN where the players are now, shows the planned swaps, lets the user
// choose which to make, whom to drop and in what order, and sends them only after a confirmation. On the last day of a
// matchup with no adds left it counts down to the first NHL game, when the next matchup's limit opens. Only with App.canWrite.
// If the plan only drops players, the window is called "Сбросить на ESPN" and says nothing about swaps and the limit.
class EspnSwapsDialog extends EspnDialog {
  constructor(app) {
    super(app, 'espnSwaps');
    this.swaps = null;   // EspnSwaps
    this.onlyDrops = false;   // the plan adds nobody
    this.ahead = 0;      // the server's clock minus this computer's, ms
    this.timer = null;
  }

  static START_MS = 1000;   // the button opens this long after the game's scheduled start

  static titleOf(onlyDrops) { return onlyDrops ? 'Сбросить на ESPN' : 'Сделать замены на ESPN'; }

  get title() { return EspnSwapsDialog.titleOf(this.onlyDrops); }

  async open() {
    const a = this.app;
    if (this.busy) return;
    const days = a.planSteps();
    this.onlyDrops = EspnSwaps.onlyDrops(days);
    this._show(this.onlyDrops ? 'Проверяю состав на ESPN…' : 'Проверяю на ESPN, свободны ли игроки…');
    const idOf = p => p.id || a.data.idOf(p.name);
    const ids = EspnSwaps.moves(days).flatMap(d => d.adds).map(idOf).filter(Boolean);
    let check = null, error = '';
    try { check = await a.liveApi.checkSwaps(ids); } catch (e) { error = e.message; }
    this.busy = false;
    if (error) {
      this._draw(`<p class="eu-bad">Не удалось проверить состав: ${Html.text(error)}</p>`, EspnDialog.CLOSE);
    } else {
      this.ahead = check.now - Date.now();
      this.swaps = new EspnSwaps(days, check, idOf, a.limits);
      this._review();
    }
    this._focusCancel();
  }

  _review() {
    const s = this.swaps, n = s.chosen.length, any = s.rows.some(r => !s.blocked(r));
    const list = s.rows.map((r, i) => EspnSwapsDialog.rowHtml(s, r, i)).join('') +
      (s.gone.length ? `<p class="note">Уже не в вашем составе: ${s.gone.map(x => Html.text(x)).join(', ')}.</p>` : '') +
      (s.waiting.length ? `<p class="note">Сбросить можно будет, когда игрок придёт в состав на ESPN: ${s.waiting.map(x => `${Html.text(x.name)} (${DateUtil.formatDay(x.iso)})`).join(', ')}.</p>` : '');
    if (!any) return this._draw((s.rows.length ? '' : `<p>${this.onlyDrops ? 'Сейчас сбрасывать некого.' : 'В плане нет замен.'}</p>`) + list, EspnDialog.CLOSE);
    const full = s.noRoom, wait = s.mustWait();
    const notes = full ? `<p class="eu-bad">Для ${Html.text(full)} нет места в составе: выберите, кого сбросить вместо него.</p>` : '';
    this._draw(`<p class="eu-warn"><b>${this.onlyDrops ? 'Сброс будет сделан' : 'Замены будут сделаны'} на сайте ESPN сразу, в вашей команде ${Html.text(this.app.data.teamName)}.</b> Отменить ${this.onlyDrops ? 'его' : 'их'} нельзя: сброшенный игрок уходит на вейверы, и его может забрать другая команда.</p>${EspnSwapsDialog.limitHtml(s, this.onlyDrops)}${list}${notes}`,
      `<button type="button" data-eu="close">Отмена</button><button type="button" class="pri" data-eu="send"${n && !full && !wait ? '' : ' disabled'}>${EspnSwapsDialog.sendLabel(s, this.onlyDrops)}</button>`);
    if (s.next) this._watch();
  }

  /** The button that sends: says whom it drops when nobody is added. */
  static sendLabel(s, onlyDrops) {
    const rows = s.chosen;
    if (s.mustWait()) return 'Отправить на ESPN через <span class="eu-clock"></span>';
    if (s.adds || !(rows.length || onlyDrops)) return `Отправить на ESPN: ${rows.length}`;
    return rows.length === 1 ? `Сбросить ${Html.text(s.roster.get(rows[0].drop).name)}` : rows.length ? `Сбросить игроков: ${rows.length}` : 'Сбросить';
  }

  /** Waits for the day's first game: from then on swaps count from the next day. */
  _watch() {
    const tick = () => {
      const left = this.swaps.next + EspnSwapsDialog.START_MS - (Date.now() + this.ahead);
      if (left > 0) { this.root.querySelectorAll('.eu-clock').forEach(e => { e.textContent = EspnSwapsDialog.clock(left); }); return; }
      const at = document.activeElement, key = at && ['eson', 'esdrop', 'esup', 'eu'].find(k => k in at.dataset);
      this.swaps.turn();
      this._review();
      if (key) this._focus(key, at.dataset[key]);
    };
    tick();
    if (this.swaps.next) this.timer = setInterval(tick, 250);
  }

  _draw(body, buttons) { clearInterval(this.timer); super._draw(body, buttons); }

  close() { if (!this.busy) clearInterval(this.timer); super.close(); }

  static clock(ms) {
    const t = Math.ceil(ms / 1000), two = n => String(n).padStart(2, '0');
    return `${t >= 3600 ? Math.floor(t / 3600) + ':' : ''}${two(Math.floor(t / 60) % 60)}:${two(t % 60)}`;
  }

  /** From what day the swaps count, how many adds are left and when the next matchup's limit opens. */
  static limitHtml(s, onlyDrops = false) {
    const from = `${onlyDrops ? 'Сброс начнёт' : 'Замены начнут'} действовать с ${DateUtil.formatDay(s.day)}.`;
    if (!s.week || onlyDrops) return `<p class="note eu-limit">${from}</p>`;
    const over = s.adds > s.left && !s.lastDay, at = s.next && new Date(s.next).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    return `<p class="note eu-limit">${from} Добавлений в туре ${s.limits.calendar.rangeLabel(s.week)} осталось <b>${s.left} из ${s.limit}</b>.` +
      (s.lastDay ? ` Сегодня последний день тура: в ${at}, с началом первого матча НХЛ, откроется лимит следующего.` : '') + '</p>' +
      (over ? '<p class="eu-bad">Отмечено больше добавлений, чем осталось: лишние ESPN не примет.</p>' : '');
  }

  /** One swap: a tick, who is added and whom to drop for him. */
  static rowHtml(s, r, i) {
    const why = s.blocked(r), name = id => Html.text(s.roster.get(id).name);
    const tick = why ? '<span>' : `<label><input type="checkbox" data-eson="${i}"${r.on ? ' checked' : ''}> `, end = why ? '</span>' : '</label>';
    if (!r.add) {
      const iso = s.dropDates.get(r.drop), note = (r.on ? '' : 'Отметьте, чтобы сбросить. ') + 'Никого не берём взамен.' +
        (iso > s.day ? ` В плане с ${DateUtil.formatDay(iso)}, а сделано будет сразу.` : '');
      return `<div class="eu-day${r.on ? '' : ' off'}"><div class="eu-pair">${tick}Сбросить <b>${name(r.drop)}</b>${end}</div>` +
        `<p class="${why ? 'eu-bad' : 'note'}">${why ? EspnSwapsDialog.sentence(why) : note}</p></div>`;
    }
    const taken = !!r.add.why, up = i && !taken ? `<button type="button" class="eu-up" data-eu="up" data-esup="${i}" title="Отправить раньше" aria-label="Отправить ${Html.text(r.add.name)} раньше">↑</button>` : '';
    return `<div class="eu-day${r.on && !why ? '' : ' off'}"><div class="eu-pair">${tick}Взять <b>${Html.text(r.add.name)}</b>${end}${taken ? '' : EspnSwapsDialog.dropHtml(s, r, i)}${up}</div>` +
      (why ? `<p class="eu-bad">${EspnSwapsDialog.sentence(why)}${taken && r.drop !== null ? ` ${name(r.drop)} остаётся в составе.` : ''}</p>` : '') +
      (!taken && r.add.iso > s.day ? `<p class="note">В плане с ${DateUtil.formatDay(r.add.iso)}, а сделано будет сразу.</p>` : '') + '</div>';
  }

  /** The choice of whom to drop: the planned ones first, then the rest of the roster. */
  static dropHtml(s, r, i) {
    const options = ids => ids.map(id => `<option value="${id}"${id === r.drop ? ' selected' : ''}>${Html.text(s.roster.get(id).name)}</option>`).join('');
    const { planned, others } = s.drops, group = (label, ids) => ids.length ? `<optgroup label="${label}">${options(ids)}</optgroup>` : '';
    return `<label>сбросить <select data-esdrop="${i}">${group('По плану', planned)}<option value=""${r.drop === null ? ' selected' : ''}>никого</option>${group('Остальные', others)}</select></label>`;
  }

  static sentence(why) { return Html.text(why[0].toUpperCase() + why.slice(1)) + '.'; }

  /** The sent swap in words, with ESPN's answer if there is one. */
  static resultHtml(s, r, result) {
    const drop = r.drop === null ? '' : `${r.add ? 'сбросить' : 'Сбросить'} <b>${Html.text(s.roster.get(r.drop).name)}</b>`;
    const text = [r.add ? `Взять <b>${Html.text(r.add.name)}</b>` : '', drop].filter(Boolean).join(', ');
    return `<div class="eu-day">${text} ` + (!result ? '' : result.ok ? '<span class="tag">сделано</span>' : `<p class="eu-bad">${Html.text(result.error)}</p>`) + '</div>';
  }

  async send() {
    const s = this.swaps, rows = s && s.chosen, a = this.app;
    if (this.busy || !rows || !rows.length || s.noRoom || s.mustWait()) return;
    this.busy = true;
    this._draw(rows.map(r => EspnSwapsDialog.resultHtml(s, r)).join(''), '<span class="note">Отправляю на ESPN, не закрывайте страницу…</span>');
    let out = null, error = '';
    try { out = (await a.liveApi.sendSwaps(EspnSwaps.body(rows))).swaps; } catch (e) { error = e.message; }
    this.busy = false;
    const done = i => (out && out[i]) || { error: 'нет ответа' }, failed = error || rows.some((r, i) => !done(i).ok);
    this._draw((error ? `<p class="eu-bad">Ошибка: ${Html.text(error)}. Часть изменений могла примениться: нажмите «Проверить снова».</p>` : '') +
      rows.map((r, i) => EspnSwapsDialog.resultHtml(s, r, error ? null : done(i))).join(''),
      (failed ? '<button type="button" data-eu="again">Проверить снова</button>' : '') + EspnDialog.CLOSE);
    this._focusCancel();
    a.liveSync(false);   // the roster, the plan and the lineup as they are now
  }

  onClick(e) {
    const up = e.target.closest('[data-esup]');
    if (!up) return super.onClick(e);
    const i = +up.dataset.esup;
    this.swaps.moveUp(i);
    this._review();
    this._focus(i > 1 ? 'esup' : 'eson', i - 1);
  }

  onChange(e) {
    const { eson, esdrop } = e.target.dataset, s = this.swaps;
    if (eson) s.rows[+eson].on = e.target.checked;
    else if (esdrop) s.setDrop(+esdrop, e.target.value ? +e.target.value : null);
    else return;
    this._review();
    this._focus(eson ? 'eson' : 'esdrop', eson || esdrop);
  }

  _focus(key, value) { const b = this.root.querySelector(`[data-${key}="${value}"]`); if (b) b.focus(); }
}
