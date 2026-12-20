// Top tiles: games in slots, remaining, bench, acquisitions, roster. Plus the warnings block.
class SummaryTiles {
  render(s) {
    Html.byId('stats').innerHTML =
      `<div class="stat"><b>${s.total}</b><span>игр в слотах</span></div>` +
      `<div class="stat"><b>${s.remaining}</b><span>игр осталось</span></div>` +
      `<div class="stat ${s.bench ? 'bad' : ''}"><b>${s.bench}</b><span>игр на скамейке</span></div>` +
      `<div class="stat ${s.addsOver ? 'bad' : ''}"><b>${s.adds}/${s.limit}</b><span>добавлений (${s.used} сделано + ${s.planned} в плане)</span></div>` +
      `<div class="stat ${s.activeOver ? 'bad' : ''}"><b>${s.activeCount}/${SLOT_LIMITS.ACTIVE}</b><span>в составе (без IR)</span></div>`;
  }
}

class WarningsBox {
  render(summary, noData) {
    const msgs = summary.warnings();
    if (noData) msgs.unshift('Данных ещё нет: нажмите «Обновить данные с ESPN», чтобы загрузить состав, вейверы и статистику.');
    const box = Html.byId('warn');
    box.style.display = msgs.length ? 'block' : 'none';
    box.innerHTML = msgs.join('<br>');
  }
}
