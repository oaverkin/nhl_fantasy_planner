// Favorite free agents: a list of names (at most FAVORITES_MAX) in the order they were added.
class Favorites {
  constructor(names = []) {
    this.names = [...new Set((Array.isArray(names) ? names : []).filter(n => typeof n === 'string' && n))].slice(0, FAVORITES_MAX);
  }

  has(name) { return this.names.includes(name); }

  get size() { return this.names.length; }

  get full() { return this.size >= FAVORITES_MAX; }

  /** Adds or removes a player. Returns 'added', 'removed' or 'full' (at the limit, nothing changed). */
  toggle(name) {
    if (this.has(name)) { this.names = this.names.filter(n => n !== name); return 'removed'; }
    if (this.full) return 'full';
    this.names.push(name);
    return 'added';
  }

  toJSON() { return this.names; }
}
