// Tests of the Cloudflare Worker (worker/src) without Cloudflare: Node 22+ has Request/Response
// and node:sqlite, which stands in for D1.
import { DatabaseSync } from 'node:sqlite';
import worker, { handleApi, hourly, logText, minutely } from '../worker/src/index.js';
import { PlannerDataBuilder } from '../worker/src/data_builder.js';
import { PlanStore, planKey } from '../worker/src/plan_store.js';
import { Bot } from '../worker/src/bot.js';
import { closeOnes, gameLine, leadsText, planButton, plural } from '../worker/src/bot_text.js';
import { Telegram, TelegramError } from '../worker/src/telegram.js';
import { AccessAuth } from '../worker/src/access.js';
import { LeagueDirectory } from '../worker/src/leagues.js';
import { OwnerCache, OwnerLog, OwnerResults } from '../worker/src/owner.js';
import { Injured } from '../worker/src/injured.js';
import { TaskTimes } from '../worker/src/owner_tasks.js';
import { ErrorLog, VisitLog } from '../worker/src/site_log.js';
import { UserStore } from '../worker/src/users.js';
import { EspnRefused, EspnWriteClient, LineupWriter } from '../worker/src/lineup_writer.js';
import { RosterWriter } from '../worker/src/roster_writer.js';
import { EspnClient, EspnError } from '../worker/src/espn_client.js';
import { addDays, etDate, parseIso, weekday } from '../worker/src/dates.js';
import { pyRound } from '../worker/src/util.js';
import { currentSeason, leaguesFromEnv } from '../worker/src/settings.js';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + e.message); failed++; process.exitCode = 1; }
}
function eq(a, b, what) { if (a !== b) throw new Error(what + ': ' + a + ' !== ' + b); }
const has = (text, part) => { if (!String(text).includes(part)) throw new Error(`no "${part}" in "${text}"`); };

const req = (path, init) => new Request('https://nhl.example.com' + path, init);

await test('ping answers live', async () => {
  const r = await handleApi(req('/api/ping'));
  eq(r.status, 200, 'status');
  eq(r.headers.get('Cache-Control'), 'no-store', 'cache');
  eq((await r.json()).live, true, 'live');
});

await test('ping refuses POST', async () => {
  eq((await handleApi(req('/api/ping', { method: 'POST' }))).status, 405, 'status');
});

await test('unknown api path is 404', async () => {
  eq((await handleApi(req('/api/nope'))).status, 404, 'status');
});

await test('non-api paths go to static assets', async () => {
  const env = { ASSETS: { fetch: async (r) => new Response('asset ' + new URL(r.url).pathname) } };
  eq(await (await worker.fetch(req('/index.html'), env)).text(), 'asset /index.html', 'body');
  eq((await worker.fetch(req('/api/ping'), env)).status, 200, 'api still handled');
});

const ENV = { LEAGUE_ID: '1069086703', TEAM_ID: '8', SEASON: '2027' };

/** A builder stand-in that records the build arguments. */
function fakeBuilder(result) {
  const calls = [];
  const make = () => ({
    client: { requests: 0 },
    gameResults: { scoreboard: { requests: 0 } },
    build: async (args) => { calls.push(args); return result(); },
  });
  return { calls, make };
}

await test('data passes planned ids, history start and auto to the builder', async () => {
  const f = fakeBuilder(() => ({ ok: 1 }));
  const r = await handleApi(req('/api/data?want=5,x,7&from=2026-12-07&auto=1'), { ...ENV, TEAM_ID: '81' }, f.make);
  eq(r.status, 200, 'status');
  eq((await r.json()).ok, 1, 'body');
  eq(JSON.stringify(f.calls[0]), JSON.stringify({ wantIds: [5, 7], histStart: '2026-12-07', auto: true }), 'args');
});

await test('data ignores a bad history date and caps planned ids', async () => {
  const f = fakeBuilder(() => ({}));
  const many = Array.from({ length: 60 }, (_, i) => i + 1).join(',');
  await handleApi(req(`/api/data?want=${many}&from=2026-02-30`), { ...ENV, TEAM_ID: '82' }, f.make);
  eq(f.calls[0].histStart, null, 'from');
  eq(f.calls[0].wantIds.length, 50, 'want');
  eq(f.calls[0].auto, false, 'auto');
});

await test('data errors: ESPN 502, others 500, no league in settings 500', async () => {
  const espn = fakeBuilder(() => { throw new EspnError('ESPN ответил ошибкой 503.'); });
  const r1 = await handleApi(req('/api/data'), { ...ENV, TEAM_ID: '83' }, espn.make);
  eq(r1.status, 502, 'espn');
  eq((await r1.json()).error, 'ESPN ответил ошибкой 503.', 'text');
  const bug = fakeBuilder(() => { throw new TypeError('x is undefined'); });
  const r2 = await handleApi(req('/api/data'), { ...ENV, TEAM_ID: '84' }, bug.make);
  eq(r2.status, 500, 'bug');
  if (!(await r2.json()).error.startsWith('Ошибка обработки данных')) throw new Error('500 text');
  eq((await handleApi(req('/api/data'), {})).status, 500, 'no settings');
});

await test('ESPN client: keys only when both are set, errors in Russian', async () => {
  const seen = [];
  const fetchFn = async (url, init) => { seen.push(init.headers); return new Response('{"a":1}'); };
  const s = { leagueId: 1, teamId: 8, season: 2027, espnS2: '', swid: '' };
  await new EspnClient(s, fetchFn).proSchedule();
  eq(seen[0].Cookie, undefined, 'no cookie for an open league');
  await new EspnClient({ ...s, espnS2: 'k', swid: '{s}' }, fetchFn).teamRoster(65);
  eq(seen[1].Cookie, 'espn_s2=k; SWID={s}', 'cookie');
  const denied = new EspnClient(s, async () => new Response('', { status: 401 }));
  try { await denied.leagueSettings(); throw new Error('no error'); }
  catch (e) { if (!(e instanceof EspnError) || !e.message.includes('401')) throw e; }
  const limited = new EspnClient(s, async () => { throw new Error('Too many subrequests by single Worker invocation.'); });
  try { await limited.teams(); throw new Error('no error'); }
  catch (e) { if (!(e instanceof EspnError) || !e.message.includes('Cloudflare')) throw e; }
  const c = new EspnClient(s, async () => { throw new Error('offline'); });
  try { await c.teams(); throw new Error('no error'); }
  catch (e) { if (!(e instanceof EspnError) || !e.message.startsWith('Нет связи')) throw e; }
});

await test('ET dates and weekdays', async () => {
  eq(etDate(Date.UTC(2026, 11, 21, 3, 0)), '2026-12-20', '22:00 ET is still the 20th');
  eq(etDate(Date.UTC(2026, 6, 1, 4, 30)), '2026-07-01', 'summer time');
  eq(weekday('2026-12-21'), 0, 'Monday');
  eq(addDays('2026-12-28', 7), '2027-01-04', 'year end');
  eq(parseIso('2026-02-29'), null, 'not a leap year');
  eq(currentSeason('2026-09-01'), 2027, 'season from September');
  eq(currentSeason('2026-08-31'), 2026, 'season until August');
});

await test('rounding is the same as Python round()', async () => {
  eq(pyRound(2.5), 2, 'half to even');
  eq(pyRound(3.5), 4, 'half to even up');
  eq(pyRound(0.0625, 3), 0.062, 'exact tie, 3 digits');
  eq(pyRound(0.90625, 4), 0.9062, 'exact tie, 4 digits');
  eq(pyRound(2.675, 2), 2.67, 'binary value below the half');
  eq(pyRound(1.6797, 3), 1.68, 'ordinary');
  eq(pyRound(412.34), 412, 'integer');
});

/** A builder stand-in for search and the player card. */
function cardBuilder(card) {
  const calls = [];
  return {
    calls,
    make: () => ({
      search: async (name) => { calls.push(['search', name]); return { p: [], st: {} }; },
      playerCard: async (id) => { calls.push(['card', id]); return card(id); },
    }),
  };
}

await test('search checks the text length before asking ESPN', async () => {
  const f = cardBuilder(() => ({}));
  const r = await handleApi(req('/api/search?q=%20st%20a%20'), { ...ENV, TEAM_ID: '85' }, f.make);
  eq(r.status, 200, 'status');
  eq(JSON.stringify(await r.json()), '{"p":[],"st":{}}', 'body');
  eq(JSON.stringify(f.calls), '[["search","st a"]]', 'trimmed text');
  for (const q of ['ab', 'x'.repeat(41), '']) {
    const bad = await handleApi(req('/api/search?q=' + q), { ...ENV, TEAM_ID: '85' }, f.make);
    eq(bad.status, 400, 'length ' + q.length);
  }
  eq(f.calls.length, 1, 'ESPN not asked for a bad text');
  eq((await handleApi(req('/api/search?q=abc', { method: 'POST' }), ENV)).status, 405, 'POST');
});

await test('search text in other letters goes to ESPN as ASCII', async () => {
  let filt;
  const s = { leagueId: 1, teamId: 8, season: 2027, espnS2: '', swid: '' };
  await new EspnClient(s, async (url, init) => { filt = init.headers['x-fantasy-filter']; return new Response('{}'); }).get('x', { q: 'Stützle Овечкин' });
  eq(/^[ -~]+$/.test(filt), true, 'ASCII only');
  eq(JSON.parse(filt).q, 'Stützle Овечкин', 'the same text');
});

await test('the reason of a 5xx answer is logged without e-mails and keys', async () => {
  const env = { ...ENV, TEAM_ID: '186', OWNER_ESPN_S2: ' AEB%2Bkey ', OWNER_SWID: '{0A1B2C3D-0000-1111-2222-333344445555}' };
  const lines = [], real = console.error;
  console.error = (x) => lines.push(x);
  let bad;
  try {
    bad = await handleApi(req('/api/data?from=2026-12-07'), env, fakeBuilder(() => { throw new Error('db down'); }).make);
    await handleApi(req('/api/search?q=ab'), env);
    await handleApi(req('/api/ping'), env);
  } finally { console.error = real; }
  eq(lines.join(), '{"api":"/api/data","status":500,"error":"Ошибка обработки данных: db down"}', 'one line, only for 5xx');
  has((await bad.json()).error, 'db down');
  eq(logText('Cookie: espn_s2=AEB%2Bkey; SWID={0a1b2c3d-0000-1111-2222-333344445555} for some.one+x@mail.example.com', env),
    'Cookie: espn_s2=***; SWID=*** for ***', 'no private data');
});

await test('player card: id checked, ESPN errors 502', async () => {
  const f = cardBuilder((id) => {
    if (id === 1) throw new EspnError('ESPN не нашёл игрока 1.');
    return { id, name: 'Jason Robertson' };
  });
  const env = { ...ENV, TEAM_ID: '86' };
  const r = await handleApi(req('/api/player?id=4233875'), env, f.make);
  eq(r.status, 200, 'status');
  eq((await r.json()).name, 'Jason Robertson', 'name');
  eq(f.calls[0][1], 4233875, 'numeric id');
  for (const bad of ['/api/player', '/api/player?id=x', '/api/player?id=1234567890123']) {
    eq((await handleApi(req(bad), env, f.make)).status, 400, bad);
  }
  const miss = await handleApi(req('/api/player?id=1'), env, f.make);
  eq(miss.status, 502, 'unknown player');
  eq((await miss.json()).error, 'ESPN не нашёл игрока 1.', 'text');
});

await test('live: today\'s score from the builder, ESPN errors 502, GET only', async () => {
  let fail = false;
  const make = () => ({ live: async () => { if (fail) throw new EspnError('ESPN ответил ошибкой 503.'); return { day: '2026-12-21', gm: {} }; } });
  const env = { ...ENV, TEAM_ID: '97' };
  const r = await handleApi(req('/api/live'), env, make);
  eq(r.status, 200, 'status');
  eq((await r.json()).day, '2026-12-21', 'answer');
  fail = true;
  eq((await handleApi(req('/api/live'), env, make)).status, 502, 'ESPN error');
  eq((await handleApi(req('/api/live', { method: 'POST' }), env, make)).status, 405, 'POST');
});

