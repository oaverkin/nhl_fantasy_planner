// ISO date helpers (YYYY-MM-DD). All game dates are US Eastern time (ET).
class DateUtil {
  static parse(iso) { return new Date(iso + 'T12:00:00Z'); }

  static addDays(iso, n) {
    return new Date(DateUtil.parse(iso).getTime() + n * 864e5).toISOString().slice(0, 10);
  }

  static daysBetween(fromIso, toIso) {
    return Math.round((DateUtil.parse(toIso) - DateUtil.parse(fromIso)) / 864e5);
  }

  /** Today's date in ET: a day counts as played once the next one has started in ET. */
  static todayET() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  }

  /** Week day index, Monday = 0. */
  static weekdayIndex(iso) { return (DateUtil.parse(iso).getUTCDay() + 6) % 7; }

  /** Day and month. */
  static formatDay(iso) { const d = DateUtil.parse(iso); return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()]; }

  /** A range of days; the month is written once if it is the same. */
  static formatRange(startIso, endIso) {
    const a = DateUtil.parse(startIso), b = DateUtil.parse(endIso);
    const am = a.getUTCMonth(), bm = b.getUTCMonth();
    return am === bm
      ? a.getUTCDate() + '–' + b.getUTCDate() + ' ' + MONTHS[bm]
      : a.getUTCDate() + ' ' + MONTHS[am] + ' – ' + b.getUTCDate() + ' ' + MONTHS[bm];
  }

  /** Seconds as m:ss, the way ESPN shows ATOI: fractions of a second are dropped (21:39.875 -> 21:39). */
  static minSec(seconds) {
    const s = Math.floor(seconds);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
}
