// The tasks of the Home section (HomeSection): what is planned but not on ESPN yet, and what else needs a look. Worked out with the
// planner's own classes, so it says the same as the plan on the main page. Nothing is saved from here.
class OwnerTasks {
  static STATUS_DAYS = 7;    // a changed status is news for this long

  /**
   * @param d { data: LeagueData, plans: { week: WeekPlan }, moves: LineupMoves, status: { name: { was, t } } }; plans and moves as saved
   * @param weeks starts of the matchups to look at, the running one first
   * @returns { planned, todo, full, weeks }: [{ kind, key, week, day, ... }], see text(); full: days with players on the bench as all slots are taken;
   *  weeks: [{ start, week, plan }], the matchups with their plans on the fresh roster (for OwnerSummary)
   */
  static build(d, weeks, calendar, today, now = Date.now()) {
    const { data, moves } = d;
    Object.keys(data.lineups).forEach(iso => moves.settle(iso, data.lineups[iso]));
    const { plans } = PlanMerger.merge(d.plans, OwnerTasks.savedRoster(d.plans), data, calendar, today);
    const list = weeks.map(start => ({ start, week: new Week(start, calendar), plan: WeekPlan.forWeek(start, { plans, weeks, data, calendar, today }) }));
    const steps = PlanSteps.days(list, data.roster, today).flatMap(day => day.steps.map(s => ({
      kind: s.kind, key: `${s.kind}|${day.week}|${s.player.name}`, week: day.week, day: day.iso, name: s.player.name, due: s.due, late: s.late, wv: !!s.player.wv, ot: s.player.ot || '',
    })));
    const slots = [], bench = [], full = [];
    list.forEach(({ start, week, plan }) => week.days.forEach(({ iso }) => {
      const mine = PlanLineup.day(data, plan.players, iso, today, week.firstIso, moves.day(iso));
      if (!mine) return;
      const up = EspnUpdate.day(mine, moves.day(iso));
      up.changes.forEach(c => slots.push({ kind: 'mv', key: `mv|${iso}|${c.name}|${c.to}`, week: start, day: iso, name: c.name, from: c.from, to: c.to, blocked: up.blocked }));
      // on ESPN's bench with a game, unless the plan already seats him or lets him go
      const sits = mine.rows.filter(r => r.espn === BENCH_SLOT_ID && r.slot === BENCH_SLOT_ID && r.plays && !r.out && !r.started);
      const add = (list, kind, lost) => {
        const names = sits.filter(r => r.lost === lost).map(r => r.name).sort();
        if (names.length) list.push({ kind, key: `${kind}|${iso}|${names.join(',')}`, week: start, day: iso, names, room: Math.min(names.length, mine.best - mine.real) });
      };
      add(bench, 'bench', true);
      add(full, 'full', false);
    }));
    return { planned: [...steps, ...slots], todo: [...bench, ...OwnerTasks.injuries(d, steps, weeks[0], today, now)], full, weeks: list };
  }

  /** The roster the plans were saved with, for PlanMerger: rows that are not planned adds. */
  static savedRoster(plans) {
    const rows = new Map();
    Object.values(plans).forEach(w => w.players.forEach(p => { if (!p.added && !p.carried && !p.locked) rows.set(p.name, { ...p, ir: !!p.ir0 }); }));
    return [...rows.values()];
  }

  /** Changed injury statuses, players who may go to a free IR slot, and healthy ones still in it. */
  static injuries({ data, status }, steps, week, today, now) {
    const busy = new Set(steps.map(s => s.name)), free = SLOT_LIMITS.IR - data.roster.filter(r => r.ir).length;
    return data.roster.filter(r => !busy.has(r.name) && !r.out).flatMap(r => {
      const inj = data.injuryOf(r.name), x = status[r.name], news = !!x && now - x.t < OwnerTasks.STATUS_DAYS * 86400000;
      const canIR = !r.ir && free > 0 && (inj === 'OUT' || inj === 'IR'), back = r.ir && (!inj || inj === 'DTD');
      if (!canIR && !back && !(news && inj)) return [];
      const next = data.schedule.gameDates(r.team).find(iso => iso >= today) || today;
      return [{ kind: 'inj', key: `inj|${r.name}|${inj}`, week, day: next, name: r.name, inj, was: x ? x.was : null, t: x ? x.t : null, canIR, back }];
    });
  }

  /** Adds the times and sorts: the planned by when it was planned, the newest first; the rest by the game day.
   *  times: { key: ms }; a status change has its own time. */
  static order({ planned, todo, full }, times) {
    const timed = list => list.map(x => ({ ...x, t: x.t || times[x.key] || 0 }));
    const byDay = (a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : b.t - a.t);
    return { planned: timed(planned).sort((a, b) => b.t - a.t || byDay(a, b)), todo: timed(todo).sort(byDay), full: timed(full).sort(byDay) };
  }

