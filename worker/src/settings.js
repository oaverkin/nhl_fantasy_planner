// Settings and constants (backend/settings.py). League and team come from the Worker's vars,
// the optional ESPN keys from its secrets (ESPN_S2, SWID): an open league needs none.
import { etDate } from './dates.js';

export const ESPN_API = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/fhl/seasons/';
export const GOALIE_POSITION_ID = 5;
export const IR_SLOT_ID = 8;
export const FORECAST_DAYS = 60;
export const WAIVER_STATUS = 'WAIVERS';
export const BOARD_URL = 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=';
export const SINGLE_PERIOD_SPLIT = 5;

/** An ESPN season is named by the year it ends: September 2026 to August 2027 is 2027. */
export function currentSeason(today = etDate(Date.now())) {
  const year = +today.slice(0, 4);
  return +today.slice(5, 7) >= 9 ? year + 1 : year;
}

/** { leagueId, teamId, season, espnS2, swid } from the Worker env; throws if the league is not set. */
export function settingsFromEnv(env = {}) {
  const leagueId = Number(env.LEAGUE_ID);
  const teamId = Number(env.TEAM_ID);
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
