// Small shared helpers (backend/utils.py) and Python-compatible rounding.

/** League team name from an ESPN team object: 'name', or 'location nickname' in older answers. */
export function teamName(team) {
  return (team.name || `${team.location ?? ''} ${team.nickname ?? ''}`).trim();
}

/** Python's round(x, nd): round half to even on exact ties, otherwise the nearest value.
 *  The page must show the same numbers as the Python server, so Math.round (half up) is not enough. */
export function pyRound(x, nd = 0) {
  const t = x * 2 ** (nd + 1);           // exact: a power of two
  if (Number.isInteger(t) && Math.abs(t % 2) === 1) {
    // x lies exactly halfway between two nd-digit values
    const m = 10 ** nd;
    const f = Math.floor(x * m);
    const r = f % 2 === 0 ? f : f + 1;
    return nd ? r / m : r;
  }
  return nd ? Number(x.toFixed(nd)) : Math.round(x);
}

/** Python's `x or default` for ESPN values: 0, '', null and undefined fall back. */
export const or = (x, d) => (x ? x : d);
