// Adds free agents to the owner's team on ESPN and drops his players for them (backend/roster_writer.py). No waiver
// claims, no trades, no IR moves. A swap is one ESPN transaction: the player is dropped only if the other one is added.
// A player may also be dropped alone.
// Only the site owner may use it: writeSettings in lineup_writer.js. Every rule and message must match the Python version.
import { EspnError } from './espn_client.js';
import { EspnRefused, EspnWriteClient } from './lineup_writer.js';
import { MyTeam } from './my_team.js';
import { ScoringPeriods } from './scoring_periods.js';
import { WAIVER_STATUS } from './settings.js';
import { addDays } from './dates.js';
import { teamName } from './util.js';

const nameOf = (player, pid) => player.fullName || `Игрок ${pid}`;

export class RosterWriter {
  static MAX_SWAPS = 7;     // each one is several requests, and the Worker may make only so many per answer
  static READS = 3;         // how many times the roster is read for a change ESPN has accepted
  static PAUSE_MS = 1500;   // between them

  /** client: reads (EspnClient); writer: post(body). */
  constructor(settings, client, writer = new EspnWriteClient(settings), sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
    this.s = settings;
    this.client = client;
    this.writer = writer;
    this.sleep = sleep;
  }

  /** [[id to add or null, id to drop or null]] from the page's {swaps: [{add, drop}]}; throws if malformed. */
  static parse(body) {
    const swaps = body && typeof body === 'object' ? body.swaps : null;
    if (!Array.isArray(swaps) || !(swaps.length > 0 && swaps.length <= RosterWriter.MAX_SWAPS)) {
      throw new Error(`нужно от 1 до ${RosterWriter.MAX_SWAPS} замен`);
    }
    const rows = swaps.map((x) => (x && typeof x === 'object' ? [x.add ?? null, x.drop ?? null] : [null, null]));
    const ids = rows.flat().filter((i) => i !== null);
    if (!ids.every((i) => Number.isInteger(i) && i > 0) || new Set(ids).size !== ids.length || rows.some(([a, d]) => a === null && d === null)) {
      throw new Error('непонятные замены');
    }
    return rows;
  }

  /** What the page shows before sending: {roster: [[id, name, slot, 1 if ESPN lets me drop him]], used: {matchup: adds
   *  made}, players: {id: {st: free, waivers, taken, mine or none, team: the owner's name}}, day: the date a swap made now
   *  counts from, next: when that becomes the day after (the start of the day's first NHL game, ms) or null, now: the server's time}. */
  async check(ids, now = Date.now()) {
    const { roster, current, used } = await this.read();
    const periods = new ScoringPeriods(await this.client.proSchedule());
    let day = periods.dayOf(current);
    let next = periods.firstGame(current);
    if (day && next && next <= now) { day = addDays(day, 1); next = null; }
    return {
      roster: [...roster].map(([i, { slot, player }]) => [i, nameOf(player, i), slot, player.droppable === false ? 0 : 1]),
      used,
      day,
      next,
      now,
      players: Object.fromEntries([...await this.players(ids)].map(([i, { st, team }]) => [i, team ? { st, team } : { st }])),
    };
  }

  /** Makes parsed swaps one by one: [{ok: 1} or {error: text}] in the same order. A failed swap does not stop
   *  the others, but after one whose result is unknown nothing more is sent. */
  async apply(swaps) {
    const out = [];
    let unknown = '';
    let state = null;
    for (const [add, drop] of swaps) {
      if (unknown) {
        out.push({ error: 'Не отправлено: неизвестно, чем закончилась предыдущая замена.' });
        continue;
      }
      try {
        state = state || await this.read();     // the roster after a swap is the one before the next
        ({ unknown, state } = await this.swap(add, drop, state));
        out.push(unknown ? { error: unknown } : { ok: 1 });
      } catch (e) {
        if (!(e instanceof EspnError)) throw e;
        out.push({ error: e.message });
      }
    }
    return out;
  }

