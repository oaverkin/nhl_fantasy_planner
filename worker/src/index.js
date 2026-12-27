// Cloud server of the planner: the same /api/* contract as backend/http_server.py,
// plus who is asking: the e-mail from Cloudflare Access and the league and team the user chose.
// /api/ping, /api/data, /api/live, /api/lineups, /api/search, /api/player, /api/transactions, /api/plans (plans and favorites in D1),
// and only in the cloud /api/me (the user and the chosen team) and /api/teams (teams to choose from).
// /api/owner/* is the data of the site owner's sections of the page (owner.js).
// /api/espn/lineup and /api/espn/swaps change the lineup and the roster on ESPN; they exist for the site owner only
// (lineup_writer.js, roster_writer.js).
import { EspnClient, EspnError } from './espn_client.js';
import { PlannerDataBuilder } from './data_builder.js';
import { GameResults, Scoreboard } from './game_results.js';
import { MAX_BYTES, OWNER, PlanStore, planKey } from './plan_store.js';
import { AccessAuth, AuthError } from './access.js';
import { LeagueDirectory } from './leagues.js';
import { LineupWriter, writeSettings } from './lineup_writer.js';
import { RosterWriter } from './roster_writer.js';
import { OwnerCache, OwnerLog, OwnerResults, isOwner } from './owner.js';
import { Injured } from './injured.js';
import { TaskTimes, checkStatuses } from './owner_tasks.js';
import { AccessList, ErrorLog, VisitLog, siteUsers } from './site_log.js';
import { Bot } from './bot.js';
import { Telegram } from './telegram.js';
import { UserStore } from './users.js';
import { dayNum, etDate, parseIso } from './dates.js';
import { accessEnabled, leaguesFromEnv, settingsFor } from './settings.js';

const JSON_TYPE = 'application/json; charset=utf-8';

/** A JSON answer that the browser must not cache (as the Python server sends it). */
export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': JSON_TYPE, 'Cache-Control': 'no-store' },
  });
}

const MAX_WANT = 50;     // how many planned players to check in one request
const MIN_SEARCH = 3;    // player search text length
const MAX_SEARCH = 40;
const MAX_BUILDERS = 30; // builders kept per Worker instance: two leagues of ten teams fit

// Builders per league and team, kept between requests: their caches outlive a request.
// Finished days are the same for every team of a league (box scores, transactions) and for every
// league (the NHL scoreboard), so those caches are shared.
const builders = new Map();
const leaguePast = new Map();
const nhlPast = new Map();

function newBuilder(s) {
  const lk = `${s.leagueId}:${s.season}`;
  if (!leaguePast.has(lk)) leaguePast.set(lk, new Map());
  return new PlannerDataBuilder(s, new EspnClient(s), new GameResults(new Scoreboard(), nhlPast), leaguePast.get(lk));
}

/** The builder for these settings; makeBuilder is replaced in tests. The least recently used one goes first. */
export function builderFor(s, makeBuilder = newBuilder) {
  const key = `${s.leagueId}:${s.teamId}:${s.season}`;
  let b = builders.get(key);
  if (b) builders.delete(key);
  else b = makeBuilder(s);
  builders.set(key, b);
  if (builders.size > MAX_BUILDERS) builders.delete(builders.keys().next().value);
  return b;
}

// Access key check and league directory: one per instance, their caches outlive a request
let access = null;
let directory = null;

function accessFor(env) {
  const key = `${env.ACCESS_TEAM_DOMAIN}|${env.ACCESS_AUD}`;
  if (!access || access.key !== key) access = { key, auth: new AccessAuth(env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD) };
  return access.auth;
}

function directoryFor(env) {
  const key = `${env.SEASON}|${env.ESPN_S2 ? 1 : 0}`;
  if (!directory || directory.key !== key) directory = { key, dir: LeagueDirectory.forEnv(env, settingsFor) };
  return directory.dir;
}

/** The test hooks {makeBuilder, auth, directory, makeWriter, makeClient, accessFetch} and `later`, which runs a promise after
 *  the answer is sent (ctx.waitUntil); a bare function is makeBuilder (older tests). */
function depsOf(deps) {
  return typeof deps === 'function' ? { makeBuilder: deps } : deps || {};
}