await test('builder keeps a player card for five minutes', async () => {
  let asked = 0;
  const schedule = { settings: { proTeams: [{ id: 9, abbrev: 'DAL', proGamesByScoringPeriod: {
    64: [{ id: 777, date: Date.UTC(2026, 11, 20, 17), homeProTeamId: 9, awayProTeamId: 0 }] } }] } };
  const client = {
    proSchedule: async () => schedule,
    playerCard: async (id, sp) => {
      asked++;
      eq(sp, 64, 'today\'s scoring period');
      return { players: [{ id, status: 'FREEAGENT', player: { id, fullName: 'A B', defaultPositionId: 1, proTeamId: 9 } }] };
    },
  };
  const s = { leagueId: 1, teamId: 8, season: 2027 };
  const b = new PlannerDataBuilder(s, client, {});
  const t0 = Date.UTC(2026, 11, 20, 18);
  eq((await b.playerCard(5, t0)).name, 'A B', 'name');
  await b.playerCard(5, t0 + 299999);
  eq(asked, 1, 'second opening from memory');
  await b.playerCard(5, t0 + 300000);
  eq(asked, 2, 'stale card asked again');
});

/** D1 over node:sqlite: the prepare/bind/first/run calls the plan store uses. */
function fakeD1() {
  const db = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => { db.prepare(sql).run(...args); return { success: true }; },
  });
  return { prepare: (sql) => stmt(sql) };
}

const post = (body, headers = { 'X-BSR': '1' }) => req('/api/plans', { method: 'POST', headers, body });

await test('plans: empty at first, saved and read back with a growing mt', async () => {
  const env = { DB: fakeD1() };
  const first = await (await handleApi(req('/api/plans'), env)).json();
  eq(JSON.stringify(first), '{"plans":{},"mt":0,"file":null}', 'empty');
  const plans = { '2026-12-14': { players: [] }, _fav: ['Ник Робертсон'] };
  const r1 = await handleApi(post(JSON.stringify(plans)), env);
  eq(r1.status, 200, 'saved');
  const mt1 = (await r1.json()).mt;
  const back = await (await handleApi(req('/api/plans'), env)).json();
  eq(JSON.stringify(back.plans), JSON.stringify(plans), 'same plans, favorites and Cyrillic included');
  eq(back.mt, mt1, 'mt');
  const mt2 = (await (await handleApi(post('{"a":{}}'), env)).json()).mt;
  if (!(mt2 > mt1)) throw new Error('mt did not grow');
  eq(JSON.stringify((await (await handleApi(req('/api/plans'), env)).json()).plans), '{"a":{}}', 'replaced');
});

await test('plans: refused without X-BSR, bad bodies 400, no database 500', async () => {
  const env = { DB: fakeD1() };
  eq((await handleApi(post('{}', {}), env)).status, 403, 'no header');
  for (const body of ['[1]', 'null', '{bad', '']) {
    eq((await handleApi(post(body), env)).status, 400, 'body ' + body);
  }
  eq((await handleApi(post('"' + 'x'.repeat(2000001) + '"'), env)).status, 400, 'too big');
  eq(JSON.stringify((await (await handleApi(req('/api/plans'), env)).json()).plans), '{}', 'nothing saved');
  eq((await handleApi(req('/api/plans', { method: 'PUT', headers: { 'X-BSR': '1' } }), env)).status, 405, 'PUT');
  const none = await handleApi(req('/api/plans'), {});
  eq(none.status, 500, 'no D1 binding');
  if (!(await none.json()).error.includes('D1')) throw new Error('no hint about D1');
});

await test('plans: a failing database is an error, never empty plans', async () => {
  const broken = { prepare: () => ({ bind() { return this; }, first: async () => { throw new Error('D1 down'); },
    run: async () => { throw new Error('D1 down'); } }) };
  const r = await handleApi(req('/api/plans'), { DB: broken });
  eq(r.status, 500, 'status');
  if ('plans' in (await r.json())) throw new Error('error answer must carry no plans');
});

await test('plan store keeps users apart', async () => {
  const db = fakeD1();
  await new PlanStore(db, 'a@x').write({ w: 1 });
  eq(JSON.stringify((await new PlanStore(db, 'b@x').read()).plans), '{}', 'other user');
  eq(JSON.stringify((await new PlanStore(db, 'a@x').read()).plans), '{"w":1}', 'own');
});

// --- users: Cloudflare Access sign-in, the chosen league and team ---

const TEAM_DOMAIN = 'team.cloudflareaccess.com';
const AUD = 'aud-tag';
const b64u = (x) => Buffer.from(x).toString('base64url');

/** An RSA key like Access's, its certs answer and a signer of Access tokens. */
async function accessKeys(kid = 'k1') {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const sign = async (claims, header = { alg: 'RS256', kid, typ: 'JWT' }) => {
    const head = b64u(JSON.stringify(header)) + '.' + b64u(JSON.stringify(claims));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(head));
    return head + '.' + b64u(new Uint8Array(sig));
  };
  return { jwk: { ...jwk, kid, alg: 'RS256', use: 'sig' }, sign };
}

const NOW = Date.UTC(2026, 11, 20, 18);
const claimsFor = (email, extra = {}) => ({ aud: [AUD], email, iss: 'https://' + TEAM_DOMAIN,
  exp: NOW / 1000 + 3600, iat: NOW / 1000, nbf: NOW / 1000, sub: 'x', type: 'app', ...extra });

const keys = await accessKeys();
let certsAsked = 0;
const certs = async (url) => {
  certsAsked++;
  eq(url, 'https://' + TEAM_DOMAIN + '/cdn-cgi/access/certs', 'certs url');
  return new Response(JSON.stringify({ keys: [keys.jwk] }));
};
const withToken = (token) => ({ headers: new Headers(token ? { 'Cf-Access-Jwt-Assertion': token } : {}) });

await test('Access token: the e-mail from a valid token, keys read once', async () => {
  const auth = new AccessAuth(TEAM_DOMAIN, AUD, certs);
  certsAsked = 0;
  eq(await auth.email(withToken(await keys.sign(claimsFor('Ivan@Example.com'))), NOW), 'ivan@example.com', 'email');
  eq(await auth.email(withToken(await keys.sign(claimsFor('b@x.ru'))), NOW + 1000), 'b@x.ru', 'second');
  eq(certsAsked, 1, 'keys cached');
});

await test('Access token: forged, foreign, expired and missing tokens are refused', async () => {
  const auth = new AccessAuth(TEAM_DOMAIN, AUD, certs);
  const other = await accessKeys('k1');      // same key id, another key: a forgery
  const refuse = async (token, what, now = NOW) => {
    try { await auth.email(withToken(token), now); } catch (e) {
      if (e.name !== 'Error' || !/[а-я]/.test(e.message)) throw e;
      return;
    }
    throw new Error('accepted: ' + what);
  };
  await refuse(null, 'no header');
  await refuse('abc', 'not a JWT');
  await refuse(await other.sign(claimsFor('a@x')), 'forged signature');
  await refuse(await keys.sign(claimsFor('a@x', { aud: ['other'] })), 'other application');
  await refuse(await keys.sign(claimsFor('a@x', { iss: 'https://evil.cloudflareaccess.com' })), 'other team');
  await refuse(await keys.sign(claimsFor('a@x')), 'expired', NOW + 2 * 3600 * 1000);
  await refuse(await keys.sign(claimsFor('a@x'), { alg: 'none', kid: 'k1' }), 'alg none');
  await refuse(await keys.sign(claimsFor('a@x'), { alg: 'RS256', kid: 'k2' }), 'unknown key');
  await refuse(await keys.sign(claimsFor('')), 'no e-mail');
  const [h, , sig] = (await keys.sign(claimsFor('a@x'))).split('.');
  await refuse(h + '.' + b64u(JSON.stringify(claimsFor('boss@x'))) + '.' + sig, 'changed claims');
});

/** A league directory without ESPN: league 1 has teams 8 and 3, league 2 is not answering. */
function fakeDirectory(more = []) {
  let asked = 0;
  const dir = new LeagueDirectory((id) => ({
    leagueTeams: async () => {
      asked++;
      if (id === 2) throw new EspnError('ESPN ответил ошибкой 503.');
      return { settings: { name: 'Radio Tkachiki 66' },
        teams: [{ id: 8, name: 'Ястребы', abbrev: 'YAS' }, { id: 3, location: 'Big', nickname: 'Bears', abbrev: 'BB' }, ...more] };
    },
  }));
  return { dir, asked: () => asked };
}

const CLOUD = { ...ENV, LEAGUE_ID: '1', TEAM_ID: '8', LEAGUES: '1, 2', ACCESS_TEAM_DOMAIN: TEAM_DOMAIN, ACCESS_AUD: AUD };

/** handleApi as a signed-in user (or without a token when email is null). */
async function cloudCall(env, deps, email, path, init = {}) {
  const headers = new Headers(init.headers || {});
  if (email) headers.set('Cf-Access-Jwt-Assertion', await keys.sign(claimsFor(email, { exp: Date.now() / 1000 + 600 })));
  const r = await handleApi(req(path, { ...init, headers }), env, deps);
  return { status: r.status, body: await r.json() };
}

await test('settings: the leagues to choose from', async () => {
  eq(JSON.stringify(leaguesFromEnv({ LEAGUES: '5, 7,5,x', LEAGUE_ID: '9' })), '[5,7]', 'list');
  eq(JSON.stringify(leaguesFromEnv({ LEAGUE_ID: '9' })), '[9]', 'default league');
});

await test('with Access: no token is 401, a new user must choose a team first', async () => {
  const env = { ...CLOUD, DB: fakeD1() };
  const f = fakeBuilder(() => ({ ok: 1 }));
  const deps = { makeBuilder: f.make, directory: fakeDirectory().dir, auth: new AccessAuth(TEAM_DOMAIN, AUD, certs) };
  for (const p of ['/api/data', '/api/live', '/api/lineups', '/api/transactions', '/api/plans', '/api/me', '/api/teams', '/api/search?q=abc', '/api/player?id=1']) {
    const r = await cloudCall(env, deps, null, p);
    eq(r.status, 401, 'no token ' + p);
  }
  eq((await cloudCall(env, deps, null, '/api/ping')).status, 200, 'ping stays open');
  const me = await cloudCall(env, deps, 'new@x.ru', '/api/me');
  eq(JSON.stringify(me.body), JSON.stringify({ email: 'new@x.ru', league: null, team: null, leagueName: null,
    teamName: null, fixed: false, leagues: [1, 2] }), 'me before the choice');
  for (const p of ['/api/data', '/api/live', '/api/lineups', '/api/transactions', '/api/plans', '/api/search?q=abc', '/api/player?id=1']) {
    const r = await cloudCall(env, deps, 'new@x.ru', p);
    eq(r.status, 409, 'not chosen ' + p);
    eq(r.body.choose, true, 'choose flag');
  }
  eq(f.calls.length, 0, 'ESPN not asked');
});

await test('with Access: teams to choose, the choice is checked and kept per user', async () => {
  const env = { ...CLOUD, DB: fakeD1() };
  const f = fakeBuilder(() => ({ ok: 1 }));
  const fd = fakeDirectory();
  const deps = { makeBuilder: f.make, directory: fd.dir, auth: new AccessAuth(TEAM_DOMAIN, AUD, certs) };
  const teams = await cloudCall(env, deps, 'a@x.ru', '/api/teams');
  eq(teams.status, 200, 'teams');
  eq(teams.body.leagues[0].name, 'Radio Tkachiki 66', 'league name');
  eq(teams.body.leagues[0].teams.map((t) => t.name).join(), 'Ястребы,Big Bears', 'teams sorted (Russian order), old names joined');
  eq(teams.body.leagues[1].teams.length, 0, 'league ESPN did not answer');
  if (!teams.body.leagues[1].error) throw new Error('no error text for league 2');
  const choose = (body, headers = { 'X-BSR': '1' }) => cloudCall(env, deps, 'a@x.ru', '/api/me',
    { method: 'POST', headers, body: JSON.stringify(body) });
  eq((await choose({ league: 1, team: 3 }, {})).status, 403, 'no X-BSR');
  eq((await choose({ league: 99, team: 3 })).status, 400, 'league not on the list');
  eq((await choose({ league: 1, team: 99 })).status, 400, 'team not in the league');
  eq((await choose({ league: 2, team: 3 })).status, 502, 'ESPN down');
  const ok = await choose({ league: 1, team: 3 });
  eq(ok.status, 200, 'chosen');
  eq(`${ok.body.league}:${ok.body.team}:${ok.body.teamName}`, '1:3:Big Bears', 'me after the choice');
  eq(fd.asked(), 3, 'league teams cached: one ESPN request per league (league 2 asked twice: errors are not kept)');
  const me = await cloudCall(env, deps, 'a@x.ru', '/api/me');
  eq(`${me.body.league}:${me.body.team}:${me.body.leagueName}`, '1:3:Radio Tkachiki 66', 'kept');
  eq((await cloudCall(env, deps, 'b@x.ru', '/api/me')).body.team, null, 'another user has not chosen');
  const d = await cloudCall(env, deps, 'a@x.ru', '/api/data');
  eq(d.status, 200, 'data');
  eq((await cloudCall(env, { ...deps, makeBuilder: (s) => { throw new Error(`${s.leagueId}:${s.teamId}`); } },
    'a@x.ru', '/api/data?want=1')).status, 200, 'builder of league 1 team 3 is reused');
  eq((await cloudCall(env, deps, 'a@x.ru', '/api/me', { method: 'PUT', headers: { 'X-BSR': '1' } })).status, 405, 'PUT');
});

