// The menu of a player's slot for one day: opens on a click on his slot in the roster table or in the day panel.
class SlotMenu {
  constructor(app) {
    this.app = app;
    this.open = null;   // { iso, name }
  }

  bind() {
    document.addEventListener('click', e => {
      if (e.target.closest('#slotMenu')) return this.onChoice(e);
      const el = e.target.closest('[data-lu]'), was = this.open;
      this.hide();
      if (!el || (was && was.iso === el.dataset.lu && was.name === el.dataset.name)) return;
      this.show(el, el.dataset.lu, el.dataset.name);
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') this.hide(); });
    window.addEventListener('scroll', e => { if (e.target !== Html.byId('slotMenu')) this.hide(); }, { passive: true, capture: true });
    window.addEventListener('resize', () => this.hide());
  }

  onChoice(e) {
    const b = e.target.closest('button[data-slot]');
    if (!b || !this.open) return;
    const { iso, name } = this.open;
    this.hide();
    this.app.setSlot(iso, name, +b.dataset.slot, b.dataset.swap);
  }

  show(el, iso, name) {
    const day = this.app.lineupDay(iso), options = day ? PlanLineup.options(day, name) : [];
    if (!options.length) return;
    const box = Html.byId('slotMenu'), r = el.getBoundingClientRect(), gap = 6;
    this.open = { iso, name };
    box.innerHTML = SlotMenu.html(day.byName.get(name), options, DayPanel.dayLong(iso));
    box.setAttribute('aria-label', 'Слот: ' + name);
    box.hidden = false;
    const w = box.offsetWidth, h = box.offsetHeight, wide = document.documentElement.clientWidth, tall = window.innerHeight;
    box.style.left = Math.max(gap, Math.min(r.left, wide - w - gap)) + 'px';
    box.style.top = (r.bottom + gap + h <= tall ? r.bottom + gap : Math.max(gap, r.top - h - gap)) + 'px';
    box.querySelector('button').focus({ preventScroll: true });
  }

  static html(p, options, dayLabel) {
    const on = p.espn === null ? 'на ESPN его ещё нет' : 'на ESPN: ' + EspnLineup.slotName(p.espn);
    return `<p><b>${Html.text(p.name)}</b><br>${dayLabel} · сейчас ${EspnLineup.slotName(p.slot)}${p.moved || p.espn === null ? ', ' + on : ''}</p>` +
      options.map(o => `<button type="button" data-slot="${o.slot}" data-swap="${o.swap ? Html.escapeAttr(o.swap.name) : ''}">` +
        `<b>${EspnLineup.slotName(o.slot)}</b> ${SlotMenu.label(o)}</button>`).join('');
  }

  static label({ slot, swap }) {
    if (!swap) return slot === BENCH_SLOT_ID ? 'на скамейку' : 'свободно';
    return `вместо: ${Html.text(swap.name)}${swap.plays ? (swap.out ? ' (травма)' : '') : ' (нет игры)'}`;
  }

  hide() {
    this.open = null;
    Html.byId('slotMenu').hidden = true;
  }
}
