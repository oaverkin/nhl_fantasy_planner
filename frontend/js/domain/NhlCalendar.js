// NHL calendar of a matchup: every NHL team's games by day against the free slots of my plan.
// Needs nothing beyond the synced data: the schedule, the opponents (LeagueData.games) and the week's plan.
class NhlCalendar {
  /**
   * @param players  the week's plan players (they fill the slots)
   * @param opponent the matchup opponent's players (NhlGames.oppPlayers)
   */
  constructor({ data, calc, week, players, opponent = [], today }) {
    this.data = data;
    this.week = week;
    const past = iso => iso < today, s = data.schedule;
    /** Days: games is the number of NHL games; room says whether one more F, D or G would get a slot. */
    this.days = week.days.map((x, d) => {
      const games = s.gamesOn(x.iso), slots = calc.day(players, d);
      return {
        ...x, games, past: past(x.iso), today: x.iso === today,
        light: s.isLight(x.iso),
        open: games > 0 && !past(x.iso),
        room: SlotCalculator.roomFor(slots), freeSk: slots.freeSk, freeG: slots.freeG,
        // my players with a game: forwards, defensemen, goalies, and how many of them do not fit into the slots
        F: slots.F, D: slots.D, G: slots.G, overSk: slots.benchSk, overG: slots.benchG,
      };
    });
    const active = players.filter(p => !p.dropped);
    this.rows = s.teamList().map(t => this._row(t, active, opponent));
  }

  /** gain: games in slots a free agent of the team would add from today, as «Прирост» in the free agent list. */
  _row(team, mine, theirs) {
    const s = this.data.schedule, played = s.gameDates(team.id);
    const cells = this.days.map(d => {
      if (!played.includes(d.iso)) return null;
      const g = this.data.gameOf(team.id, d.iso);
      return {
        opp: g ? g[0] : '', home: g ? !!g[1] : true,          // no opponents: the optional part of the data failed
        second: played.includes(DateUtil.addDays(d.iso, -1)),  // the second game in two days
        room: d.past ? null : d.room,
      };
    });
    const left = cells.filter(c => c && c.room), count = k => left.filter(c => c.room[k]).length;
    return {
      id: team.id, name: team.name, abbr: s.abbr(team.id), cells,
      games: cells.filter(Boolean).length,
      light: cells.filter((c, d) => c && c.room && this.days[d].light).length,
      gain: { F: count('F'), D: count('D'), G: count('G') },
      mine: mine.filter(p => p.team === team.id), theirs: theirs.filter(p => p.team === team.id),
    };
  }

  /** The better of a forward's and a defenseman's gain: they differ only when one position and UTIL are full. */
  static skaterGain(row) { return Math.max(row.gain.F, row.gain.D); }

  /** Rows of the teams that play on every one of the days, sorted: name, games, light, mine, theirs, sk or g. */
  list(days = [], sort = 'sk') {
    const idx = days.map(iso => this.days.findIndex(d => d.iso === iso));
    const value = {
      games: r => r.games, light: r => r.light, mine: r => r.mine.length, theirs: r => r.theirs.length,
      sk: NhlCalendar.skaterGain, g: r => r.gain.G,
    }[sort] || (() => 0);
    const tie = sort === 'name' ? () => 0
      : (x, y) => NhlCalendar.skaterGain(y) - NhlCalendar.skaterGain(x) || y.games - x.games;
    return this.rows.filter(r => idx.every(i => r.cells[i]))
      .sort((x, y) => value(y) - value(x) || tie(x, y) || x.name.localeCompare(y.name, 'en'));
  }
}
