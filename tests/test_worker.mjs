// Tests of the Cloudflare Worker (worker/src) without Cloudflare: Node 22+ has Request/Response
// and node:sqlite, which stands in for D1.
import { DatabaseSync } from 'node:sqlite';
import worker, { handleApi } from '../worker/src/index.js';
import { PlannerDataBuilder } from '../worker/src/data_builder.js';
import { PlanStore } from '../worker/src/plan_store.js';
import { EspnClient, EspnError } from '../worker/src/espn_client.js';
import { addDays, etDate, parseIso, weekday } from '../worker/src/dates.js';
import { pyRound } from '../worker/src/util.js';
import { currentSeason } from '../worker/src/settings.js';

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1; }
}
function eq(a, b, what) { if (a !== b) throw new Error(what + ': ' + a + ' !== ' + b); }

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

console.log('Пройдено тестов: ' + passed);
