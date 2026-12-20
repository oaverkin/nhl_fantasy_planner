// Cloud server of the planner: the same /api/* contract as backend/http_server.py.
// Step 1 of the move to Cloudflare: only /api/ping works; the other routes are ported in later steps.

const JSON_TYPE = 'application/json; charset=utf-8';

/** A JSON answer that the browser must not cache (as the Python server sends it). */
export function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': JSON_TYPE, 'Cache-Control': 'no-store' },
  });
}

/** Routes that exist in the Python server but are not ported yet. */
const PENDING = new Set(['/api/data', '/api/search', '/api/player', '/api/plans']);

export async function handleApi(request) {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/ping') {
    if (request.method !== 'GET') return json(405, { error: 'Метод не поддерживается' });
    return json(200, { live: true, cloud: true });
  }
  if (PENDING.has(pathname)) {
    return json(501, { error: 'Облачная версия ещё не умеет это делать. Пока пользуйтесь локальной: python run.py' });
  }
  return json(404, { error: 'Нет такого адреса' });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/')) return handleApi(request);
    // run_worker_first sends only /api/* here; this is a fallback for local runs without it
    return env.ASSETS.fetch(request);
  },
};
