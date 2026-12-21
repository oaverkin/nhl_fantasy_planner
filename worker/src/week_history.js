// What has happened since the start of the previous (or this) week (backend/week_history.py).
import { Opponents } from './opponents.js';
import { GOALIE_POSITION_ID, SINGLE_PERIOD_SPLIT } from './settings.js';
import { addDays, etDate } from './dates.js';

export class WeekHistory {
  /** cache: Map {'kind:period': answer} for finished days, shared by all builds; null disables it. */
  constructor(settings, client, packer, periods, cache = null) {
    this.s = settings;
    this.client = client;
    this.packer = packer;
    this.periods = periods;
    this.cache = cache;
    this.boxes = null;
  }

  async get(kind, sp, latest, fetch) {
    if (!this.cache || sp >= latest) return fetch(sp);
    const key = `${kind}:${sp}`;
    if (!this.cache.has(key)) this.cache.set(key, await fetch(sp));
    return this.cache.get(key);
  }

  /** [[date, box score]] from start to today, asked once per build (shared by day stats and lineups). */
  weekBoxes(latest, start, today) {
    if (!this.boxes) {
      const p = Promise.all(this.periods.weekPeriods(latest, start, today).map(
        async ([sp, day]) => [day, await this.get('box', sp, latest, (x) => this.client.boxScore(x))]));
      this.boxes = p;
      p.catch(() => { if (this.boxes === p) this.boxes = null; });   // a failure is asked again, as in Python
    }
    return this.boxes;
  }

  /** {date: {name: [stats..., slot]}}: who of my roster played that day. */
  async dayStats(latest, start, today) {
    const out = {};
    for (const [day, resp] of await this.weekBoxes(latest, start, today)) {
      const rows = this.myDayRows(resp);
      if (Object.keys(rows).length) out[day] = rows;
    }
    return out;
  }

  /** {date: {name: [stats..., slot]}} for yesterday and today: game stats of the team I played that day. */
  async opponentDays(latest, start, today) {
    const out = {};
    for (const [day, resp] of await this.weekBoxes(latest, start, today)) {
      const rows = day >= addDays(today, -1) ? this.opponentRows(resp) : null;
      if (rows && Object.keys(rows).length) out[day] = rows;
    }
    return out;
  }

  /** {name: [stats..., slot]} of the team I play in a day's box score; only that day's matchup has the lineups. */
  opponentRows(resp) {
    for (const m of resp.schedule || []) {
      const sides = [m.home || {}, m.away || {}];
      const ids = sides.map((x) => x.teamId);
      if (!ids.includes(this.s.teamId)) continue;
      const [mine, theirs] = ids[0] === this.s.teamId ? [sides[0], sides[1]] : [sides[1], sides[0]];
      const roster = mine.rosterForCurrentScoringPeriod;
      if (roster && Object.keys(roster).length) return this.dayRows(theirs);
    }
    return {};
  }

  /** {date: {team id: [Opponents.lineupRow rows]}} for past days (today excluded). */
  async lineups(latest, start, today, teamIds) {
    const out = {};
    for (const [day, resp] of await this.weekBoxes(latest, start, today)) {
      if (day >= today) continue;
      for (const m of resp.schedule || []) {
        for (const side of [m.home, m.away]) {
          const tid = (side || {}).teamId;
          const roster = (side || {}).rosterForCurrentScoringPeriod;
          if (teamIds.includes(tid) && roster && Object.keys(roster).length) {
            (out[day] ??= {})[String(tid)] = (roster.entries || []).map(Opponents.lineupRow);
          }
        }
      }
    }
    return out;
  }

  myDayRows(resp) {
    for (const m of resp.schedule || []) {
      const key = ['home', 'away'].find((k) => (m[k] || {}).teamId === this.s.teamId);
      const roster = key ? m[key].rosterForCurrentScoringPeriod : null;
      if (!roster || !Object.keys(roster).length) continue;
      return this.dayRows(m[key]);
    }
    return {};
  }

  /** {name: [stats..., slot]} of a box score side: the players with stats that day. */
  dayRows(side) {
    const rows = {};
    for (const e of ((side || {}).rosterForCurrentScoringPeriod || {}).entries || []) {
      const p = e.playerPoolEntry.player;
      const z = (p.stats || []).find((q) => q.statSplitTypeId === SINGLE_PERIOD_SPLIT && q.stats && Object.keys(q.stats).length);
      if (z) {
        const goalie = p.defaultPositionId === GOALIE_POSITION_ID;
        rows[p.fullName] = [...this.packer.packRow(z.stats, goalie), e.lineupSlotId ?? null];
      }
    }
    return rows;
  }

  /** Players dropped since start who are not on the roster: [name, position, team, drop date, id]. */
  async drops(latest, start, today, onRoster, stats) {
    const periods = this.periods.weekPeriods(latest, start, today);
    const answers = await Promise.all(periods.map(
      ([sp]) => this.get('tr', sp, latest, (x) => this.client.transactions(x))));
    const dropped = new Map();
    for (const resp of answers) {
      for (const t of resp.transactions || []) {
        if (t.status !== 'EXECUTED' || t.teamId !== this.s.teamId) continue;
        const d = etDate(t.processDate || t.proposedDate);
        if (d < start) continue;
        for (const it of t.items || []) {
          if (it.type === 'DROP' && it.fromTeamId === this.s.teamId) dropped.set(it.playerId, d);
        }
      }
    }
    const ids = [...dropped.keys()].filter((i) => !onRoster.has(i));
    if (!ids.length) return [];
    const out = [];
    for (const p of (await this.client.playersByIds(ids)).players || []) {
      const q = p.player;
      const packed = this.packer.pack(q);
      if (packed !== null) stats[q.fullName] = packed;
      out.push([q.fullName, q.defaultPositionId, q.proTeamId, dropped.get(p.id), p.id]);
    }
    return out;
  }
}