/** Who asks: {email, choice: {league, team} or null, planUser, legacy, fixed}.
 *  Without Access (local runs, PR previews) it is one user, 'owner', with the team from LEAGUE_ID and TEAM_ID.
 *  Throws AuthError for a request without a valid Access token. */
export async function whoIs(request, env, deps = {}) {
  const defLeague = Number(env.LEAGUE_ID);
  const defTeam = Number(env.TEAM_ID);
  if (!accessEnabled(env)) {
    return { email: null, choice: { league: defLeague, team: defTeam }, planUser: OWNER, legacy: null, fixed: true };
  }
  const email = await (deps.auth || accessFor(env)).email(request);
  let choice = await new UserStore(env.DB).get(email);
  if (choice && !leaguesFromEnv(env).includes(choice.league)) choice = null;   // the league was taken off the list
  // the plans of the one-user version belong to the default team: its first signed-in user takes them over
  const legacy = choice && choice.league === defLeague && choice.team === defTeam ? OWNER : null;
  return { email, choice, planUser: choice && planKey(email, choice.league, choice.team), legacy, fixed: false };
}

const CHOOSE = { error: 'Выберите лигу и команду', choose: true };

export async function apiData(url, env, makeBuilder, choice = defaultChoice(env)) {
  const q = url.searchParams;
  const wantIds = (q.get('want') || '').split(',').filter((x) => /^\d+$/.test(x)).map(Number).slice(0, MAX_WANT);
  const histStart = parseIso(q.get('from'));
  const auto = q.get('auto') === '1';
  let builder;
  try {
    builder = builderFor(settingsFor(env, choice.league, choice.team), makeBuilder);
  } catch (e) {
    return json(500, { error: e.message });
  }
  const t0 = Date.now();
  const board = builder.gameResults.scoreboard;
  const r0 = builder.client.requests || 0;
  const b0 = board.requests || 0;
  try {
    const data = await builder.build({ wantIds, histStart, auto });
    // subrequests per build and wall time, for the measurements in Cloudflare's logs (CPU time is logged by Cloudflare)
    console.log(JSON.stringify({ api: 'data', league: choice.league, team: choice.team, auto,
      espn: (builder.client.requests || 0) - r0, board: (board.requests || 0) - b0, ms: Date.now() - t0 }));
    return json(200, data);
  } catch (e) {
    if (e instanceof EspnError) return json(502, { error: e.message });
    return json(500, { error: `Ошибка обработки данных: ${e.message}` });
  }
}

function defaultChoice(env) {
  return { league: Number(env.LEAGUE_ID), team: Number(env.TEAM_ID) };
}

/** Runs fn(builder) for an ESPN-backed route: ESPN errors are 502, others 500 with `what` in the text. */
async function withBuilder(env, makeBuilder, choice, what, fn) {
  try {
    return json(200, await fn(builderFor(settingsFor(env, choice.league, choice.team), makeBuilder)));
  } catch (e) {
    if (e instanceof EspnError) return json(502, { error: e.message });
    return json(500, { error: `${what}: ${e.message}` });
  }
}

export function apiSearch(url, env, makeBuilder, choice = defaultChoice(env)) {
  const name = (url.searchParams.get('q') || '').trim();
  const n = [...name].length;      // characters, as Python's len()
  if (n < MIN_SEARCH || n > MAX_SEARCH) {
    return json(400, { error: `Нужно от ${MIN_SEARCH} до ${MAX_SEARCH} символов` });
  }
  return withBuilder(env, makeBuilder, choice, 'Ошибка поиска', (b) => b.search(name));
}

export function apiLive(env, makeBuilder, choice = defaultChoice(env)) {
  return withBuilder(env, makeBuilder, choice, 'Ошибка счёта игр', (b) => b.live());
}

export function apiLineups(url, env, makeBuilder, choice = defaultChoice(env)) {
  const [from, to] = ['from', 'to'].map((k) => parseIso(url.searchParams.get(k)));
  if (!from || !to) return json(400, { error: 'Нужны даты from и to' });
  const auto = url.searchParams.get('auto') === '1';
  return withBuilder(env, makeBuilder, choice, 'Ошибка расстановки', (b) => b.lineups(from, to, auto));
}

