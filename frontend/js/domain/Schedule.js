// NHL teams' game schedule by date (ET).
class Schedule {
  /** @param teams { team id: [abbreviation, [game dates]] } */
  constructor(teams) {
    this.teams = teams;
    this.playing = {};   // { date: number of teams playing }
    for (const k in teams) teams[k][1].forEach(d => { this.playing[d] = (this.playing[d] || 0) + 1; });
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

  hasAnyGame(iso) { return !!this.playing[iso]; }

  /** The number of NHL games on a day. */
  gamesOn(iso) { return (this.playing[iso] || 0) / 2; }

  /** A light day: there are games, but at most half of the teams play. */
  isLight(iso) { return this.hasAnyGame(iso) && this.gamesOn(iso) <= LIGHT_DAY_GAMES; }
}