  /** One swap on the roster just read (state). EspnError: it was not made. Returns {unknown: '', state: the new one}
   *  if it was, or the text for an unknown result in unknown. */
  async swap(add, drop, state) {
    const { roster, current } = state;
    if (drop !== null) {
      if (!roster.has(drop)) throw new EspnError('Игрока, которого вы сбрасываете, уже нет в вашем составе.');
      const { player } = roster.get(drop);
      if (player.droppable === false) throw new EspnError(`${nameOf(player, drop)}: ESPN не разрешает сбрасывать этого игрока.`);
    }
    if (add !== null) {                      // read last, right before sending
      const { st, team, name } = (await this.players([add])).get(add);
      if (roster.has(add) || st !== 'free') throw new EspnError(RosterWriter.refusal(roster.has(add) ? 'mine' : st, name, team));
    }
    let failure = null;
    try {
      await this.writer.post(this.body(add, drop, current));
    } catch (e) {
      if (e instanceof EspnRefused || !(e instanceof EspnError)) throw e;
      failure = e;   // after a lost connection the swap may still have been made: the roster tells
    }
    for (let i = 0; i < RosterWriter.READS; i++) {
      if (i) await this.sleep(RosterWriter.PAUSE_MS);
      try {
        state = await this.read();
      } catch (e) {
        if (!(e instanceof EspnError)) throw e;
        return { unknown: `Запрос отправлен, но проверить результат не удалось: ${e.message} Проверьте состав на сайте ESPN.`, state: null };
      }
      const now = state.roster;
      if ((add === null || now.has(add)) && (drop === null || !now.has(drop))) return { unknown: '', state };
    }
    if (failure) return { unknown: `${failure.message} Замена могла примениться позже: проверьте состав на сайте ESPN.`, state: null };
    return { unknown: 'ESPN принял запрос, но состав не поменялся. Проверьте его на сайте ESPN.', state: null };
  }

  static refusal(st, name, team) {
    return {
      mine: `${name} уже в вашем составе.`,
      taken: `${name} уже в команде «${team}».`,
      waivers: `${name} сейчас на вейверах: нужна заявка на сайте ESPN.`,
    }[st] || `${name} сейчас недоступен на ESPN.`;
  }

  /** Map of id to {st, team: the owner's name or '', name} as ESPN has them now. */
  async players(ids) {
    const found = new Map(ids.length ? (((await this.client.playersByIds(ids)) || {}).players || []).map((p) => [p.id, p]) : []);
    const out = new Map();
    let teams = null;
    for (const i of ids) {
      const p = found.get(i) || {};
      const owner = p.onTeamId || 0;
      const st = owner === this.s.teamId ? 'mine' : owner ? 'taken' : p.status === WAIVER_STATUS ? 'waivers' : p.status === 'FREEAGENT' ? 'free' : 'none';
      if (st === 'taken' && !teams) teams = new Map((await this.client.teams()).map((t) => [t.id, teamName(t)]));
      out.set(i, { st, team: st === 'taken' ? teams.get(owner) || `команда ${owner}` : '', name: nameOf(p.player || {}, i) });
    }
    return out;
  }

  /** {roster: Map of player id to {slot, player}, current: ESPN's current period, used: {matchup: adds made}}.
   *  The roster is that of the next period: after the day's first game ESPN makes the changes from the next day. */
  async read() {
    let resp = (await this.client.teamRoster()) || {};
    const status = resp.status || {};
    // the day's first game moves transactionScoringPeriod to the next day, but ESPN takes changes for latestScoringPeriod (409 otherwise)
    const current = status.latestScoringPeriod || status.transactionScoringPeriod;
    if (!current) throw new EspnError('ESPN не отдал состав.');
    const { used } = new MyTeam(this.s, resp, null).acquisitions();
    if (current < (status.finalScoringPeriod || 0)) resp = await this.client.teamRoster(current + 1);
    const entries = (new MyTeam(this.s, resp, null).team.roster || {}).entries || [];
    if (!entries.length) throw new EspnError('ESPN не отдал состав.');
    return {
      roster: new Map(entries.map((e) => [e.playerId, { slot: e.lineupSlotId, player: (e.playerPoolEntry || {}).player || {} }])),
      current,
      used,
    };
  }

  /** The ESPN transaction. A drop alone is a ROSTER one, as in ESPN's own log; FREEAGENT there always has an add. */
  body(add, drop, current) {
    const team = this.s.teamId;
    const items = [];
    if (add !== null) items.push({ playerId: add, type: 'ADD', toTeamId: team });
    if (drop !== null) items.push({ playerId: drop, type: 'DROP', fromTeamId: team });
    return { isLeagueManager: false, teamId: team, memberId: `{${this.s.swid}}`, type: add === null ? 'ROSTER' : 'FREEAGENT', scoringPeriodId: current, executionType: 'EXECUTE', items };
  }
}