await test('with Access: plans are kept per user and team, the old owner plans go to the default team', async () => {
  const db = fakeD1();
  await new PlanStore(db).write({ '2026-12-14': { old: 1 } });      // saved by the one-user version
  const env = { ...CLOUD, DB: db };
  const deps = { makeBuilder: fakeBuilder(() => ({})).make, directory: fakeDirectory().dir,
    auth: new AccessAuth(TEAM_DOMAIN, AUD, certs) };
  const pick = (email, team) => cloudCall(env, deps, email, '/api/me',
    { method: 'POST', headers: { 'X-BSR': '1' }, body: JSON.stringify({ league: 1, team }) });
  const plans = async (email) => (await cloudCall(env, deps, email, '/api/plans')).body.plans;
  await pick('b@x.ru', 3);
  eq(JSON.stringify(await plans('b@x.ru')), '{}', 'another team does not get the old plans');
  await pick('owner@x.ru', 8);
  eq(JSON.stringify(await plans('owner@x.ru')), '{"2026-12-14":{"old":1}}', 'default team adopts them');
  eq(JSON.stringify((await new PlanStore(db).read()).plans), '{}', 'old row moved, not copied');
  await pick('c@x.ru', 8);
  eq(JSON.stringify(await plans('c@x.ru')), '{}', 'only once');
  const saved = await cloudCall(env, deps, 'b@x.ru', '/api/plans',
    { method: 'POST', headers: { 'X-BSR': '1' }, body: '{"w":{"b":1}}' });
  eq(saved.status, 200, 'saved');
  eq(JSON.stringify(await plans('owner@x.ru')), '{"2026-12-14":{"old":1}}', 'other user untouched');
  await pick('b@x.ru', 8);
  eq(JSON.stringify(await plans('b@x.ru')), '{}', 'plans of another team are separate');
  await pick('b@x.ru', 3);
  eq(JSON.stringify(await plans('b@x.ru')), '{"w":{"b":1}}', 'back to the first team');
  eq(planKey('b@x.ru', 1, 3), 'b@x.ru|1:3', 'row key');
});

await test('without Access: one user with the default team, no choice to make', async () => {
  const env = { ...ENV, TEAM_ID: '87', DB: fakeD1() };
  const deps = { makeBuilder: fakeBuilder(() => ({ ok: 1 })).make, directory: fakeDirectory().dir };
  const me = await (await handleApi(req('/api/me'), env, deps)).json();
  eq(`${me.email}:${me.team}:${me.fixed}`, 'null:87:true', 'me');
  const r = await handleApi(req('/api/me', { method: 'POST', headers: { 'X-BSR': '1' }, body: '{"league":1,"team":3}' }), env, deps);
  eq(r.status, 400, 'no choice without sign-in');
  eq((await handleApi(req('/api/data'), env, deps)).status, 200, 'data for the default team');
});

// A request that was cut off leaves its promises unsettled forever; Cloudflare also refuses to let another
// request wait on them. In these tests the first request hangs; the next one must not wait for it.
const NEVER = () => new Promise(() => {});

/** fn() settles within a second, or the test fails (a hang means a promise was shared between requests). */
async function noHang(fn, what) {
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(what + ': waits for the cut-off request')), 1000); });
  try { return await Promise.race([fn(), late]); } finally { clearTimeout(timer); }
}

await test('cut-off request: plans are still read (the table check is not shared)', async () => {
  const db = fakeD1();
  let hang = true;
  const flaky = { prepare: (sql) => {
    const st = db.prepare(sql);
    if (hang && sql.startsWith('CREATE')) { hang = false; return { ...st, run: NEVER }; }
    return st;
  } };
  const env = { DB: flaky };
  handleApi(req('/api/plans'), env);   // cut off while the table is being created
  const r = await noHang(() => handleApi(req('/api/plans'), env), 'plans');
  eq(r.status, 200, 'status');
  eq(JSON.stringify((await r.json()).plans), '{}', 'plans');
});

await test('cut-off request: league teams are asked again', async () => {
  let n = 0;
  const dir = new LeagueDirectory(() => ({
    leagueTeams: () => (n++ === 0 ? NEVER() : Promise.resolve({ settings: { name: 'L' }, teams: [] })),
  }));
  dir.info(1);
  eq((await noHang(() => dir.info(1), 'league')).name, 'L', 'name');
  await dir.info(1);
  eq(n, 2, 'the answer is kept');
});

await test('cut-off request: Access keys are loaded again', async () => {
  let n = 0;
  const auth = new AccessAuth(TEAM_DOMAIN, AUD, (url) => (n++ === 0 ? NEVER() : certs(url)));
  auth.email(withToken(await keys.sign(claimsFor('a@x'))), NOW);
  eq(await noHang(async () => auth.email(withToken(await keys.sign(claimsFor('b@x'))), NOW), 'access'), 'b@x', 'email');
});

await test('lineups: dates and auto go to the builder, bad dates are 400', async () => {
  const calls = [];
  const make = () => ({ lineups: async (...a) => { calls.push(a); return { lu: {} }; } });
  const env = { ...ENV, TEAM_ID: '197' };
  eq((await handleApi(req('/api/lineups?from=2026-12-28&to=2027-01-03&auto=1'), env, make)).status, 200, 'status');
  eq(JSON.stringify(calls), JSON.stringify([['2026-12-28', '2027-01-03', true]]), 'args');
  eq((await handleApi(req('/api/lineups?from=2026-02-30&to=2027-01-03'), env, make)).status, 400, 'bad date');
  eq((await handleApi(req('/api/lineups', { method: 'POST' }), env, make)).status, 405, 'POST');
});

await test('lineups: today and later, reused on auto, a failed day left out, all failed is an error', async () => {
  const now = Date.UTC(2026, 11, 23, 17);
  const asked = [];
  let broken = [];
  const client = {
    proSchedule: async () => ({ settings: { proTeams: [{ id: 9, abbrev: 'DAL', proGamesByScoringPeriod: { 86: [{ date: now }] } }] } }),
    teamRoster: async (sp) => {
      asked.push(sp);
      if (broken.includes(sp)) throw new EspnError('503');
      return { teams: [{ id: 8, roster: { entries: [{ lineupSlotId: 7, playerId: 1,
        playerPoolEntry: { player: { fullName: 'A B', defaultPositionId: 1, proTeamId: 9 } } }] } }] };
    },
  };
  const b = new PlannerDataBuilder({ teamId: 8, season: 2027 }, client);
  const { lu } = await b.lineups('2026-12-21', '2026-12-24', false, now);
  eq(Object.keys(lu).join(), '2026-12-23,2026-12-24', 'days');
  eq(JSON.stringify(lu['2026-12-23']), '[["A B",1,9,7,"",1]]', 'rows');
  await b.lineups('2026-12-21', '2026-12-24', true, now + 1000);
  eq(asked.join(), '86,87', 'reused');
  broken = [87];
  eq(Object.keys((await b.lineups('2026-12-21', '2026-12-24', false, now + 1000)).lu).join(), '2026-12-23', 'failed day');
  broken = [86, 87];
  let err = null;
  try { await b.lineups('2026-12-21', '2026-12-24', false, now + 2000); } catch (e) { err = e; }
  eq(err instanceof EspnError, true, 'all failed');
});

await test('cut-off request: live score and data builds do not wait for it', async () => {
  const b = new PlannerDataBuilder({ leagueId: 1, teamId: 8, season: 2027 }, {}, {});
  let live = 0;
  b.doLive = () => (live++ === 0 ? NEVER() : Promise.resolve({ day: 'd' }));
  b.live(1000);
  eq((await noHang(() => b.live(1000), 'live')).day, 'd', 'live');
  await b.live(2000);
  eq(live, 2, 'live answer shared');
  let built = 0;
  b.doBuild = () => (built++ === 0 ? NEVER() : Promise.resolve({ n: built }));
  b.build({ now: 1000 });
  eq((await noHang(() => b.build({ now: 1000 }), 'build')).n, 2, 'build');
  eq((await b.build({ now: 2000, auto: true })).n, 2, 'auto refresh reuses the last build');
});

// --- changing the owner's lineup on ESPN (mirrors LineupWriterTest in test_backend.py) ---

const TODAY = etDate(Date.now());
const OWNER_ENV = { ...CLOUD, OWNER_EMAIL: ' Boss@X.ru ', OWNER_ESPN_S2: 'KEY%2B1', OWNER_SWID: '{ME}' };

/** Both sides of ESPN for LineupWriter: the roster to read and the write host's post(). Today is period 64.
 *  As on ESPN, a period without a lineup of its own (own) has that of the one before it. */
function lineupEspn() {
  const sp = (day) => 64 + Math.round((Date.parse(day) - Date.parse(TODAY)) / 86400000);
  const e = {
    current: 64, last: 194, posts: [], fail: null, ignore: false, locked: [], stuck: [],
    own: { 0: { 1: 7, 2: 3, 3: 5, 4: 5, 5: 7, 6: 8 } },
    slots: (period) => e.own[Math.max(...Object.keys(e.own).map(Number).filter((p) => p <= period))],
    eligible: { 1: [3, 6, 7, 8], 2: [3, 6, 7, 8], 3: [5, 7, 8], 4: [5, 7, 8], 5: [5, 7, 8], 6: [3, 6, 7, 8] },
    proSchedule: async () => ({ settings: { proTeams: [{ id: 9, abbrev: 'A',
      proGamesByScoringPeriod: { [sp(TODAY)]: [{ date: Date.parse(TODAY + 'T20:00:00Z') }] } }] } }),
    teamRoster: async (p) => ({ status: { latestScoringPeriod: e.current, transactionScoringPeriod: e.current + 1, finalScoringPeriod: e.last }, teams: [{ id: 8, roster: {
      entries: Object.entries(e.slots(p)).map(([i, s]) => ({ playerId: +i, lineupSlotId: s, playerPoolEntry: {
        lineupLocked: e.locked.includes(+i), player: { fullName: 'P' + i, eligibleSlots: e.eligible[i] } } })) } }] }),
    post: async (body) => {
      e.posts.push(body);
      const p = body.scoringPeriodId;
      if (!e.ignore && !e.stuck.includes(p)) e.own[p] = { ...e.slots(p), ...Object.fromEntries(body.items.map((x) => [x.playerId, x.toLineupSlotId])) };
      if (e.fail) throw e.fail;
    },
  };
  return e;
}
const WS = { leagueId: 1, teamId: 8, season: 2027, espnS2: 'KEY', swid: 'ME' };
const applyOn = async (e, moves, day = TODAY) => (await new LineupWriter(WS, e, e).apply({ [day]: moves }))[day];

await test('lineup writer: a swap today and later', async () => {
  const e = lineupEspn();
  eq(JSON.stringify(await applyOn(e, [[1, 7, 3], [2, 3, 7]])), '{"ok":1}', 'today');
  eq(JSON.stringify(e.posts[0]), JSON.stringify({ isLeagueManager: false, teamId: 8, memberId: '{ME}', type: 'ROSTER',
    scoringPeriodId: 64, executionType: 'EXECUTE', items: [      // the one leaving the slot goes first
      { playerId: 2, type: 'LINEUP', fromLineupSlotId: 3, toLineupSlotId: 7 },
      { playerId: 1, type: 'LINEUP', fromLineupSlotId: 7, toLineupSlotId: 3 }] }), 'body');
  e.posts.length = 0;
  eq((await applyOn(e, [[1, 7, 6]], addDays(TODAY, 1))).ok, 1, 'tomorrow');
  eq(e.posts[0].type + e.posts[0].scoringPeriodId, 'FUTURE_ROSTER65', 'later day');
});

