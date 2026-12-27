// The window of "Make the moves on ESPN": reads from ESPN where the players are now, shows the planned drops and adds whose day
// has come as two lists, counts the roster places and the adds left, and sends the ticked ones only after a confirmation.
// On the last day of a matchup with no adds left it counts down to the first NHL game, when the next matchup's limit opens.
// Only with App.canWrite.
class EspnSwapsDialog extends EspnDialog {
  constructor(app) {
    super(app, 'espnSwaps');
    this.swaps = null;   // EspnSwaps
    this.ahead = 0;      // the server's clock minus this computer's, ms
    this.timer = null;
  }

  static START_MS = 1000;   // the button opens this long after the game's scheduled start
  static DROPS = ['сброс', 'сброса', 'сбросов'];
  static ADDS = ['добор', 'добора', 'доборов'];
  static MOVES = ['ход', 'хода', 'ходов'];

  get title() { return 'Сделать ходы на ESPN'; }

  async open() {
    const a = this.app;
    if (this.busy) return;
    this._show('Проверяю состав и игроков на ESPN…');
    const days = a.planSteps(), moves = EspnSwaps.moves(days), idOf = p => p.id || a.data.idOf(p.name);
    if (!moves.length) {   // nothing to ask ESPN about
      this.busy = false;
      this._draw(EspnSwapsDialog.noneHtml(days), EspnDialog.CLOSE);
      this._focusCancel();
      return;
    }
    const ids = moves.flatMap(d => d.adds).map(idOf).filter(Boolean);
    let check = null, error = '';
    try { check = await a.liveApi.checkSwaps(ids); } catch (e) { error = e.message; }
    this.busy = false;
    if (error) {
      this._draw(`<p class="eu-bad">Не удалось проверить состав: ${Html.text(error)}</p>`, EspnDialog.CLOSE);
    } else {
      this.ahead = check.now - Date.now();
      this.swaps = new EspnSwaps(days, check, idOf, a.limits, a.today);
      this._review();
    }
    this._focusCancel();
  }

  _review() {
    const s = this.swaps, D = EspnSwapsDialog, any = [...s.adds, ...s.drops].some(r => !r.why), n = s.requests.length;
    const body = (any ? D.warnHtml(s, this.app.data.teamName) + D.countsHtml(s) : s.adds.length || s.drops.length ? '' : D.emptyHtml(s)) +
      D.listHtml(s, this.app.data) + (any ? D.notesHtml(s) : '');
    this._draw(body, !any ? EspnDialog.CLOSE : '<button type="button" data-eu="close">Отмена</button>' +
      `<button type="button" class="pri" data-eu="send"${n && !s.problem && !s.mustWait ? '' : ' disabled'}>${D.sendLabel(s)}</button>`);
    if (s.next) this._watch();
  }

