// D1 tables are created on the first request of a Worker instance: no migrations to run by hand.

const ready = new WeakMap();   // {db: {sql: promise}}

/** Runs `CREATE TABLE IF NOT EXISTS ...` once per database and instance; a failure is tried again. */
export async function ensureTable(db, sql) {
  let done = ready.get(db);
  if (!done) ready.set(db, done = new Map());
  if (!done.has(sql)) {
    const p = db.prepare(sql).run();
    done.set(sql, p);
    p.catch(() => done.delete(sql));
  }
  await done.get(sql);
}

export function isDict(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}