await test('lineup writer: other days stay as they were, several days at once', async () => {
  const e = lineupEspn(), before = JSON.stringify(e.slots(64));
  eq(JSON.stringify(await applyOn(e, [[1, 7, 3], [2, 3, 7]])), '{"ok":1}', 'today');
  eq(e.posts.map((p) => p.scoringPeriodId).join(), '64,65', 'the day after is put back');
  eq(JSON.stringify(e.slots(65)) + JSON.stringify(e.slots(90)), before + before, 'later days');
  e.posts.length = 0;
  await applyOn(e, [[1, 3, 6]]);
  eq(e.posts.length, 1, 'it has its own lineup now');

  const m = lineupEspn(), d = (i) => addDays(TODAY, i);
  const out = await new LineupWriter(WS, m, m).apply({ [d(0)]: [[1, 7, 3]], [d(1)]: [[1, 7, 6]], [d(3)]: [[1, 7, 3], [2, 3, 7]] });
  eq(JSON.stringify(out), JSON.stringify({ [d(0)]: { ok: 1 }, [d(1)]: { ok: 1 }, [d(3)]: { ok: 1 } }), 'all days');
  eq([64, 65, 66, 67, 68, 69].map((p) => m.slots(p)[1]).join(), '3,6,7,3,7,7', 'each day on its own');
  eq(JSON.stringify(m.slots(66)) + JSON.stringify(m.slots(68)), before + before, 'days between and after');

  const s = lineupEspn();
  s.stuck = [65];
  const r = await applyOn(s, [[1, 7, 3]]);
  eq(r.ok, 1, 'changed');
  has(r.warn, 'следующие дни');
  s.last = 64;
  eq(JSON.stringify(await applyOn(s, [[1, 3, 7]])), '{"ok":1}', 'nothing after the last day of the season');
});

await test('lineup writer: refused without a request', async () => {
  const e = lineupEspn();
  e.locked = [2];
  for (const [moves, text] of [[[[1, 3, 7]], 'изменилась'], [[[99, 7, 3]], 'изменилась'], [[[2, 3, 7]], 'матч уже начался'],
    [[[1, 7, 5]], 'не подходит'], [[[1, 7, 8]], 'не подходит'], [[[6, 8, 3]], 'не подходит'], [[[5, 7, 5]], 'больше, чем мест']]) {
    has((await applyOn(e, moves)).error, text);
  }
  has((await applyOn(e, [[1, 7, 3]], addDays(TODAY, -1))).error, 'прошёл');
  e.current = 65;
  has((await applyOn(e, [[1, 7, 3]])).error, 'закрыл');
  eq(e.posts.length, 0, 'posts');
});

await test('lineup writer: the result is read back, a failed day does not stop the others', async () => {
  const e = lineupEspn();
  e.fail = new EspnError('Нет ответа ESPN: timed out');
  eq((await applyOn(e, [[1, 7, 3]])).ok, 1, 'the answer was lost, the change was made');
  e.ignore = true;
  has((await applyOn(e, [[1, 3, 7]])).error, 'timed out');
  e.fail = null;
  has((await applyOn(e, [[1, 3, 7]])).error, 'не поменялись');
  const two = lineupEspn();
  const out = await new LineupWriter(WS, two, two).apply({ [addDays(TODAY, 1)]: [[1, 7, 3]], [TODAY]: [[1, 3, 7]] });
  eq(Object.values(out).map((x) => Object.keys(x)[0]).join(), 'error,ok', 'days');
});

await test('lineup writer: malformed bodies', async () => {
  const ok = { id: 1, from: 7, to: 3 };
  eq(JSON.stringify(LineupWriter.parse({ days: { '2027-01-05': [ok] } })), '{"2027-01-05":[[1,7,3]]}', 'parsed');
  for (const bad of [[], {}, null, { days: {} }, { days: [ok] }, { days: { x: [ok] } }, { days: { '2027-01-05': [] } },
    { days: { '2027-01-05': [ok, ok] } }, { days: { '2027-01-05': [{ ...ok, id: '1' }] } }, { days: { '2027-01-05': [{ ...ok, id: true }] } },
    { days: { '2027-01-05': ['x'] } }]) {
    let threw = false;
    try { LineupWriter.parse(bad); } catch (e) { threw = true; }
    if (!threw) throw new Error('accepted: ' + JSON.stringify(bad));
  }
});

await test('write client: the request, errors never show the keys', async () => {
  const seen = [];
  const client = (status, body, s = WS) => new EspnWriteClient(s, async (url, init) => { seen.push({ url, init }); return new Response(body, { status }); });
  const error = async (c) => { try { await c.post({ items: [] }); } catch (e) { if (!(e instanceof EspnError)) throw e; return e.message; } return ''; };
  eq(await error(client(200, '{}')), '', 'ok');
  eq(new URL(seen[0].url).host + seen[0].init.method, 'lm-api-writes.fantasy.espn.comPOST', 'address');
  eq(seen[0].init.headers.Cookie, 'espn_s2=KEY; SWID={ME}', 'keys');
  eq(seen[0].init.redirect, 'manual', 'keys do not follow a redirect');
  for (const [status, body, text] of [[409, '{"messages":["Slot is full"]}', 'Slot is full'], [500, '<html>', '(500).'], [400, '[]', '(400).'],
    [302, '', '(302).'], [401, '', 'ключи']]) {
    const m = await error(client(status, status === 302 ? null : body));
    has(m, text);
    if (m.includes('KEY') && !m.includes('OWNER_')) throw new Error('key shown');
  }
  const n = seen.length, bad = await error(client(200, '{}', { ...WS, espnS2: 'SECRET\nX' }));
  has(bad, 'с ошибкой');
  if (bad.includes('SECRET')) throw new Error('key shown');
  eq(seen.length, n, 'not sent');
});

await test('writing: only the owner on the default team, for the others there is no sign of it', async () => {
  const env = { ...OWNER_ENV, LEAGUES: '1', DB: fakeD1() };
  const e = lineupEspn(), forgot = [];
  const makeBuilder = () => ({ forgetLineups: (d) => forgot.push(...d) });
  let got = null;
  const deps = { makeBuilder, directory: fakeDirectory().dir, auth: new AccessAuth(TEAM_DOMAIN, AUD, certs),
    makeWriter: (s, reads) => { got = { s, reads }; return new LineupWriter(s, e, e); } };
  const xbsr = { 'X-BSR': '1' };
  const pick = (email, team) => cloudCall(env, deps, email, '/api/me', { method: 'POST', headers: xbsr, body: JSON.stringify({ league: 1, team }) });
  const send = (email, body = { days: { [TODAY]: [{ id: 1, from: 7, to: 3 }] } }, headers = xbsr, on = env) =>
    cloudCall(on, deps, email, '/api/espn/lineup', { method: 'POST', headers, body: JSON.stringify(body) });
  const nope = JSON.stringify((await cloudCall(env, deps, 'a@x.ru', '/api/nope')).body);

  eq((await send('boss@x.ru')).status, 404, 'owner without a team');
  eq('write' in (await pick('a@x.ru', 8)).body, false, 'another user on the same team');
  const other = await send('a@x.ru');
  eq(other.status + JSON.stringify(other.body), 404 + nope, 'looks like any unknown address');
  eq('write' in (await pick('boss@x.ru', 3)).body, false, 'the owner on another team');
  eq((await send('boss@x.ru')).status, 404, 'the owner on another team cannot send');
  eq((await pick('boss@x.ru', 8)).body.write, true, 'the owner on his team');
  eq((await cloudCall(env, deps, 'boss@x.ru', '/api/me')).body.write, true, 'me');
  eq(JSON.stringify((await cloudCall(env, deps, null, '/api/ping')).body), '{"live":true,"cloud":true}', 'ping says nothing');
  for (const k of ['OWNER_EMAIL', 'OWNER_ESPN_S2', 'OWNER_SWID', 'ACCESS_AUD']) {
    const off = { ...env, [k]: '' };
    eq((await send('boss@x.ru', undefined, xbsr, off)).status, 404, 'off without ' + k);
    eq('write' in (await cloudCall(off, deps, 'boss@x.ru', '/api/me')).body, false, 'no button without ' + k);
  }
  eq((await send(null)).status, 401, 'no sign-in');
  eq((await send('boss@x.ru', undefined, {})).status, 403, 'no X-BSR');
  eq((await send('boss@x.ru', { days: {} })).status, 400, 'malformed');
  eq((await cloudCall(env, deps, 'boss@x.ru', '/api/espn/lineup')).status, 405, 'GET');
  eq(got, null, 'ESPN not touched so far');

  const ok = await send('boss@x.ru');
  eq(ok.status + JSON.stringify(ok.body), `200{"days":{"${TODAY}":{"ok":1}}}`, 'sent');
  eq(`${got.s.espnS2} ${got.s.swid} ${got.s.teamId}`, 'KEY%2B1 ME 8', 'written with the owner keys');
  eq(got.reads.espnS2 + got.reads.swid, '', 'read without them');
  eq(forgot.join(), TODAY, 'the day is read again');
});

// --- adding and dropping the owner's players on ESPN (mirrors RosterWriterTest in test_backend.py) ---

/** Both sides of ESPN for RosterWriter. The day's games have begun: changes show on the roster of the next period only. */
function swapEspn(over = {}) {
  const e = {
    posts: [], slept: [], fail: null, ignore: false, slow: 0, unread: false, undroppable: [],
    mine: { 1: 3, 2: 7, 3: 8 }, next: { 1: 3, 2: 7, 3: 8 },
    pool: { 11: ['FREEAGENT', 0], 12: ['FREEAGENT', 0], 13: ['WAIVERS', 0], 14: ['ONTEAM', 3] },
    teamRoster: async (p) => {
      if (e.posts.length && e.unread) throw new EspnError('Нет связи с ESPN.');
      let slots = p === 65 ? e.next : e.mine;
      if (e.posts.length && p === 65 && e.slow) { e.slow--; slots = e.mine; }
      return { status: { latestScoringPeriod: 64, transactionScoringPeriod: 65, finalScoringPeriod: 194, currentMatchupPeriod: 10 }, teams: [{
        id: 8, transactionCounter: { matchupAcquisitionTotals: { 10: 2 } }, roster: { entries: Object.entries(slots).map(([i, s]) => ({
          playerId: +i, lineupSlotId: s, playerPoolEntry: { player: { fullName: 'P' + i, droppable: !e.undroppable.includes(+i) } } })) } }] };
    },
    playersByIds: async (ids) => ({ players: ids.filter((i) => e.pool[i])
      .map((i) => ({ id: i, status: e.pool[i][0], onTeamId: e.pool[i][1], player: { fullName: 'P' + i } })) }),
    first: Date.now() - 1000,      // start of the day's first game
    proSchedule: async () => ({ settings: { proTeams: [{ id: 9, abbrev: 'DAL', proGamesByScoringPeriod: {
      64: e.first ? [{ date: e.first + 1000 }, { date: e.first }] : [], 63: [{ date: Date.now() - 86400000 }] } }] } }),
    teams: async () => [{ id: 3, name: 'Rivals' }, { id: 8, name: 'Mine' }],
    post: async (body) => {
      e.posts.push(body);
      if (!e.ignore) for (const x of body.items) if (x.type === 'ADD') e.next[x.playerId] = 7; else delete e.next[x.playerId];
      if (e.fail) throw e.fail;
    },
  };
  return Object.assign(e, over);
}
const rosterWriter = (e) => new RosterWriter(WS, e, e, async (ms) => { e.slept.push(ms); });
const swap = async (e, rows) => (await rosterWriter(e).apply(rows)).map((x) => x.error || 'ok ' + x.ok);

