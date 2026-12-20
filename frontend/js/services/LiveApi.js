// Связь с локальной программой (backend): живая синхронизация с ESPN одной кнопкой.
class LiveApi {
  /** Запущена ли страница через локальный сервер. */
  async isAvailable() {
    try {
      const r = await fetch('/api/ping');
      const j = r.ok ? await r.json() : null;
      return !!(j && j.live);
    } catch (e) { return false; }
  }

  /** @param plannedIds id игроков, запланированных к добавлению: сервер проверит, свободны ли они ещё.
   *  @param from с какой даты нужна история (начало прошлой недели).
   *  @param auto автообновление или открытие страницы: сервер может вернуть данные, собранные меньше 5 минут
   *  назад, и не перечитывает редко меняющиеся данные (настройки лиги, будущих соперников). Кнопка — всегда свежие. */
  async fetchData(plannedIds = [], from = '', auto = false) {
    const q = [plannedIds.length ? 'want=' + plannedIds.join(',') : '', from ? 'from=' + from : '', auto ? 'auto=1' : ''].filter(Boolean);
    const r = await fetch('/api/data' + (q.length ? '?' + q.join('&') : ''));
    const d = await r.json();
    if (!r.ok || d.error) throw new Error(d.error || ('ответ ' + r.status));
    return d;
  }

  /** Поиск игроков по имени среди всех команд лиги: { p: строки как у sk/g + владелец, st: статистика }. */
  async searchPlayers(query) {
    const r = await fetch('/api/search?q=' + encodeURIComponent(query));
    const d = await r.json();
    if (!r.ok || d.error) throw new Error(d.error || ('ответ ' + r.status));
    return d;
  }

  /** Планы из файла espn_plans.json: { plans, mt (время изменения файла) }. */
  async fetchPlans() {
    const r = await fetch('/api/plans');
    return r.json();
  }

  /** Записывает планы в файл. Заголовок X-BSR нужен серверу, чтобы отличить запрос страницы от чужого сайта. */
  async savePlans(body) {
    const r = await fetch('/api/plans', { method: 'POST', headers: { 'X-BSR': '1', 'Content-Type': 'application/json' }, body });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || r.status);
    return j;
  }
}
