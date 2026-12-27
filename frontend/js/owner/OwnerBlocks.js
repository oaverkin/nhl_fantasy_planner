// Base of the site owner's sections of the page (HomeSection, OwnerSection): blocks that load each by itself, so one that
// failed does not hide the others. Elements are found by id: <section>Refresh, <section>Updated and <block>Body.
class OwnerBlocks {
  constructor(app, section) {
    this.app = app;
    this.api = app.liveApi;
    this.section = section;
    this.busy = 0;
    this.asked = {};         // { block: number of its last request }: a late answer to an older one is ignored
  }

  bind() {
    Html.byId(this.section + 'Refresh').addEventListener('click', () => this.load(false));
    document.querySelector(`[data-view="${this.section}"]`).addEventListener('click', e => this.onClick(e));
  }

  /** Fills a block with make(current); what was there stays until the new data comes. current(): the answer is still the one to show. */
  async block(name, make) {
    const box = Html.byId(name + 'Body'), button = Html.byId(this.section + 'Refresh');
    const n = this.asked[name] = (this.asked[name] || 0) + 1, current = () => this.asked[name] === n;
    this.busy++;
    button.disabled = true;
    button.textContent = 'Загружаю…';
    box.setAttribute('aria-busy', 'true');
    let html;
    try {
      html = await make(current);
    } catch (e) {
      html = `<p class="ow-err" role="alert">Не удалось загрузить: ${Html.text(e.message)}</p>`;
    }
    if (current()) {
      box.innerHTML = html;
      box.removeAttribute('aria-busy');
    }
    if (--this.busy) return;
    button.disabled = false;
    button.textContent = 'Обновить';
    Html.byId(this.section + 'Updated').textContent = 'Обновлено ' + OwnerLog.time(Date.now());
  }
}
