// Работа с датами в формате ISO (ГГГГ-ММ-ДД). Все даты игр считаются по времени США (ET).
class DateUtil {
  static parse(iso) { return new Date(iso + 'T12:00:00Z'); }

  static addDays(iso, n) {
    return new Date(DateUtil.parse(iso).getTime() + n * 864e5).toISOString().slice(0, 10);
  }

  static daysBetween(fromIso, toIso) {
    return Math.round((DateUtil.parse(toIso) - DateUtil.parse(fromIso)) / 864e5);
  }

  /** Сегодняшняя дата по ET: день считается сыгранным, когда по ET наступил следующий. */
  static todayET() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  }

  /** Индекс дня недели, понедельник = 0. */
  static weekdayIndex(iso) { return (DateUtil.parse(iso).getUTCDay() + 6) % 7; }

  /** «20 декабря». */
  static formatDay(iso) { const d = DateUtil.parse(iso); return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()]; }

  /** «7–13 декабря» или «30 ноября – 6 декабря». */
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
