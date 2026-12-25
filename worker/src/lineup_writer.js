// The only module of the Worker that changes anything on ESPN (backend/lineup_writer.py): moves the owner's players
// between lineup slots, bench included. It never adds, drops or trades players and never touches IR.
// Only the site owner may use it, for one team: see writeSettings. Every rule and message must match the Python version.
import { EspnError } from './espn_client.js';
import { ScoringPeriods } from './scoring_periods.js';
import { BENCH_SLOT_ID, ESPN_WRITE_API, LINEUP_SLOTS, accessEnabled, settingsFor } from './settings.js';
import { etDate, parseIso } from './dates.js';

/** The settings to write with ({leagueId, teamId, season, espnS2, swid}), or null if this request may not write.
 *  All of it must hold: sign-in through Access is on (so never on pull request previews, which are open), the e-mail is
 *  OWNER_EMAIL, the chosen team is the default one, and the owner's ESPN keys are set. The e-mail and the keys are
 *  secrets of the Worker (OWNER_EMAIL, OWNER_ESPN_S2, OWNER_SWID); reading for everyone goes on without keys. */
export function writeSettings(env, who) {
  const owner = String(env.OWNER_EMAIL || '').trim().toLowerCase();
  const c = who && who.choice;
  if (!accessEnabled(env) || !owner || who.email !== owner || !c) return null;
  if (c.league !== Number(env.LEAGUE_ID) || c.team !== Number(env.TEAM_ID)) return null;
  const espnS2 = String(env.OWNER_ESPN_S2 || '').trim();
  const swid = String(env.OWNER_SWID || '').replace(/[{}\s]/g, '');
  return espnS2 && swid ? { ...settingsFor(env, c.league, c.team), espnS2, swid } : null;
}

const KEYS_HINT = 'Обновите секреты OWNER_ESPN_S2 и OWNER_SWID в настройках Worker.';

/** POST of a transaction to ESPN's write host, as the ESPN site does it. */
export class EspnWriteClient {
  static TIMEOUT_MS = 30000;

  constructor(settings, fetchFn = (...a) => fetch(...a)) {
    this.s = settings;
    this.fetch = fetchFn;
    this.url = `${ESPN_WRITE_API}${settings.season}/segments/0/leagues/${settings.leagueId}/transactions/`;
  }

