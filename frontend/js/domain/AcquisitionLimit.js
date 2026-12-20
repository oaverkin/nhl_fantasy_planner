// Лимит добавлений на матч: 5/7 за каждый игровой день (или сколько задано в настройках лиги ESPN),
// дни без игр (праздники) не считаются. ESPN округляет до ближайшего целого: 4 игровых дня = 2,86 = 3,
// 6 дней = 4,29 = 4 (сверено с историей добавлений всех команд лиги).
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

  /** Максимум добавлений: 7 дней = 5, 14 дней = 10, 6 игровых дней = 4, 4 игровых дня = 3.
   *  Если в лиге лимит задан на весь матч (pp = 0), он не зависит от числа игровых дней. */
  limit(weekStart) {
    const { rate, pp } = this.rule();
    return Math.max(0, Math.round((pp ? this.gameDays(weekStart) * rate : rate) + 1e-9));
  }

  /** Правило лимита: из настроек лиги ESPN, а без синхронизации 5/7 за игровой день. */
  rule() {
    const a = this.data.acq || {};
    return typeof a.rate === 'number' ? { rate: a.rate, pp: a.pp !== 0 } : { rate: ADDS_PER_GAME_DAY, pp: true };
  }

  /** Лимиты недель { начало недели: лимит } — чтобы при синхронизации заметить, что лимит изменился. */
  limitsOf(weeks) {
    const out = {};
    weeks.forEach(w => { if (this.calendar.byStart[w]) out[w] = this.limit(w); });
    return out;
  }

  /** Сколько добавлений уже сделано в этом матче (по данным ESPN). */
  used(weekStart) {
    const id = this.calendar.matchupId(weekStart);
    return id == null ? 0 : (this.data.acq.used[String(id)] || 0);
  }
}
