// NHL teams' game schedule by date (ET).
class Schedule {
  /** @param teams { team id: [abbreviation, [game dates]] } */
  constructor(teams) {
    this.teams = teams;
    this.allDates = new Set();
    for (const k in teams) teams[k][1].forEach(d => this.allDates.add(d));
  }

  abbr(teamId) { return (this.teams[teamId] || ['?'])[0]; }

  /** All teams for a drop-down: [{ id, name }] by English name; an unknown team goes by its abbreviation. */
  teamList() {
    return Object.keys(this.teams).map(id => ({ id: +id, name: NHL_TEAM_NAMES[id] || this.abbr(id) }))
      .sort((x, y) => x.name.localeCompare(y.name, 'en'));
  }

  gameDates(teamId) { return (this.teams[teamId] || ['?', []])[1]; }

  /** Week day numbers (indexes in week.days) when the team plays. */
  gameIndexes(teamId, week) {
    const dates = this.gameDates(teamId), r = [];
    week.days.forEach((d, i) => { if (dates.includes(d.iso)) r.push(i); });
    return r;
  }

  hasAnyGame(iso) { return this.allDates.has(iso); }
}