export function apiPlayer(url, env, makeBuilder, choice = defaultChoice(env)) {
  const pid = url.searchParams.get('id') || '';
  if (!/^\d{1,12}$/.test(pid)) return json(400, { error: 'Нужен id игрока' });
  return withBuilder(env, makeBuilder, choice, 'Ошибка карточки игрока', (b) => b.playerCard(Number(pid)));
}

export function apiTransactions(url, env, makeBuilder, choice = defaultChoice(env)) {
  const [from, to] = ['from', 'to'].map((k) => parseIso(url.searchParams.get(k)));
  if (!from || !to) return json(400, { error: 'Нужны даты from и to' });
  return withBuilder(env, makeBuilder, choice, 'Ошибка истории транзакций', (b) => b.transactions(from, to));
}

/** GET: {plans, mt, file}; file is null in the cloud (the page then says the plans are in the cloud).
 *  POST: replaces them. The X-BSR header makes a browser send a preflight, so other sites cannot write. */
export async function apiPlans(request, env, who = { planUser: OWNER, legacy: null }) {
  let store;
  try {
    store = new PlanStore(env.DB, who.planUser, who.legacy);
  } catch (e) {
    return json(500, { error: e.message });
  }
  if (request.method === 'GET') {
    try {
      const { plans, mt } = await store.read();
      return json(200, { plans, mt, file: null });
    } catch (e) {
      return json(500, { error: `Не удалось прочитать планы: ${e.message}` });
    }
  }
  if (request.method !== 'POST') return json(405, { error: 'Метод не поддерживается' });
  if (request.headers.get('X-BSR') !== '1') return json(403, { error: 'forbidden' });
  let plans;
  try {
    const body = new Uint8Array(await request.arrayBuffer());
    if (!(body.length > 0 && body.length <= MAX_BYTES)) throw new Error('размер');
    plans = JSON.parse(new TextDecoder().decode(body));
  } catch (e) {
    return json(400, { error: `Не удалось сохранить планы: ${e.message}` });
  }
  try {
    return json(200, { mt: await store.write(plans) });
  } catch (e) {
    return json(e.message === 'формат' ? 400 : 500, { error: `Не удалось сохранить планы: ${e.message}` });
  }
}

/** The user and the chosen team for the page: {email, league, team, leagueName, teamName, fixed, leagues}.
 *  league and team are null until chosen; the names are null if ESPN did not answer.
 *  owner: true is there only for the site owner (his sections of the page).
 *  write: true is there only for the one who may change the lineup on ESPN: nobody else gets a hint of it. */
async function meBody(env, who, dir) {
  const c = who.choice;
  const body = { email: who.email, league: null, team: null, leagueName: null, teamName: null,
    fixed: who.fixed, leagues: leaguesFromEnv(env) };
  if (isOwner(env, who)) body.owner = true;
  if (!c || !c.league || !c.team) return body;
  Object.assign(body, { league: c.league, team: c.team });
  if (writeSettings(env, who)) body.write = true;
  try {
    const info = await dir.info(c.league);
    const t = info.teams.find((x) => x.id === c.team);
    Object.assign(body, { leagueName: info.name, teamName: t ? t.name : null });
  } catch (e) { /* names are optional */ }
  return body;
}

/** GET: the user and the chosen team. POST {league, team} (X-BSR): chooses them; only with Access. */
export async function apiMe(request, env, who, dir) {
  if (request.method === 'GET') return json(200, await meBody(env, who, dir));
  if (request.method !== 'POST') return json(405, { error: 'Метод не поддерживается' });
  if (request.headers.get('X-BSR') !== '1') return json(403, { error: 'forbidden' });
  if (who.fixed) return json(400, { error: 'Без входа через Cloudflare Access команда задаётся в настройках Worker' });
  let league, team;
  try {
    const j = JSON.parse(new TextDecoder().decode(new Uint8Array(await request.arrayBuffer())) || 'null');
    league = Number(j && j.league);
    team = Number(j && j.team);
  } catch (e) { /* checked below */ }
  if (!leaguesFromEnv(env).includes(league)) return json(400, { error: 'Такой лиги нет в списке' });
  try {
    const info = await dir.info(league);
    if (!info.teams.some((t) => t.id === team)) return json(400, { error: 'Такой команды нет в лиге' });
    await new UserStore(env.DB).set(who.email, league, team);
  } catch (e) {
    if (e instanceof EspnError) return json(502, { error: e.message });
    return json(500, { error: `Не удалось сохранить выбор: ${e.message}` });
  }
  return json(200, await meBody(env, { ...who, choice: { league, team } }, dir));
}

