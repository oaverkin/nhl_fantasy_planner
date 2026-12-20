// The week in one line under the title: games in slots, remaining, bench, acquisitions, roster.
// Plus the "what to do" block with the plan's warnings.
class SummaryTiles {
  render(s) {
    const v = (value, bad) => `<b class="${bad ? 'bad' : ''}">${value}</b>`;
    Html.byId('stats').innerHTML =
      `<span>${v(s.total)} игр в слотах</span><span>осталось ${v(s.remaining)}</span>` +
      `<span>на скамейке ${v(s.bench, s.bench)}</span>` +
      `<span title="${s.used} сделано + ${s.planned} в плане">добавлений ${v(s.adds + '/' + s.limit, s.addsOver)}</span>` +
      `<span>в составе ${v(s.activeCount + '/' + SLOT_LIMITS.ACTIVE, s.activeOver)}</span>`;
  }
}

class WarningsBox {
  render(summary, noData) {
    const msgs = summary.warnings();
    if (summary.bench) msgs.push(`${summary.bench} ${summary.bench === 1 ? 'игра уходит' : 'игр уходят'} на скамейку: в эти дни слотов не хватает. Нажмите на дату в шапке таблицы, чтобы увидеть, кто сидит.`);
    if (noData) msgs.unshift('Данных ещё нет: нажмите «Обновить данные с ESPN», чтобы загрузить состав, вейверы и статистику.');
    Html.byId('warn').innerHTML = msgs.length
      ? msgs.map(m => `<div class="todo"><span class="ic r">!</span><div>${m}</div></div>`).join('')
      : '<div class="todo"><span class="ic a">✓</span><div>Замечаний к плану нет</div></div>';
  }
}
