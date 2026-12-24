// Several matchups ahead: how many games every NHL team has in each, and how many of them on light days.
// Needs only the schedule; free slots are not counted, the roster will change by then.
class NhlOutlook {
  /** Matchups not over yet and fully covered by the schedule; the running one counts from today. */
  constructor(data, calendar, today) {
    const s = data.schedule;
    this.weeks = calendar.matchups.filter(m => m[2] >= today && m[2] <= data.dataEnd)
      .map(([id, start, end]) => ({ id, start, end, from: start < today ? today : start }));
    const roster = data.roster.filter(p => !p.out);
    this.rows = s.teamList().map(t => {
      const dates = s.gameDates(t.id);
      const cells = this.weeks.map(w => {
        const l = dates.filter(iso => iso >= w.from && iso <= w.end);
        return { games: l.length, light: l.filter(iso => s.isLight(iso)).length };
      });
      const sum = k => cells.reduce((n, c) => n + c[k], 0);
      return { id: t.id, name: t.name, abbr: s.abbr(t.id), cells, games: sum('games'), light: sum('light'),
        mine: roster.filter(p => p.team === t.id).length };
    });
    // heat: 0 for the fewest games of the matchup, 1 for the most
    this.weeks.forEach((w, i) => {
      const n = this.rows.map(r => r.cells[i].games), min = Math.min(...n), max = Math.max(...n);
      this.rows.forEach(r => { r.cells[i].heat = max > min ? (r.cells[i].games - min) / (max - min) : 0; });
    });
  }

  /** Rows sorted by name, games, light, mine or a matchup's start date (its games, then its light days). */
  list(sort = 'games') {
    const i = this.weeks.findIndex(w => w.start === sort);
    const value = i >= 0 ? r => r.cells[i].games * 100 + r.cells[i].light : sort === 'name' ? () => 0 : r => r[sort] || 0;
    const tie = sort === 'name' ? () => 0 : (x, y) => y.games - x.games || y.light - x.light;
    return [...this.rows].sort((x, y) => value(y) - value(x) || tie(x, y) || x.name.localeCompare(y.name, 'en'));
  }
}
