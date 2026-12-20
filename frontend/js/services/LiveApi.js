// Link to the local program (backend): live ESPN sync with one button.
class LiveApi {
  /** Whether the page runs through the local server. */
  async isAvailable() {
    try {
      const r = await fetch('/api/ping');
      const j = r.ok ? await r.json() : null;
      return !!(j && j.live);
    } catch (e) { return false; }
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