  async post(body) {
    // checked here because the error of a header that cannot be sent may quote it
    if (![this.s.espnS2, this.s.swid].every((k) => /^[\x21-\x3a\x3c-\x7e]+$/.test(k))) {
      throw new EspnError(`Ключи ESPN записаны с ошибкой. ${KEYS_HINT}`);
    }
    let r;
    try {
      r = await this.fetch(this.url, {
        method: 'POST',
        body: JSON.stringify(body),
        redirect: 'manual',   // the keys go to ESPN's write host only
        signal: AbortSignal.timeout(EspnWriteClient.TIMEOUT_MS),
        headers: {
          Cookie: `espn_s2=${this.s.espnS2}; SWID={${this.s.swid}}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Fantasy-Source': 'kona',
          'X-Fantasy-Platform': 'espn-fantasy-web',
          'User-Agent': 'Mozilla/5.0',
        },
      });
    } catch (e) {
      throw new EspnError(`Нет ответа ESPN: ${e.message}`);
    }
    if (r.status === 401 || r.status === 403) throw new EspnError(`ESPN отклонил ключи (${r.status}). ${KEYS_HINT}`);
    if (!r.ok) throw new EspnError(`ESPN не принял изменения (${r.status})${await EspnWriteClient.reason(r)}`);
    try { await r.text(); } catch (e) { /* what was really applied is read back from the roster */ }
  }

  /** ESPN's own explanation from the error answer, if there is one. */
  static async reason(r) {
    let text = '';
    try { text = ((await r.json()).messages || [''])[0] || ''; } catch (e) { /* not JSON */ }
    return text ? `: ${String(text).slice(0, 200)}` : '.';
  }
}

export class LineupWriter {
  static MAX_DAYS = 14;

  /** client: reads (EspnClient); writer: post(body). */
  constructor(settings, client, writer = new EspnWriteClient(settings)) {
    this.s = settings;
    this.client = client;
    this.writer = writer;
  }

  /** {date: [[player id, from slot, to slot]]} from the page's {days: {date: [{id, from, to}]}}; throws if malformed. */
  static parse(body) {
    const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
    const days = isObject(body) ? body.days : null;
    const n = isObject(days) ? Object.keys(days).length : 0;
    if (!(n > 0 && n <= LineupWriter.MAX_DAYS)) throw new Error('нужны дни с изменениями');
    const out = {};
    for (const [iso, moves] of Object.entries(days)) {
      if (!parseIso(iso)) throw new Error('непонятная дата');
      if (!Array.isArray(moves) || !(moves.length > 0 && moves.length <= 40)) throw new Error(`нет изменений на ${iso}`);
      const rows = moves.map((m) => (isObject(m) ? [m.id, m.from, m.to] : [null]));
      if (!rows.every((r) => r.every(Number.isInteger)) || new Set(rows.map((r) => r[0])).size !== rows.length) {
        throw new Error(`непонятные изменения на ${iso}`);
      }
      out[iso] = rows;
    }
    return out;
  }

  /** Applies parsed days one by one: {date: {ok: 1} or {error: text}}. A failed day does not stop the others. */
  async apply(days, now = Date.now()) {
    const periods = new ScoringPeriods(await this.client.proSchedule());
    const out = {};
    for (const day of Object.keys(days).sort()) {
      try {
        await this.day(day, days[day], periods, etDate(now));
        out[day] = { ok: 1 };
      } catch (e) {
        if (!(e instanceof EspnError)) throw e;
        out[day] = { error: e.message };
      }
    }
    return out;
  }

  async day(day, moves, periods, today) {
    const period = periods.periodOf(day);
    if (period === null || day < today) throw new EspnError('Этот день уже прошёл или для него нет расписания.');
    const { entries, current } = await this.read(period);
    LineupWriter.check(moves, entries);
    if (period < current) throw new EspnError('ESPN уже закрыл этот игровой день.');
    let failure = null;
    try {
      await this.writer.post(this.body(moves, period, current));
    } catch (e) {
      if (!(e instanceof EspnError)) throw e;
      failure = e;   // after a lost connection the change may still have been made: the roster tells
    }
    let after;
    try {
      after = (await this.read(period)).entries;
    } catch (e) {
      throw failure || new EspnError(`Запрос отправлен, но проверить результат не удалось: ${e.message} Обновите данные с ESPN.`);
    }
    if (moves.some(([pid, , to]) => (after.get(pid) || {}).lineupSlotId !== to)) {
      throw failure || new EspnError('ESPN принял запрос, но слоты не поменялись. Проверьте этот день на сайте.');
    }
  }

  /** {entries: Map of player id to roster entry of my team that day, current: ESPN's current period}. */
  async read(period) {
    const resp = (await this.client.teamRoster(period)) || {};
    const team = (resp.teams || []).find((t) => t.id === this.s.teamId);
    const entries = ((team || {}).roster || {}).entries || [];
    const status = resp.status || {};
    const current = status.transactionScoringPeriod || status.latestScoringPeriod;
    if (!entries.length || !current) throw new EspnError('ESPN не отдал состав на этот день.');
    return { entries: new Map(entries.map((e) => [e.playerId, e])), current };
  }

  /** Refuses the day if ESPN's lineup is not the one the user has seen, or the move breaks the lineup rules. */
  static check(moves, entries) {
    const slots = new Map([...entries].map(([pid, e]) => [pid, e.lineupSlotId]));
    for (const [pid, was, to] of moves) {
      const e = entries.get(pid);
      if (!e || slots.get(pid) !== was) {
        throw new EspnError('Расстановка на ESPN изменилась, пока окно было открыто. Проверьте изменения заново.');
      }
      const pool = e.playerPoolEntry || {};
      const player = pool.player || {};
      const name = player.fullName || pid;
      if (pool.lineupLocked) throw new EspnError(`${name}: матч уже начался, ESPN не даст его переставить.`);
      if (![was, to].every((s) => s === BENCH_SLOT_ID || s in LINEUP_SLOTS) || !(player.eligibleSlots || []).includes(to)) {
        throw new EspnError(`${name}: этот слот ему не подходит.`);
      }
    }
    for (const [pid, , to] of moves) slots.set(pid, to);
    for (const [slot, limit] of Object.entries(LINEUP_SLOTS)) {
      if ([...slots.values()].filter((s) => s === Number(slot)).length > limit) {
        throw new EspnError('Игроков в слоте больше, чем мест.');
      }
    }
  }

  body(moves, period, current) {
    // those going to the bench first: they make room for the others
    const order = [...moves].sort((a, b) => (a[2] !== BENCH_SLOT_ID) - (b[2] !== BENCH_SLOT_ID));
    return {
      isLeagueManager: false, teamId: this.s.teamId, memberId: `{${this.s.swid}}`,
      type: period === current ? 'ROSTER' : 'FUTURE_ROSTER', scoringPeriodId: period, executionType: 'EXECUTE',
      items: order.map(([pid, was, to]) => ({ playerId: pid, type: 'LINEUP', fromLineupSlotId: was, toLineupSlotId: to })),
    };
  }
}
