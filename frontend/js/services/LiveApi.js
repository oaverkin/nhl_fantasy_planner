// Link to the local program (backend): live ESPN sync with one button.
class LiveApi {
  /** The server's ping answer ({ live, cloud } in the cloud version; write: it can change the lineup on ESPN), or null if the page runs without a server. */
  async ping() {
    try {
      const r = await fetch('/api/ping');
      const j = r.ok ? await r.json() : null;
      return j && j.live ? j : null;
    } catch (e) { return null; }
  }

  /** Cloud version only: the signed-in user and the chosen team
   *  { email, league, team, leagueName, teamName, fixed, leagues }; league and team are null until chosen.
   *  owner: true comes only to the site owner (the Home section and the owner's panel).
   *  write: true comes only to the site owner on his own team: the page may change the lineup on ESPN. */
  fetchMe() { return LiveApi.json('/api/me'); }

  /** Cloud version only: { leagues: [{ id, name, teams: [{ id, name, abbrev }], error? }] } to choose from. */
  fetchTeams() { return LiveApi.json('/api/teams'); }

  /** Cloud version only: chooses the league and team; returns the same as fetchMe. */
  saveMe(league, team) {
    return LiveApi.json('/api/me', { method: 'POST', headers: { 'X-BSR': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ league, team }) });
  }

  /** A JSON answer; an error answer throws with the server's text. */
  static async json(url, init) {
    const r = await fetch(url, init);
    let d = null;
    try { d = await r.json(); } catch (e) { /* not JSON: Access's sign-in page after the session ended */ }
    if (!r.ok || !d || d.error) {
      if (r.status === 401 || (!d && r.redirected)) throw new Error((d && d.error) || 'вход истёк, обновите страницу');
      throw new Error((d && d.error) || ('ответ ' + r.status));
    }
    return d;
  }

  /** @param plannedIds ids of players planned to be added: the server checks whether they are still free.
   *  @param from the date history is needed from (start of the previous week).
   *  @param auto auto-refresh or page load: the server may return data built less than 5 minutes
   *  ago and does not re-read rarely changing data (league settings, future opponents). The button always gets fresh data. */
  async fetchData(plannedIds = [], from = '', auto = false) {
    const q = [plannedIds.length ? 'want=' + plannedIds.join(',') : '', from ? 'from=' + from : '', auto ? 'auto=1' : ''].filter(Boolean);
    const r = await fetch('/api/data' + (q.length ? '?' + q.join('&') : ''));
    const d = await r.json();
    if (!r.ok || d.error) throw new Error(d.error || ('ответ ' + r.status));
    return d;
  }

  /** Today's score while games are on: { day, gm: { team: { day: game row } }, ds: { day: mine }, od: { day: opponent's } }. */
  fetchLive() { return LiveApi.json('/api/live'); }

  /** My lineups set on ESPN for the days from..to (today and later): { lu: { date: roster rows } }.
   *  auto: as in fetchData, days read less than 5 minutes ago may come from the server's memory. */
  fetchLineups(from, to, auto) { return LiveApi.json(`/api/lineups?from=${from}&to=${to}${auto ? '&auto=1' : ''}`); }

  /** The league's transactions made on the days from..to (and a day around): { tx, teams, players, trades }, see backend/transactions.py. */
  fetchTransactions(from, to) { return LiveApi.json(`/api/transactions?from=${from}&to=${to}`); }

  /** The owner's panel: what ESPN has recorded for the days from..to, { log: [entries of OwnerLog.rows] }. */
  fetchOwnerLog(from, to) { return LiveApi.json(`/api/owner/log?from=${from}&to=${to}`); }

  /** The owner's panel: { team, r: [[matchup, opponent, won, lost, tied, result]] } up to the running matchup. */
  fetchOwnerResults(matchup) { return LiveApi.json('/api/owner/results?p=' + matchup); }

  /** The owner's panel: { data (as fetchData), plans, times: { key: ms }, status: { name: { was, t } }, league }. */
  fetchOwnerPlan(from, auto) { return LiveApi.json(`/api/owner/plan?from=${from}${auto ? '&auto=1' : ''}`); }

  /** The same as fetchLineups for the owner's team, whatever team is chosen. */
  fetchOwnerLineups(from, to, auto) { return LiveApi.json(`/api/owner/lineups?from=${from}&to=${to}${auto ? '&auto=1' : ''}`); }

  /** { times: { key: ms } }: when each of these tasks was first seen; the others are forgotten. */
  stampOwnerTasks(keys) {
    return LiveApi.json('/api/owner/tasks', { method: 'POST', headers: { 'X-BSR': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ keys }) });
  }

  /** The owner's panel: { errors: [rows of SiteErrors.rowHtml] }. */
  fetchOwnerErrors() { return LiveApi.json('/api/owner/errors'); }

  /** Marks an error as fixed or takes the mark off; the new { errors }. last: when it last happened as shown on the page. */
  markOwnerError(id, last, fixed) {
    return LiveApi.json('/api/owner/errors', { method: 'POST', headers: { 'X-BSR': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ id, last, fixed }) });
  }

  /** The owner's panel: { players: [{ id, name, inj, since, back, season }] }, my players who are out (OwnerSummary.injuredHtml). */
  fetchOwnerInjured() { return LiveApi.json('/api/owner/injured'); }

  /** The owner's panel: { users, access, more? }, see SiteUsers. */
  fetchOwnerUsers() { return LiveApi.json('/api/owner/users'); }

  /** Only with App.canWrite: changes my lineup on ESPN (body: EspnUpdate.body). { days: { date: { ok } or { error } } }. */
  updateLineup(body) {
    return LiveApi.json('/api/espn/lineup', { method: 'POST', headers: { 'X-BSR': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  /** Only with App.canWrite: my roster and where the players to add (ids) are on ESPN now, see RosterWriter.check. */
  checkSwaps(ids) { return LiveApi.json('/api/espn/swaps?add=' + ids.join(',')); }

  /** Only with App.canWrite: adds free agents and drops my players on ESPN (body: EspnSwaps.body). { swaps: [{ ok } or { error }] }. */
  sendSwaps(body) {
    return LiveApi.json('/api/espn/swaps', { method: 'POST', headers: { 'X-BSR': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  /** Player name search across all league teams: { p: rows like sk/g + owner, st: stats }. */
  async searchPlayers(query) {
    const r = await fetch('/api/search?q=' + encodeURIComponent(query));
    const d = await r.json();
    if (!r.ok || d.error) throw new Error(d.error || ('ответ ' + r.status));
    return d;
  }

  /** A player's card: header, season and last 7 days totals, game log (see backend/player_card.py). */
  async fetchPlayer(id) {
    const r = await fetch('/api/player?id=' + encodeURIComponent(id));
    const d = await r.json();
    if (!r.ok || d.error) throw new Error(d.error || ('ответ ' + r.status));
    return d;
  }

  /** Plans from espn_plans.json (or the cloud database): { plans, mt (modification time), file }.
   *  An error answer throws: the page must not take it for "no plans" and overwrite the saved ones. */
  async fetchPlans() {
    const r = await fetch('/api/plans');
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || ('ответ ' + r.status));
    return j;
  }

  /** Writes the plans to the file. The server needs the X-BSR header to tell the page's request from another site's. */
  async savePlans(body) {
    const r = await fetch('/api/plans', { method: 'POST', headers: { 'X-BSR': '1', 'Content-Type': 'application/json' }, body });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || r.status);
    return j;
  }
}
