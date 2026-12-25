// Each signed-in user's league and team (chosen on the page at the first sign-in), in D1 by e-mail.
import { ensureTable } from './db.js';

const SCHEMA = 'CREATE TABLE IF NOT EXISTS users (email TEXT PRIMARY KEY, league INTEGER NOT NULL, '
  + 'team INTEGER NOT NULL, mt REAL NOT NULL)';

export class UserStore {
  constructor(db) {
    if (!db) throw new Error('У Worker нет базы D1 (привязка DB в wrangler.jsonc)');
    this.db = db;
  }

  /** {league, team} or null if the user has not chosen yet. */
  async get(email) {
    await ensureTable(this.db, SCHEMA);
    const row = await this.db.prepare('SELECT league, team FROM users WHERE email = ?').bind(email).first();
    return row ? { league: Number(row.league), team: Number(row.team) } : null;
  }

  /** Map {email: {league, team}} of everyone who has chosen. */
  async all() {
    await ensureTable(this.db, SCHEMA);
    const { results } = await this.db.prepare('SELECT email, league, team FROM users').all();
    return new Map(results.map((r) => [r.email, { league: Number(r.league), team: Number(r.team) }]));
  }

  async set(email, league, team, now = Date.now()) {
    await ensureTable(this.db, SCHEMA);
    await this.db.prepare('INSERT INTO users (email, league, team, mt) VALUES (?, ?, ?, ?) '
      + 'ON CONFLICT(email) DO UPDATE SET league = excluded.league, team = excluded.team, mt = excluded.mt')
      .bind(email, league, team, now / 1000).run();
  }
}
