// Carries the plan over to new ESPN data: what another team took, what changed on the roster.
class PlanMerger {
  /**
   * @param prevPlans { week: WeekPlan } before the refresh
   * @param prevRoster roster before the refresh
   * @param data LeagueData already with the new data
   * @param calendar LeagueCalendar (needed to find the week's dropped players)
   * @param today today (ET): plans of finished weeks are carried as is, without checks
   * @returns { plans, report: Set<string> }
   */
  static merge(prevPlans, prevRoster, data, calendar, today) {
    const report = new Set();
    const nowRoster = new Set(data.roster.map(r => r.name));
    const oldNames = new Set(prevRoster.map(r => r.name));
    const plannedAdds = new Set();
    const plans = {};

    for (const w in prevPlans) {
      const old = prevPlans[w];
      if (!old || !old.players) continue;
      if (today && calendar.isPast(w, today)) { plans[w] = old; continue; }
      const next = WeekPlan.fresh(data.roster, w, data.dropsFor(w, calendar.end(w)), calendar.end(w));
      old.players.forEach(p => {
        if (p.added) {
          PlanMerger._carryAdded(p, next, data, nowRoster, plannedAdds, report, calendar.end(w));
        } else if (p.carried && !next.players.some(x => x.name === p.name)) {
          next.players.push({ ...p });   // added on an earlier week; App.planFor checks it against that week
        } else {
          PlanMerger._carryRoster(p, next, prevRoster);
        }
      });
      plans[w] = next;
    }

    prevRoster.forEach(r => { if (!nowRoster.has(r.name)) report.add(r.name + ': больше не в вашем составе'); });
    data.roster.forEach(r => { if (!oldNames.has(r.name) && !plannedAdds.has(r.name)) report.add(r.name + ': появился в вашем составе'); });
    const wasOut = new Set(prevRoster.filter(r => r.out).map(r => r.name));
    data.roster.forEach(r => { if (r.out && !wasOut.has(r.name)) report.add(r.name + ': убран на ESPN, в составе до ' + DateUtil.formatDay(DateUtil.addDays(r.out, -1)) + ' включительно'); });
    return { plans, report };
  }

  static _carryAdded(p, next, data, nowRoster, plannedAdds, report, weekEnd) {
    const cur = next.players.find(r => r.name === p.name);
    if (p.dropped && cur && cur.dropped && cur.locked) return;   // both the add and the drop are already made on ESPN
    plannedAdds.add(p.name);
    const drop = p.dropped ? { dropped: true, dropFrom: p.dropFrom } : { dropped: false };
    const x = data.findAvailable(p.name);
    if (nowRoster.has(p.name)) {
      report.add(p.name + ': уже в вашем составе на ESPN');
      if (cur && !cur.locked && p.dropped) {   // the planned drop stays, but not before the day he really came
        const first = cur.from ? DateUtil.addDays(cur.from, 1) : '';
        if (drop.dropFrom < first) drop.dropFrom = first;
        if (drop.dropFrom <= weekEnd) Object.assign(cur, drop, { edit: 'drop' });
        else report.add(p.name + ': пришёл в последний день тура, запланированный сброс отменён');
      }
    } else if (x) {
      next.players.push({
        name: x.name, id: x.id || p.id, pos: x.pos, team: x.team, ir: false, ir0: false,
        added: true, ...drop, wv: x.wv, from: p.from, edit: p.edit,
      });
    } else if (p.ot && p.id && data.taken[p.id]) {
      next.players.push({ ...p, ot: data.taken[p.id] });   // taken from another team on purpose, stays
    } else if (p.id && data.taken[p.id]) {
      report.add(p.name + ': забрала команда «' + data.taken[p.id] + '», убран из плана');
    } else report.add(p.name + ': нет среди свободных агентов на ESPN, убран из плана');
  }

  static _carryRoster(p, next, prevRoster) {
    const cur = next.players.find(x => x.name === p.name), base = prevRoster.find(r => r.name === p.name);
    // locked: the move is already made on ESPN, its row and date win over what was planned
    if (!cur || cur.locked) return;
    if (p.dropped) { cur.dropped = true; cur.dropFrom = p.dropFrom; cur.edit = p.edit; }
    if (base && p.ir !== base.ir) {
      cur.ir = p.ir; cur.ir0 = base.ir;
      if (p.irAt) cur.irAt = p.irAt;
      if (p.edit === 'ir') cur.edit = 'ir';
    }
  }
}
