// Лимит добавлений на матч: 5/7 за каждый игровой день, дни без игр (праздники) не считаются.
class AcquisitionLimit {
  constructor(calendar, data) {
    this.calendar = calendar;
    this.data = data;
  }

  /** Сколько дней матча имеют игры (вне расписания из данных считаем день игровым). */
  gameDays(weekStart) {
    let count = 0;
    const n = this.calendar.lengthOf(weekStart);
    for (let i = 0; i < n; i++) {
      const d = DateUtil.addDays(weekStart, i);
      if (!this.data.hasSchedule(d) || this.data.schedule.hasAnyGame(d)) count++;
    }
    return count;
  }

  /** Максимум добавлений, округление вниз: 7 дней = 5, 14 дней = 10, 4 игровых дня = 2. */
  limit(weekStart) {
    return Math.max(0, Math.floor(this.gameDays(weekStart) * ADDS_PER_GAME_DAY + 1e-9));
  }

  /** Сколько добавлений уже сделано в этом матче (по данным ESPN). */
  used(weekStart) {
    const id = this.calendar.matchupId(weekStart);
    return id == null ? 0 : (this.data.acq.used[String(id)] || 0);
  }
}
