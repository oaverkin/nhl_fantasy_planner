// NHL games of one day (ET game day, as ESPN counts it: a game after midnight in Europe still belongs to it)
// and the fantasy players in each: mine and the opponent's of that day's matchup.
class NhlGames {
  /**
   * Games of the day from the server's game rows (LeagueData.games), each game once:
   * [{ id, start (ms or null), state 0 not started / 1 in progress / 2 final, clock, suffix OT/SO,
   *    home: { team, abbr, goals }, away: { ... } }], by start time.
   */
  static ofDay(data, iso) {
    const byId = new Map();
    Object.entries(data.games || {}).forEach(([team, days]) => {
      const g = days[iso];
      if (!g) return;
      const [abbr, home, id, state, gf, ga, suffix, start, clock] = g;
      if (!byId.has(id)) {
        byId.set(id, { id, start: start || null, state: state || 0, clock: clock || '', suffix: suffix || '', home: null, away: null });
      }
      const game = byId.get(id), side = home ? 'home' : 'away', other = home ? 'away' : 'home';
      game[side] = { team: +team, abbr: data.schedule.abbr(+team), goals: gf || 0 };
      // the other team's row has the same game; until it is read, its side comes from this row
      if (!game[other]) game[other] = { team: null, abbr, goals: ga || 0 };
    });
    return [...byId.values()].sort((x, y) => (x.start || 0) - (y.start || 0) || x.id - y.id);
  }

  /** My roster on that day from the ESPN roster: { name, pos, team, ir }; players gone or not arrived yet left out. */
  static myPlayers(data, iso) {
    return data.roster.filter(p => !(p.acq && p.acq > iso) && !(p.out && p.out <= iso))
      .map(p => ({ name: p.name, pos: p.pos, team: p.team, ir: p.ir }));
  }

  /** A past day's lineup from ESPN box scores ([name, pos, team, slot, played, id] rows) as players. */
  static lineupPlayers(rows) {
    return (rows || []).map(([name, pos, team, slot]) =>
      ({ name, pos: +pos, team: +team, ir: slot === IR_SLOT_ID, bench: slot === BENCH_SLOT_ID, inj: '' }));
  }

  /** Whether today's score should be asked again: a game is on, or one should have started by now. */
  static anyLive(games, now) {
    return games.some(g => g.state === 1 || (g.state === 0 && g.start && g.start <= now));
  }

  /** The opponent's roster rows as players: { name, pos, team, ir, bench, inj }. */
  static oppPlayers(opp) {
    return ((opp && opp.roster) || []).map(([name, pos, team, slot, inj]) =>
      ({ name, pos: +pos, team: +team, ir: slot === IR_SLOT_ID, bench: slot === BENCH_SLOT_ID, inj: inj || '' }));
  }

  /** Players of a game: those whose NHL team plays in it, forwards, defensemen, then goalies. */
  static inGame(game, players) {
    const teams = [game.home.team, game.away.team];
    return players.filter(p => teams.includes(p.team))
      .sort((x, y) => (NhlGames.groupOrder(x) - NhlGames.groupOrder(y)) || x.name.localeCompare(y.name));
  }

  static groupOrder(p) { return { F: 0, D: 1, G: 2 }[PlayerRules.group(p)]; }

  /**
   * What to show for a player: season stats before the game, game stats once it has started.
   * dayRows: { name: [stats..., slot] } of that day (mine or the opponent's). { cells, tag, slot } (cells null without data).
   */
  static statsFor(p, game, dayRows, season) {
    const goalie = PlayerRules.group(p) === 'G';
    const cut = arr => goalie ? arr.slice(0, GOALIE_STAT_LABELS.length) : arr.slice(1, SKATER_STAT_LABELS.length);
    if (game.state) {
      const row = (dayRows || {})[p.name];
      if (row) return { cells: cut(row), tag: 'матч', slot: DayTotals.slotOf(row) };
      return { cells: null, tag: game.state === 2 ? 'не играл' : 'нет данных', slot: null };
    }
    const s = season[p.name];
    return s ? { cells: goalie ? s : s.slice(1), tag: 'сезон', slot: null } : { cells: null, tag: 'нет данных', slot: null };
  }
}
