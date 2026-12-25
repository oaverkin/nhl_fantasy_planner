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
      `<button type="button" data-a="lureset"${chosen ? '' : ' disabled'} title="Вернуть слоты этого тура, как они стоят на ESPN">Вернуть как на ESPN</button>` +
      `<span>${LineupBar.text(days)}</span>`;
  }

  /** «Изменено слотов: 6, дней: 2. На ESPN их нужно переставить самому.» */
  static text(days) {
    const n = days.map(d => d.rows.filter(r => r.moved).length).filter(Boolean);
    if (n.length) return `Изменено слотов: <b>${n.reduce((x, y) => x + y, 0)}</b>, дней: <b>${n.length}</b>. Это только план: на ESPN переставьте игроков сами.`;
    return days.some(d => d.lost.length) ? 'Есть игроки на скамейке, для которых есть место.' : 'Слоты как на ESPN, лучше не расставить.';
  }
}
