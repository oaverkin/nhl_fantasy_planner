// Избранные свободные агенты: список имён (не больше FAVORITES_MAX) в порядке добавления.
class Favorites {
  constructor(names = []) {
    this.names = [...new Set((Array.isArray(names) ? names : []).filter(n => typeof n === 'string' && n))].slice(0, FAVORITES_MAX);
  }

  has(name) { return this.names.includes(name); }

  get size() { return this.names.length; }

  get full() { return this.size >= FAVORITES_MAX; }

  /** Добавляет или убирает игрока. Возвращает 'added', 'removed' или 'full' (лимит, ничего не изменилось). */
  toggle(name) {
    if (this.has(name)) { this.names = this.names.filter(n => n !== name); return 'removed'; }
    if (this.full) return 'full';
    this.names.push(name);
    return 'added';
  }

  toJSON() { return this.names; }
}