/** {leagues: [{id, name, teams: [{id, name, abbrev}]}]}: the leagues users may choose and their teams.
 *  A league ESPN did not answer for comes with no teams and an error text. */
export async function apiTeams(env, dir) {
  const leagues = await Promise.all(leaguesFromEnv(env).map(async (id) => {
    try {
      return await dir.info(id);
    } catch (e) {
      return { id, name: `Лига ${id}`, teams: [], error: e.message };
    }
  }));
  return json(200, { leagues });
}

const MAX_LINEUP_BYTES = 100000;
const newWriter = (s, reads) => new LineupWriter(s, new EspnClient(reads));

/** POST {days: {date: [{id, from, to}]}} -> {days: {date: {ok: 1} or {error}}}: changes the owner's lineup on ESPN.
 *  For everyone else the address does not exist. */
export async function apiEspnLineup(request, env, who, { makeBuilder, makeWriter = newWriter } = {}) {
  const s = writeSettings(env, who);
  if (!s) return json(404, NOT_FOUND);
  const reads = settingsFor(env, s.leagueId, s.teamId);   // the owner's keys are for writing only
  if (request.method !== 'POST') return json(405, { error: 'Метод не поддерживается' });
  if (request.headers.get('X-BSR') !== '1') return json(403, { error: 'forbidden' });
  let days;
  try {
    const body = new Uint8Array(await request.arrayBuffer());
    if (!(body.length > 0 && body.length <= MAX_LINEUP_BYTES)) throw new Error('размер');
    days = LineupWriter.parse(JSON.parse(new TextDecoder().decode(body)));
  } catch (e) {
    return json(400, { error: `Не удалось прочитать изменения: ${e.message}` });
  }
  try {
    return json(200, { days: await makeWriter(s, reads).apply(days) });
  } catch (e) {
    if (e instanceof EspnError) return json(502, { error: e.message });
    return json(500, { error: `Ошибка обновления состава: ${e.message}` });
  } finally {
    builderFor(reads, makeBuilder).forgetLineups(Object.keys(days));
  }
}

const newRosterWriter = (s, reads) => new RosterWriter(s, new EspnClient(reads));

/** GET ?add=1,2 -> my roster and where the players to add are now (RosterWriter.check); changes nothing.
 *  POST {swaps: [{add, drop}]} -> {swaps: [{ok: 1} or {error}]}: adds free agents and drops the owner's players on ESPN.
 *  For anyone but the owner the address does not exist, as /api/espn/lineup. */
export async function apiEspnSwaps(request, env, who, { makeBuilder, makeRosterWriter = newRosterWriter } = {}) {
  const s = writeSettings(env, who);
  if (!s) return json(404, NOT_FOUND);
  const reads = settingsFor(env, s.leagueId, s.teamId);   // the owner's keys are for writing only
  const failed = (e, what) => (e instanceof EspnError ? json(502, { error: e.message }) : json(500, { error: `${what}: ${e.message}` }));
  if (request.method === 'GET') {
    const add = new URL(request.url).searchParams.get('add') || '';
    const ids = [...new Set(add.split(',').filter((x) => /^\d+$/.test(x)).map(Number))].slice(0, MAX_WANT);
    try {
      return json(200, await makeRosterWriter(s, reads).check(ids));
    } catch (e) {
      return failed(e, 'Ошибка проверки замен');
    }
  }
  if (request.method !== 'POST') return json(405, { error: 'Метод не поддерживается' });
  if (request.headers.get('X-BSR') !== '1') return json(403, { error: 'forbidden' });
  let swaps;
  try {
    const body = new Uint8Array(await request.arrayBuffer());
    if (!(body.length > 0 && body.length <= MAX_LINEUP_BYTES)) throw new Error('размер');
    swaps = RosterWriter.parse(JSON.parse(new TextDecoder().decode(body)));
  } catch (e) {
    return json(400, { error: `Не удалось прочитать замены: ${e.message}` });
  }
  try {
    return json(200, { swaps: await makeRosterWriter(s, reads).apply(swaps) });
  } catch (e) {
    return failed(e, 'Ошибка замен');
  } finally {
    builderFor(reads, makeBuilder).forgetLineups([etDate(Date.now())]);
  }
}

