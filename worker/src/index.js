// Cloud server of the planner: the same /api/* contract as backend/http_server.py.
// /api/ping and /api/data work; search, the player card and plans are ported in later steps.
import { EspnError } from './espn_client.js';
import { PlannerDataBuilder } from './data_builder.js';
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

/** Routes that exist in the Python server but are not ported yet. */
const PENDING = new Set(['/api/search', '/api/player', '/api/plans']);
const MAX_WANT = 50;     // how many planned players to check in one request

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
  if (PENDING.has(pathname)) {
    return json(501, { error: 'Облачная версия ещё не умеет это делать. Пока пользуйтесь локальной: python run.py' });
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
