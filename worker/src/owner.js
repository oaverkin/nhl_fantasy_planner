// The site owner's sections of the page (/api/owner/*), only in the cloud and only for the site owner: what ESPN has recorded for his team (OwnerLog)
// and the results of the season's matchups (OwnerResults). ESPN is only read. What cannot change any more is kept in D1,
// so opening the panel costs a few ESPN requests.
import { ScoringPeriods } from './scoring_periods.js';
import { MatchupScore } from './matchup_score.js';
import { ensureTable } from './db.js';
import { teamName } from './util.js';
import { addDays, dayNum, etDate, isoOf } from './dates.js';
import { accessEnabled } from './settings.js';

/** The request is from the site owner: signed in through Access (so never on pull request previews) with OWNER_EMAIL. */
export function isOwner(env, who) {
  const owner = String(env.OWNER_EMAIL || '').trim().toLowerCase();
  return !!(accessEnabled(env) && owner && who && who.email === owner);
}

const SCHEMA = 'CREATE TABLE IF NOT EXISTS owner_cache (kind TEXT NOT NULL, k TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (kind, k))';
const ROWS_AT_ONCE = 25;      // D1 takes at most 100 values in a statement

/** JSON values in D1 by kind and key, for one team's season. */
export class OwnerCache {
  constructor(db, settings) {
    if (!db) throw new Error('У Worker нет базы D1 (привязка DB в wrangler.jsonc)');
    this.db = db;
    this.team = `${settings.leagueId}:${settings.teamId}:${settings.season}`;
  }

  /** Map {key: value} of a kind. */
  async all(kind) {
    await ensureTable(this.db, SCHEMA);
    const { results } = await this.db.prepare('SELECT k, body FROM owner_cache WHERE kind = ?').bind(`${this.team}:${kind}`).all();
    return new Map(results.map((r) => [r.k, JSON.parse(r.body)]));
  }

  /** Saves [[key, value]]. */
  async put(kind, rows) {
    await ensureTable(this.db, SCHEMA);
    for (let i = 0; i < rows.length; i += ROWS_AT_ONCE) {
      const part = rows.slice(i, i + ROWS_AT_ONCE);
      await this.db.prepare(`INSERT OR REPLACE INTO owner_cache (kind, k, body) VALUES ${part.map(() => '(?, ?, ?)').join(', ')}`)
        .bind(...part.flatMap(([k, v]) => [`${this.team}:${kind}`, k, JSON.stringify(v)])).run();
    }
  }
}

const HOW = { FREEAGENT: 'fa', WAIVER: 'wv', TRADE_ACCEPT: 'tr' };   // ROSTER and FUTURE_ROSTER have lineup items only

/** Lineup changes, adds, drops and trades of my team that ESPN has carried out, wherever they were made. */
export class OwnerLog {
  static DAYS_AT_ONCE = 10;
  static PLAYERS_AT_ONCE = 40;

  constructor(settings, client, cache) {
    this.s = settings;
    this.client = client;
    this.cache = cache;
  }

  /** [{t, day, on?, mv?: [[name, from slot, to slot]], add?: [names], drop?: [names], how?, p: {name: ESPN id}}], the newest first: changes for
   *  the days from..to. t: when it was made (ms), day: the game day it is for, on: the day its adds and drops count from if it is a later one.
   *  ESPN lists transactions by the day they were MADE (scoringPeriodId of the request), whatever day they are for, so all
   *  days up to `to` are needed; the finished ones come from D1. */
  async build(from, to, now = Date.now()) {
    const today = etDate(now);
    const offset = await this.offset();
    const days = await this.cache.all('log');
    const missing = [];
    for (let d = isoOf(offset + 1); d <= to && d <= today; d = addDays(d, 1)) if (!(days.get(d) || [{}]).every((x) => x.p)) missing.push(d);   // p: saved before the ids came
    for (let i = 0; i < missing.length; i += OwnerLog.DAYS_AT_ONCE) {
      const part = missing.slice(i, i + OwnerLog.DAYS_AT_ONCE);
      const answers = await Promise.all(part.map((d) => this.client.transactions(dayNum(d) - offset)));
      const rows = await this.pack(part.map((d, j) => [d, answers[j]]), offset);
      for (const [d, list] of rows) days.set(d, list);
      // yesterday is read again: ESPN's day may end later than the calendar one
      await this.cache.put('log', rows.filter(([d]) => d < addDays(today, -1)));
    }
    const seen = new Map();
    const inside = (d) => d >= from && d <= to;
    for (const list of await this.counted([...days.values()], today)) for (const x of list) if (inside(x.day) || inside(x.on || x.day)) seen.set(x.id, x);
    return [...seen.values()].sort((a, b) => b.t - a.t || (a.day < b.day ? 1 : -1)).map(({ id, ...x }) => x);
  }

