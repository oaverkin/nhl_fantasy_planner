// "What to do" strip above the roster: planned moves of this and the next matchups, a column per day.
// Always about all unfinished matchups, whatever week is selected. Each one folds, those without moves are not listed.
// The button for ESPN belongs to none of them and is always there if the page can write.
class StepsStrip {
  constructor(app) {
    this.app = app;
    this.folds = new Map();   // matchups folded or unfolded by the user: week -> open
  }

  static get SIGNS() {
    return { drop: ['−', 'r', 'Убрать'], ir: ['IR', 'm', 'Перевести в IR'], unir: ['↑', 'm', 'Вернуть из IR'], add: ['+', 'a', 'Добавить'] };
  }

  render() {
    const days = this.app.planSteps(), card = Html.byId('stepsCard');
    const body = StepsStrip.noticeHtml(this.app.cancelled, days) + this.weeksHtml(days) + (this.app.canWrite ? StepsStrip.swapsHtml() : '');
    card.hidden = !body;
    card.innerHTML = body && `<h3>Что сделать</h3>${body}`;
  }

  /** After a cancel the pressed button is gone: the focus goes to "Put back", if it is there. */
  focus() { const b = Html.byId('stepsCard').querySelector('[data-a="steprestore"]'); if (b) b.focus(); }

  /** The message about the move just cancelled, with a way back. If it was to free a place, it also tells that somebody
   *  does not fit now; the line goes away once there is room again. */
  static noticeHtml(c, days) {
    if (!c) return '';
    const what = { drop: 'Отменён сброс', add: 'Отменено добавление', ir: 'Отменён перевод в IR', unir: 'Отменён возврат из IR' }[c.kind], name = `<b>${Html.text(c.name)}</b>`;
    const text = `${what}: ${name}${c.withDrop ? ', вместе с его сбросом' : ''}.`;
    const over = c.kind === 'drop' || c.kind === 'ir' ? days.find(d => d.over) : null;
    const adds = over ? over.steps.filter(s => s.kind === 'add').map(s => `<b>${Html.text(s.player.name)}</b>`).join(', ') : '';
    const full = over ? `<p class="step-full">Не хватает места в составе: ${PlanSummary.dayLabel(over.iso)} будет ${over.over} из ${SLOT_LIMITS.ACTIVE}` +
      `${adds ? `, в этот день приходит ${adds}` : ''}. Запланируйте другой сброс или отмените добавление.</p>` : '';
    return `<div class="step-msg${over ? ' bad' : ''}" role="status"><p>${text}</p>${full}<button type="button" data-a="steprestore">Вернуть</button></div>`;
  }

  /** The matchups with moves one under another, each folds. The nearest one is open until the user folds it. */
  weeksHtml(days) {
    return [...new Set(days.map(d => d.week))].map((week, i) => {
      const own = days.filter(d => d.week === week), open = this.folds.has(week) ? this.folds.get(week) : i === 0;
      return this.headHtml(week, own, open) +
        (open ? `<div class="strip-clip"><div class="strip-days">${own.map(d => this.dayHtml(d)).join('')}</div></div>` : '');
    }).join('');
  }

  /** The matchup's title is the button that folds it. The number of moves and the problems are seen when it is folded too. */
  headHtml(week, days, open) {
    const n = days.reduce((sum, d) => sum + d.steps.length, 0);
    const bad = [days.some(d => d.late) ? 'есть просроченные' : '', days.some(d => d.over) ? 'не хватает места в составе' : ''].filter(Boolean).join(', ');
    return `<h4 class="strip-week"><button type="button" data-a="stepsfold" data-w="${week}" aria-expanded="${open}">` +
      `<span class="strip-ar" aria-hidden="true">${open ? '▾' : '▸'}</span><span>${this.app.calendar.title(week)}</span><small>${this.weekLabel(week)}</small>` +
      `<small>${EspnSwapsDialog.count(n, EspnSwapsDialog.MOVES)}</small>${bad ? `<small class="late">${bad}</small>` : ''}</button></h4>`;
  }

  /** Folds or unfolds a matchup; the choice lasts until the page is reloaded. */
  toggle(week) {
    const find = () => Html.byId('stepsCard').querySelector(`[data-a="stepsfold"][data-w="${week}"]`), b = find();
    if (!b) return;
    this.folds.set(week, b.getAttribute('aria-expanded') !== 'true');
    this.render();
    find().focus();
  }

  /** The button of the window that makes on ESPN the planned adds and drops whose day has come. */
  static swapsHtml() {
    return '<div class="swapbar"><button type="button" data-a="espnswaps">Сделать ходы на ESPN</button>' +
      '<span class="note">Покажет ходы на сейчас и спросит подтверждение.</span></div>';
  }

  dayHtml(day) {
    const when = day.late ? 'просрочено' : day.iso === this.app.today ? 'сегодня' : '';
    return `<div class="sd"><div class="sd-day${day.late ? ' late' : ''}">${PlanSummary.dayLabel(day.iso)}${when ? `<small>${when}</small>` : ''}</div>` +
      day.steps.map(s => this.stepHtml(s, day.week)).join('') + this.overHtml(day) + '</div>';
  }

  /** The red line under a day whose moves leave more players than the roster holds. */
  overHtml(day) {
    if (!day.over) return '';
    return `<div class="step-over">В составе ${day.over} из ${SLOT_LIMITS.ACTIVE}: уберите ещё ${day.over - SLOT_LIMITS.ACTIVE}</div>`;
  }

  weekLabel(week) {
    const a = this.app, n = a.weeks.indexOf(week) - a.weeks.indexOf(a.defaultWeekStart());
    return n <= 0 ? 'эта неделя' : n === 1 ? 'следующая неделя' : `через ${n} нед.`;
  }

  /** week: the start of the week the move is planned on. */
  stepHtml(s, week) {
    const [sign, cls, text] = StepsStrip.SIGNS[s.kind], p = s.player, data = this.app.data;
    return `<div class="step"><span class="step-ic ${cls}" role="img" title="${text}" aria-label="${text}">${sign}</span>` +
      `<span class="step-n">${PlayerCard.link(data, p.name)}${RosterTable.metaHtml(p, data)}</span>${StepsStrip.cancelHtml(s, week)}</div>${this.noteHtml(s)}`;
  }

  /** The cross that takes the move out of the plan. */
  static cancelHtml(s, week) {
    const text = { drop: 'Отменить сброс', add: 'Отменить добавление', ir: 'Отменить перевод в IR', unir: 'Отменить возврат из IR' }[s.kind];
    const name = Html.escapeAttr(s.player.name);
    return `<button type="button" class="step-x" data-a="stepcancel" data-w="${week}" data-kind="${s.kind}" data-name="${name}" title="${text}" aria-label="${text}: ${name}">×</button>`;
  }

  /** The line under an add that is more than one click on ESPN: a trade or a waiver claim. */
  noteHtml(s) {
    const p = s.player, urgent = s.due <= this.app.today;
    if (s.kind !== 'add') return '';
    if (p.ot) return `<div class="step-note">обмен с «${Html.text(p.ot)}»</div>`;
    if (!p.wv) return '';
    return `<div class="step-note${urgent ? ' late' : ''}">заявка на вейверы ${s.due === this.app.today ? 'сегодня' : DateUtil.formatDay(s.due)}</div>`;
  }
}
