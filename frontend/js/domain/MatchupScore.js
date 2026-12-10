// Счёт матча по категориям, как на ESPN: общий итог W-L-T и значения каждой категории у обеих команд.
class MatchupScore {
  /**
   * Счёт матча, который начинается в weekStart, или null, если его нет (будущий матч или нет данных).
   * { period, me: сторона, op: сторона, results: [1 | 0 | -1 | null для меня по каждой категории] },
   * сторона: { id, name, wlt: [В, П, Н] в матче, rec: [В, П, Н] за сезон или null, seed, vals }.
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

  /** Матч для карточки счёта: выбранной недели, а если у неё счёта нет (будущая), то текущий. */
  static pick(data, calendar, weekStart, today) {
    const own = MatchupScore.of(data, calendar, weekStart);
    if (own) return { start: weekStart, score: own };
    const cur = calendar.matchups.find(m => today >= m[1] && today <= m[2]);
    const score = cur && MatchupScore.of(data, calendar, cur[1]);
    return score ? { start: cur[1], score } : null;
  }

  /** Победила ли сторона (me / op) в категории i: так ESPN подсвечивает клетку. */
  static won(score, who, i) {
    const r = score.results[i];
    return who === 'me' ? r === 1 : r === -1;
  }

  /** «9-5-6» */
  static wltText(a) { return a.join('-'); }

  /** «7-2-1, 1st» — рекорд за сезон и место, как подпись команды на ESPN. */
  static recordText(side) {
    if (!side.rec) return '';
    return side.rec.join('-') + (side.seed ? ', ' + MatchupScore.ordinal(side.seed) : '');
  }

  static ordinal(n) {
    const t = n % 100, s = t >= 11 && t <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
    return n + s;
  }

  /** Значение категории в виде, как на сайте ESPN. */
  static format(label, v) {
    if (v == null) return '-';
    if (label === 'ATOI') {
      const s = Math.floor(v);   // ESPN отбрасывает доли секунды
      return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }
    if (label === 'GAA') return (+v).toFixed(3);
    if (label === 'SV%') return (+v).toFixed(4).replace(/^0/, '');
    return String(Math.round(v * 1000) / 1000);
  }
}
