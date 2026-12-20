// Tests of the Cloudflare Worker (worker/src) without Cloudflare: Node 18+ has Request/Response.
import worker, { handleApi } from '../worker/src/index.js';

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

await test('routes not ported yet answer 501 with a message', async () => {
  for (const p of ['/api/data', '/api/search', '/api/player', '/api/plans']) {
    const r = await handleApi(req(p));
    eq(r.status, 501, p);
    if (!(await r.json()).error) throw new Error(p + ': no error text');
  }
});

await test('unknown api path is 404', async () => {
  eq((await handleApi(req('/api/nope'))).status, 404, 'status');
});

await test('non-api paths go to static assets', async () => {
  const env = { ASSETS: { fetch: async (r) => new Response('asset ' + new URL(r.url).pathname) } };
  eq(await (await worker.fetch(req('/index.html'), env)).text(), 'asset /index.html', 'body');
  eq((await worker.fetch(req('/api/ping'), env)).status, 200, 'api still handled');
});

console.log('Пройдено тестов: ' + passed);
