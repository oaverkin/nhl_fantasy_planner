// Per-matchup acquisition limit: 5/7 per game day (or whatever the ESPN league settings say),
// days without games (holidays) do not count. ESPN rounds to the nearest integer: 4 game days = 2.86 = 3,
// 6 days = 4.29 = 4 (checked against the acquisition history of every team in the league).
class AcquisitionLimit {
  constructor(calendar, data) {
    this.calendar = calendar;
    this.data = data;
  }

  /** How many days of the matchup have games (a day outside the data's schedule counts as a game day). */
  gameDays(weekStart) {
    let count = 0;
    const n = this.calendar.lengthOf(weekStart);
    for (let i = 0; i < n; i++) {
      const d = DateUtil.addDays(weekStart, i);
      if (!this.data.hasSchedule(d) || this.data.schedule.hasAnyGame(d)) count++;
    }
    return count;
  }

  /** Maximum acquisitions: 7 days = 5, 14 days = 10, 6 game days = 4, 4 game days = 3.
   *  If the league sets the limit per matchup (pp = 0), it does not depend on the number of game days. */
  limit(weekStart) {
    const { rate, pp } = this.rule();
    return Math.max(0, Math.round((pp ? this.gameDays(weekStart) * rate : rate) + 1e-9));
  }

  /** The limit rule: from the ESPN league settings, without a sync 5/7 per game day. */
  rule() {
    const a = this.data.acq || {};
    return typeof a.rate === 'number' ? { rate: a.rate, pp: a.pp !== 0 } : { rate: ADDS_PER_GAME_DAY, pp: true };
  }

  /** Week limits { week start: limit }, to notice on sync that a limit changed. */
  limitsOf(weeks) {
    const out = {};
    weeks.forEach(w => { if (this.calendar.byStart[w]) out[w] = this.limit(w); });
    return out;
  }

  /** How many acquisitions are already made in this matchup (per ESPN). */
  used(weekStart) {
    const id = this.calendar.matchupId(weekStart);
    return id == null ? 0 : (this.data.acq.used[String(id)] || 0);
  }
}
