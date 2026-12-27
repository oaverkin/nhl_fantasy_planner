// The strip over the roster table: seat everyone who plays, undo the chosen slots, what differs from ESPN.
class LineupBar {
  constructor(app) { this.app = app; }

  render() {
    const a = this.app, box = Html.byId('lineupBar');
    const days = a.week.days.map(d => a.lineupDay(d.iso)).filter(Boolean);   // null: over or not loaded
    box.hidden = !days.length;
    if (box.hidden) return;
    const chosen = a.week.days.some(d => Object.keys(a.moves.day(d.iso)).length);
    box.innerHTML = `<button type="button" class="pri" data-a="lufill" title="Посадить играющих в свободные слоты на все оставшиеся дни тура">Расставить игроков</button>` +
      `<button type="button" data-a="lureset"${chosen ? '' : ' disabled'} title="Вернуть слоты этого тура, как они стоят на ESPN">Отменить перестановки</button>` +
      (a.canWrite ? '<button type="button" data-a="espnupdate" title="Покажет изменения во всех турах и спросит подтверждение">Обновить состав на ESPN</button>' : '') +
      `<span>${LineupBar.text(days, a.canWrite)}</span>` + LineupBar.staleHtml(a.staleMoves);
  }

  /** Which chosen slots are gone because the player was moved on ESPN after that. */
  static staleHtml(list) {
    if (!list.length) return '';
    const slot = EspnLineup.slotName;
    return `<p>На ESPN слот с тех пор поменялся, перестановка в плане убрана: ${list.map(x =>
      `${Html.text(x.name)}, ${DayPanel.dayLong(x.iso)} (в плане ${slot(x.slot)}, на ESPN ${slot(x.espn)})`).join('; ')}.</p>`;
  }

  /** What differs from ESPN; canWrite: the page can send it there. */
  static text(days, canWrite = false) {
    const n = days.map(d => d.rows.filter(r => r.moved).length).filter(Boolean);
    if (n.length) return `Изменено слотов: <b>${n.reduce((x, y) => x + y, 0)}</b>, дней: <b>${n.length}</b>. ${canWrite ? 'На ESPN ещё не отправлено.' : 'Это только план: на ESPN переставьте игроков сами.'}`;
    return days.some(d => d.lost.length) ? 'Есть игроки на скамейке, для которых есть место.' : 'Слоты как на ESPN, лучше не расставить.';
  }
}
