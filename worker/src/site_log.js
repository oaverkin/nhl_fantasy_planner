// What the owner's panel shows about the site itself: errors (ErrorLog), visits (VisitLog) and who may sign in (AccessList).
// Kept in D1 and only on the main site: previews and local runs have no sign-in, so nothing of theirs gets here.
import { ensureTable } from './db.js';

const ERRORS = 'CREATE TABLE IF NOT EXISTS site_errors (id INTEGER PRIMARY KEY, k TEXT NOT NULL UNIQUE, api TEXT NOT NULL, '
  + 'status INTEGER NOT NULL, text TEXT NOT NULL, n INTEGER NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL, '
  + 'ray TEXT NOT NULL, fixed INTEGER)';
const VISITS = 'CREATE TABLE IF NOT EXISTS visits (email TEXT PRIMARY KEY, first INTEGER NOT NULL, last INTEGER NOT NULL)';

/** 5xx answers, one row per kind: the same address, status and text (numbers aside) are one error with a counter. */
export class ErrorLog {
  static SHOWN = 100;

  constructor(db) { this.db = db; }

  /** text must already be without e-mails and keys (logText). ray: the request's id in Cloudflare's logs.
   *  An error that comes again is not fixed any more. */
  async add({ api, status, text, ray = '' }, now = Date.now()) {
    await ensureTable(this.db, ERRORS);
    await this.db.prepare('INSERT INTO site_errors (k, api, status, text, n, first, last, ray) VALUES (?, ?, ?, ?, 1, ?, ?, ?) '
      + 'ON CONFLICT(k) DO UPDATE SET text = excluded.text, n = n + 1, last = excluded.last, ray = excluded.ray, fixed = NULL')
      .bind(`${api}|${status}|${text.replace(/\d+/g, '#')}`, api, status, text, now, now, ray).run();
  }

  /** [{id, api, status, text, n, first, last, ray, fixed}]: fixed is null or when it was marked; open ones first, then the newest. */
  async list() {
    await ensureTable(this.db, ERRORS);
    const { results } = await this.db.prepare('SELECT id, api, status, text, n, first, last, ray, fixed FROM site_errors '
      + 'ORDER BY fixed IS NOT NULL, last DESC LIMIT ?').bind(ErrorLog.SHOWN).all();
    return results;
  }

  /** Marks an error as fixed or takes the mark off. last: when it last happened as the owner saw it;
   *  one that has come again since then stays open. */
  async mark(id, last, fixed, now = Date.now()) {
    await ensureTable(this.db, ERRORS);
    await this.db.prepare('UPDATE site_errors SET fixed = ? WHERE id = ? AND last <= ?').bind(fixed ? now : null, id, last).run();
  }
}

/** When each signed-in user first and last used the site. */
export class VisitLog {
  static EVERY_MS = 300000;      // an open page asks every minute: one write in five minutes is enough
  static seen = new WeakMap();   // {db: {email: the last write of this instance}}

  constructor(db) { this.db = db; }

  async add(email, now = Date.now()) {
    let seen = VisitLog.seen.get(this.db);
    if (!seen) VisitLog.seen.set(this.db, seen = new Map());
    if (now - (seen.get(email) || 0) < VisitLog.EVERY_MS) return;
    await ensureTable(this.db, VISITS);
    await this.db.prepare('INSERT INTO visits (email, first, last) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET last = excluded.last')
      .bind(email, now, now).run();
    seen.set(email, now);
  }

  /** Map {email: {first, last}}, ms. */
  async all() {
    await ensureTable(this.db, VISITS);
    const { results } = await this.db.prepare('SELECT email, first, last FROM visits').all();
    return new Map(results.map((r) => [r.email, { first: r.first, last: r.last }]));
  }
}

/** The e-mails that Cloudflare Access lets in, from the policies of the site's Access application. Needs the secrets CF_ACCOUNT_ID
 *  and CF_ACCESS_TOKEN, a token that can only read Access applications and policies. */
export class AccessList {
  static TIMEOUT_MS = 8000;

  constructor(env, fetchFn = (...a) => fetch(...a)) {
    this.account = String(env.CF_ACCOUNT_ID || '').trim();
    this.token = String(env.CF_ACCESS_TOKEN || '').trim();
    this.aud = env.ACCESS_AUD;
    this.fetch = fetchFn;
  }

  get ready() { return !!(this.account && this.token); }

  /** {emails: [...], more}: more is true when a policy also lets in people it does not name (a domain, a group, everyone). */
  async read() {
    let r;
    try {
      r = await this.fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(this.account)}/access/apps?per_page=100`,
        { headers: { Authorization: `Bearer ${this.token}` }, signal: AbortSignal.timeout(AccessList.TIMEOUT_MS) });
    } catch (e) {
      throw new Error('Cloudflare не ответил на запрос списка доступа');
    }
    if ([400, 401, 403, 404].includes(r.status)) throw new Error(`Cloudflare не принял ключ или номер аккаунта (код ${r.status})`);
    if (!r.ok) throw new Error(`Cloudflare ответил ошибкой ${r.status} на запрос списка доступа`);
    const app = ((await r.json()).result || []).find((a) => a.aud === this.aud);
    if (!app) throw new Error('В Cloudflare Access не нашлось приложение этого сайта');
    const allow = (app.policies || []).filter((p) => p.decision === 'allow');
    const named = (rules) => (rules || []).map((x) => x.email && x.email.email).filter(Boolean).map((x) => x.trim().toLowerCase());
    const emails = new Set(allow.flatMap((p) => {
      const out = new Set(named(p.exclude));
      return named(p.include).filter((x) => !out.has(x));
    }));
    return { emails: [...emails], more: allow.some((p) => (p.include || []).some((x) => !x.email)) };
  }
}

/** Everyone who may use the site or has used it: {users: [{email, owner?, access, league, team, first, last}], access, more?}.
 *  access of a user: true, false (no longer let in) or null (not known); of the answer: 'ok', 'off' (no key) or an error text.
 *  league and team are names, null until chosen; first and last (ms) are null before the first recorded visit. */
export async function siteUsers({ list, visits, choices, directory, owner }) {
  const [seen, chosen, allowed] = await Promise.all([visits.all(), choices.all(),
    list.ready ? list.read().catch((e) => ({ error: e.message })) : { error: 'off' }]);
  const known = allowed.emails ? new Set(allowed.emails) : null;
  const leagues = new Map(await Promise.all([...new Set([...chosen.values()].map((c) => c.league))].map(async (id) => {
    try { return [id, await directory.info(id)]; } catch (e) { return [id, { name: `Лига ${id}`, teams: [] }]; }
  })));
  const users = [...new Set([owner, ...(known || []), ...seen.keys(), ...chosen.keys()])].map((email) => {
    const c = chosen.get(email), info = c && leagues.get(c.league), v = seen.get(email);
    const team = info && info.teams.find((t) => t.id === c.team);
    return { email, ...(email === owner ? { owner: true } : {}), access: known ? known.has(email) : null, league: info ? info.name : null,
      team: c ? (team ? team.name : `Команда ${c.team}`) : null, first: v ? v.first : null, last: v ? v.last : null };
  });
  users.sort((a, b) => (b.last || 0) - (a.last || 0) || !!b.team - !!a.team || a.email.localeCompare(b.email));
  return { users, access: known ? 'ok' : allowed.error, ...(allowed.more ? { more: true } : {}) };
}
