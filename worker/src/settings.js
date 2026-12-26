// Settings and constants (backend/settings.py). The leagues users may choose and the default team come
// from the Worker's vars, the optional ESPN keys from its secrets (ESPN_S2, SWID): an open league needs none.
import { etDate } from './dates.js';

export const ESPN_API = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/fhl/seasons/';
export const ESPN_NEWS_API = 'https://site.api.espn.com/apis/fantasy/v2/games/fhl/news/players';   // public
export const GOALIE_POSITION_ID = 5;
export const IR_SLOT_ID = 8;
export const ESPN_WRITE_API = 'https://lm-api-writes.fantasy.espn.com/apis/v3/games/fhl/seasons/';   // lineup_writer.js only
export const BENCH_SLOT_ID = 7;
export const LINEUP_SLOTS = { 3: 9, 4: 6, 5: 2, 6: 2 };   // slot id: places (F, D, G, UTIL)
export const FORECAST_DAYS = 60;
export const WAIVER_STATUS = 'WAIVERS';
export const BOARD_URL = 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=';
export const SINGLE_PERIOD_SPLIT = 5;

/** An ESPN season is named by the year it ends: September 2026 to August 2027 is 2027. */
export function currentSeason(today = etDate(Date.now())) {
  const year = +today.slice(0, 4);
  return +today.slice(5, 7) >= 9 ? year + 1 : year;
}

/** { leagueId, teamId, season, espnS2, swid } for the default team of the Worker env (LEAGUE_ID, TEAM_ID);
 *  throws if it is not set. */
export function settingsFromEnv(env = {}) {
  return settingsFor(env, Number(env.LEAGUE_ID), Number(env.TEAM_ID));
}

/** The same for a chosen league and team. */
export function settingsFor(env, leagueId, teamId) {
  if (!leagueId || !teamId) {
    throw new Error('В настройках Worker не заданы LEAGUE_ID и TEAM_ID');
  }
  return {
    leagueId,
    teamId,
    season: Number(env.SEASON) || currentSeason(),
    espnS2: env.ESPN_S2 || '',
    swid: env.SWID || '',
  };
}

/** League ids users may choose: LEAGUES ('id1,id2'), or just the default LEAGUE_ID. */
export function leaguesFromEnv(env = {}) {
  const ids = String(env.LEAGUES || env.LEAGUE_ID || '').split(',').map((x) => Number(x.trim())).filter((x) => x > 0);
  return [...new Set(ids)];
}

/** Whether the Worker checks Cloudflare Access sign-in (both ACCESS_TEAM_DOMAIN and ACCESS_AUD set). */
export function accessEnabled(env = {}) {
  return !!(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD);
}
