// The Telegram bot of the default team: once a minute (Cron Trigger) it compares ESPN with what it saw the last time and
// writes to the chat what my players have done, which categories changed their leader, and the summary of the day.
// ESPN is only read, and only while games are on. What was seen is kept in D1 (OwnerCache, kind 'bot').
import { Scoreboard } from './game_results.js';
import { MatchupScore } from './matchup_score.js';
import { ScoringPeriods } from './scoring_periods.js';
import { BENCH_SLOT_ID, GOALIE_POSITION_ID, IR_SLOT_ID, SINGLE_PERIOD_SPLIT } from './settings.js';
import { eventsText, gameLine, leadsText, matchupButton, planButton, summaryText } from './bot_text.js';
import { etDate } from './dates.js';

const MIN = 60000, HOUR = 60 * MIN;
const STAT = { g: 13, a: 14, w: 1, so: 7, sv: 6 };   // ESPN's stat ids
const COUNTED = ['g', 'a', 'w', 'so'];

/** What to send; the choice is kept in D1 (kind 'bot', key 'settings'), these are the defaults. quiet: no sound at night. */
export const BOT_DEFAULTS = { goals: true, assists: true, goalies: true, leads: true, fixes: true, summary: true, quiet: true };
const KIND_OF = { g: 'goals', a: 'assists', w: 'goalies', so: 'goalies' };

export class Bot {
  static NIGHT_MS = 5 * HOUR;       // a game day lasts until 5:00 ET: evening games end after midnight
  static SETTLE_MS = 15 * MIN;      // ESPN is still read this long after a game: wins and corrections come late
  static LONGEST_MS = 5 * HOUR;     // a game is taken as finished this long after its start, even if the scoreboard does not answer
  static LATE_MS = 10 * MIN;        // first look at a day later than this after its first game: what has happened is not news
  static LEADS_EVERY_MS = 10 * MIN;
  static LOWER_TIMES = 3;           // a stat must be lower this many looks in a row: ESPN's caches sometimes give an older answer
  static KEEP_MS = 30 * MIN;        // an unsent message is dropped after this
  static QUIET = { zone: 'Europe/Kiev', from: 0, to: 8 };

  constructor(settings, client, cache, telegram, scoreboard = new Scoreboard()) {
    this.s = settings;
    this.client = client;
    this.cache = cache;
    this.telegram = telegram;
    this.scoreboard = scoreboard;
  }

