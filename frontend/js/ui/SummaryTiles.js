// The week in one line under the title: games in slots, remaining, bench, acquisitions, roster.
// Plus the "notes" card with the plan's warnings.
class SummaryTiles {
  /** names: { iso: [player names on the bench] } for past days, from ESPN box scores. */
  render(s, names = {}) {
    const v = (value, bad) => `<b class="${bad ? 'bad' : ''}">${value}</b>`;
    const benchTitle = s.benchDays.map(x => `${DateUtil.formatDay(x.iso)}: ` +
      ((names[x.iso] || []).join(', ') || `${x.sk + x.g} ${x.g && !x.sk ? 'вратарь' : 'игр.'}`)).join('\n');
    const worst = s.worstDay;   // a day on the way is over the limit even if the week ends within it
    Html.byId('stats').innerHTML =
      `<span>${v(s.total)} игр в слотах</span><span>осталось ${v(s.remaining)}</span>` +
      `<span title="${Html.text(benchTitle).replace(/"/g, '&quot;')}">на скамейке ${v(s.bench, s.benchAhead)}</span>` +
      SummaryTiles.addsHtml(s) +
      `<span>в составе ${v((worst ? worst.n : s.activeCount) + '/' + SLOT_LIMITS.ACTIVE, worst || s.activeOver)}` +
      `${worst ? ` (${PlanSummary.shortLabel(worst.iso)})` : ''}</span>`;
  }

  /** Acquisitions with the planned ones, out of the limit, and how many of them are already made on ESPN. */
  static addsHtml(s) {
    return `<span title="${s.used} сделано на ESPN + ${s.planned} в плане">добавлений ` +
      `<b class="${s.addsOver ? 'bad' : ''}">${s.adds}/${s.limit}</b> (на ESPN ${s.used})</span>`;
  }
}

class WarningsBox {
  render(summary, noData) {
    const msgs = summary.warnings();
    if (noData) msgs.unshift('Данных ещё нет: нажмите «Обновить данные с ESPN», чтобы загрузить состав, вейверы и статистику.');
    Html.byId('warn').innerHTML = WarningsBox.html(msgs);
  }

  /** The notes, also in the Home section. msgs: plain texts; markup: makes HTML of one. */
  static html(msgs, markup = Html.text) {
    return msgs.length
      ? msgs.map(m => `<div class="todo"><span class="ic r">!</span><div>${markup(m)}</div></div>`).join('')
      : '<div class="todo"><span class="ic a">✓</span><div>Замечаний к плану нет</div></div>';
  }
}
