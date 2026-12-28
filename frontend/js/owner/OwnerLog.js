// ESPN's log in the Home section (HomeSection): what ESPN has recorded, a row per change, grouped by matchup.
class OwnerLog {
  /**
   * @param log entries of /api/owner/log: { t, day, on?, mv?: [[name, from, to]], add?, drop?, how?, p: { name: id } }, the newest first
   * @param weeks starts of the matchups to show
   * @returns [{ start, rows: [{ t, day, kind: 'move'|'roster', ... }] }], from the running matchup to the later ones
   */
  static groups(log, weeks, calendar) {
    return [...weeks].sort().map(start => ({
      start,
      rows: log.flatMap(OwnerLog.rows).filter(r => r.on >= start && r.on <= calendar.end(start)).map(r => ({ ...r, late: r.day < start })),
    }));
  }

  /** on: the day the change counts from. Adds and drops made after the day's first game count from the next one. */
  static rows(x) {
    const rows = (x.mv || []).map(([name, from, to]) => ({ kind: 'move', t: x.t, day: x.day, on: x.day, name, from, to, ids: x.p }));
    if (x.add || x.drop) rows.push({ kind: 'roster', t: x.t, day: x.day, on: x.on || x.day, add: x.add || [], drop: x.drop || [], how: x.how, ids: x.p });
    return rows;
  }

  static text(row) {
    const b = n => PlayerCard.boldLink({ idOf: name => (row.ids || {})[name] }, n), names = list => list.map(b).join(', ');
    if (row.kind === 'move') return `${b(row.name)} ${OwnerLog.slot(row.from)} → ${OwnerLog.slot(row.to)}`;
    const add = row.how === 'tr' ? 'Получен' : 'Добавлен', drop = row.how === 'tr' ? 'отдан' : 'убран';
    const s = [row.add.length ? add + OwnerLog._many(row.add) + ' ' + names(row.add) : '', row.drop.length ? drop + OwnerLog._many(row.drop) + ' ' + names(row.drop) : ''].filter(Boolean).join(', ');
    return s[0].toUpperCase() + s.slice(1);
  }

  static _many(list) { return list.length > 1 ? 'ы' : ''; }

  static slot(id) { return SLOT_NAMES[id] || 'вне состава'; }

  /** The game day of the change and how the player came. late: made on the last day of the matchup before. */
  static note(row) {
    const how = { fa: 'свободный агент', wv: 'вейверы', tr: 'обмен' }[row.kind === 'roster' && row.add.length ? row.how : ''];
    return WEEKDAYS[DateUtil.weekdayIndex(row.day)] + ' ' + DateUtil.formatDay(row.day) + (row.late ? ', после начала матчей' : '') + (how ? ' · ' + how : '');
  }

  /** @param only 'roster' (adds and drops) or 'move' (slots) shows these rows alone, '' all. Matchups without adds and drops are left out:
   *  they are made on the day, not ahead, so the later ones are nearly always empty. */
  static html(groups, calendar, only = '') {
    const none = { roster: 'Добавлений и отчислений нет', move: 'Перестановок нет' }[only] || 'Изменений нет';
    const empty = `<p class="note ow-none">${none}</p>`;
    return groups.map(g => ({ start: g.start, rows: g.rows.filter(r => !only || r.kind === only) })).filter(g => g.rows.length || only !== 'roster')
      .map(g => `<div class="ow-sub">${calendar.title(g.start)}${g.rows.length ? ' · ' + g.rows.length : ''}</div>` + (g.rows.map(OwnerLog.rowHtml).join('') || empty)).join('') || empty;
  }

  static rowHtml(row) {
    const [icon, cls] = row.kind === 'move' ? ['⇄', 'a'] : row.add.length ? ['+', 'a'] : ['✕', 'r'];
    return `<div class="ow-ev"><span class="step-ic ${cls}" aria-hidden="true">${icon}</span><div><p>${OwnerLog.text(row)}</p><small>${OwnerLog.note(row)}</small></div>` +
      `<time class="ow-t" datetime="${new Date(row.t).toISOString()}">${OwnerLog.time(row.t)}</time></div>`;
  }

  /** "25.12 12:59" in the reader's own time zone. */
  static time(ms) {
    const d = new Date(ms), two = n => String(n).padStart(2, '0');
    return `${two(d.getDate())}.${two(d.getMonth() + 1)} ${two(d.getHours())}:${two(d.getMinutes())}`;
  }
}
