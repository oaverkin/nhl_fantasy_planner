// NHL teams' games for the coming weeks: opponent, home/away, score (backend/game_results.py).
import { BOARD_URL } from './settings.js';
import { addDays, etDate } from './dates.js';

/** Public NHL scoreboard for a day: {game id: [state 0/1/2, {team: [goals, home 1/0]}, OT/SO, clock of a game in progress]}. */
export class Scoreboard {
  constructor(fetchFn = (...a) => fetch(...a)) {
    this.fetch = fetchFn;
    this.requests = 0;
  }

  async get(day) {
    let j;
    try {
      this.requests++;
      const r = await this.fetch(BOARD_URL + day.replaceAll('-', ''), { headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      j = await r.json();
    } catch (e) {
      console.warn(`NHL scoreboard for ${day} not loaded: ${e.message}`);
      return {};
    }
    const out = {};
    for (const e of j.events || []) {
      try {
        const scores = {};
        for (const x of e.competitions[0].competitors) {
          const side = [parseInt(x.score || 0, 10) || 0, x.homeAway === 'home' ? 1 : 0];
          scores[x.homeAway] = side;
          scores[String((x.team || {}).id)] = side;
        }
        const status = e.status.type;
        const state = { pre: 0, in: 1, post: 2 }[status.state] ?? 0;
        const detail = status.shortDetail || '';
        const suffix = detail.includes('SO') ? 'SO' : detail.includes('OT') ? 'OT' : '';
        out[String(e.id)] = [state, scores, suffix, state === 1 ? detail : ''];
      } catch (err) { /* a malformed game is skipped */ }
    }
    return out;
  }
}

export class GameResults {
  /** past: Map {date: scoreboard} for days before yesterday, whose scores are final. */
  constructor(scoreboard = new Scoreboard(), past = new Map()) {
    this.scoreboard = scoreboard;
    this.past = past;
  }

  async board(day, today) {
    if (day >= addDays(today, -1)) return this.scoreboard.get(day);
    if (!this.past.has(day)) {
      const board = await this.scoreboard.get(day);
      if (!Object.keys(board).length) return board;   // not cached: asked again next time
      this.past.set(day, board);
    }
    return this.past.get(day);
  }

  /** {team id: {date: [opponent, home 1/0, game id, state, own goals, opponent's goals, OT/SO, start ms, clock]}} */
  async build(proSchedule, start, end, today) {
    for (const old of [...this.past.keys()]) if (old < start) this.past.delete(old);
    const days = [];
    for (let d = start; d <= (today < end ? today : end); d = addDays(d, 1)) days.push(d);
    const results = Object.assign({}, ...(await Promise.all(days.map((d) => this.board(d, today)))));
    return GameResults.rows(proSchedule, start, end, results);
  }

  /** Today's games only, as build() gives them: one scoreboard request, the cache of past days untouched. */
  async today(proSchedule, today) {
    return GameResults.rows(proSchedule, today, today, await this.scoreboard.get(today));
  }

  static rows(proSchedule, start, end, results) {
    const teams = proSchedule.settings.proTeams;
    const abbr = new Map(teams.map((t) => [t.id, t.abbrev]));
    const games = {};
    for (const t of teams) {
      for (const gl of Object.values(t.proGamesByScoringPeriod || {})) {
        for (const m of gl) {
          const day = etDate(m.date);
          if (!(start <= day && day <= end)) continue;
          let home = m.homeProTeamId === t.id;
          const opp = abbr.get(home ? m.awayProTeamId : m.homeProTeamId) ?? '?';
          const r = results[String(m.id)];
          let row;
          if (r) {
            // the scoreboard knows which side the team is on: ESPN's fantasy schedule sometimes swaps them
            const own = r[1][String(t.id)] || r[1][home ? 'home' : 'away'] || [0, home ? 1 : 0];
            const other = r[1][own[1] ? 'away' : 'home'] || [0, 0];
            home = !!own[1];
            row = [opp, home ? 1 : 0, m.id, r[0], own[0], other[0], r[2], m.date ?? null, r.length > 3 ? r[3] : ''];
          } else {
            row = [opp, home ? 1 : 0, m.id, 0, 0, 0, '', m.date ?? null, ''];
          }
          (games[String(t.id)] ??= {})[day] = row;
        }
      }
    }
    return games;
  }
}
