// Week plans and favorites in Cloudflare D1 (backend/plan_store.py keeps them in espn_plans.json).
// The page sends one JSON object: plans by Monday plus favorites under '_fav'; it is stored as is.
// One row per user; until sign-in through Access (step 5) there is one user, 'owner'.

export const MAX_BYTES = 2000000;
export const OWNER = 'owner';

const SCHEMA = 'CREATE TABLE IF NOT EXISTS plans (user TEXT PRIMARY KEY, body TEXT NOT NULL, mt REAL NOT NULL)';

// the table is created on the first request of a Worker instance: no migrations to run by hand
const ready = new WeakMap();

export class PlanStore {
  constructor(db, user = OWNER) {
    if (!db) throw new Error('У Worker нет базы D1 для планов (привязка DB в wrangler.jsonc)');
    this.db = db;
    this.user = user;
  }

  async ensure() {
    if (!ready.has(this.db)) {
      const p = this.db.prepare(SCHEMA).run();
      ready.set(this.db, p);
      p.catch(() => ready.delete(this.db));   // try again on the next request
    }
    await ready.get(this.db);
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

function isDict(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}