const MAX_LOG_DAYS = 40;
const MAX_MATCHUP = 40;

/** The site owner's sections of the page, always about the default team: GET /api/owner/log?from=&to= -> {log} (OwnerLog.build) and
 *  /api/owner/results?p=<running matchup> -> {team, r} (OwnerResults.build); about the site: /api/owner/users (siteUsers) and
 *  /api/owner/errors -> {errors} (ErrorLog.list), where POST {id, last, fixed} (X-BSR) marks one. For the tasks:
 *  /api/owner/injured -> {players} (Injured.build),
 *  /api/owner/plan?from=&auto= -> {data (as /api/data), plans, times, status, league}, /api/owner/lineups (as /api/lineups) and
 *  POST /api/owner/tasks {keys} -> {times}. For everyone else the addresses do not exist. */
export async function apiOwner(request, env, who, { makeBuilder, makeClient = (s) => new EspnClient(s), directory: dir = directoryFor(env), accessFetch } = {}) {
  if (!isOwner(env, who)) return json(404, NOT_FOUND);
  const { pathname } = new URL(request.url);
  if (pathname === '/api/owner/errors') return apiOwnerErrors(request, env);
  if (pathname === '/api/owner/tasks') return apiOwnerTasks(request, env);
  if (request.method !== 'GET') return json(405, { error: 'Метод не поддерживается' });
  const url = new URL(request.url);
  const q = url.searchParams;
  try {
    if (url.pathname === '/api/owner/users') {
      return json(200, await siteUsers({ list: new AccessList(env, accessFetch), visits: new VisitLog(env.DB), choices: new UserStore(env.DB),
        directory: dir, owner: who.email }));
    }
    if (pathname === '/api/owner/lineups') return await apiLineups(url, env, makeBuilder);
    const s = settingsFor(env, Number(env.LEAGUE_ID), Number(env.TEAM_ID));
    if (pathname === '/api/owner/plan') return json(200, await ownerPlan(q, env, who, builderFor(s, makeBuilder)));
    const parts = [s, makeClient(s), new OwnerCache(env.DB, s)];
    if (pathname === '/api/owner/injured') return json(200, await new Injured(...parts).build());
    if (url.pathname === '/api/owner/results') {
      const p = Number(q.get('p'));
      if (!Number.isInteger(p) || p < 1 || p > MAX_MATCHUP) return json(400, { error: 'Нужен номер тура' });
      return json(200, await new OwnerResults(...parts).build(p));
    }
    const [from, to] = ['from', 'to'].map((k) => parseIso(q.get(k)));
    if (!from || !to || from > to || dayNum(to) - dayNum(from) > MAX_LOG_DAYS) return json(400, { error: 'Нужны даты from и to' });
    return json(200, { log: await new OwnerLog(...parts).build(from, to) });
  } catch (e) {
    if (e instanceof EspnError) return json(502, { error: e.message });
    return json(500, { error: `Ошибка панели владельца: ${e.message}` });
  }
}

const MAX_TASKS = 200;
const taskTimes = (env) => new TaskTimes(new OwnerCache(env.DB, settingsFor(env, Number(env.LEAGUE_ID), Number(env.TEAM_ID))));

/** The plans of the default team, saved by the owner; only read. */
const ownerPlans = (env, who) => new PlanStore(env.DB, planKey(who.email, Number(env.LEAGUE_ID), Number(env.TEAM_ID))).read();

async function ownerPlan(q, env, who, builder) {
  const { plans, mt } = await ownerPlans(env, who), tasks = taskTimes(env);
  const times = await tasks.planned(plans, Math.round(mt * 1000));
  const data = await builder.build({ wantIds: TaskTimes.wantIds(plans).slice(0, MAX_WANT), histStart: parseIso(q.get('from')), auto: q.get('auto') === '1' });
  return { data, plans, times, status: await tasks.statuses(data), league: Number(env.LEAGUE_ID) };
}

/** Whether the plans just saved are the ones the owner's panel is about. */
const savedOwnPlans = (request, env, who, r) => request.method === 'POST' && r.status === 200 && isOwner(env, who)
  && who.choice.league === Number(env.LEAGUE_ID) && who.choice.team === Number(env.TEAM_ID);

