// "What to do" strip above the roster: planned moves of this and the next weeks, a column per day.
// Always about all unfinished weeks, whatever week is selected; hidden while nothing is planned.
class StepsStrip {
  constructor(app) { this.app = app; }

  static get SIGNS() {
    return { drop: ['−', 'r', 'Убрать'], ir: ['IR', 'm', 'Перевести в IR'], unir: ['↑', 'm', 'Вернуть из IR'], add: ['+', 'a', 'Добавить'] };
  }

  render() {
    const days = this.app.planSteps(), card = Html.byId('stepsCard');
    const notice = StepsStrip.noticeHtml(this.app.cancelled, days);
    card.hidden = !days.length && !notice;
    card.innerHTML = card.hidden ? '' : `<h3>Что сделать</h3>${notice}${this.daysHtml(days)}${this.app.canWrite ? StepsStrip.swapsHtml(days) : ''}`;
  }

  /** After a cancel the pressed button is gone: the focus goes to "Вернуть", if it is there. */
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

  /** The columns of days; moves of several matchups are split into parts titled with the matchup. */
  daysHtml(days) {
    const weeks = [...new Set(days.map(d => d.week))], split = weeks.length > 1;
    return weeks.map(week => (split ? `<h4 class="strip-week">${this.app.calendar.title(week)}<small>${this.weekLabel(week)}</small></h4>` : '') +
      `<div class="strip-clip"><div class="strip-days">${days.filter(d => d.week === week).map(d => this.dayHtml(d, split)).join('')}</div></div>`).join('');
  }

  /** The button of the window that makes on ESPN the planned adds and drops whose day has come. */
  static swapsHtml(days) {
    if (!EspnSwaps.moves(days).length) return '';
    return '<div class="swapbar"><button type="button" data-a="espnswaps">Сделать ходы на ESPN</button>' +
      '<span class="note">Покажет ходы на сейчас и спросит подтверждение.</span></div>';
  }

  /** split: the week is named above the day, not beside it. */
  dayHtml(day, split = false) {
    const when = day.late ? 'просрочено' : day.iso === this.app.today ? 'сегодня' : split ? '' : this.weekLabel(day.week);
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
