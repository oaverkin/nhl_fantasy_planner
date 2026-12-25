// "What to do" strip above the roster: planned moves of this and the next weeks, a column per day.
// Always about all unfinished weeks, whatever week is selected; hidden while nothing is planned.
class StepsStrip {
  constructor(app) { this.app = app; }

  static get SIGNS() {
    return { drop: ['−', 'r', 'Убрать'], ir: ['IR', 'm', 'Перевести в IR'], unir: ['↑', 'm', 'Вернуть из IR'], add: ['+', 'a', 'Добавить'] };
  }

  render() {
    const days = this.app.planSteps(), card = Html.byId('stepsCard');
    card.hidden = !days.length;
    card.innerHTML = days.length
      ? `<h3>Что сделать</h3><div class="strip-clip"><div class="strip-days">${days.map(d => this.dayHtml(d)).join('')}</div></div>${this.app.canWrite ? StepsStrip.swapsHtml(days, this.app.today) : ''}` : '';
  }

  /** The button that makes the adds and drops on ESPN: only on their day, before it the day is named. */
  static swapsHtml(days, today) {
    const later = EspnSwaps.later(days, today)[0], due = EspnSwaps.due(days, today).length;
    if (!due && !later) return '';
    return `<div class="swapbar"><button type="button" data-a="espnswaps"${due ? '' : ' disabled'}>Сделать замены на ESPN</button>` +
      `<span class="note">${due ? 'Покажет список и спросит подтверждение.' : `Можно будет ${DateUtil.formatDay(later.iso)}: ESPN делает замену сразу.`}</span></div>`;
  }

  dayHtml(day) {
    const when = day.late ? 'просрочено' : day.iso === this.app.today ? 'сегодня' : this.weekLabel(day.week);
    return `<div class="sd"><div class="sd-day${day.late ? ' late' : ''}">${PlanSummary.dayLabel(day.iso)}<small>${when}</small></div>` +
      day.steps.map(s => this.stepHtml(s)).join('') + this.overHtml(day) + '</div>';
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

  stepHtml(s) {
    const [sign, cls, text] = StepsStrip.SIGNS[s.kind], p = s.player, data = this.app.data;
    return `<div class="step"><span class="step-ic ${cls}" role="img" title="${text}" aria-label="${text}">${sign}</span>` +
      `<span class="step-n">${PlayerCard.link(data, p.name)}${RosterTable.metaHtml(p, data)}</span></div>${this.noteHtml(s)}`;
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
