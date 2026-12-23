// My fantasy team from ESPN's team roster answer (backend/my_team.py).
import { EspnError } from './espn_client.js';
import { INJURY } from './opponents.js';
import { IR_SLOT_ID } from './settings.js';
import { etDate } from './dates.js';
import { teamName } from './util.js';

export class MyTeam {
  constructor(settings, resp, packer) {
    this.s = settings;
    this.resp = resp;
    this.packer = packer;
    this.team = this.find(resp);
    if (!this.team) throw new EspnError(`Команда ${settings.teamId} не найдена. Проверьте TEAM_ID в настройках Worker.`);
  }

  find(resp) {
    return ((resp || {}).teams || []).find((t) => t.id === this.s.teamId) || null;
  }

  get name() { return teamName(this.team); }

  get entries() { return this.team.roster.entries; }

  playerIds() {
    return new Set(this.entries.filter((e) => 'playerId' in e).map((e) => e.playerId));
  }

  /** {cur: current matchup period, used: {matchup: acquisitions made}}. */
  acquisitions() {
    const tc = this.team.transactionCounter || {};
    return { cur: (this.resp.status || {}).currentMatchupPeriod ?? null, used: tc.matchupAcquisitionTotals || {} };
  }

  /** [name, position, NHL team, IR 1/0, acquired date, left date or '', injury, player id]: today's roster
   *  plus the changes ESPN applies tomorrow. */
  roster(stats, nextResp, tomorrow) {
    const out = this.entries.map((e) => this.row(e, stats));
    const entries = ((this.find(nextResp) || {}).roster || {}).entries;
    if (!entries || !entries.length) return out;
    const todayIds = new Set(this.entries.map((e) => e.playerId));
    const nextIds = new Set(entries.map((e) => e.playerId));
    this.entries.forEach((e, i) => { if (!nextIds.has(e.playerId)) out[i][5] = tomorrow; });
    for (const e of entries) {
      if (!todayIds.has(e.playerId)) {
        const row = this.row(e, stats);
        row[4] = tomorrow;
        out.push(row);
      }
    }
    return out;
  }

  row(e, stats) {
    const p = e.playerPoolEntry.player;
    this.packer.put(stats, p);
    const acquired = e.acquisitionDate ? etDate(e.acquisitionDate) : '';
    return [p.fullName, p.defaultPositionId, p.proTeamId, e.lineupSlotId === IR_SLOT_ID ? 1 : 0, acquired, '',
      INJURY[p.injuryStatus] || '', e.playerId || p.id];
  }
}

/** Acquisition limit rule from the league settings: {rate, pp}; {} without a per-matchup limit. */
export async function acquisitionRule(client) {
  const a = ((await client.leagueSettings()).settings || {}).acquisitionSettings || {};
  const rate = a.matchupAcquisitionLimit;
  if (typeof rate !== 'number' || rate < 0) return {};
  return { rate, pp: a.matchupLimitPerScoringPeriod ? 1 : 0 };
}
