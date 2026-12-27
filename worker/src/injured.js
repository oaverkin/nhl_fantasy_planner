// "Травмированные" of "Главная" (the site owner's section): who of my team is out, since when and until about when. ESPN is only read.
import { EspnError } from './espn_client.js';
import { INJURY } from './opponents.js';
import { OwnerLog } from './owner.js';
import { PlayerCard } from './player_card.js';
import { SINGLE_PERIOD_SPLIT } from './settings.js';
import { dayNum, etDate } from './dates.js';

const SINCE = 'since';   // the key in D1 (OwnerCache, kind 'tasks'): {player id: date}

/** Does not play: everything but DTD, as NOT_PLAYING_INJURIES on the page. */
export const isOut = (label) => !!label && label !== 'DTD';

export class Injured {
  constructor(settings, client, cache) {
    this.s = settings;
    this.client = client;
    this.cache = cache;
  }

  /** {players: [{name, inj, since, back, season}]}: since: the day the injury was announced, back: the expected return
   *  (ESPN's estimate), '' where unknown; season: out until its end. Two requests, and the news of those hurt since the last time. */
  async build(now = Date.now()) {
    const period = dayNum(etDate(now)) - await new OwnerLog(this.s, this.client, this.cache).offset();
    const team = ((await this.client.teamRoster(period)).teams || []).find((t) => t.id === this.s.teamId) || {};
    const entries = (team.roster || {}).entries || [];
    if (!entries.length) throw new EspnError('ESPN прислал пустой состав');
    const out = entries.map((e) => (e.playerPoolEntry || {}).player || {}).filter((p) => isOut(INJURY[p.injuryStatus]));
    const cards = out.length ? (await this.client.playerCard(out.map((p) => p.id), period)).players || [] : [];
    const since = await this.sinceOf(out, cards);
    return { players: out.map((p) => {
      const card = (cards.find((c) => c.id === p.id) || {}).player || {};
      const { back = '', season = false } = PlayerCard.injury({ ...card, injuryStatus: p.injuryStatus }) || {};
      return { id: p.id, name: p.fullName, inj: INJURY[p.injuryStatus], since: since[p.id] || '', back, season };
    }) };
  }

  /** {id: date} for the players; those found before come from D1. */
  async sinceOf(players, cards) {
    const known = await Injured.prune(this.cache, players.map((p) => p.id));
    const ask = players.filter((p) => !known[p.id]);
    if (!ask.length) return known;
    const starts = Injured.gameStarts(await this.client.proSchedule());
    const found = await Promise.all(ask.map(async (p) => {
      const card = (cards.find((c) => c.id === p.id) || {}).player;
      if (!card) return '';
      try {
        return Injured.announced(p.fullName, ((await this.client.playerNews(p.id)) || {}).feed || [], this.lastGame(card, starts));
      } catch (e) {   // the list is of use without this date
        console.warn(`ESPN: news of player ${p.id} not loaded: ${e.message}`);
        return '';
      }
    }));
    const fresh = Object.fromEntries(ask.map((p, i) => [p.id, found[i]]).filter(([, d]) => d));
    const all = { ...known, ...fresh };
    if (Object.keys(fresh).length) await this.cache.put('tasks', [[SINCE, all]]);
    return all;
  }

  /** Forgets the dates of the players who are not out any more (their next injury has its own) and returns the rest. */
  static async prune(cache, ids) {
    const old = (await cache.all('tasks')).get(SINCE) || {};
    const left = Object.fromEntries(Object.entries(old).filter(([id]) => ids.includes(Number(id))));
    if (Object.keys(left).length < Object.keys(old).length) await cache.put('tasks', [[SINCE, left]]);
    return left;
  }

  /** Map {game id: its start, ms}. */
  static gameStarts(schedule) {
    const out = new Map();
    for (const t of schedule.settings.proTeams) {
      for (const games of Object.values(t.proGamesByScoringPeriod || {})) for (const g of games) out.set(String(g.id), g.date);
    }
    return out;
  }

  /** The start of the last game he played this season, 0 if there was none. ESPN sends missed games too, with empty stats. */
  lastGame(card, starts) {
    return Math.max(0, ...(card.stats || [])
      .filter((z) => z.statSplitTypeId === SINGLE_PERIOD_SPLIT && z.seasonId === this.s.season && !z.statSourceId && Object.keys(z.stats || {}).length)
      .map((z) => starts.get(String(z.externalId)) || 0));
  }

  /**
   * The day (ET) of the first news about the injury after the last game played, or ''. ESPN has no such field: the date in its
   * injury list is the one of the latest news. The news name the injury after the surname: "Samuelsson (lower body) won't play".
   * Counted from the start of the game: he may have been hurt in it, while earlier that day he was only in doubt.
   */
  static announced(name, feed, lastGame) {
    const mark = `${name.split(' ').slice(1).join(' ') || name} (`;
    const times = feed.filter((x) => (x.headline || '').includes(mark)).map((x) => Date.parse(x.published)).filter((t) => t >= lastGame);
    return times.length ? etDate(Math.min(...times)) : '';
  }
}
