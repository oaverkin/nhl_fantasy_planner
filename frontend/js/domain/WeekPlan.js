// План одной недели: состав с добавлениями, сбросами и IR. Хранится в localStorage.
class WeekPlan {
  constructor(players = []) { this.players = players; }

  /** Текущий состав с ESPN. Игроки, пришедшие в течение недели, считаются с даты прихода;
   *  убранные на этой неделе (drops) остаются в списке «призраками» до дня сброса.
   *  weekEnd нужен для ходов, которые ESPN проведёт завтра: пришедший после конца недели в неё не попадает,
   *  уходящий после её конца играет всю неделю. */
  static fresh(roster, weekStart, drops = [], weekEnd = '9999-12-31') {
    return new WeekPlan([...WeekPlan._rosterRows(roster, weekStart, weekEnd), ...drops.map(g => ({ ...g }))]);
  }

  static _rosterRows(roster, weekStart, weekEnd) {
    return roster.map(p => WeekPlan._fromRoster(p, weekStart, weekEnd)).filter(Boolean);
  }

  /** Строка плана из строки состава или null, если на этой неделе игрока в составе нет. */
  static _fromRoster(p, weekStart, weekEnd = '9999-12-31') {
    if (p.acq && p.acq > weekEnd) return null;
    if (p.out && p.out <= weekStart) return null;
    const row = { ...p, ir0: p.ir, from: (p.acq && p.acq > weekStart) ? p.acq : undefined, added: false, dropped: false };
    delete row.out;
    if (p.out && p.out <= weekEnd) { row.dropped = true; row.dropFrom = p.out; row.locked = true; }   // уже сделано на ESPN
    return row;
  }

  /** Прошедшая неделя как она была на ESPN: состав по дням из боксскоров (lineups: { дата: строки
   *  [имя, поз, команда, слот, сыграл] }). Пришедшие и ушедшие за неделю игроки получают «с дня» и
   *  «убран с дня», смена IR — irAt. Все строки locked: менять прошлое нельзя. null, если данных нет. */
  static fromLineups(week, lineups) {
    const byName = new Map();
    week.days.forEach(({ iso }) => (lineups[iso] || []).forEach(([name, pos, team, slot]) => {
      if (!byName.has(name)) byName.set(name, { name, pos: +pos, team: +team, days: [] });
      byName.get(name).days.push({ iso, ir: slot === IR_SLOT_ID });
    }));
    if (!byName.size) return null;
    return new WeekPlan([...byName.values()].map(({ name, pos, team, days }) => {
      const first = days[0], last = days[days.length - 1];
      const p = { name, pos, team, ir: last.ir, ir0: first.ir, added: false, dropped: false, locked: true };
      if (first.iso > week.firstIso) p.from = first.iso;
      if (last.iso < week.lastIso) { p.dropped = true; p.dropFrom = DateUtil.addDays(last.iso, 1); }
      if (p.ir !== p.ir0) {
        let k = days.length - 1;
        while (k > 0 && days[k - 1].ir === p.ir) k--;
        p.irAt = days[k].iso;
      }
      return p;
    }));
  }

  /** Копия плана, в которой ничего нельзя менять (для прошедшей недели без данных из боксскоров). */
  locked() {
    return new WeekPlan(this.players.map(p => { const q = { ...p, locked: true }; delete q.edit; return q; }));
  }

  /** Добавляет в сохранённый план убранных игроков, которых в нём ещё нет. */
  withDrops(drops) {
    drops.forEach(g => { if (!this.players.some(p => p.name === g.name)) this.players.push({ ...g }); });
    return this;
  }

  /** Переносит сюда то, что запланировано на прошлых неделях (earlier — их планы по порядку):
   *  убранные там игроки здесь уже не показываются, добавленные там числятся в составе с начала недели.
   *  Перенесённые добавления помечены carried: если на прошлой неделе действие отменили,
   *  при следующем вызове всё вернётся к составу ESPN. */
  carryFrom(earlier, roster, weekStart, weekEnd = '9999-12-31') {
    const dropped = new Set(), added = new Map();
    earlier.forEach(w => (w && w.players || []).forEach(p => {
      if (p.locked) return;   // уже случилось на ESPN, состав это учитывает
      if (p.dropped) { dropped.add(p.name); added.delete(p.name); }
      else if (p.added) { added.set(p.name, p); dropped.delete(p.name); }
    }));
    const gone = new Set(roster.filter(r => r.out && r.out <= weekStart).map(r => r.name));   // ушёл на ESPN до недели
    this.players = this.players.filter(p =>
      p.added || p.locked || (!gone.has(p.name) && !dropped.has(p.name) && !(p.carried && !added.has(p.name))));
    WeekPlan._rosterRows(roster, weekStart, weekEnd).forEach(r => {
      if (!dropped.has(r.name) && !this.players.some(p => p.name === r.name)) this.players.push(r);
    });
    added.forEach((p, name) => {
      if (this.players.some(q => q.name === name)) return;
      this.players.push({ name, id: p.id, pos: p.pos, team: p.team, ir: false, ir0: false, added: false, dropped: false, carried: true });
    });
    return this;
  }

  static fromJSON(o) { return o && o.players ? new WeekPlan(o.players) : null; }

  toJSON() { return { players: this.players }; }

  // --- выборки ---
  get kept() { return this.players.filter(p => !p.dropped); }
  get active() { return this.kept.filter(p => !p.ir); }
  get irPlayers() { return this.kept.filter(p => p.ir); }
  /** Добавления из свободных агентов; игрок другой команды (ot, обмен) лимит не тратит. */
  get plannedAdds() { return this.players.filter(p => p.added && !p.dropped && !p.ot).length; }

  has(name) { return this.players.some(p => p.name === name && !p.dropped); }

  // --- действия ---
  add(pool, week, today) {
    if (!pool || this.has(pool.name)) return;
    const p = {
      name: pool.name, id: pool.id, pos: pool.pos, team: pool.team, ir: false, ir0: false,
      added: true, dropped: false, wv: pool.wv, from: week.addFrom(pool, today), edit: 'from',
    };
    if (pool.ot) p.ot = pool.ot;   // игрок другой команды лиги: в план через обмен
    this.players.push(p);
  }

  drop(i, week, today) {
    const p = this.players[i];
    p.dropped = true; p.dropFrom = week.defaultDay(today); p.edit = 'drop';
  }

  undrop(i) {
    const p = this.players[i];
    p.dropped = false; delete p.dropFrom;
    if (p.edit === 'drop') delete p.edit;
  }

  /** Отмена добавления: убирает игрока из плана совсем. */
  remove(i) { this.players.splice(i, 1); }

  toggleIR(i, week, today) {
    const p = this.players[i];
    if (!p.irAt) { p.ir0 = p.ir; p.irAt = week.defaultDay(today); }
    p.ir = !p.ir;
    if (p.ir === p.ir0) { delete p.irAt; if (p.edit === 'ir') delete p.edit; } else p.edit = 'ir';
  }

  /** Ставит дату для того, что игрок «редактирует» сейчас (добавление, сброс или IR). */
  setDay(i, iso) {
    const p = this.players[i];
    if (!p || !p.edit) return;
    if (p.edit === 'from') p.from = iso;
    else if (p.edit === 'drop') p.dropFrom = iso;
    else if (p.edit === 'ir') p.irAt = iso;
  }
}
