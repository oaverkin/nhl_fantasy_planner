// Which players are expanded (the stats row is shown) and the "+" / "−" buttons.
// Expansion is kept per list ('r' is the roster; the free agents show stats in columns): the same player
// can be in both lists, and expanding him in one must not open the other.
class StatsToggle {
  constructor() { this.open = new Set(); }

  key(name, ctx) { return ctx + '|' + name; }

  has(name, ctx) { return this.open.has(this.key(name, ctx)); }

  toggle(name, ctx) {
    const k = this.key(name, ctx);
    this.open.has(k) ? this.open.delete(k) : this.open.add(k);
  }

  allOpen(names, ctx) { return names.length > 0 && names.every(n => this.has(n, ctx)); }

  /** Expand everyone in the list, or collapse if all are expanded already. */
  toggleAll(names, ctx) {
    const wasAllOpen = this.allOpen(names, ctx);
    names.forEach(n => wasAllOpen ? this.open.delete(this.key(n, ctx)) : this.open.add(this.key(n, ctx)));
  }

  /** The "+" / "−" button next to the name. */
  buttonHtml(name, ctx) {
    return `<button type="button" class="sx" data-a="stat" data-c="${ctx}" data-name="${Html.escapeAttr(name)}" title="Статистика сезона">${this.has(name, ctx) ? '−' : '+'}</button>`;
  }

  /** Captions of the expand/collapse-all stats buttons. */
  updateAllButtons(rosterNames, agentNames) {
    const label = (names, ctx) => this.allOpen(names, ctx) ? 'Свернуть статы всех' : 'Раскрыть статы всех';
    const r = Html.byId('openRoster'), f = Html.byId('openFA');
    if (r) r.textContent = label(rosterNames, 'r');
    if (f) f.textContent = label(agentNames, 'f');
  }
}