await test('roster writer: a swap is one request, nobody is dropped for a player who is not free', async () => {
  const e = swapEspn();
  eq((await swap(e, [[11, 1]])).join(), 'ok 1', 'swap');
  eq(JSON.stringify(e.posts), JSON.stringify([{ isLeagueManager: false, teamId: 8, memberId: '{ME}', type: 'FREEAGENT', scoringPeriodId: 64,
    executionType: 'EXECUTE', items: [{ playerId: 11, type: 'ADD', toTeamId: 8 }, { playerId: 1, type: 'DROP', fromTeamId: 8 }] }]), 'body');
  eq((await swap(e, [[12, null], [null, 2]])).join(), 'ok 1,ok 1', 'add alone, drop alone');
  eq(e.posts.slice(1).map((p) => p.items.map((x) => x.type).join('+')).join(), 'ADD,DROP', 'items');
  eq(e.posts.slice(1).map((p) => p.type).join(), 'FREEAGENT,ROSTER', 'types as in the ESPN log');

  const t = swapEspn();
  eq((await swap(t, [[14, 1], [13, 2], [99, 3], [11, 1]])).join('|'),
    'P14 уже в команде «Rivals».|P13 сейчас на вейверах: нужна заявка на сайте ESPN.|Игрок 99 сейчас недоступен на ESPN.|ok 1', 'taken');
  eq(t.posts.length + Object.keys(t.next).join(), '12,3,11', 'only the free one');

  const n = swapEspn({ undroppable: [2] });
  const out = await swap(n, [[11, 77], [11, 2], [1, 3]]);
  ['уже нет в вашем составе', 'P2: ESPN не разрешает', 'уже в вашем составе'].forEach((text, i) => has(out[i], text));
  eq(n.posts.length, 0, 'no request');
});

await test('roster writer: the result is read back, nothing is sent after an unknown one', async () => {
  const e = swapEspn({ slow: 1 });
  eq((await swap(e, [[11, 1]])).join(), 'ok 1', 'shown a little later');
  eq(e.slept.join(), '1500', 'one pause');
  e.fail = new EspnError('Нет ответа ESPN: timed out');
  eq((await swap(e, [[12, 2]])).join(), 'ok 1', 'the answer was lost, the swap was made');
  const no = swapEspn({ ignore: true, fail: new EspnRefused('ESPN не принял изменения (409): Roster is full') });
  const refused = await swap(no, [[11, 1], [12, 2]]);
  eq(refused.filter((x) => x.endsWith('Roster is full')).length + no.posts.length + no.slept.length, 4, 'a refusal does not stop the others');
  for (const [over, text] of [[{ ignore: true }, 'состав не поменялся'], [{ unread: true }, 'проверить результат не удалось'],
    [{ ignore: true, fail: new EspnError('Нет ответа ESPN: timed out') }, 'могла примениться позже']]) {
    const u = swapEspn(over), out = await swap(u, [[11, 1], [12, 2]]);
    has(out[0], text);
    has(out[1], 'Не отправлено');
    eq(u.posts.length, 1, 'never sent twice');
  }
});

await test('roster writer: check and malformed bodies', async () => {
  const e = swapEspn({ undroppable: [2] });
  e.pool[1] = ['ONTEAM', 8];
  const c = await rosterWriter(e).check([11, 13, 14, 1, 99]);
  eq(JSON.stringify(c.roster) + JSON.stringify(c.used), '[[1,"P1",3,1],[2,"P2",7,0],[3,"P3",8,1]]{"10":2}', 'roster');
  eq(`${c.day} ${c.next}`, addDays(TODAY, 1) + ' null', 'the first game has started');
  const later = async (first) => { e.first = first; const x = await rosterWriter(e).check([]); return `${x.day} ${x.next}`; };
  const soon = Date.now() + 5000;
  eq(await later(soon), `${TODAY} ${soon}`, 'before it');
  eq(await later(null), TODAY + ' null', 'no games that day');
  eq([11, 13, 14, 1, 99].map((i) => c.players[i].st + (c.players[i].team || '')).join(), 'free,waivers,takenRivals,mine,none', 'players');
  eq(JSON.stringify((await rosterWriter(e).check([])).players) + e.posts.length, '{}0', 'nobody to add');
  eq(JSON.stringify(RosterWriter.parse({ swaps: [{ add: 11, drop: 1 }, { add: 12, drop: null }, { drop: 2 }] })), '[[11,1],[12,null],[null,2]]', 'parsed');
  for (const bad of [[], {}, null, { swaps: [] }, { swaps: {} }, { swaps: ['x'] }, { swaps: [{}] }, { swaps: [{ add: '11', drop: 1 }] },
    { swaps: [{ add: true, drop: 2 }] }, { swaps: [{ add: 0, drop: 2 }] }, { swaps: [{ add: 11, drop: 11 }] },
    { swaps: [{ add: 11, drop: 1 }, { add: 12, drop: 1 }] }, { swaps: [1, 2, 3, 4, 5, 6, 7, 8].map((add) => ({ add })) }]) {
    let threw = false;
    try { RosterWriter.parse(bad); } catch (x) { threw = true; }
    if (!threw) throw new Error('accepted: ' + JSON.stringify(bad));
  }
});

await test('swaps route: only the owner on the default team', async () => {
  const env = { ...OWNER_ENV, TEAM_ID: '66', LEAGUES: '1', DB: fakeD1() };   // a team of its own: builders are kept between tests
  const e = swapEspn(), forgot = [];
  let got = null;
  const deps = { makeBuilder: () => ({ forgetLineups: (d) => forgot.push(...d) }), directory: fakeDirectory([{ id: 66, name: 'Swaps' }]).dir,
    auth: new AccessAuth(TEAM_DOMAIN, AUD, certs), makeRosterWriter: (s, reads) => { got = { s, reads }; return rosterWriter(e); } };
  const xbsr = { 'X-BSR': '1' };
  const pick = (email, team) => cloudCall(env, deps, email, '/api/me', { method: 'POST', headers: xbsr, body: JSON.stringify({ league: 1, team }) });
  const check = (email) => cloudCall(env, deps, email, '/api/espn/swaps?add=11,x,14,11');
  const send = (email, body = { swaps: [{ add: 11, drop: 1 }] }, headers = xbsr) =>
    cloudCall(env, deps, email, '/api/espn/swaps', { method: 'POST', headers, body: JSON.stringify(body) });
  const nope = JSON.stringify((await cloudCall(env, deps, 'a@x.ru', '/api/nope')).body);
  await pick('a@x.ru', 66);
  for (const call of [check, send]) {
    const other = await call('a@x.ru');
    eq(other.status + JSON.stringify(other.body), 404 + nope, 'looks like any unknown address');
  }
  await pick('boss@x.ru', 8);
  eq((await check('boss@x.ru')).status + (await send('boss@x.ru')).status, 808, 'the owner on another team');
  await pick('boss@x.ru', 66);
  eq((await send('boss@x.ru', undefined, {})).status, 403, 'no X-BSR');
  eq((await send('boss@x.ru', { swaps: [] })).status, 400, 'malformed');
  eq(got, null, 'ESPN not touched so far');
  eq(JSON.stringify((await check('boss@x.ru')).body.players), '{"11":{"st":"free"},"14":{"st":"taken","team":"Rivals"}}', 'check');
  eq(e.posts.length, 0, 'the check changes nothing');
  const ok = await send('boss@x.ru');
  eq(ok.status + JSON.stringify(ok.body), '200{"swaps":[{"ok":1}]}', 'sent');
  eq(`${got.s.espnS2} ${got.s.swid}` + got.reads.espnS2 + got.reads.swid, 'KEY%2B1 ME', 'the owner keys are for writing only');
  eq(forgot.join(), TODAY, 'the lineups are read again');
});

/** ESPN for the owner's panel. made: {period the change was made in: [transactions]}. Period 1 is 2026-12-20. */
function panelEspn(made, schedule = []) {
  const asked = { tr: [], players: 0, pro: 0, matchups: [] };
  return {
    asked,
    proSchedule: async () => { asked.pro++; return { settings: { proTeams: [{ id: 1, proGamesByScoringPeriod: { 1: [{ date: Date.UTC(2026, 11, 20, 18) }] } }] } }; },
    transactions: async (p) => { asked.tr.push(p); return { transactions: made[p] || [] }; },
    playersByIds: async (ids) => { asked.players++; return { players: ids.filter((i) => i < 100).map((id) => ({ id, player: { fullName: 'P' + id } })) }; },
    matchups: async (ps) => { asked.matchups.push(ps); return { teams: [{ id: 8, name: 'Mine' }, { id: 3, name: 'Three' }], schedule: schedule.filter((m) => ps.includes(m.matchupPeriodId)) }; },
  };
}
const tx = (id, type, period, t, items, more = {}) => ({ id, type, status: 'EXECUTED', teamId: 8, scoringPeriodId: period, proposedDate: t, items, ...more });
const moved = (playerId, from, to) => ({ type: 'LINEUP', playerId, fromLineupSlotId: from, toLineupSlotId: to, fromTeamId: 0, toTeamId: 0 });
const PANEL_NOW = Date.UTC(2026, 11, 25, 12);      // period 6
const PANEL_TEAM = { leagueId: 1, teamId: 8, season: 2027 };

await test('owner log: what ESPN has carried out, by the day it is for; finished days are asked once', async () => {
  const made = {
    2: [tx('a', 'ROSTER', 2, 10, [moved(1, 7, 3), moved(2, 3, 3)]),
      tx('b', 'FREEAGENT', 2, 20, [{ type: 'ADD', playerId: 5, fromTeamId: 0, toTeamId: 8 }, { type: 'DROP', playerId: 6, fromTeamId: 8, toTeamId: 0 }]),
      tx('x1', 'WAIVER', 2, 21, [{ type: 'ADD', playerId: 5, toTeamId: 8 }], { status: 'PENDING' }),
      tx('x2', 'ROSTER', 2, 22, [moved(1, 7, 3)], { teamId: 3 }),
      tx('x3', 'DRAFT', 2, 23, [{ type: 'DRAFT', playerId: 5, toTeamId: 8 }])],
    3: [tx('c', 'TRADE_ACCEPT', 3, 30, [{ type: 'TRADE', playerId: 7, fromTeamId: 3, toTeamId: 8 }, { type: 'TRADE', playerId: 500, fromTeamId: 8, toTeamId: 3 }], { teamId: 3, processDate: 35 })],
    6: [tx('d', 'FUTURE_ROSTER', 16, 60, [moved(1, 3, 7)])],
  };
  const e = panelEspn(made), db = fakeD1(), log = () => new OwnerLog(PANEL_TEAM, e, new OwnerCache(db, PANEL_TEAM));
  const all = await log().build('2026-12-20', '2027-01-10', PANEL_NOW);
  eq(JSON.stringify(all), JSON.stringify([
    { t: 60, day: '2027-01-04', p: { P1: 1 }, mv: [['P1', 3, 7]] },
    { t: 35, day: '2026-12-22', p: { P7: 7 }, add: ['P7'], drop: ['игрок 500'], how: 'tr' },
    { t: 20, day: '2026-12-21', p: { P5: 5, P6: 6 }, add: ['P5'], drop: ['P6'], how: 'fa' },
    { t: 10, day: '2026-12-21', p: { P1: 1, P2: 2 }, mv: [['P1', 7, 3]] }]), 'log');
  eq(e.asked.tr.join(), '1,2,3,4,5,6', 'no requests for the days ahead');
  e.asked.tr.length = 0;
  eq((await log().build('2027-01-04', '2027-01-10', PANEL_NOW)).length, 1, 'made earlier for a later day');
  eq(e.asked.tr.join() + '|' + e.asked.pro, '5,6|2', 'only yesterday and today again');
  e.asked.tr.length = 0;
  eq((await log().build('2026-12-20', '2026-12-22', PANEL_NOW)).length, 3, 'finished days');
  eq(e.asked.tr.length, 0, 'come from the database');
  const cache = new OwnerCache(db, PANEL_TEAM);
  await cache.put('log', [...await cache.all('log')].map(([d, list]) => [d, list.map(({ p, ...x }) => x)]));   // as saved before the ids came
  eq((await log().build('2026-12-20', '2026-12-22', PANEL_NOW)).every((x) => x.p), true, 'old entries get the ids');
  eq(e.asked.tr.join(), '2,3', 'only the days with entries are read again');
});

