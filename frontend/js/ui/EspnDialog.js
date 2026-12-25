// The base of the windows that change something on ESPN: opens with a fresh read, sends only after a confirmation and
// cannot be closed while ESPN is being asked. A subclass has title, open(), send() and onChange(e).
class EspnDialog {
  constructor(app, id) {
    this.app = app;
    this.id = id;          // the element of the window in index.html
    this.busy = false;
    this.opener = null;
  }

  static CLOSE = '<button type="button" data-eu="close">Закрыть</button>';

  get root() { return Html.byId(this.id); }
  get isOpen() { return !this.root.hidden; }

  part(cls) { return this.root.querySelector('.' + cls); }

  /** Shows the window with a note about what is being read. */
  _show(note) {
    if (!this.isOpen) this.opener = document.activeElement;
    this.root.hidden = false;
    this.busy = true;
    this._draw(`<p class="note">${note}</p>`, '');
    this.part('pc-close').focus();
  }

  onClick(e) {
    if (e.target === e.currentTarget) return this.close();
    const b = e.target.closest('[data-eu]');
    if (!b) return;
    if (b.dataset.eu === 'send') this.send();
    else if (b.dataset.eu === 'again') this.open();
    else this.close();
  }

  /** Not while ESPN is being asked: the result must be seen. */
  close() {
    if (this.busy) return;
    this.root.hidden = true;
    if (this.opener && this.opener.isConnected) this.opener.focus();
  }

  _focusCancel() { const b = this.part('eu-btns').querySelector('[data-eu="close"]'); if (b) b.focus(); }

  _draw(body, buttons) {
    this.part('eu-title').textContent = this.title;
    this.part('eu-body').innerHTML = body;
    this.part('eu-btns').innerHTML = buttons;
    this.part('pc-close').disabled = this.busy;
  }
}
