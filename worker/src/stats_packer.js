// Packs a player's stats into a short array in ESPN's column order (backend/stats_packer.py).
import { GOALIE_POSITION_ID } from './settings.js';
import { pyRound } from './util.js';

// GP G A PTS +/- PIM PPP SHP GWG SHFT ATOI HAT SOG HIT BLK DEF
const SKATER_IDS = [30, 13, 14, 16, 15, 17, 38, 39, 22, 25, 27, 28, 29, 31, 32, 33];
const TOI_TOTAL_ID = 26;   // a single game has no average time (27), only the total

export class StatsPacker {
  constructor(season) {
    this.statSetId = `00${season}`;   // '00' = the whole season
  }

  /** Season stats: a list of values, or null if there are none. */
  pack(player) {
    const entry = (player.stats || []).find((z) => z.id === this.statSetId);
    const s = entry && entry.stats;
    if (!s || !Object.keys(s).length) return null;
    return this.packRow(s, player.defaultPositionId === GOALIE_POSITION_ID);
  }

  /** Adds the player's season stats to stats {name: packed row}, if ESPN sent any. */
  put(stats, player) {
    const packed = this.pack(player);
    if (packed !== null) stats[player.fullName] = packed;
  }

  /** Packs an ESPN stats dict (for a season or a single day). */
  packRow(s, goalie) {
    const n = (k) => s[String(k)] || 0;
    if (goalie) {
      return [n(0), n(1), n(4), n(6), n(7), pyRound(n(8) / 60), pyRound(n(10), 3), pyRound(n(11), 4)];
    }
    const row = SKATER_IDS.map(n);
    row[10] = Math.trunc(n(27) || n(TOI_TOTAL_ID));   // ATOI in seconds; fractions dropped, like ESPN
    return row;
  }
}