async function apiOwnerTasks(request, env) {
  if (request.method !== 'POST') return json(405, { error: 'Метод не поддерживается' });
  if (request.headers.get('X-BSR') !== '1') return json(403, { error: 'forbidden' });
  const { keys } = await request.json().catch(() => null) || {};
  if (!Array.isArray(keys) || keys.length > MAX_TASKS || !keys.every((k) => typeof k === 'string' && k.length <= 500)) {
    return json(400, { error: 'Нужен список keys' });
  }
  try {
    return json(200, { times: await taskTimes(env).found(keys) });
  } catch (e) {
    return json(500, { error: `Ошибка панели владельца: ${e.message}` });
  }
}

async function apiOwnerErrors(request, env) {
  const errors = new ErrorLog(env.DB);
  try {
    if (request.method === 'POST') {
      if (request.headers.get('X-BSR') !== '1') return json(403, { error: 'forbidden' });
      const j = await request.json().catch(() => null);
      if (!j || !Number.isInteger(j.id) || !Number.isInteger(j.last) || typeof j.fixed !== 'boolean') return json(400, { error: 'Нужны id, last и fixed' });
      await errors.mark(j.id, j.last, j.fixed);
    } else if (request.method !== 'GET') return json(405, { error: 'Метод не поддерживается' });
    return json(200, { errors: await errors.list() });
  } catch (e) {
    return json(500, { error: `Ошибка панели владельца: ${e.message}` });
  }
}

const NOT_FOUND = { error: 'Нет такого адреса' };
const GET_ONLY = new Set(['/api/data', '/api/live', '/api/lineups', '/api/search', '/api/player', '/api/transactions', '/api/teams']);
const NEED_TEAM = new Set(['/api/data', '/api/live', '/api/lineups', '/api/search', '/api/player', '/api/transactions', '/api/plans']);
const ROUTES = new Set([...GET_ONLY, ...NEED_TEAM, '/api/me', '/api/espn/lineup', '/api/espn/swaps', '/api/owner/log', '/api/owner/results',
  '/api/owner/errors', '/api/owner/users', '/api/owner/injured', '/api/owner/plan', '/api/owner/lineups', '/api/owner/tasks']);

const SECRETS = ['ESPN_S2', 'SWID', 'OWNER_EMAIL', 'OWNER_ESPN_S2', 'OWNER_SWID', 'CF_ACCOUNT_ID', 'CF_ACCESS_TOKEN', 'TELEGRAM_TOKEN'];

