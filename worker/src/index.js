// Cloud server of the planner: the same /api/* contract as backend/http_server.py.
// /api/ping, /api/data, /api/search, /api/player and /api/plans (plans and favorites in D1).
import { EspnError } from './espn_client.js';
import { PlannerDataBuilder } from './data_builder.js';
import { MAX_BYTES, PlanStore } from './plan_store.js';
import { parseIso } from './dates.js';
import { settingsFromEnv } from './settings.js';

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

// one builder per Worker instance and league setup: its caches outlive a request
let shared = null;

/** The builder for env; makeBuilder is replaced in tests. */
export function builderFor(env, makeBuilder = (s) => new PlannerDataBuilder(s)) {
  const s = settingsFromEnv(env);
  const key = `${s.leagueId}:${s.teamId}:${s.season}`;
  if (!shared || shared.key !== key) shared = { key, builder: makeBuilder(s) };
  return shared.builder;
}

export async function apiData(url, env, makeBuilder) {
  const q = url.searchParams;
  const wantIds = (q.get('want') || '').split(',').filter((x) => /^\d+$/.test(x)).map(Number).slice(0, MAX_WANT);
  const histStart = parseIso(q.get('from'));
  const auto = q.get('auto') === '1';
  let builder;
  try {
    builder = builderFor(env, makeBuilder);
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
    console.log(JSON.stringify({ api: 'data', auto, espn: (builder.client.requests || 0) - r0,
      board: (board.requests || 0) - b0, ms: Date.now() - t0 }));
    return json(200, data);
  } catch (e) {
    if (e instanceof EspnError) return json(502, { error: e.message });
    return json(500, { error: `Ошибка обработки данных: ${e.message}` });
  }
}

/** Runs fn(builder) for an ESPN-backed route: ESPN errors are 502, others 500 with `what` in the text. */
async function withBuilder(env, makeBuilder, what, fn) {
  try {
    return json(200, await fn(builderFor(env, makeBuilder)));
  } catch (e) {
    if (e instanceof EspnError) return json(502, { error: e.message });
    return json(500, { error: `${what}: ${e.message}` });
  }
}

export function apiSearch(url, env, makeBuilder) {
  const name = (url.searchParams.get('q') || '').trim();
  const n = [...name].length;      // characters, as Python's len()
  if (n < MIN_SEARCH || n > MAX_SEARCH) {
    return json(400, { error: `Нужно от ${MIN_SEARCH} до ${MAX_SEARCH} символов` });
  }
  return withBuilder(env, makeBuilder, 'Ошибка поиска', (b) => b.search(name));
}

export function apiPlayer(url, env, makeBuilder) {
  const pid = url.searchParams.get('id') || '';
  if (!/^\d{1,12}$/.test(pid)) return json(400, { error: 'Нужен id игрока' });
  return withBuilder(env, makeBuilder, 'Ошибка карточки игрока', (b) => b.playerCard(Number(pid)));
}

/** GET: {plans, mt, file}; file is null in the cloud (the page then says the plans are in the cloud).
 *  POST: replaces them. The X-BSR header makes a browser send a preflight, so other sites cannot write. */
export async function apiPlans(request, env) {
  let store;
  try {
    store = new PlanStore(env.DB);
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

export async function handleApi(request, env = {}, makeBuilder) {
  const url = new URL(request.url);
  const { pathname } = url;
  if (pathname === '/api/ping') {
    if (request.method !== 'GET') return json(405, { error: 'Метод не поддерживается' });
    return json(200, { live: true, cloud: true });
  }
  if (pathname === '/api/data') {
    if (request.method !== 'GET') return json(405, { error: 'Метод не поддерживается' });
    return apiData(url, env, makeBuilder);
  }
  if (pathname === '/api/plans') return apiPlans(request, env);
  if (pathname === '/api/search' || pathname === '/api/player') {
    if (request.method !== 'GET') return json(405, { error: 'Метод не поддерживается' });
    return (pathname === '/api/search' ? apiSearch : apiPlayer)(url, env, makeBuilder);
  }
  return json(404, { error: 'Нет такого адреса' });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/')) return handleApi(request, env);
    // run_worker_first sends only /api/* here; this is a fallback for local runs without it
    return env.ASSETS.fetch(request);
  },
};
