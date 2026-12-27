// The tooltip of the rinks (the week board, the Home section): the player under the cursor (data-tip), at once, unlike the browser's own title.
// A click or a tap on a rink shows all players of the day (data-day-tip): on phones there is no cursor and the pucks are tiny.
class RinkTip {
  constructor() { this.pinned = null; }   // the rink whose list is open

  bind() {
    document.addEventListener('mouseover', e => {
      if (this.pinned) return;
      const el = e.target.closest('[data-tip]');
      if (el) this.show(el, el.dataset.tip); else this.hide();
    });
    document.documentElement.addEventListener('mouseleave', () => { if (!this.pinned) this.hide(); });
    document.addEventListener('click', e => {
      const rink = e.target.closest('[data-day-tip]'), again = rink && rink === this.pinned;
      this.hide();
      if (!rink || again || !rink.dataset.dayTip) return;
      this.show(rink, rink.dataset.dayTip);
      this.pinned = rink;
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') this.hide(); });
    window.addEventListener('scroll', () => this.hide(), { passive: true });
    window.addEventListener('resize', () => this.hide());
  }

  /** Above the element, or below it if there is no room; never past the window's sides. */
  show(el, text) {
    const box = Html.byId('rinkTip'), r = el.getBoundingClientRect(), gap = 6;
    box.textContent = text;
    box.hidden = false;
    const w = box.offsetWidth, h = box.offsetHeight, wide = document.documentElement.clientWidth;
    box.style.left = Math.max(gap, Math.min(r.left + r.width / 2 - w / 2, wide - w - gap)) + 'px';
    box.style.top = (r.top - h - gap >= 0 ? r.top - h - gap : Math.max(gap, Math.min(r.bottom + gap, window.innerHeight - h - gap))) + 'px';
  }

  hide() {
    Html.byId('rinkTip').hidden = true;
    this.pinned = null;
  }
}
