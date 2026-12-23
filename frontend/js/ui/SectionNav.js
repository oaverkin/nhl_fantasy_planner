// Side menu: one section of the page on screen at a time (plan, opponent, free agents, score, NHL games).
// The section and the week are in the address (#vs, #vs/2026-12-28), so they survive a reload, can be bookmarked
// and opened in a new browser tab. Without a section the last chosen one from localStorage opens;
// without a week, the default (running) one, and its address has no week.
const SECTIONS = ['plan', 'vs', 'agents', 'score', 'nhl'];
const SECTIONS_NO_WEEKS = ['agents', 'nhl'];   // the week cannot be switched here, so the menu hides the week list

class SectionNav {
  constructor(app) {
    this.app = app;
    const address = SectionNav.parse(location.hash), saved = LocalStore.read(STORAGE_KEYS.section, 'plan');
    this.current = address.section || (SECTIONS.includes(saved) ? saved : 'plan');
    this.startWeek = address.week;
    window.addEventListener('hashchange', () => this.onAddress());
  }

  /** '#vs/2026-12-28' -> { section: 'vs', week: '2026-12-28' }; an unknown section or a missing week is ''. */
  static parse(hash) {
    const [section, week] = hash.replace(/^#/, '').split('/');
    return SECTIONS.includes(section) ? { section, week: week || '' } : { section: '', week: '' };
  }

  static format(section, week) { return '#' + section + (week ? '/' + week : ''); }

  static hasWeeks(section) { return !SECTIONS_NO_WEEKS.includes(section); }

  /** The address of a section with a week; the default week is left out, so a bookmark keeps opening the running one. */
  hrefFor(section, week) {
    return SectionNav.format(section, week === this.app.defaultWeekStart() ? '' : week);
  }

  /** The address was changed by hand or by a bookmark. */
  onAddress() {
    const { section, week } = SectionNav.parse(location.hash), a = this.app;
    if (!section) return;
    this.current = section;
    const start = a.weekOrDefault(week);
    if (start !== a.week.start) a.switchWeek(start);
    this.show(section);
  }

  show(section) {
    if (!SECTIONS.includes(section)) return;
    this.current = section;
    LocalStore.write(STORAGE_KEYS.section, section);
    this.app.weekTabs.render();   // week links lead to the section on screen
    this.render();
    this.app.nhl.tick();
    window.scrollTo(0, 0);
  }

  /** Shows the current section, marks its menu item, updates the links and the address. */
  render() {
    const week = this.app.week.start, href = this.hrefFor(this.current, week);
    if (location.hash !== href) history.replaceState(null, '', href);
    document.querySelectorAll('section.view').forEach(v => { v.hidden = v.dataset.view !== this.current; });
    document.querySelector('.topbtns').hidden = this.current !== 'plan';   // roster buttons only next to the roster
    document.querySelector('.top').hidden = this.current === 'nhl';        // the week's summary is not about the day's games
    Html.byId('weekNav').hidden = !SectionNav.hasWeeks(this.current);
    document.querySelectorAll('#nav .it').forEach(b => {
      const on = b.dataset.sec === this.current;
      b.href = this.hrefFor(b.dataset.sec, week);
      b.classList.toggle('on', on);
      b.setAttribute('aria-current', on ? 'page' : 'false');
    });
  }
}