  /** Waits for the day's first game: from then on moves count from the next day. */
  _watch() {
    const tick = () => {
      const left = this.swaps.next + EspnSwapsDialog.START_MS - (Date.now() + this.ahead);
      if (left > 0) { this.root.querySelectorAll('.eu-clock').forEach(e => { e.textContent = EspnSwapsDialog.clock(left); }); return; }
      const at = document.activeElement, key = at && ['eson', 'esup', 'eu'].find(k => k in at.dataset);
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

  /** A number with the Russian noun in the right form: forms are [one, few, many]. */
  static count(n, [one, few, many]) {
    const d = n % 10, teen = n % 100 > 10 && n % 100 < 20;
    return `${n} ${teen || !d || d > 4 ? many : d === 1 ? one : few}`;
  }

  static time(ms) { return new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); }

  /** The button that sends: says what will happen. */
  static sendLabel(s) {
    const D = EspnSwapsDialog, adds = s.chosenAdds, drops = s.chosenDrops;
    if (s.mustWait) return 'Отправить на ESPN через <span class="eu-clock"></span>';
    if (!adds.length && !drops.length) return 'Отправить на ESPN';
    if (adds.length + drops.length === 1) return adds.length ? `Взять ${Html.text(adds[0].name)}` : `Сбросить ${Html.text(drops[0].name)}`;
    return 'Отправить: ' + [drops.length ? D.count(drops.length, D.DROPS) : '', adds.length ? D.count(adds.length, D.ADDS) : ''].filter(Boolean).join(', ');
  }

  /** When ESPN makes the ticked moves and from what day they count. */
  static warnHtml(s, team) {
    const day = PlanSummary.dayLabel(s.day), where = `в вашей команде ${Html.text(team)}`;
    const when = s.mustWait ? `Отправить можно будет в ${EspnSwapsDialog.time(s.next)}, с началом первого матча НХЛ: тогда откроется лимит следующего тура.`
      : s.day > s.today ? `Всё отмеченное ESPN сделает сразу, ${where}, а считаться ходы будут с завтрашнего дня, ${day}: первый матч уже начался.`
        : `Всё отмеченное ESPN сделает сразу, сегодня, ${day}, ${where}.`;
    return `<p class="eu-warn"><b>${when}</b> Отменить нельзя: сброшенный игрок уходит на вейверы, и его может забрать другая команда.</p>`;
  }

  /** Two counters: the roster and the adds left after the ticked moves. */
  static countsHtml(s) {
    const tile = (label, text, bad) => `<div${bad ? ' class="bad"' : ''}>${label}<b>${text}</b></div>`;
    const { week, limit, left } = s.budget, rest = left - s.chosenAdds.length;
    return `<div class="eu-counts">${tile('В составе после ходов', `${s.rosterAfter} из ${SLOT_LIMITS.ACTIVE}`, s.rosterAfter > SLOT_LIMITS.ACTIVE)}` +
      (week ? tile(`Останется ходов в туре ${s.limits.calendar.rangeLabel(week)}`, rest < 0 ? `не хватает ${-rest}` : `${rest} из ${limit}`, rest < 0) : '') + '</div>';
  }

  /** No adds and drops in the plan at all; days may still have IR moves, which are not sent from here. */
  static noneHtml(days) {
    return days.length ? '<p>Запланированных сбросов и доборов нет. Переводы в IR делайте на сайте ESPN.</p>' : '<p>Запланированных изменений нет.</p>';
  }

  /** There are planned moves, but all of them are for later. */
  static emptyHtml(s) {
    return `<p>На сейчас ходов в плане нет.${s.later.n ? ` Ближайший: ${PlanSummary.dayLabel(s.later.iso)}.` : ''}</p>`;
  }

  static listHtml(s, data) {
    const D = EspnSwapsDialog, { drops, adds, gone, waiting, later } = s, names = rows => rows.map(r => Html.text(r.name)).join(', ');
    const part = (cls, sign, title, hint, rows) => rows.length
      ? `<h3 class="eu-h"><span class="step-ic ${cls}" aria-hidden="true">${sign}</span>${title}<small>${hint}</small></h3>${rows.join('')}` : '';
    return part('r', '−', 'Сбросить', 'ходы не тратит', drops.map(r => D.rowHtml(s, r, data))) +
      part('a', '+', 'Взять', 'каждый игрок — один ход', adds.map((r, i) => D.rowHtml(s, r, data, i > 0 && !r.why))) +
      (gone.length ? `<p class="note">Уже не в вашем составе: ${names(gone)}.</p>` : '') +
      (waiting.length ? `<p class="note">Сбросить можно будет, когда игрок придёт в состав на ESPN: ${names(waiting)}.</p>` : '') +
      (later.n && (adds.length || drops.length) ? `<p class="note">Ещё ${D.count(later.n, D.MOVES)} в плане на потом: смотрите в «Что сделать».</p>` : '');
  }

  /** One player: a tick, his name and the day of the move. up: he can be sent earlier. */
  static rowHtml(s, r, data, up = false) {
    const name = Html.text(r.name), who = `<b>${name}</b>${RosterTable.metaHtml(r.player, data)}`, why = r.why && EspnSwapsDialog.sentence(r.why);
    return `<div class="eu-mv${r.on ? '' : ' off'}">${r.why ? `<span>${who}</span>` : `<label><input type="checkbox" data-eson="${r.id}"${r.on ? ' checked' : ''}>${who}</label>`}` +
      (up ? `<button type="button" class="eu-up" data-eu="up" data-esup="${r.id}" title="Отправить раньше" aria-label="Отправить ${name} раньше">↑</button>` : '') +
      EspnSwapsDialog.whenHtml(s, r) + (why ? `<p class="eu-bad">${why}</p>` : '') +
      (r.keptFor && !r.on ? `<p class="note">Не отмечен: ${Html.text(r.keptFor)} взять сейчас нельзя.</p>` : '') + '</div>';
  }

  /** The day of the move in the plan: today, from tomorrow or overdue. */
  static whenHtml(s, r) {
    const late = r.iso < s.today, tomorrow = r.iso === DateUtil.addDays(s.today, 1);
    const text = late ? `просрочено, в плане ${PlanSummary.dayLabel(r.iso)}` : r.iso > s.today ? (tomorrow ? 'с завтрашнего дня' : `с ${DateUtil.formatDay(r.iso)}`)
      : s.day > s.today ? 'в плане на сегодня' : 'сегодня';
    return `<span class="eu-when${late ? ' late' : ''}">${text}</span>`;
  }

  /** What stops the sending, or who goes together with whom and who is dropped alone. */
  static notesHtml(s) {
    const D = EspnSwapsDialog, bad = text => `<p class="eu-bad">${text}</p>`, over = s.rosterAfter - SLOT_LIMITS.ACTIVE;
    if (s.problem === 'room') return bad(`Не хватает места в составе: отметьте ещё ${D.count(over, D.DROPS)} или снимите столько же игроков в «Взять».`);
    if (s.problem === 'moves') return bad(`Отмечено ${D.count(s.chosenAdds.length, D.ADDS)}, а в туре осталось ходов: ${s.budget.left}. Снимите лишних в «Взять».`);
    if (s.problem === 'many') return bad(`За один раз можно отправить не больше ${EspnSwaps.MAX_REQUESTS} ходов: снимите часть галочек.`);
    const pairs = s.requests.filter(r => r.add && r.drop), alone = s.requests.filter(r => !r.add);
    const first = s.requests.filter(r => r.add && !r.drop).map(r => `<b>${Html.text(r.add.name)}</b>`).join(', ');   // into the free places
    const full = first ? `На свободное место в составе: ${first}. После этого состав будет полным` : 'Состав полный';
    return (pairs.length ? `<p class="note">${full}, поэтому уйдут одним запросом: ${pairs.map(r => `взять <b>${Html.text(r.add.name)}</b> и сбросить <b>${Html.text(r.drop.name)}</b>`).join('; ')}. Если игрока уже забрали, никто не будет сброшен за него.</p>` : '') +
      (alone.length ? `<p class="note">Без замены: ${alone.map(r => `<b>${Html.text(r.drop.name)}</b>`).join(', ')}.</p>` : '') +
      (s.lastDay && !s.mustWait ? `<p class="note">Сегодня последний день тура: в ${D.time(s.next)}, с началом первого матча НХЛ, откроется лимит следующего.</p>` : '');
  }

  static sentence(why) { return Html.text(why[0].toUpperCase() + why.slice(1)) + '.'; }

  /** The sent request in words, with ESPN's answer if there is one. */
  static resultHtml(r, result) {
    const drop = r.drop ? `${r.add ? 'сбросить' : 'Сбросить'} <b>${Html.text(r.drop.name)}</b>` : '';
    const text = [r.add ? `Взять <b>${Html.text(r.add.name)}</b>` : '', drop].filter(Boolean).join(', ');
    return `<div class="eu-day">${text} ` + (!result ? '' : result.ok ? '<span class="tag">сделано</span>' : `<p class="eu-bad">${Html.text(result.error)}</p>`) + '</div>';
  }

  async send() {
    const s = this.swaps, rows = s && s.requests, a = this.app;
    if (this.busy || !rows || !rows.length || s.problem || s.mustWait) return;
    this.busy = true;
    this._draw(rows.map(r => EspnSwapsDialog.resultHtml(r)).join(''), '<span class="note">Отправляю на ESPN, не закрывайте страницу…</span>');
    let out = null, error = '';
    try { out = (await a.liveApi.sendSwaps(EspnSwaps.body(rows))).swaps; } catch (e) { error = e.message; }
    this.busy = false;
    const done = i => (out && out[i]) || { error: 'нет ответа' }, failed = error || rows.some((r, i) => !done(i).ok);
    this._draw((error ? `<p class="eu-bad">Ошибка: ${Html.text(error)}. Часть ходов могла примениться: нажмите «Проверить снова».</p>` : '') +
      rows.map((r, i) => EspnSwapsDialog.resultHtml(r, error ? null : done(i))).join(''),
      (failed ? '<button type="button" data-eu="again">Проверить снова</button>' : '') + EspnDialog.CLOSE);
    this._focusCancel();
    a.liveSync(false);   // the roster, the plan and the lineup as they are now
  }

  onClick(e) {
    const up = e.target.closest('[data-esup]');
    if (!up) return super.onClick(e);
    const id = up.dataset.esup;
    this.swaps.moveUp(+id);
    this._review();
    this._focus('esup', id) || this._focus('eson', id);
  }

  onChange(e) {
    const { eson } = e.target.dataset;
    if (!eson) return;
    this.swaps.set(+eson, e.target.checked);
    this._review();
    this._focus('eson', eson);
  }

  /** Whether there was such an element to focus. */
  _focus(key, value) { const b = this.root.querySelector(`[data-${key}="${value}"]`); if (b) b.focus(); return !!b; }
}