/** An error text for the log: without e-mails and ESPN keys, which some runtime errors quote. */
export function logText(text, env) {
  let s = String(text);
  for (const v of SECRETS.map((k) => String(env[k] || '').trim())) if (v) s = s.replaceAll(v, '***');
  return s.replace(/[^\s"'<>:=,;]+@[\w-]+(\.[\w-]+)+/g, '***').replace(/\{?[\dA-F]{8}(-[\dA-F]{4}){3}-[\dA-F]{12}\}?/gi, '***').slice(0, 500);
}

/** Saves something for the owner's panel in D1, on the main site only and after the answer: a failure must not spoil it. */
async function keep(env, deps, save) {
  if (!accessEnabled(env) || !env.DB) return;
  const done = (async () => save())().catch((e) => console.warn(JSON.stringify({ keep: logText(e.message, env) })));
  const { later } = depsOf(deps);
  if (later) later(done);
  else await done;
}

/** The reason of a 5xx answer goes to Cloudflare's log, which itself keeps only the status, and to the owner's panel. */
async function noteError(request, env, deps, status, message) {
  const api = new URL(request.url).pathname;
  await saveError(env, deps, api, status, message, (request.headers.get('cf-ray') || '').split('-')[0]);
}

async function saveError(env, deps, api, status, message, ray = '') {
  const text = logText(message, env);
  console.error(JSON.stringify({ api, status, error: text }));
  await keep(env, deps, () => new ErrorLog(env.DB).add({ api, status, text, ray }));
}

/** Answers a request; an unexpected failure is a 500 with its reason, as the page expects JSON. */
export async function handleApi(request, env = {}, deps) {
  let r;
  try {
    r = await route(request, env, deps);
  } catch (e) {
    r = json(500, { error: `Ошибка сервера: ${e.message}` });
  }
  if (r.status >= 500) await noteError(request, env, deps, r.status, (await r.clone().json()).error);
  return r;
}

async function route(request, env, deps) {
  const { makeBuilder, directory: dir = directoryFor(env) } = deps = depsOf(deps);
  const url = new URL(request.url);
  const { pathname } = url;
  if (pathname === '/api/ping') {
    if (request.method !== 'GET') return json(405, { error: 'Метод не поддерживается' });
    return json(200, { live: true, cloud: true });
  }
  if (!ROUTES.has(pathname)) return json(404, NOT_FOUND);
  if (GET_ONLY.has(pathname) && request.method !== 'GET') return json(405, { error: 'Метод не поддерживается' });
  let who;
  try {
    who = await whoIs(request, env, deps);
  } catch (e) {
    if (e instanceof AuthError) return json(401, { error: e.message });
    return json(500, { error: `Не удалось узнать пользователя: ${e.message}` });
  }
  if (who.email) await keep(env, deps, () => new VisitLog(env.DB).add(who.email));
  if (pathname === '/api/espn/lineup') return apiEspnLineup(request, env, who, deps);
  if (pathname === '/api/espn/swaps') return apiEspnSwaps(request, env, who, deps);
  if (pathname.startsWith('/api/owner/')) return apiOwner(request, env, who, deps);
  if (pathname === '/api/me') return apiMe(request, env, who, dir);
  if (pathname === '/api/teams') return apiTeams(env, dir);
  if (NEED_TEAM.has(pathname) && !who.choice) return json(409, CHOOSE);
  if (pathname === '/api/plans') {
    const r = await apiPlans(request, env, who);
    // the owner's panel shows when each move was planned
    if (savedOwnPlans(request, env, who, r)) {
      await keep(env, deps, async () => { const { plans, mt } = await ownerPlans(env, who); await taskTimes(env).planned(plans, Math.round(mt * 1000)); });
    }
    return r;
  }
  if (pathname === '/api/data') return apiData(url, env, makeBuilder, who.choice);
  if (pathname === '/api/live') return apiLive(env, makeBuilder, who.choice);
  if (pathname === '/api/lineups') return apiLineups(url, env, makeBuilder, who.choice);
  if (pathname === '/api/transactions') return apiTransactions(url, env, makeBuilder, who.choice);
  return (pathname === '/api/search' ? apiSearch : apiPlayer)(url, env, makeBuilder, who.choice);
}

/** The Cron Trigger of wrangler.jsonc: the injury statuses of the default team for the owner's panel. Not on previews. */
export async function hourly(env, { makeClient = (s) => new EspnClient(s), now = Date.now() } = {}) {
  if (!accessEnabled(env) || !env.DB) return;
  try {
    const s = settingsFor(env, Number(env.LEAGUE_ID), Number(env.TEAM_ID));
    console.log(JSON.stringify({ cron: 'statuses', ...await checkStatuses(s, makeClient(s), new OwnerCache(env.DB, s), now) }));
  } catch (e) {
    await saveError(env, {}, '/cron', e instanceof EspnError ? 502 : 500, e.message);
  }
}

const EVERY_MINUTE = '* * * * *';   // as in wrangler.jsonc

/** The other Cron Trigger: the Telegram bot of the default team (bot.js). Off without its secrets, and on previews. */
export async function minutely(env, { makeClient = (s) => new EspnClient(s), scoreboard, telegram = Telegram.fromEnv(env), now = Date.now() } = {}) {
  if (!accessEnabled(env) || !env.DB || !telegram) return;
  try {
    const s = settingsFor(env, Number(env.LEAGUE_ID), Number(env.TEAM_ID));
    const { sent, looked } = await new Bot(s, makeClient(s), new OwnerCache(env.DB, s), telegram, scoreboard).tick(now);
    if (sent || looked) console.log(JSON.stringify({ cron: 'bot', sent }));
  } catch (e) {
    await saveError(env, {}, '/cron/bot', e instanceof EspnError ? 502 : 500, e.message);
  }
}

export default {
  async scheduled(event, env) { await (event.cron === EVERY_MINUTE ? minutely : hourly)(env); },

  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    const deps = ctx ? { later: (p) => ctx.waitUntil(p) } : {};
    if (pathname.startsWith('/api/')) return handleApi(request, env, deps);
    // run_worker_first sends only these here; this is a fallback for local runs without it
    return env.ASSETS.fetch(request);
  },
};