  // --- markup ---
  /** @param data LeagueData with the players' ids: their names open the player cards */
  static text(x, data) {
    const b = n => PlayerCard.boldLink(data, n), tag = (inj, cls) => `<span class="ow-tag ${cls}">${Html.text(inj)}</span>`;
    if (x.kind === 'mv') return `${b(x.name)} ${EspnLineup.slotName(x.from)} → ${EspnLineup.slotName(x.to)}`;
    if (x.kind === 'bench') return `${x.names.map(b).join(', ')} на скамейке, а место есть`;
    if (x.kind === 'full') return `${x.names.map(b).join(', ')} на скамейке, все места заняты`;
    if (x.kind !== 'inj') return `${{ add: x.ot ? 'Обменять' : 'Добавить', drop: 'Убрать', ir: 'Перевести в IR', unir: 'Вернуть из IR' }[x.kind]} ${b(x.name)}`;
    const cls = x.inj === 'DTD' ? 'k' : 'b', was = x.was === null ? '' : `, был ${x.was || 'здоров'}`;
    const s = `${b(x.name)} ${x.was === null ? '' : 'теперь '}${x.inj ? tag(x.inj, cls) : 'здоров'}${was}`;
    return x.back ? s + ', а стоит в IR' : s;
  }

  static note(x, calendar, today) {
    const day = WEEKDAYS[DateUtil.weekdayIndex(x.day)] + ' ' + DateUtil.formatDay(x.day), tour = 'тур ' + calendar.matchupId(x.week);
    const parts = { mv: [day, tour, x.blocked], bench: [day, tour, x.names && x.names.length > x.room ? `мест: ${x.room}` : ''], full: [day, tour] }[x.kind];
    if (parts) return parts.filter(Boolean).join(' · ');
    if (x.kind === 'inj') return [x.canIR ? 'можно перевести в слот IR и освободить место' : x.back ? 'можно вернуть в состав' : '', (x.day === today ? 'играет сегодня' : 'ближайшая игра ' + day)].filter(Boolean).join(' · ');
    const how = x.kind === 'add' && x.ot ? `обмен с «${x.ot}»` : x.kind === 'add' && x.wv ? 'заявка на вейверы ' + (x.due === today ? 'сегодня' : DateUtil.formatDay(x.due)) : 'делается на сайте ESPN';
    return ['с ' + day, tour, how].join(' · ');
  }

  /** Where the task is done: the plan opened at the matchup and the day, or my team on ESPN. league and team: ids. */
  static links(x, league, team) {
    const plan = `#plan/${x.week}`, espn = [`https://fantasy.espn.com/hockey/team?leagueId=${league}&teamId=${team}`, 'ESPN'];
    if (x.kind === 'mv') return [[`${plan}/${x.day}`, 'Отправить']];
    if (x.kind === 'bench') return [[`${plan}/${x.day}`, 'Исправить']];
    if (x.kind === 'full') return [[`${plan}/${x.day}`, 'К дню']];
    return [[plan, x.kind === 'inj' ? 'К составу' : 'К плану'], ...(x.kind !== 'inj' || x.canIR || x.back ? [espn] : [])];
  }

  static rowHtml(x, ctx) {
    const plan = !['bench', 'full', 'inj'].includes(x.kind);
    const [icon, cls] = { mv: ['⇄', 'a'], add: ['+', 'a'], drop: ['−', 'r'], ir: ['IR', 'm'], unir: ['↑', 'm'], bench: ['!', 'r'], full: ['Б', 'm'], inj: ['i', x.inj && x.inj !== 'DTD' ? 'r' : 'm'] }[x.kind];
    const tags = (plan ? ' <span class="ow-tag a">только в плане</span>' : '') + (x.late ? ' <span class="ow-tag b">просрочено</span>' : '');
    const time = x.t ? `<time datetime="${new Date(x.t).toISOString()}">${OwnerLog.time(x.t)}</time>` : '';
    return `<div class="ow-ev${plan ? ' ow-plan' : ''}"><span class="step-ic ${cls}" aria-hidden="true">${icon}</span><div><p>${OwnerTasks.text(x, ctx.data)}${tags}</p>` +
      `<small>${Html.text(OwnerTasks.note(x, ctx.calendar, ctx.today))}</small></div><div class="ow-t">${time}<span class="ow-go">` +
      OwnerTasks.links(x, ctx.league, ctx.team).map(([href, text]) => (href[0] === '#' ? `<a href="${href}">${text}</a>` : `<a href="${href}" target="_blank" rel="noopener">${text} ↗</a>`)).join('') + '</span></div></div>';
  }

  /** @param ctx { calendar, today, league, team, data }; only: 'planned', 'todo' or 'full' shows one part, '' all */
  static html({ planned, todo, full }, ctx, only = '') {
    const part = (name, title, list) => (list.length && (!only || only === name) ? `<div class="ow-sub">${title} · ${list.length}</div>` + list.map(x => OwnerTasks.rowHtml(x, ctx)).join('') : '');
    const html = part('planned', 'Запланировано, но не сделано на ESPN', planned) + part('todo', 'Обратите внимание, сначала ближайшие игры', todo) + part('full', 'На скамейке, мест нет', full);
    if (html) return html;
    const none = planned.length + todo.length + full.length ? { planned: 'Всё запланированное уже сделано на ESPN', todo: 'Исправлять нечего', full: 'Все, кто играет, стоят в слотах или место для них есть' }[only] : 'Задач нет: на ESPN всё как в плане';
    return `<p class="note ow-none">${none}</p>`;
  }
}
