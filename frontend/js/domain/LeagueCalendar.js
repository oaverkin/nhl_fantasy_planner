// League matchup calendar: each matchup's dates and choosing the weeks for the tabs.
class LeagueCalendar {
  /** @param matchups array of [number, start, end] */
  constructor(matchups) {
    this.matchups = matchups;
    this.byStart = {};
    matchups.forEach(m => { this.byStart[m[1]] = { id: m[0], end: m[2] }; });
  }

  end(weekStart) { return this.byStart[weekStart].end; }

  matchupId(weekStart) { return this.byStart[weekStart] ? this.byStart[weekStart].id : null; }

  /** Calendar length of a matchup in days (not to be confused with the number of game days). */
  lengthOf(weekStart) { return DateUtil.daysBetween(weekStart, this.end(weekStart)) + 1; }

  rangeLabel(weekStart) { return DateUtil.formatRange(weekStart, this.end(weekStart)); }

  /** "Тур 14 (28 Декабря – 3 Января)": the matchup number and dates, month names capitalized. */
  title(weekStart) {
    const range = this.rangeLabel(weekStart).replace(/[а-я]+/g, m => m[0].toUpperCase() + m.slice(1));
    return `Тур ${this.matchupId(weekStart)} (${range})`;
  }

  /** Starts of the matchups shown: `past` finished ones, the current one and the next ones (count with the current),
   *  not past the end of the data. The current one is always there, even without a schedule for it: the page
   *  needs a week to open and to ask the server for fresh data. */
  weeksFrom(today, count, dataEnd, past = 0) {
    const i = this._currentIndex(today, count), current = this.matchups[i];
    return this.matchups.slice(Math.max(0, i - past), i + count).filter(m => m === current || m[2] <= dataEnd).map(m => m[1]);
  }

  /** Start of the first matchup the tabs show once the data is fresh, whatever the data on the page covers now. */
  historyStart(today, count, past) {
    return this.matchups[Math.max(0, this._currentIndex(today, count) - past)][1];
  }

  /** Index of the running (or the next) matchup; after the season, of the first of the last `count` ones. */
  _currentIndex(today, count) {
    const i = this.matchups.findIndex(m => today <= m[2]);
    return i < 0 ? Math.max(0, this.matchups.length - count) : i;
  }

  /** The matchup is over (or there is no such week in the calendar). */
  isPast(weekStart, today) {
    const m = this.byStart[weekStart];
    return !m || m.end < today;
  }

  /** The week from the list that the date falls into. */
  weekContaining(iso, weeks) {
    return weeks.find(w => iso >= w && iso <= this.end(w));
  }
}