  /** The same lists with `on`: adds and drops made after the day's first NHL game count from the next day, so on the last day of a
   *  matchup they go into the next one. ESPN still gives them the day they were made. */
  async counted(lists, today) {
    const roster = (x) => x.how !== undefined;
    let first = await this.cache.all('first');      // {day: start of its first game (ms) or null}
    if (lists.some((list) => list.some((x) => roster(x) && !first.has(x.day)))) {
      const periods = new ScoringPeriods(await this.client.proSchedule());
      const rows = [];
      for (let p = 1; periods.dayOf(p) !== null && periods.dayOf(p) <= today; p++) rows.push([periods.dayOf(p), periods.firstGame(p)]);
      const fresh = rows.filter(([d]) => !first.has(d));
      first = new Map([...first, ...fresh]);
      await this.cache.put('first', fresh);
    }
    return lists.map((list) => list.map((x) => (roster(x) && first.get(x.day) && x.t >= first.get(x.day) ? { ...x, on: addDays(x.day, 1) } : x)));
  }

  /** Day number of the day before ESPN's scoring period 1. Kept in D1: it takes the whole NHL schedule to find out. */
  async offset() {
    const kept = (await this.cache.all('season')).get('offset');
    if (kept) return kept;
    const { offset } = new ScoringPeriods(await this.client.proSchedule());
    if (offset === null) throw new Error('в расписании НХЛ нет игр');
    await this.cache.put('season', [['offset', offset]]);
    return offset;
  }

  /** [[made on, ESPN's answer]] -> [[made on, entries with ids]]. */
  async pack(answers, offset) {
    const team = this.s.teamId;
    const rows = answers.map(([d, r]) => [d, (r.transactions || []).filter((t) => t.status === 'EXECUTED' && t.type !== 'DRAFT'
      && (t.items || []).some((i) => (i.type === 'LINEUP' ? t.teamId === team : [i.fromTeamId, i.toTeamId].includes(team))))]);
    const names = await this.names(rows.flatMap(([, list]) => list.flatMap((t) => t.items.map((i) => i.playerId))));
    const name = (i) => names.get(i.playerId) || `игрок ${i.playerId}`;
    return rows.map(([d, list]) => [d, list.map((t) => {
      const x = { id: t.id, t: t.processDate || t.proposedDate, day: isoOf(t.scoringPeriodId + offset) };
      const mv = t.items.filter((i) => i.type === 'LINEUP' && i.fromLineupSlotId !== i.toLineupSlotId);
      const add = t.items.filter((i) => i.type !== 'LINEUP' && i.toTeamId === team);
      const drop = t.items.filter((i) => i.type !== 'LINEUP' && i.fromTeamId === team);
      x.p = Object.fromEntries(t.items.filter((i) => names.has(i.playerId)).map((i) => [names.get(i.playerId), i.playerId]));
      if (mv.length) x.mv = mv.map((i) => [name(i), i.fromLineupSlotId, i.toLineupSlotId]);
      if (add.length) x.add = add.map(name);
      if (drop.length) x.drop = drop.map(name);
      if (add.length || drop.length) x.how = HOW[t.type] || '';
      return x;
    }).filter((x) => x.mv || x.how !== undefined)]);
  }

  async names(ids) {
    const list = [...new Set(ids)];
    const out = new Map();
    for (let i = 0; i < list.length; i += OwnerLog.PLAYERS_AT_ONCE) {
      const r = await this.client.playersByIds(list.slice(i, i + OwnerLog.PLAYERS_AT_ONCE));
      for (const p of r.players || []) out.set(p.id, p.player.fullName);
    }
    return out;
  }
}

/** The season's matchups up to the running one. */
export class OwnerResults {
  constructor(settings, client, cache) {
    this.s = settings;
    this.client = client;
    this.cache = cache;
  }

  /** {team: my team's name, r: [[matchup, opponent, won, lost, tied categories, result]]}: result is 1, 0, -1 or null while
   *  it runs. current: the running matchup's number. The last finished one is read again: ESPN corrects stats afterwards. */
  async build(current) {
    const kept = await this.cache.all('results');
    const known = (await this.cache.all('season')).get('team');
    const need = [];
    for (let p = 1; p <= current; p++) if (!kept.has(String(p))) need.push(p);
    const data = await this.client.matchups(need);
    const teams = new Map((data.teams || []).map((t) => [t.id, teamName(t)]));
    const team = teams.get(this.s.teamId) || known || '';
    for (const m of data.schedule || []) {
      const row = need.includes(m.matchupPeriodId) ? this.row(m, teams) : null;
      if (row) kept.set(String(row[0]), row);
    }
    await this.cache.put('results', [...kept].filter(([p, row]) => need.includes(+p) && +p < current - 1 && row[5] !== null));
    if (team !== known) await this.cache.put('season', [['team', team]]);
    return { team, r: [...kept.values()].filter((x) => x[0] <= current).sort((a, b) => a[0] - b[0]) };
  }

  row(m, teams) {
    const side = ['home', 'away'].find((k) => (m[k] || {}).teamId === this.s.teamId);
    if (!side) return null;
    const c = MatchupScore.score(m[side]);
    const opp = (m[side === 'home' ? 'away' : 'home'] || {}).teamId;
    const result = { HOME: side === 'home' ? 1 : -1, AWAY: side === 'away' ? 1 : -1, TIE: 0 }[m.winner] ?? null;
    return [m.matchupPeriodId, teams.get(opp) || '', c.wins || 0, c.losses || 0, c.ties || 0, result];
  }
}