  static quiet(now) {
    const { zone, from, to } = Bot.QUIET;
    const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(now));
    return from < to ? h >= from && h < to : h >= from || h < to;   // may go over midnight
  }

  /** One look. Returns {sent, looked: whether ESPN was asked for the stats}. */
  async tick(now = Date.now()) {
    const kept = await this.cache.all('bot');
    const on = { ...BOT_DEFAULTS, ...kept.get('settings') };
    const day = etDate(now - Bot.NIGHT_MS);
    const out = (kept.get('out') || []).filter((m) => now - m.t < Bot.KEEP_MS);
    let d = kept.get('day'), looked = false;
    let failed = null;
    try {
      if (!d || d.day !== day) {
        d = await this.newDay(day);
        await this.cache.put('bot', [['day', d]]);
      }
      const messages = await this.look(d, on, now);
      looked = !!messages;
      if (messages) {
        out.push(...messages.map((m) => ({ ...m, t: now })));
        // saved before sending: a failure later must not make the same news again
        await this.cache.put('bot', [['day', d], ['out', out]]);
      }
    } catch (e) { failed = e; }      // what waits from the last time is still sent
    const sent = await this.deliver(out, on.quiet && Bot.quiet(now), (kept.get('out') || []).length);
    if (failed) throw failed;
    return { sent, looked };
  }

  /** The games of a day. h, a: [NHL team id, abbreviation]. */
  async newDay(day) {
    const schedule = await this.client.proSchedule(), teams = schedule.settings.proTeams;
    const abbr = new Map(teams.map((t) => [t.id, t.abbrev])), games = {};
    for (const t of teams) {
      for (const g of Object.values(t.proGamesByScoringPeriod || {}).flat()) {
        if (etDate(g.date) !== day) continue;
        const side = (id) => [id, abbr.get(id) ?? '?'];
        games[g.id] = { id: g.id, t: g.date, h: side(g.homeProTeamId), a: side(g.awayProTeamId) };
      }
    }
    // fin: when each game was first seen finished; p: my players; low: looks in a row with a lower stat;
    // lead: the score last written about; before: the score before the first game;
    // late: the first look came in the middle of the day, so what was before it is not known
    return { day, sp: new ScoringPeriods(schedule).periodOf(day), games, fin: {}, p: null, low: {}, lead: null, leadAt: 0, before: null, late: false,
      done: !Object.keys(games).length };
  }

  /** Changes d to what ESPN shows now. Returns the messages about the difference, or null if there was nothing to ask about. */
  async look(d, on, now) {
    if (d.done) return null;
    const games = Object.values(d.games), first = Math.min(...games.map((g) => g.t));
    const finished = (g) => now - g.t >= Bot.LONGEST_MS || (d.fin[g.id] && now - d.fin[g.id] >= Bot.SETTLE_MS);
    const over = games.every(finished);
    if (over ? on.quiet && on.summary && Bot.quiet(now) : !games.some((g) => g.t <= now && !finished(g))) return null;   // the summary waits for the morning

    const [board, box] = await Promise.all([this.scoreboard.get(d.day), this.client.boxScore(d.sp)]);
    const mine = this.mySide(box);
    if (!mine) throw new Error('в боксскоре ESPN нет моей команды');
    const score = (new MatchupScore(this.s).build(mine.matchup, await this.client.matchups([mine.matchup])).m || {})[String(mine.matchup)];
    for (const g of games) if ((board[String(g.id)] || [])[0] === 2) d.fin[g.id] ??= now;

    const start = !d.p;
    if (start) d.late = now - first > Bot.LATE_MS;
    const events = this.compare(d, Bot.players(mine.entries), board, over);
    const messages = [];
    const news = start && d.late ? [] : events.map((e) => Bot.wanted(e, on)).filter(Boolean);
    if (news.length) messages.push({ text: eventsText(news) });

    const cur = score ? { w: score.w, v: score.v, r: score.r.map((r) => r ?? 0) } : null;
    if (!d.lead) {
      // before the first game of a matchup ESPN has no score yet
      const zero = d.late ? null : { w: [[0, 0, 0], [0, 0, 0]], r: new Array(MatchupScore.SIZE).fill(0) };
      d.lead = cur ? { w: cur.w, r: cur.r } : zero;
      if (!d.late) d.before = d.lead.w[0];
    } else if (cur && (over || now - d.leadAt >= Bot.LEADS_EVERY_MS)) {
      const text = leadsText(d.lead, cur);
      if (text) {
        if (on.leads) messages.push({ text, buttons: [matchupButton(this.s, mine.matchup)] });
        d.lead = { w: cur.w, r: cur.r };
        d.leadAt = now;
      }
    }
    if (over) {
      d.done = true;
      if (on.summary) {
        messages.push({ text: summaryText(d.day, d.p, cur, d.before), buttons: [matchupButton(this.s, mine.matchup), planButton(d.day)] });
      }
    }
    return messages;
  }

  /** {matchup, entries} of my team in a day's box score; only that day's matchup has the rosters. */
  mySide(box) {
    for (const m of box.schedule || []) {
      const side = [m.home, m.away].find((x) => (x || {}).teamId === this.s.teamId);
      const entries = ((side || {}).rosterForCurrentScoringPeriod || {}).entries || [];
      if (entries.length) return { matchup: m.matchupPeriodId, entries };
    }
    return null;
  }

  /** My players in slots who have stats that day: {id: {n, team, goalie, g, a, w, so, sv}}. */
  static players(entries) {
    const out = {};
    for (const e of entries) {
      if ([BENCH_SLOT_ID, IR_SLOT_ID].includes(e.lineupSlotId)) continue;
      const p = e.playerPoolEntry.player;
      const z = (p.stats || []).find((q) => q.statSplitTypeId === SINGLE_PERIOD_SPLIT && !q.statSourceId && q.stats && Object.keys(q.stats).length);
      if (!z) continue;
      out[e.playerId || p.id] = { n: p.fullName, team: p.proTeamId, goalie: p.defaultPositionId === GOALIE_POSITION_ID,
        ...Object.fromEntries(Object.entries(STAT).map(([k, id]) => [k, z.stats[String(id)] || 0])) };
    }
    return out;
  }

  /** Brings d.p to the new stats and returns what has changed (the events of eventsText). last: the day is over, a lower stat is final. */
  compare(d, players, board, last) {
    const events = [];
    const known = d.p || {};
    d.p = known;                         // a player missing from an answer keeps what he had
    for (const [id, now] of Object.entries(players)) {
      const game = Object.values(d.games).find((g) => g.h[0] === now.team || g.a[0] === now.team);
      const was = known[id] || { g: 0, a: 0, w: 0, so: 0 };
      if (now.goalie && !last && !(game && d.fin[game.id])) Object.assign(now, { w: was.w, so: was.so });   // a result is news after the game
      if (COUNTED.some((k) => now[k] < was[k])) {
        d.low[id] = (d.low[id] || 0) + 1;
        if (!last && d.low[id] < Bot.LOWER_TIMES) for (const k of COUNTED) now[k] = Math.max(now[k], was[k]);
        else delete d.low[id];
      } else delete d.low[id];
      known[id] = now;
      const diff = (sign) => Object.fromEntries(COUNTED.map((k) => [k, Math.max(0, sign * (now[k] - was[k]))]));
      const add = diff(1), cut = diff(-1);
      if (COUNTED.some((k) => add[k] || cut[k])) {
        events.push({ id, n: now.n, goalie: now.goalie, add, cut, now, was, where: game ? gameLine(game, now.team, board[String(game.id)]) : '' });
      }
    }
    return events;
  }

  /** The event without the kinds turned off, or null if nothing is left. */
  static wanted(e, on) {
    const pick = (x, also) => Object.fromEntries(COUNTED.map((k) => [k, also && on[KIND_OF[k]] ? x[k] : 0]));
    const add = pick(e.add, true), cut = pick(e.cut, on.fixes);
    return COUNTED.some((k) => add[k] || cut[k]) ? { ...e, add, cut } : null;
  }

  /** Sends the messages in order; those that may be sent again wait in D1 for the next minute. saved: how many were there before. */
  async deliver(out, silent, saved) {
    if (!out.length && !saved) return 0;
    let sent = 0, failed = null;
    const left = [...out];
    while (left.length) {
      try {
        await this.telegram.send(left[0], silent);
        sent++;
      } catch (e) {
        failed = e;
        if (e.retry) break;
      }
      left.shift();
    }
    await this.cache.put('bot', [['out', left]]);
    if (failed) throw failed;
    return sent;
  }
}
