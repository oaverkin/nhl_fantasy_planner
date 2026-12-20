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

  /** The matchup for the score card: the selected week's, or the current one if that week has no score (future). */
  static pick(data, calendar, weekStart, today) {
    const own = MatchupScore.of(data, calendar, weekStart);
    if (own) return { start: weekStart, score: own };
    const cur = calendar.matchups.find(m => today >= m[1] && today <= m[2]);
    const score = cur && MatchupScore.of(data, calendar, cur[1]);
    return score ? { start: cur[1], score } : null;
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
    if (label === 'ATOI') return DateUtil.minSec(v);
    if (label === 'GAA') return (+v).toFixed(3);
    if (label === 'SV%') return (+v).toFixed(4).replace(/^0/, '');
    return String(Math.round(v * 1000) / 1000);
  }
}
