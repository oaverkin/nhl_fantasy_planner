// Side menu: one section of the page on screen at a time (plan, opponent, free agents, score, NHL games).
// The section is in the address (#vs, #agents...), so it survives a reload and can be bookmarked;
// without one the last chosen section from localStorage opens.
const SECTIONS = ['plan', 'vs', 'agents', 'score', 'nhl'];

class SectionNav {
  constructor() {
    const hash = location.hash.slice(1), saved = LocalStore.read(STORAGE_KEYS.section, 'plan');
    this.current = SECTIONS.includes(hash) ? hash : SECTIONS.includes(saved) ? saved : 'plan';
    window.addEventListener('hashchange', () => {
      const h = location.hash.slice(1);
      if (SECTIONS.includes(h) && h !== this.current) this.show(h);
    });
  }

  show(section) {
    if (!SECTIONS.includes(section)) return;
    this.current = section;
    LocalStore.write(STORAGE_KEYS.section, section);
    if (location.hash.slice(1) !== section) history.replaceState(null, '', '#' + section);
    this.render();
    window.scrollTo(0, 0);
  }

  /** Shows the current section and marks its menu item. */
  render() {
    document.querySelectorAll('section.view').forEach(v => { v.hidden = v.dataset.view !== this.current; });
    document.querySelector('.topbtns').hidden = this.current !== 'plan';   // roster buttons only next to the roster
    document.querySelector('.top').hidden = this.current === 'nhl';        // the week's summary is not about the day's games
    document.querySelectorAll('#nav .it').forEach(b => {
      const on = b.dataset.sec === this.current;
      b.classList.toggle('on', on);
      b.setAttribute('aria-current', on ? 'page' : 'false');
    });
  }
}
