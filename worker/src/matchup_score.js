// Matchup score by category (backend/matchup_score.py).
import { teamName } from './util.js';

const CATEGORY_IDS = [13, 14, 16, 15, 17, 38, 39, 22, 25, 27, 28, 29, 31, 32, 33, 1, 6, 7, 10, 11];
const RESULT = { WIN: 1, LOSS: -1, TIE: 0 };
const MATCHUPS_BEFORE = 1;

export class MatchupScore {
  static SIZE = CATEGORY_IDS.length;

  constructor(settings) {
    this.s = settings;
  }

  /** {m: {matchup: {t, w, v, r}}, rec: {id: [name, W, L, T, seed]}}; schedule is the matchups() answer. */
  build(current, schedule) {
    if (!current) return {};
    const periods = [];
    for (let p = Math.max(1, current - MATCHUPS_BEFORE); p <= current; p++) periods.push(p);
    const out = {};
    for (const m of schedule.schedule || []) {
      const mp = m.matchupPeriodId;
      const sides = [m.home || {}, m.away || {}];
      const ids = sides.map((x) => x.teamId);
      if (!periods.includes(mp) || !ids.includes(this.s.teamId)) continue;
      if (ids[0] !== this.s.teamId) sides.reverse();
      const [mine, theirs] = sides.map(MatchupScore.score);
      if (!mine.scoreByStat || !Object.keys(mine.scoreByStat).length) continue;
      out[String(mp)] = {
        t: sides.map((x) => x.teamId ?? null),
        w: [mine, theirs].map((c) => [c.wins || 0, c.losses || 0, c.ties || 0]),
        v: [mine, theirs].map(MatchupScore.values),
        r: CATEGORY_IDS.map((k) => RESULT[(mine.scoreByStat[String(k)] || {}).result] ?? null),
      };
    }
    return Object.keys(out).length ? { m: out, rec: MatchupScore.records(schedule.teams || []) } : {};
  }

  /** The live score with today's games when ESPN has it, otherwise finished days only. */
  static score(side) {
    const live = side.cumulativeScoreLive || {};
    return live.scoreByStat && Object.keys(live.scoreByStat).length ? live : (side.cumulativeScore || {});
  }

  static values(score) {
    const by = score.scoreByStat || {};
    return CATEGORY_IDS.map((k) => (by[String(k)] || {}).score ?? null);
  }

  static records(teams) {
    const rec = {};
    for (const t of teams) {
      const o = (t.record || {}).overall || {};
      rec[String(t.id)] = [teamName(t), o.wins || 0, o.losses || 0, o.ties || 0, t.playoffSeed || 0];
    }
    return rec;
  }
}
