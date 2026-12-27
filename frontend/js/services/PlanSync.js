// Plans in espn_plans.json next to the program (works when the page is opened through the local server).
// The file can live in OneDrive: then the plans are the same on every computer.
// The cloud version keeps them in its database; its /api/plans answers file: null.
class PlanSync {
  constructor(app) {
    this.app = app;
    this.ready = false;      // the file is read and may be written (otherwise old browser data would overwrite it)
    this.mtime = 0;          // file modification time as of the last read or write
    this.last = '';          // the last written version of the plans
    this.timer = null;
    this.waiting = '';       // the version the timer is going to write
    this.saving = null;      // the last write (a promise)
    this.where = PlanSync.FILE;   // where the plans live, for the messages
  }

  static FILE = { in: 'в espn_plans.json', to: 'в файл' };
  static CLOUD = { in: 'в облаке', to: 'в облако' };

  /** Reads the file. Without initial takes it only if it is newer than our version. Returns true if the plans were replaced. */
  async load(initial) {
    const j = await this.app.liveApi.fetchPlans();
    this.where = j.file === null ? PlanSync.CLOUD : PlanSync.FILE;
    if (!initial && !(j.mt > this.mtime)) return false;
    if (j.plans && Object.keys(j.plans).length) {
      this.app.replacePlans(PlanRepository.fromRaw(j.plans));
      if (Array.isArray(j.plans[FAVORITES_FILE_KEY])) this.app.replaceFavorites(new Favorites(j.plans[FAVORITES_FILE_KEY]));
      if (j.plans[MOVES_FILE_KEY]) this.app.moves = new LineupMoves(j.plans[MOVES_FILE_KEY]);
      this.app.txSeen = Math.max(this.app.txSeen || 0, +j.plans[TX_SEEN_FILE_KEY] || 0);
      this.last = this.body();
      this.mtime = j.mt || 0;
    }
    this.ready = true;
    this.app.syncPanel.showPlansInfo('Планы хранятся ' + this.where.in);
    return true;
  }

  /** Writes the plans to the file after changes (with a short delay, and not at all if nothing changed). */
  push() {
    if (!this.app.live || !this.ready) return;
    const body = this.body();
    clearTimeout(this.timer);
    this.waiting = '';                 // also when a change is taken back at once: the save that waits holds it
    if (body === this.last) return;
    this.waiting = body;
    this.timer = setTimeout(() => this.flush(), 400);
  }

  /** Writes at once what waits; done when it and the write before it are over. A failure is told in the menu, not thrown. */
  flush() {
    const body = this.waiting;
    if (!body) return this.saving;
    clearTimeout(this.timer);
    this.waiting = '';
    this.saving = Promise.all([this.saving, this._write(body)]);
    return this.saving;
  }

  async _write(body) {
    const before = this.last;
    this.last = body;                  // a change taken back while this is on its way is a change again
    try {
      const j = await this.app.liveApi.savePlans(body);
      this.mtime = j.mt || this.mtime;
      this.app.syncPanel.showPlansInfo('Планы сохранены ' + this.where.in);
    } catch (e) {
      if (this.last === body) this.last = before;
      this.app.syncPanel.showPlansInfo('Планы не сохранились ' + this.where.to + ': ' + e.message, true);
    }
  }

  /** File contents: plans by week, favorite players, the slots chosen on the page and the latest transaction seen. */
  body() {
    return JSON.stringify({ ...this.app.plans, [FAVORITES_FILE_KEY]: this.app.favorites, [MOVES_FILE_KEY]: this.app.moves,
      [TX_SEEN_FILE_KEY]: this.app.txSeen || undefined });
  }

  /** On return to the window picks up changes made on another computer. */
  watch() {
    const refresh = async () => {
      if (document.hidden || !this.ready) return;
      try { if (await this.load(false)) this.app.render(); } catch (e) { /* file unavailable, keep our own plans */ }
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
  }
}
