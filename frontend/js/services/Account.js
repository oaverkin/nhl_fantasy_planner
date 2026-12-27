// Cloud version: who is signed in (Cloudflare Access) and which league and team the page shows.
// The browser keeps plans and ESPN data of one team (localStorage); another user or team on the same
// browser starts from a clean page, and the plans come from the server.
class Account {
  constructor(app) {
    this.app = app;
    this.me = null;     // the /api/me answer
  }

  /** 'e-mail|league:team': whose data localStorage holds. */
  static scopeOf(me) { return `${me.email || ''}|${me.league}:${me.team}`; }

  /** Asks the server who is signed in. Returns true if the page may load the team's data now;
   *  false while a team has to be chosen, after an error, or when the page reloads for another team. */
  async start() {
    try {
      this.me = await this.app.liveApi.fetchMe();
    } catch (e) {
      this.app.syncPanel.showError(e.message);
      return false;
    }
    this.render();
    if (!this.me.team) {
      this.app.teamPicker.open(true);
      return false;
    }
    const scope = Account.scopeOf(this.me);
    const prev = LocalStore.read(STORAGE_KEYS.scope, null);
    if (prev === scope) return true;
    // the first visit after sign-in came in: data saved before it is kept if it is of the same team
    const saved = LocalStore.read(STORAGE_KEYS.sync, null);
    const same = prev === null && (!saved || saved.tid === this.me.team);
    LocalStore.write(STORAGE_KEYS.scope, scope);
    if (same) return true;
    Account.clearLocal();
    location.reload();
    return false;
  }

  /** Saves the chosen league and team on the server and opens the page anew for them. */
  async choose(league, team) {
    const me = await this.app.liveApi.saveMe(league, team);
    if (this.me && Account.scopeOf(me) === Account.scopeOf(this.me) && this.app.live) return;   // nothing changed
    Account.clearLocal();
    LocalStore.write(STORAGE_KEYS.scope, Account.scopeOf(me));
    location.reload();
  }

  /** Plans, chosen slots, favorites, the seen transactions and ESPN data of the previous team are dropped from the browser (the server keeps the plans). */
  static clearLocal() {
    [STORAGE_KEYS.plans, STORAGE_KEYS.sync, STORAGE_KEYS.lineups, STORAGE_KEYS.moves, STORAGE_KEYS.favorites, STORAGE_KEYS.txSeen].forEach(k => {
      try { localStorage.removeItem(k); } catch (e) { /* storage unavailable */ }
    });
  }

  /** League name, e-mail and the "change team" button in the side menu. */
  render() {
    const me = this.me;
    if (!me) return;
    if (me.leagueName) Html.byId('leagueName').textContent = me.leagueName;
    if (me.teamName) Html.byId('teamName').textContent = me.teamName;
    Html.byId('userLine').hidden = !me.email;
    Html.byId('userEmail').textContent = me.email || '';
    Html.byId('teamChange').hidden = me.fixed;
  }
}