await test('owner log: adds and drops made after the first game of the day count from the next day', async () => {
  const start = Date.UTC(2026, 11, 20, 18), add = [{ type: 'ADD', playerId: 5, toTeamId: 8 }];     // the first game of period 1
  const e = panelEspn({ 1: [tx('a', 'FREEAGENT', 1, start - 1, add), tx('b', 'FREEAGENT', 1, start, add), tx('c', 'ROSTER', 1, start + 1, [moved(1, 7, 3)]),
    tx('d', 'ROSTER', 1, start + 2, [{ type: 'DROP', playerId: 6, fromTeamId: 8 }])], 2: [tx('e', 'FREEAGENT', 2, start + 86400000, add)] });
  const db = fakeD1(), get = async (from, to) => (await new OwnerLog(PANEL_TEAM, e, new OwnerCache(db, PANEL_TEAM)).build(from, to, PANEL_NOW)).map((x) => [x.t - start, x.day, x.on || '']);
  eq(JSON.stringify(await get('2026-12-21', '2026-12-27')), JSON.stringify([[86400000, '2026-12-21', ''], [2, '2026-12-20', '2026-12-21'], [0, '2026-12-20', '2026-12-21']]), 'the next matchup; no games on the 21st');
  eq((await get('2026-12-14', '2026-12-20')).length, 4, 'made on the day');
  eq(e.asked.pro, 2, 'the schedule: for the offset and for the first games, then from the database');
});

await test('owner results: wins and losses from my side, finished matchups are asked once', async () => {
  const side = (teamId, wins, losses, ties) => ({ teamId, cumulativeScore: { wins, losses, ties } });
  const m = (p, home, away, winner) => ({ matchupPeriodId: p, home, away, winner });
  const e = panelEspn({}, [m(1, side(8, 12, 6, 2), side(3, 6, 12, 2), 'HOME'), m(2, side(3, 9, 5, 6), side(8, 5, 9, 6), 'HOME'),
    m(3, side(3, 9, 9, 2), side(8, 9, 9, 2), 'TIE'), m(3, side(4, 1, 1, 1), side(5, 1, 1, 1), 'HOME'), m(4, side(8, 7, 9, 4), side(3, 9, 7, 4), 'UNDECIDED')]);
  const db = fakeD1(), results = () => new OwnerResults(PANEL_TEAM, e, new OwnerCache(db, PANEL_TEAM)).build(4);
  const want = JSON.stringify({ team: 'Mine', r: [[1, 'Three', 12, 6, 2, 1], [2, 'Three', 5, 9, 6, -1], [3, 'Three', 9, 9, 2, 0], [4, 'Three', 7, 9, 4, null]] });
  eq(JSON.stringify(await results()), want, 'results');
  eq(JSON.stringify(await results()), want, 'the same from the database');
  eq(JSON.stringify(e.asked.matchups), '[[1,2,3,4],[3,4]]', 'the last finished one is read again');
  eq((await new OwnerCache(db, { ...PANEL_TEAM, teamId: 9 }).all('results')).size, 0, 'another team has its own');
});

await test('owner sections: the data is only for the site owner', async () => {
  const env = { ...CLOUD, LEAGUES: '1', LEAGUE_ID: '1', TEAM_ID: '8', SEASON: '2027', OWNER_EMAIL: 'Owner@x.ru', DB: fakeD1(),
    ASSETS: { fetch: async (r) => new Response('file ' + new URL(r.url).pathname) } };
  const e = panelEspn({});
  const deps = (email) => ({ makeClient: () => e, directory: fakeDirectory().dir, auth: { email: async () => email } });
  const get = async (email, path, init) => { const r = await handleApi(req(path, init), env, deps(email)); return { status: r.status, body: await r.json() }; };
  const log = '/api/owner/log?from=2026-12-21&to=2027-01-10';
  eq((await get('owner@x.ru', log)).status, 200, 'log');       // whatever team he has chosen: the panel is about the default one
  eq((await get('owner@x.ru', '/api/owner/results?p=2')).body.team, 'Mine', 'results');
  eq((await get('owner@x.ru', '/api/me')).body.owner, true, 'link');
  eq((await get('owner@x.ru', log, { method: 'POST' })).status, 405, 'read only');
  for (const bad of ['/api/owner/log', '/api/owner/log?from=2026-12-21&to=2027-06-01', '/api/owner/log?from=2027-01-10&to=2026-12-21', '/api/owner/results?p=0', '/api/owner/results?p=x']) {
    eq((await get('owner@x.ru', bad)).status, 400, bad);
  }
  for (const path of [log, '/api/owner/results?p=2']) for (const init of [{}, { method: 'POST' }]) eq((await get('b@x.ru', path, init)).status, 404, 'others: ' + path);
  eq('owner' in (await get('b@x.ru', '/api/me')).body, false, 'no hint for others');
});

const SITE = { ...CLOUD, OWNER_EMAIL: 'Owner@x.ru' };
const asUser = (email, more = {}) => ({ directory: fakeDirectory().dir, auth: { email: async () => email }, ...more });
const ask = async (env, deps, path, init) => { const r = await handleApi(req(path, init), env, deps); return { status: r.status, body: await r.json() }; };
const broken = (text) => () => ({ live: async () => { throw new Error(text); } });

await test('site errors: one row per kind with a counter, fixed ones last, a repeated one is open again', async () => {
  const log = new ErrorLog(fakeD1());
  await log.add({ api: '/api/data', status: 502, text: 'ESPN ответил ошибкой 503.', ray: 'r1' }, 100);
  await log.add({ api: '/api/live', status: 502, text: 'ESPN ответил ошибкой 503.' }, 200);
  await log.add({ api: '/api/data', status: 502, text: 'ESPN ответил ошибкой 500.', ray: 'r2' }, 300);
  const [a, b] = await log.list();
  eq(JSON.stringify([a.api, a.text, a.n, a.first, a.last, a.ray, a.fixed]), JSON.stringify(['/api/data', 'ESPN ответил ошибкой 500.', 2, 100, 300, 'r2', null]), 'counted');
  await log.mark(a.id, 299, true, 400);
  eq((await log.list())[0].fixed, null, 'it has come again after the page was loaded');
  await log.mark(a.id, 300, true, 400);
  eq((await log.list()).map((x) => [x.id === a.id, x.fixed].join()).join('|'), 'false,|true,400', 'fixed is last');
  await log.mark(a.id, 300, false);
  eq((await log.list())[0].fixed, null, 'mark taken off');
  await log.mark(b.id, 200, true, 400);
  await log.add({ api: '/api/live', status: 502, text: 'ESPN ответил ошибкой 503.' }, 500);
  eq(JSON.stringify((await log.list()).map((x) => [x.id, x.fixed])[0]), JSON.stringify([b.id, null]), 'open again and on top');
});

await test('site errors: 5xx answers of the main site only, without e-mails and keys; only the owner sees them', async () => {
  const env = { ...SITE, TEAM_ID: '61', DB: fakeD1(), CF_ACCESS_TOKEN: 'sekret' };
  await new UserStore(env.DB).set('b@x.ru', 1, 61);
  const later = [], deps = asUser('b@x.ru', { makeBuilder: broken('no b@x.ru sekret'), later: (p) => later.push(p) });
  eq((await ask(env, deps, '/api/live', { headers: { 'cf-ray': 'abc-DME' } })).status, 500, 'answer');
  eq(later.length, 2, 'the visit and the error wait until the answer is sent');
  await Promise.all(later);
  eq((await ask(env, asUser('b@x.ru'), '/api/player?id=x')).status, 400, 'not an error of the site');
  const own = asUser('owner@x.ru'), list = (await ask(env, own, '/api/owner/errors')).body.errors;
  eq(JSON.stringify(list.map((x) => [x.api, x.status, x.text, x.ray])), JSON.stringify([['/api/live', 500, 'Ошибка счёта игр: no *** ***', 'abc']]), 'saved');
  const mark = (body, d = own, headers = { 'X-BSR': '1' }) => ask(env, d, '/api/owner/errors', { method: 'POST', headers, body: JSON.stringify(body) });
  const good = { id: list[0].id, last: list[0].last, fixed: true };
  eq((await mark(good, asUser('b@x.ru'))).status, 404, 'others cannot mark');
  eq((await ask(env, asUser('b@x.ru'), '/api/owner/errors')).status, 404, 'or read');
  eq((await mark(good, own, {})).status, 403, 'needs the header');
  eq((await mark({ id: 'x' })).status, 400, 'bad body');
  eq((await ask(env, own, '/api/owner/errors', { method: 'DELETE' })).status, 405, 'method');
  eq((await mark(good)).body.errors[0].fixed > 0, true, 'marked');

  const preview = { ...ENV, LEAGUE_ID: '1', TEAM_ID: '62', DB: fakeD1() };
  await handleApi(req('/api/live'), preview, broken('x'));
  eq((await new ErrorLog(preview.DB).list()).length, 0, 'nothing from previews');
});

await test('an unexpected failure is a JSON 500, and a database that is down does not spoil answers', async () => {
  const down = { prepare: () => { throw new Error('D1 down'); } };
  const r = await ask({ ...SITE, DB: down }, asUser('b@x.ru'), '/api/data');
  eq(r.status, 500, 'status');
  const db = fakeD1(), env = { ...SITE, TEAM_ID: '63', DB: { prepare: (sql) => { if (/visits|site_errors/.test(sql)) throw new Error('D1 down'); return db.prepare(sql); } } };
  await new UserStore(env.DB).set('b@x.ru', 1, 63);
  eq((await ask(env, asUser('b@x.ru', { makeBuilder: fakeBuilder(() => ({ ok: 1 })).make }), '/api/data')).status, 200, 'answer without the visit');
});

await test('visits: first and last, written at most once in five minutes', async () => {
  const db = fakeD1(); let writes = 0;
  const log = new VisitLog({ prepare: (sql) => { if (/INSERT/.test(sql)) writes++; return db.prepare(sql); } });
  for (const t of [1e9, 1e9 + 60000, 1e9 + 300000]) await log.add('b@x.ru', t);
  eq(JSON.stringify([...await log.all()]), '[["b@x.ru",{"first":1000000000,"last":1000300000}]]', 'visit');
  eq(writes, 2, 'writes');
});

await test('site users: the access list from Cloudflare with teams and visits; without a key those who came', async () => {
  const env = { ...SITE, TEAM_ID: '8', DB: fakeD1() };
  const team = (await fakeDirectory().dir.info(1)).teams[0];
  await new UserStore(env.DB).set('b@x.ru', 1, team.id);
  await new UserStore(env.DB).set('gone@x.ru', 1, 999);
  await ask(env, asUser('b@x.ru'), '/api/me');
  const users = async (more, accessFetch) => (await ask({ ...env, ...more }, asUser('owner@x.ru', { accessFetch }), '/api/owner/users')).body;
  const off = await users({}, () => { throw new Error('must not ask'); });
  eq(off.access + '|' + off.users.map((u) => u.email).sort().join(), 'off|b@x.ru,gone@x.ru,owner@x.ru', 'no key');
  const key = { CF_ACCOUNT_ID: 'acc', CF_ACCESS_TOKEN: 'tok' }, mail = (email) => ({ email: { email } });
  let asked = '';
  const apps = { result: [{ aud: 'other', policies: [{ decision: 'allow', include: [mail('no@x.ru')] }] },
    { aud: AUD, policies: [{ decision: 'allow', include: [mail('Owner@x.ru'), mail('b@x.ru'), mail('new@x.ru'), mail('out@x.ru')], exclude: [mail('out@x.ru')] },
      { decision: 'deny', include: [mail('bad@x.ru')] }] }] };
  const d = await users(key, async (url, init) => { asked = url + ' ' + init.headers.Authorization; return new Response(JSON.stringify(apps)); });
  eq(asked, 'https://api.cloudflare.com/client/v4/accounts/acc/access/apps?per_page=100 Bearer tok', 'request');
  const by = Object.fromEntries(d.users.map((u) => [u.email, u]));
  eq(d.access + '|' + Object.keys(by).sort().join(), 'ok|b@x.ru,gone@x.ru,new@x.ru,owner@x.ru', 'everyone');
  eq(JSON.stringify([by['b@x.ru'].team, by['b@x.ru'].access, by['b@x.ru'].last > 0]), JSON.stringify([team.name, true, true]), 'member');
  eq(JSON.stringify([by['gone@x.ru'].team, by['gone@x.ru'].access]), '["Команда 999",false]', 'no longer let in');
  eq(JSON.stringify([by['new@x.ru'].team, by['new@x.ru'].last, by['new@x.ru'].access]), '[null,null,true]', 'has not come yet');
  eq(by['owner@x.ru'].owner, true, 'owner');
  eq('more' in d, false, 'only e-mails');
  apps.result[1].policies.push({ decision: 'allow', include: [{ everyone: {} }] });
  eq((await users(key, async () => new Response(JSON.stringify(apps)))).more, true, 'a rule without e-mails');
  const bad = await users(key, async () => new Response('{}', { status: 403 }));
  eq(bad.access.includes('403') && bad.users.length === 3, true, 'a refused key does not hide the users');
  eq((await ask({ ...env, ...key }, asUser('b@x.ru'), '/api/owner/users')).status, 404, 'others');
});

