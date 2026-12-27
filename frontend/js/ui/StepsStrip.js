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
      ? `<h3>Что сделать</h3>${this.daysHtml(days)}${this.app.canWrite ? StepsStrip.swapsHtml(days) : ''}` : '';
  }

  /** The columns of days; moves of several matchups are split into parts titled with the matchup. */
  daysHtml(days) {
    const weeks = [...new Set(days.map(d => d.week))], split = weeks.length > 1;
    return weeks.map(week => (split ? `<h4 class="strip-week">${this.app.calendar.title(week)}<small>${this.weekLabel(week)}</small></h4>` : '') +
      `<div class="strip-clip"><div class="strip-days">${days.filter(d => d.week === week).map(d => this.dayHtml(d, split)).join('')}</div></div>`).join('');
  }

  /** The button that makes the planned adds and drops on ESPN, whatever their day. */
  static swapsHtml(days) {
    if (!EspnSwaps.moves(days).length) return '';
    return '<div class="swapbar"><button type="button" data-a="espnswaps">' + EspnSwapsDialog.titleOf(EspnSwaps.onlyDrops(days)) + '</button>' +
      '<span class="note">Покажет список и спросит подтверждение.</span></div>';
  }

  /** split: the week is named above the day, not beside it. */
  dayHtml(day, split = false) {
    const when = day.late ? 'просрочено' : day.iso === this.app.today ? 'сегодня' : split ? '' : this.weekLabel(day.week);
    return `<div class="sd"><div class="sd-day${day.late ? ' late' : ''}">${PlanSummary.dayLabel(day.iso)}${when ? `<small>${when}</small>` : ''}</div>` +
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
