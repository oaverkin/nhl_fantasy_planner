// Week plans and favorites in Cloudflare D1 (backend/plan_store.py keeps them in espn_plans.json).
// The page sends one JSON object: plans by Monday plus favorites under '_fav'; it is stored as is.
// One row per user and team: the key is planKey(e-mail, league, team). Without Access (local runs,
// previews) there is one user, 'owner'; the first signed-in user of the default team adopts that row.
import { ensureTable, isDict } from './db.js';

export const MAX_BYTES = 2000000;
export const OWNER = 'owner';

const SCHEMA = 'CREATE TABLE IF NOT EXISTS plans (user TEXT PRIMARY KEY, body TEXT NOT NULL, mt REAL NOT NULL)';

/** The plans row of a user's team: every league and team has its own plans. */
export function planKey(email, leagueId, teamId) {
  return `${email}|${leagueId}:${teamId}`;
}

export class PlanStore {
  /** legacy: a row to adopt when the user has none yet (the 'owner' plans of the one-user version). */
  constructor(db, user = OWNER, legacy = null) {
    if (!db) throw new Error('У Worker нет базы D1 для планов (привязка DB в wrangler.jsonc)');
    this.db = db;
    this.user = user;
    this.legacy = legacy && legacy !== user ? legacy : null;
  }

  async ensure() {
    await ensureTable(this.db, SCHEMA);
    if (this.legacy) {
      // renames the old row unless the user already has one; a no-op once it is done
      await this.db.prepare('UPDATE plans SET user = ? WHERE user = ? '
        + 'AND NOT EXISTS (SELECT 1 FROM plans WHERE user = ?)').bind(this.user, this.legacy, this.user).run();
    }
  }

  /** {plans, mt}: mt is the save time in seconds, like the file's modification time; {} and 0 if none. */
  async read() {
    await this.ensure();
    const row = await this.db.prepare('SELECT body, mt FROM plans WHERE user = ?').bind(this.user).first();
    if (!row) return { plans: {}, mt: 0 };
    let plans;
    try {
      plans = JSON.parse(row.body);
    } catch (e) {
      plans = null;
    }
    return isDict(plans) ? { plans, mt: row.mt } : { plans: {}, mt: 0 };
  }

  /** Replaces the user's plans; returns the new mt. A later save always gets a larger mt. */
  async write(plans, now = Date.now()) {
    if (!isDict(plans)) throw new Error('формат');
    await this.ensure();
    const old = await this.db.prepare('SELECT mt FROM plans WHERE user = ?').bind(this.user).first();
    const mt = Math.max(now / 1000, old ? old.mt + 0.001 : 0);
    await this.db.prepare('INSERT INTO plans (user, body, mt) VALUES (?, ?, ?) '
      + 'ON CONFLICT(user) DO UPDATE SET body = excluded.body, mt = excluded.mt')
      .bind(this.user, JSON.stringify(plans), mt).run();
    return mt;
  }
}
