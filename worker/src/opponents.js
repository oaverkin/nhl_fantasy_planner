// Matchup opponents and their rosters (backend/opponents.py).
import { GOALIE_POSITION_ID, SINGLE_PERIOD_SPLIT } from './settings.js';
import { teamName } from './util.js';

export const INJURY = { OUT: 'OUT', INJURY_RESERVE: 'IR', DAY_TO_DAY: 'DTD', SUSPENSION: 'SUSP' };

export class Opponents {
  static MATCHUPS_BEFORE = 1;
  static MATCHUPS_AHEAD = 3;

  /** rosters: Map {team id: {n, r, s: {name: season stats}}} kept between builds. */
  constructor(settings, client, rosters = new Map(), packer = null) {
    this.s = settings;
    this.client = client;
    this.rosters = rosters;
    this.packer = packer;
  }

  static periods(current) {
    const out = [];
    for (let p = Math.max(1, current - Opponents.MATCHUPS_BEFORE); p < current + Opponents.MATCHUPS_AHEAD; p++) out.push(p);
    return out;
  }

  /** {m: {matchup: opponent id}, t: {id: {n, r}}, p: {date: {id: lineup}}}; see the Python docstring. */
  async build(current, historyLineups, schedule, refreshAll = true, stats = null) {
    if (!current) return {};
    const wanted = Opponents.periods(current);
    const opp = {};
    for (const m of schedule.schedule || []) {
      const mp = m.matchupPeriodId;
      if (!wanted.includes(mp)) continue;
      const ids = ['home', 'away'].map((k) => (m[k] || {}).teamId);
      if (ids.includes(this.s.teamId)) {
        const other = ids.find((i) => i !== this.s.teamId);
        if (other) opp[String(mp)] = other;
      }
    }
    const need = new Set(Object.values(opp));
    const now = opp[String(current)];
    for (const tid of [...this.rosters.keys()]) if (!need.has(tid)) this.rosters.delete(tid);
    const ask = [...need].sort((a, b) => a - b).filter((tid) => refreshAll || tid === now || !this.rosters.has(tid));
    const ids = [this.s.teamId, ...[...need].sort((a, b) => a - b)];
    // rosters and past lineups are independent: asked together
    const [teamsRead, lineups] = await Promise.all([
      Promise.all(ask.map((tid) => this.team(tid))),
      historyLineups(ids),
    ]);
    ask.forEach((tid, i) => { if (teamsRead[i]) this.rosters.set(tid, teamsRead[i]); });
    const teams = {};
    for (const t of need) if (this.rosters.has(t)) teams[String(t)] = { n: this.rosters.get(t).n, r: this.rosters.get(t).r };
    // the opponents' season stats come in the same roster answer
    if (stats) {
      for (const t of [...need].sort((a, b) => a - b)) {
        for (const [name, row] of Object.entries((this.rosters.get(t) || {}).s || {})) if (!(name in stats)) stats[name] = row;
      }
    }
    return { m: opp, t: teams, p: lineups };
  }

  async team(teamId) {
    const t = ((await this.client.teamLineup(teamId)).teams || []).find((x) => x.id === teamId);
    if (!t) return null;
    const entries = (t.roster || {}).entries || [];
    const season = {};
    if (this.packer) for (const e of entries) this.packer.put(season, e.playerPoolEntry.player);
    return { n: teamName(t), r: entries.map(Opponents.rosterRow), s: season };
  }

  /** [name, position, NHL team, slot, injury, player id] from the current lineup. */
  static rosterRow(entry) {
    const p = entry.playerPoolEntry.player;
    return [p.fullName, p.defaultPositionId, p.proTeamId ?? null, entry.lineupSlotId ?? null,
      INJURY[p.injuryStatus] || '', entry.playerId || p.id];
  }

  /** [name, position, NHL team, slot, played 1/0, player id]: a past day's lineup from the box score. */
  static lineupRow(entry) {
    const p = entry.playerPoolEntry.player;
    const z = (p.stats || []).find((q) => q.statSplitTypeId === SINGLE_PERIOD_SPLIT && q.stats && Object.keys(q.stats).length);
    const played = !!z && (p.defaultPositionId !== GOALIE_POSITION_ID || !!z.stats['0']);
    return [p.fullName, p.defaultPositionId ?? null, p.proTeamId ?? null, entry.lineupSlotId ?? null, played ? 1 : 0,
      entry.playerId || p.id];
  }
}