await test('task times: keys of the plan, kept while the task is there', async () => {
  const plans = { '2026-12-21': { players: [{ name: 'A', added: true, id: 5 }, { name: 'B', added: true, dropped: true, id: 6 }, { name: 'C', irAt: 'x', ir: true },
    { name: 'D', irAt: 'x' }, { name: 'E', dropped: true, locked: true }, { name: 'F' }] }, _fav: ['Z'], _lineup: { '2026-12-26': { G: [3, 7], H: 7 } } };
  eq(TaskTimes.planKeys(plans).join(), 'add|2026-12-21|A,add|2026-12-21|B,drop|2026-12-21|B,ir|2026-12-21|C,unir|2026-12-21|D,mv|2026-12-26|G|3,mv|2026-12-26|H|7', 'keys');
  eq(TaskTimes.wantIds(plans).join(), '5,6', 'ids to look up');
  const times = new TaskTimes(new OwnerCache(fakeD1(), PANEL_TEAM));
  await times.found(['a', 'b'], 1);
  eq(JSON.stringify(await times.found(['b', 'constructor'], 2)), '{"b":1,"constructor":2}', 'new ones get the time');
  eq(JSON.stringify(await times.found(['a', 'b'], 3)), '{"a":3,"b":1}', 'a task that came back is new');
});

await test('task times: a changed injury status with the time and the previous one', async () => {
  const times = new TaskTimes(new OwnerCache(fakeD1(), PANEL_TEAM));
  const at = (h, inj) => ({ ts: `2026-12-25T${h}:00:00.000Z`, roster: [['A', 2, 1, 0, '', '', inj, 11]] });
  eq(JSON.stringify(await times.statuses(at('10', ''))), '{}', 'the first look is not news');
  const want = JSON.stringify({ A: { was: '', t: Date.UTC(2026, 11, 25, 12) } });
  eq(JSON.stringify(await times.statuses(at('12', 'DTD'))), want, 'changed');
  eq(JSON.stringify(await times.statuses(at('11', ''))), want, 'an older answer changes nothing');
  eq(JSON.stringify(await times.statuses(at('13', 'DTD'))), want, 'the time stays');
});

await test('owner tasks: the plan of the default team with times; only the owner, and other teams\' plans leave no trace', async () => {
  const env = { ...SITE, TEAM_ID: '64', DB: fakeD1(), LEAGUES: '1' }, asked = [];
  const makeBuilder = () => ({ build: async (a) => { asked.push(a); return { ts: '2026-12-25T10:00:00.000Z', roster: [] }; }, lineups: async (...a) => ({ lu: { a } }) });
  const own = asUser('owner@x.ru', { makeBuilder }), store = new UserStore(env.DB);
  const save = (body) => ask(env, own, '/api/plans', { method: 'POST', headers: { 'X-BSR': '1' }, body: JSON.stringify(body) });
  const plan = (name) => ({ '2026-12-21': { players: [{ name, added: true, id: 77 }] } });
  await store.set('owner@x.ru', 1, 64);
  eq((await save(plan('A'))).status, 200, 'saved');
  await store.set('owner@x.ru', 1, 3);        // he looks at another team now
  await save(plan('Other'));
  const { status, body } = await ask(env, own, '/api/owner/plan?from=2026-12-14&auto=1');
  eq(status, 200, 'plan');
  eq(Object.keys(body.times).join(), 'add|2026-12-21|A', 'times of the default team');
  eq(JSON.stringify([body.plans, body.league, body.status]), JSON.stringify([plan('A'), 1, {}]), 'answer');
  eq(JSON.stringify(asked), '[{"wantIds":[77],"histStart":"2026-12-14","auto":true}]', 'one build');
  eq(JSON.stringify((await ask(env, own, '/api/owner/lineups?from=2026-12-28&to=2027-01-03')).body.lu.a), '["2026-12-28","2027-01-03",false]', 'lineups');
  const post = (keys, d = own, headers = { 'X-BSR': '1' }) => ask(env, d, '/api/owner/tasks', { method: 'POST', headers, body: JSON.stringify({ keys }) });
  eq((await post(['bench|x'])).body.times['bench|x'] > 0, true, 'found by the page');
  eq((await post('x')).status, 400, 'bad keys');
  eq((await post([], own, {})).status, 403, 'header');
  eq((await ask(env, own, '/api/owner/tasks')).status, 405, 'method');
  for (const p of ['/api/owner/plan', '/api/owner/lineups?from=2026-12-28&to=2027-01-03', '/api/owner/tasks']) eq((await ask(env, asUser('b@x.ru', { makeBuilder }), p)).status, 404, p);
});

await test('injured: the first news after the last game played', async () => {
  const at = (h) => Date.UTC(2026, 11, 3, h), news = (h, headline) => ({ headline, published: new Date(at(h)).toISOString() });
  const feed = [news(60, 'Coach said Van Dyk (lower body) is a week away.'), news(28, 'Van Dyk (undisclosed) is a game-time decision.'),
    news(14, 'Van Dyk scored twice in a 4-0 win.'), news(5, 'Van Dyk (illness) is expected to play.')];
  eq(Injured.announced('Bo Van Dyk', feed, at(8)), '2026-12-03', 'ET date, not the one before the game');
  eq(Injured.announced('Bo Van Dyk', feed.slice(2), at(8)), '', 'no news of it');
});

await test('injured of the owner: no DTD, dates kept until he plays again, others get 404', async () => {
  const env = { ...SITE, TEAM_ID: '8', SEASON: '2027', DB: fakeD1() }, asked = [];
  const st = { 11: 'INJURY_RESERVE', 12: 'DAY_TO_DAY', 13: 'ACTIVE' }, names = { 11: 'Al Hurt', 12: 'Bo Maybe', 13: 'Cy Fine' };
  let newsFail = false;
  const player = (id) => ({ id: +id, fullName: names[id], defaultPositionId: 2, proTeamId: 1, injuryStatus: st[id] });
  const client = { ...panelEspn({}),
    teamRoster: async () => ({ teams: [{ id: 8, roster: { entries: Object.keys(st).map((id) => ({ playerId: +id, lineupSlotId: 3, playerPoolEntry: { player: player(id) } })) } }] }),
    playerCard: async (ids) => { asked.push('card ' + ids); return { players: ids.map((id) => ({ id, player: { ...player(id), stats: [], injuryDetails: { expectedReturnDate: [2027, 1, 4], type: 'Knee' } } })) }; },
    playerNews: async (id) => { asked.push('news ' + id); if (newsFail) throw new Error('down'); return { feed: [{ headline: `${names[id].split(' ')[1]} (knee) is out.`, published: '2026-12-05T01:00:00Z' }] }; } };
  const get = async (email = 'owner@x.ru') => { const r = await ask(env, asUser(email, { makeClient: () => client }), '/api/owner/injured'); return r.status === 200 ? JSON.stringify(r.body.players) : r.status; };
  const row = (since) => JSON.stringify([{ id: 11, name: 'Al Hurt', inj: 'IR', since, back: '2027-01-04', season: false }]);
  newsFail = true;
  eq(await get(), row(''), 'shown without the date');
  newsFail = false;
  eq(await get(), row('2026-12-04'), 'ET date');
  eq(await get(), row('2026-12-04'), 'again');
  eq(asked.join(), 'card 11,news 11,card 11,news 11,card 11', 'the news once');
  st[11] = 'ACTIVE';
  await hourly(env, { makeClient: () => client });
  asked.length = 0;
  eq(await get(), '[]', 'healthy');
  eq(asked.length, 0, 'no cards to ask for');
  st[11] = 'OUT';
  await get();
  eq(asked.join(), 'card 11,news 11', 'a new injury has its own date');
  eq(await get('b@x.ru'), 404, 'others');
});

await test('hourly check: one roster request, changed statuses with their hour, a failure is an error of the site', async () => {
  const env = { ...SITE, TEAM_ID: '8', SEASON: '2027', DB: fakeD1() }, H = 3600000, T = Date.UTC(2026, 11, 25, 12);
  let injury = 'ACTIVE', asked = [], entries = null;
  const base = panelEspn({}), client = { ...base, teamRoster: async (p) => { asked.push(p); return { teams: [{ id: 8, roster: { entries: entries || [
    { playerId: 11, lineupSlotId: 3, playerPoolEntry: { player: { id: 11, fullName: 'A', defaultPositionId: 2, proTeamId: 1, injuryStatus: injury } } }] } }] }; } };
  const run = (h) => hourly(env, { makeClient: () => client, now: T + h * H });
  await run(0);
  injury = 'OUT';
  await run(1);
  await run(2);
  eq(asked.join() + '|' + base.asked.pro, '6,6,6|1', 'requests');
  const cache = new OwnerCache(env.DB, PANEL_TEAM), known = async () => JSON.stringify(await new TaskTimes(cache).statuses({ ts: new Date(T).toISOString(), roster: [['A', 2, 1, 0, '', '', 'OUT', 11]] }));
  eq(await known(), JSON.stringify({ A: { was: '', t: T + H } }), 'the hour it changed');
  entries = [];
  await run(3);
  eq((await new ErrorLog(env.DB).list()).map((x) => [x.api, x.status, x.text].join()).join(), '/cron,500,ESPN прислал пустой состав', 'failure');
  eq(await known(), JSON.stringify({ A: { was: '', t: T + H } }), 'an empty roster wipes nothing');
  asked = [];
  await hourly({ ...ENV, DB: fakeD1() }, { makeClient: () => client });
  eq(asked.length, 0, 'nothing on previews');
});

// The Telegram bot: one evening of 2026-12-26 with two games, at 19:00 and 22:00 ET (2:00 and 5:00 in Kyiv)
const EVENING = Date.UTC(2026, 11, 27, 0), M = 60000;
const skater = (id, name, team, g, a, slot = 3) => ({ playerId: id, lineupSlotId: slot, playerPoolEntry: { player: { fullName: name, proTeamId: team,
  defaultPositionId: 1, stats: [{ statSplitTypeId: 5, statSourceId: 0, stats: { 13: g, 14: a, 30: 1 } }] } } });
const goalie = (id, name, team, w, so, sv) => ({ playerId: id, lineupSlotId: 5, playerPoolEntry: { player: { fullName: name, proTeamId: team,
  defaultPositionId: 5, stats: [{ statSplitTypeId: 5, statSourceId: 0, stats: { 0: 1, 1: w, 7: so, 6: sv } }] } } });

/** Scores of a game as Scoreboard gives them: by team id and by side. */
const goals = (home, h, away, a) => ({ [home]: [h, 1], home: [h, 1], [away]: [a, 0], away: [a, 0] });

