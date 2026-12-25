// Maps ESPN scoring periods to ET dates (backend/scoring_periods.py).
import { addDays, dayNum, etDate, isoOf } from './dates.js';

export class ScoringPeriods {
  /** Period number = date - offset; the offset comes from the game schedule, not from today. */
  constructor(proSchedule) {
    this.schedule = proSchedule;
    const counts = new Map();
    for (const t of proSchedule.settings.proTeams) {
      for (const [sp, games] of Object.entries(t.proGamesByScoringPeriod || {})) {
        for (const g of games) {
          const k = dayNum(etDate(g.date)) - parseInt(sp, 10);
          counts.set(k, (counts.get(k) || 0) + 1);
        }
      }
    }
    this.offset = null;
    let best = 0;
    for (const [k, n] of counts) if (n > best) { best = n; this.offset = k; }
  }

  periodOf(day) {
    return this.offset === null ? null : dayNum(day) - this.offset;
  }

  /** The date of a scoring period, or null without a schedule. */
  dayOf(period) {
    return this.offset === null ? null : isoOf(period + this.offset);
  }

  /** When the period's first NHL game starts (ms), or null if there are no games. */
  firstGame(period) {
    const starts = this.schedule.settings.proTeams.flatMap((t) => ((t.proGamesByScoringPeriod || {})[period] || []).map((g) => g.date));
    return starts.length ? Math.min(...starts) : null;
  }

  /** {NHL team id: [abbreviation, [ET dates with a game from start to end]]}. */
  gameDays(start, end) {
    const teams = {};
    for (const t of this.schedule.settings.proTeams) {
      const days = new Set();
      for (const games of Object.values(t.proGamesByScoringPeriod || {})) {
        for (const g of games) {
          const d = etDate(g.date);
          if (start <= d && d <= end) days.add(d);
        }
      }
      if (days.size) teams[String(t.id)] = [t.abbrev, [...days].sort()];
    }
    return teams;
  }

  /** [[period, date]] from start to today, but not past ESPN's latestScoringPeriod. */
  weekPeriods(latest, start, today) {
    if (!latest || this.offset === null) return [];
    const out = [];
    for (let d = start; d <= today; d = addDays(d, 1)) {
      const sp = dayNum(d) - this.offset;
      if (sp <= latest) out.push([sp, d]);
    }
    return out;
  }
}
