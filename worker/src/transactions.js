// The league's transactions for /api/transactions (backend/transactions.py): adds, drops, waivers and trades of all teams.
import { ScoringPeriods } from './scoring_periods.js';
import { addDays, etDate } from './dates.js';

// How a player moved, by ESPN's transaction type. A drop alone comes as ROSTER; the rest of ROSTER is lineup changes
const HOW = { FREEAGENT: 'fa', WAIVER: 'wv', TRADE_ACCEPT: 'tr', ROSTER: '' };
const MOVES = ['ADD', 'DROP', 'TRADE'];

export class TransactionLog {
  static REUSE_MS = 30000;   // a day read while it may still go on (today, yesterday) is asked again after this long
  static AT_ONCE = 6;

  /** teamNames: async function, Map {league team id: name}. */
  constructor(settings, client, teamNames) {
    this.s = settings;
    this.client = client;
    this.teamNames = teamNames;
    this.days = new Map();      // {date the transactions were made on: {t, over, entries}}
    this.players = new Map();   // {player id: [name, position, NHL team]}
  }

  /** {tx, teams, players, trades}: see the Python docstring. */
  async build(start, end, schedule, now) {
    const today = etDate(now);
    const periods = new ScoringPeriods(schedule);
    const first = periods.dayOf(1);
    const days = [];
    if (first) {      // a request for a period outside the season gets the current one's transactions
      const from = addDays(start, -1), to = addDays(end, 1);
      for (let d = from > first ? from : first; d <= to && d <= today; d = addDays(d, 1)) days.push(d);
    }
    await this.read(days, periods, today, now);
    const rows = new Map(days.flatMap((d) => this.days.get(d).entries).map((x) => [x.id, x]));
    const vetoed = new Set([...rows.values()].filter((x) => x.h === 'veto').map((x) => x.r));
    const tx = [...rows.values()].filter((x) => x.h !== 'veto' && !(x.h === 'tr' && vetoed.has(x.r)))
      .map(({ r, ...x }) => x).sort((a, b) => b.t - a.t || (a.id < b.id ? -1 : 1));
    const ids = [...new Set(tx.flatMap((x) => x.m.map((m) => m[0])))].sort((a, b) => a - b);
    await this.name(ids.filter((i) => !this.players.has(i)));
    return {
      tx,
      teams: Object.fromEntries(await this.teamNames()),
      players: Object.fromEntries(ids.filter((i) => this.players.has(i)).map((i) => [i, this.players.get(i)])),
      trades: this.s.espnS2 && this.s.swid ? 1 : 0,
    };
  }

  async read(days, periods, today, now) {
    const ask = days.filter((d) => {
      const kept = this.days.get(d);
      return !kept || !(kept.over || now - kept.t < TransactionLog.REUSE_MS);
    });
    for (let i = 0; i < ask.length; i += TransactionLog.AT_ONCE) {
      await Promise.all(ask.slice(i, i + TransactionLog.AT_ONCE).map(async (d) => {
        const r = await this.client.transactions(periods.periodOf(d));
        this.days.set(d, { t: now, over: d < addDays(today, -1), entries: (r.transactions || []).map(TransactionLog.entry).filter(Boolean) });
      }));
    }
  }

  /** An entry of build() with r, the trade it is about; null for what is not shown: lineups, the draft, claims that failed. */
  static entry(t) {
    const x = { id: t.id ?? null, t: t.processDate || t.proposedDate, h: HOW[t.type], tm: t.teamId ?? null, m: [], r: t.relatedTransactionId ?? null };
    if (t.type === 'TRADE_VETO') return { ...x, h: 'veto' };
    x.m = (t.items || []).filter((i) => MOVES.includes(i.type)).map((i) => [i.playerId, i.fromTeamId || 0, i.toTeamId || 0]);
    // what ESPN answers without keys: the trade was accepted, the players are hidden
    if (t.type === 'TRADE_ACCEPT' && !t.status && !x.m.length) return x;
    return x.h !== undefined && t.status === 'EXECUTED' && x.m.length ? x : null;
  }

  async name(ids) {
    if (!ids.length) return;
    for (const e of (await this.client.playersByIds(ids)).players || []) {
      const p = e.player || {};
      if (p.fullName) this.players.set(e.id || p.id, [p.fullName, p.defaultPositionId ?? null, p.proTeamId ?? null]);
    }
  }
}