function botWorld() {
  const w = { db: fakeD1(), sent: [], asked: [], entries: [], fail: null, blocks: [10, 12], wlt: [8, 8, 4], state: [1, 0] };
  const games = [{ id: 71, homeProTeamId: 1, awayProTeamId: 2, date: EVENING }, { id: 72, homeProTeamId: 3, awayProTeamId: 4, date: EVENING + 180 * M }];
  const client = {
    proSchedule: async () => { w.asked.push('pro'); return { settings: { proTeams: [1, 2, 3, 4].map((id) => ({ id, abbrev: 'T' + id,
      proGamesByScoringPeriod: { 89: games.filter((g) => [g.homeProTeamId, g.awayProTeamId].includes(id)) } })) } }; },
    boxScore: async (sp) => { w.asked.push('box' + sp); if (w.down) throw new EspnError('ESPN ответил ошибкой 503.');
      return { schedule: [{ matchupPeriodId: 12, home: { teamId: 8 } },
        { matchupPeriodId: 13, home: { teamId: 3 }, away: { teamId: 8, rosterForCurrentScoringPeriod: { entries: w.entries } } }] }; },
    matchups: async (p) => {
      const [a, b] = w.blocks, side = (teamId, x, y, wins, losses) => ({ teamId, cumulativeScoreLive: { wins, losses, ties: w.wlt[2],
        scoreByStat: { 32: { score: x, result: x > y ? 'WIN' : x < y ? 'LOSS' : 'TIE' } } } });
      return { teams: [], schedule: [{ matchupPeriodId: p[0], home: side(3, b, a, w.wlt[1], w.wlt[0]), away: side(8, a, b, w.wlt[0], w.wlt[1]) }] };
    },
  };
  const scoreboard = { get: async () => ({ 71: [w.state[0], goals(1, 3, 2, 2), '', w.state[0] === 1 ? '12:31 - 2nd' : ''],
    72: [w.state[1], goals(3, 0, 4, 1), '', ''] }) };
  const telegram = { send: async (m, silent) => { if (w.fail) throw w.fail; w.sent.push({ ...m, silent }); } };
  const env = { ...SITE, SEASON: '2027', DB: w.db };
  w.cache = new OwnerCache(w.db, PANEL_TEAM);
  w.env = env;
  w.at = async (min) => { w.sent = []; w.asked = []; await minutely(env, { makeClient: () => client, scoreboard, telegram, now: EVENING + min * M }); return w.sent; };
  w.errors = async () => (await new ErrorLog(w.db).list()).map((x) => `${x.api} ${x.status} ${x.text}`).join();
  return w;
}
const plain = (m) => m.text.replace(/<[^>]+>/g, '');

await test('bot: goals and assists of the players in slots, once each, silent at night', async () => {
  const w = botWorld();
  await w.at(-60); eq(w.asked.join(), 'pro', 'before the games only the schedule');
  await w.at(-59); eq(w.asked.join(), '', 'and only once');
  w.entries = [skater(5, 'A <B>', 1, 0, 0), skater(6, 'Bench', 1, 2, 2, 7)];
  await w.at(1); eq(w.sent.length, 0, 'no news yet'); eq(w.asked.join(), 'box89', 'the day by its period');
  w.entries = [skater(5, 'A <B>', 1, 1, 1), skater(6, 'Bench', 1, 3, 3, 7)];
  const [m] = await w.at(2);
  eq(w.sent.length, 1, 'one message');
  eq(plain(m), '🚨 A &lt;B&gt;: гол и передача!\nСегодня 1+1 · T1 3:2 T2, 2-й период', 'text');
  has(m.text, 'https://www.espn.com/nhl/player/_/id/5'); has(m.text, 'gameId=71');
  eq(m.silent, true, 'night in Kyiv');
  eq((await w.at(3)).length, 0, 'not twice');
  w.entries = [skater(5, 'A', 1, 3, 1)];
  has(plain((await w.at(4))[0]), '2 гола! Хет-трик!');
  eq(await w.errors(), '', 'errors');
});

await test('bot: a lower stat is told only when it stays, an older answer is not news', async () => {
  const w = botWorld(), set = (a) => { w.entries = [skater(5, 'A', 1, 1, a)]; };
  set(1); await w.at(1);
  for (const [min, a] of [[2, 0], [3, 1], [4, 0], [5, 0]]) { set(a); eq((await w.at(min)).length, 0, 'minute ' + min); }
  eq(plain((await w.at(6))[0]), '✏️ A: передачу отменили, сегодня 1+0', 'text');
  w.entries = [];
  await w.at(7); has(await w.errors(), 'нет моей команды');
  set(0); eq((await w.at(8)).length, 0, 'an empty answer forgets nothing');
});

await test('bot: changed leaders at most once in 10 minutes, with the score before', async () => {
  const w = botWorld();
  w.entries = [skater(5, 'A', 1, 0, 0)];
  await w.at(1);
  w.blocks = [13, 12]; w.wlt = [9, 7, 4];
  const [m] = await w.at(2);
  eq(plain(m), '📈 Блоки: вы вышли вперёд, 13:12\nСчёт матча: 9:7:4 (было 8:8:4)', 'text');
  has(m.buttons[0][1], 'matchupPeriodId=13');
  w.blocks = [13, 14]; w.wlt = [8, 8, 4];
  eq((await w.at(5)).length, 0, 'too soon');
  has(plain((await w.at(12))[0]), '📉 Блоки: соперник впереди, 13:14');
});

await test('bot: goalies after the game, the summary at 8:00 in Kyiv with a sound, then silence', async () => {
  const w = botWorld();
  w.entries = [goalie(9, 'G', 1, 0, 0, 0), skater(5, 'A', 4, 0, 0)];
  await w.at(1);
  w.entries = [goalie(9, 'G', 1, 1, 1, 30), skater(5, 'A', 4, 0, 0)];
  eq((await w.at(100)).length, 0, 'the game is still on');
  w.state = [2, 0];
  eq(plain((await w.at(150))[0]), '🧤 G: победа и шатаут\n30 сейвов · T1 3:2 T2, матч окончен', 'goalie');
  await w.at(170); eq(w.asked.join(), '', 'between the games ESPN is not asked');
  w.state = [2, 1]; w.entries = [goalie(9, 'G', 1, 1, 1, 30), skater(5, 'A', 4, 1, 1)];
  eq((await w.at(200)).length, 1, 'the late game, after midnight ET');
  w.state = [2, 2];
  await w.at(330);
  await w.at(346); eq(w.asked.join() + w.sent.length, '0', 'over at 7:46, waits');
  w.wlt = [10, 6, 4];
  const [m] = (await w.at(360)).slice(-1);
  eq(m.silent, false, 'sound');
  eq(plain(m), '🏒 Итог дня, 26 декабря\nСчёт матча: 10:6:4 (до игр было 8:8:4)\n\nМои игроки: 1 гол, 1 передача, 1 победа, 1 шатаут\n'
    + 'A 1+1 · G победа, шатаут', 'summary');
  eq(m.buttons[1][1], 'https://nhl.averinteractive.com/#plan/2026-12-21/2026-12-27', 'the plan of the next day');
  await w.at(361); eq(w.asked.join() + w.sent.length, '0', 'nothing more this day');
  eq(await w.errors(), '', 'errors');
});

await test('bot: turned on in the middle of the evening it does not tell the past', async () => {
  const w = botWorld();
  w.entries = [skater(5, 'A', 1, 2, 0)];
  eq((await w.at(60)).length, 0, 'the past');
  w.entries = [skater(5, 'A', 1, 2, 1)];
  eq(plain((await w.at(61))[0]).split('\n')[0], '🍎 A: передача', 'news');
  w.state = [2, 2]; await w.at(62);
  if (plain((await w.at(400)).at(-1)).includes('до игр')) throw new Error('the score before the games is not known');
});

await test('bot: settings from D1 turn the kinds off', async () => {
  const w = botWorld();
  await w.cache.put('bot', [['settings', { assists: false, leads: false, quiet: false }]]);
  w.entries = [skater(5, 'A', 1, 0, 0)];
  await w.at(1);
  w.entries = [skater(5, 'A', 1, 0, 1)]; w.blocks = [13, 12];
  eq((await w.at(2)).length, 0, 'an assist and a leader');
  w.entries = [skater(5, 'A', 1, 1, 1)];
  eq((await w.at(3))[0].silent, false, 'no quiet hours');
});

await test('bot: an unsent message waits if Telegram may take it later; ESPN and Telegram failures go to the errors', async () => {
  const w = botWorld();
  w.entries = [skater(5, 'A', 1, 0, 0)];
  await w.at(1);
  w.entries = [skater(5, 'A', 1, 1, 0)]; w.fail = new TelegramError('Нет связи с Telegram', true);
  await w.at(2);
  w.fail = null; w.down = true;
  eq((await w.at(3)).length, 1, 'sent a minute later, even with ESPN down');
  w.down = false;
  eq((await w.at(4)).length, 0, 'once');
  w.entries = [skater(5, 'A', 1, 2, 0)]; w.fail = new TelegramError('Telegram не принял сообщение (400)', false);
  await w.at(5); w.fail = null;
  eq((await w.at(6)).length, 0, 'refused for good');
  const errors = await w.errors();
  for (const x of ['/cron/bot 500 Нет связи с Telegram', '/cron/bot 502 ESPN', '(400)']) has(errors, x);
});

await test('bot: off without its secrets and on previews; the minute trigger is its own', async () => {
  const telegram = { send: async () => { throw new Error('sent'); } }, makeClient = () => { throw new Error('asked'); };
  await minutely({ ...ENV, DB: fakeD1() }, { telegram, makeClient });
  const env = { ...SITE, DB: fakeD1() };
  await minutely(env, { makeClient });
  await worker.scheduled({ cron: '* * * * *' }, env);
  eq((await new ErrorLog(env.DB).list()).length, 0, 'errors');
  eq(Telegram.fromEnv({ TELEGRAM_TOKEN: 't' }), null, 'no chat');
});

await test('telegram: the request, and errors without the token', async () => {
  const calls = [], answer = (r) => new Telegram('1:SECRET', '-5', async (url, init) => { calls.push([url, JSON.parse(init.body)]); return r(); });
  await answer(() => new Response('{}')).send({ text: 'x', buttons: [['A', 'https://a']] }, true);
  const [url, body] = calls[0];
  eq(url, 'https://api.telegram.org/bot1:SECRET/sendMessage', 'address');
  eq(`${body.chat_id} ${body.disable_notification} ${body.reply_markup.inline_keyboard[0][0].url} ${body.link_preview_options.is_disabled}`, '-5 true https://a true', 'body');
  const error = async (r) => { try { await answer(r).send({ text: 'x' }); } catch (e) { return `${e.message} ${e.retry}`; } throw new Error('no error'); };
  eq(await error(() => { throw new Error('fetch https://api.telegram.org/bot1:SECRET failed'); }), 'Нет связи с Telegram true', 'network');
  has(await error(() => new Response('{"description":"Too Many"}', { status: 429 })), 'true');
  has(await error(() => new Response('{"description":"upgraded","parameters":{"migrate_to_chat_id":-100}}', { status: 400 })), 'TELEGRAM_CHAT_ID: -100 false');
  eq(logText('x 1:SECRET', { TELEGRAM_TOKEN: '1:SECRET' }), 'x ***', 'log');
});

await test('bot texts: categories, periods, plurals, quiet hours in winter and summer', async () => {
  const zero = () => new Array(20).fill(0), mine = zero(), other = zero(), was = zero(), now = zero();
  mine[9] = 1178.9; other[9] = 1190; now[9] = -1; mine[18] = 'Infinity'; other[18] = 2.5; now[18] = 1;
  const text = leadsText({ w: [[0, 0, 0]], r: was }, { w: [[1, 1, 18]], v: [mine, other], r: now });
  has(text, 'соперник впереди, 19:38 : 19:50'); has(text, '0.000 : 2.500');
  eq(closeOnes([mine, other]).join(), 'среднее время на льду 19:38 : 19:50', 'close');
  const game = { id: 1, h: [1, 'A'], a: [2, 'B'] }, line = (row) => gameLine(game, 2, row).replace(/<[^>]+>/g, '');
  eq(line([1, goals(2, 4, 1, 1), 'OT', '2:00 - OT']), 'B 4:1 A, овертайм', 'sides swapped by the fantasy schedule');
  eq(line([1, { home: [1, 1], away: [4, 0] }, '', 'End of 1st']), 'B 4:1 A, перерыв', 'by side');
  eq(line([0, {}, '', '']) + line(undefined), '', 'no score');
  eq([1, 3, 5, 11, 21, 22].map((n) => plural(n, 'a', 'b', 'c')).join(''), 'abccab', 'plurals');
  eq(planButton('2026-12-27')[1].split('#')[1], 'plan/2026-12-28/2026-12-28', 'a new week');
  const q = (...t) => Bot.quiet(Date.UTC(...t));
  eq([q(2026, 11, 27, 21, 59), q(2026, 11, 27, 22), q(2026, 11, 27, 5, 59), q(2026, 11, 27, 6), q(2026, 11, 27, 12), q(2027, 3, 1, 20, 59), q(2027, 3, 1, 21),
    q(2027, 3, 1, 4, 59), q(2027, 3, 1, 5)].join(), 'false,true,true,false,false,false,true,true,false', 'quiet');
});

console.log('Tests passed: ' + passed + (failed ? ', failed: ' + failed : ''));
