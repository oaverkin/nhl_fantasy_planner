// D1 tables are created on the first request of a Worker instance: no migrations to run by hand.

const ready = new WeakMap();   // {db: Set of sql already run}

/** Runs `CREATE TABLE IF NOT EXISTS ...` once per database and instance; a failure is tried again.
 *  Only the finished fact is kept, never the promise: Cloudflare does not let one request wait on a promise
 *  of another, and a promise of a request that was cut off never settles. Requests that come together
 *  each run the statement, which is harmless. */
export async function ensureTable(db, sql) {
  let done = ready.get(db);
  if (!done) ready.set(db, done = new Set());
  if (done.has(sql)) return;
  await db.prepare(sql).run();
  done.add(sql);
}

export function isDict(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}
