// Планы в файле espn_plans.json рядом с программой (работает, когда страница открыта через локальный сервер).
// Файл можно держать в OneDrive: тогда планы одинаковы на всех компьютерах.
class PlanSync {
  constructor(app) {
    this.app = app;
    this.ready = false;      // файл прочитан, можно записывать (иначе перетрём его старыми данными из браузера)
    this.mtime = 0;          // время изменения файла на момент последнего чтения или записи
    this.last = '';          // последняя записанная версия планов
    this.timer = null;
  }

  /** Читает файл. Без initial подхватывает его, только если он новее нашей версии. Возвращает true, если планы заменены. */
  async load(initial) {
    const j = await this.app.liveApi.fetchPlans();
    if (!initial && !(j.mt > this.mtime)) return false;
    if (j.plans && Object.keys(j.plans).length) {
      this.app.replacePlans(PlanRepository.fromRaw(j.plans));
      if (Array.isArray(j.plans[FAVORITES_FILE_KEY])) this.app.replaceFavorites(new Favorites(j.plans[FAVORITES_FILE_KEY]));
      this.last = this.body();
      this.mtime = j.mt || 0;
    }
    this.ready = true;
    this.app.syncPanel.showPlansInfo('Планы хранятся в espn_plans.json');
    return true;
  }

  /** Записывает планы в файл после изменений (с небольшой задержкой, без записи, если ничего не изменилось). */
  push() {
    if (!this.app.live || !this.ready) return;
    const body = this.body();
    if (body === this.last) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      try {
        const j = await this.app.liveApi.savePlans(body);
        this.mtime = j.mt || this.mtime;
        this.last = body;
        this.app.syncPanel.showPlansInfo('Планы сохранены в espn_plans.json');
      } catch (e) {
        this.app.syncPanel.showPlansInfo('Планы не сохранились в файл: ' + e.message, true);
      }
    }, 400);
  }

  /** Содержимое файла: планы по неделям и избранные игроки. */
  body() { return JSON.stringify({ ...this.app.plans, [FAVORITES_FILE_KEY]: this.app.favorites }); }

  /** При возврате в окно подхватывает изменения, сделанные на другом компьютере. */
  watch() {
    const refresh = async () => {
      if (document.hidden || !this.ready) return;
      try { if (await this.load(false)) this.app.render(); } catch (e) { /* файл недоступен, останемся на своих планах */ }
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
  }
}
