// Matchup score by category, as on ESPN: overall W-L-T and each category's values for both teams.
class MatchupScore {
  /**
   * Score of the matchup starting at weekStart, or null if there is none (a future matchup or no data).
   * { period, me: side, op: side, results: [1 | 0 | -1 | null for me in each category] },
   * side: { id, name, wlt: [W, L, T] in the matchup, rec: [W, L, T] for the season or null, seed, vals }.
   */
  static of(data, calendar, weekStart) {
    const id = calendar.matchupId(weekStart), m = id != null && (data.score.m || {})[String(id)];
    if (!m) return null;
    const rec = data.score.rec || {};
    const side = i => {
      const r = rec[String(m.t[i])];
      const fallback = i ? (data.opp.t[String(m.t[1])] || {}).n || 'Соперник' : data.teamName;
      return { id: m.t[i], name: ((r && r[0]) || fallback).trim(), wlt: m.w[i], rec: r ? r.slice(1, 4) : null,
        seed: r ? r[4] : 0, vals: m.v[i] };
    };
    return { period: id, me: side(0), op: side(1), results: m.r };
  }

  /**
   * A matchup that has not started yet: me against that week's opponent, 0-0-0 and zero in every category,
   * as ESPN shows it before the first game. null if the opponent of that week is unknown.
   */
  static upcoming(data, calendar, weekStart) {
    const id = calendar.matchupId(weekStart), opId = id != null ? data.opp.m[String(id)] : null;
    const team = opId != null && data.opp.t[String(opId)];
    if (!team) return null;
    const rec = data.score.rec || {}, n = MATCHUP_SKATER_LABELS.length + MATCHUP_GOALIE_LABELS.length;
    const side = (tid, fallback) => {
      const r = rec[String(tid)];
      return { id: tid, name: ((r && r[0]) || fallback).trim(), wlt: [0, 0, 0], rec: r ? r.slice(1, 4) : null,
        seed: r ? r[4] : 0, vals: new Array(n).fill(0) };
    };
    return { period: id, me: side(data.teamId, data.teamName), op: side(opId, team.n || 'Соперник'),
      results: new Array(n).fill(null), upcoming: true };
  }

  /**
   * The matchup of the selected week: its score from ESPN, or for a week that is not over and has no score yet
   * a zero score against that week's opponent. That includes the current week before its first game:
   * ESPN keeps the previous matchup as current until then. null when there is nothing to show.
   */
  static pick(data, calendar, weekStart, today) {
    const own = MatchupScore.of(data, calendar, weekStart);
    if (own) return { start: weekStart, score: own };
    const score = calendar.end(weekStart) >= today ? MatchupScore.upcoming(data, calendar, weekStart) : null;
    return score ? { start: weekStart, score } : null;
  }

  /** Whether a side (me / op) won category i: that is how ESPN highlights the cell. */
  static won(score, who, i) {
    const r = score.results[i];
    return who === 'me' ? r === 1 : r === -1;
  }

  /** «9-5-6» */
  static wltText(a) { return a.join('-'); }

  /** "7-2-1, 1st": season record and seed, like the team caption on ESPN. */
  static recordText(side) {
    if (!side.rec) return '';
    return side.rec.join('-') + (side.seed ? ', ' + MatchupScore.ordinal(side.seed) : '');
  }

  static ordinal(n) {
    const t = n % 100, s = t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
    return n + s;
  }

  /** A category value formatted as on the ESPN site. */
  static format(label, v) {
    if (v == null) return '-';
    // ESPN sends GAA as the string "Infinity" while a team's goalies have no minutes yet: shown as zero,
    // like the score of a matchup that has not started
    if (!Number.isFinite(+v)) v = 0;
    if (label === 'ATOI') return DateUtil.minSec(v);
    if (label === 'GAA') return (+v).toFixed(3);
    if (label === 'SV%') return (+v).toFixed(4).replace(/^0/, '');
    return String(Math.round(v * 1000) / 1000);
  }
}
