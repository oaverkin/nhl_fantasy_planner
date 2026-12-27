// Side menu: one section of the page on screen at a time (plan, opponent, free agents, score, NHL games, NHL calendar, transactions;
// for the site owner also the Home section and his panel).
// The section and the week are in the address (#vs, #vs/2026-12-28), so they survive a reload, can be bookmarked
// and opened in a new browser tab. Without a section the last chosen one from localStorage opens;
// without a week, the default (running) one, and its address has no week.
const SECTIONS = ['home', 'plan', 'vs', 'agents', 'score', 'nhl', 'cal', 'tx', 'owner'];
const SECTIONS_OWNER = ['home', 'owner'];   // only for the site owner; about no week, so a week link leads from them to the plan
const SECTIONS_NO_WEEKS = ['nhl', 'tx'];      // the week does not matter here, so the menu hides the week list
const SECTIONS_NO_PAST = ['agents'];      // nobody can be added to a finished week, so the list has no past ones

class SectionNav {
  constructor(app) {
    this.app = app;
    const address = SectionNav.parse(location.hash), saved = LocalStore.read(STORAGE_KEYS.section, 'plan');
    this.current = address.section || (SECTIONS.includes(saved) ? saved : 'plan');
    this.owner = null;        // whether the site owner is signed in; null until the server has told (setOwner)
    this.wasOwner = LocalStore.read(STORAGE_KEYS.owner, false) === true;   // he was on the last visit: his menu items do not wait for the server
    if (this.wasOwner) SectionNav.showOwnerItems(true);
    this.startWeek = address.week;
    this.startDay = address.day;
    window.addEventListener('hashchange', () => this.onAddress());
  }

  /** '#plan/2026-12-28/2026-12-30' -> { section: 'plan', week: '2026-12-28', day: '2026-12-30' }; an unknown section or a missing
   *  part is ''. The day is only for opening the page at it (links of the Home section), the address does not keep it. */
  static parse(hash) {
    const [section, week, day] = hash.replace(/^#/, '').split('/');
    return SECTIONS.includes(section) ? { section, week: week || '', day: day || '' } : { section: '', week: '', day: '' };
  }

  static showOwnerItems(on) { document.querySelectorAll('#nav [data-owner]').forEach(b => { b.hidden = !on; }); }

  /** The section may be put on screen; the owner's ones also while the server has not told yet, if he was here last time. */
  canOpen(section) { return !SECTIONS_OWNER.includes(section) || (this.owner === null ? this.wasOwner : this.owner); }

  /** For the section on screen before it is known who has come: opens it for the owner, or the plan for anyone else. */
  setOwner(owner) {
    this.owner = owner;
    LocalStore.write(STORAGE_KEYS.owner, owner);
    SectionNav.showOwnerItems(owner);
    if (!SECTIONS_OWNER.includes(this.current)) return;
    if (owner) this.openOwner();
    else this.show('plan');
  }

  /** Loads the owner's section on screen. */
  openOwner() { (this.current === 'home' ? this.app.home : this.app.ownerPanel).open(); }

  /** Where a week link of the menu leads: the section on screen, or the plan. */
  get weekSection() { return SECTIONS_OWNER.includes(this.current) ? 'plan' : this.current; }

  static format(section, week) { return '#' + section + (week ? '/' + week : ''); }

  static hasWeeks(section) { return !SECTIONS_NO_WEEKS.includes(section); }

  /** The week can be opened in the section. */
  allows(section, week) { return !SECTIONS_NO_PAST.includes(section) || !this.app.isPastWeek(week); }

  /** The address of a section with a week; the default week is left out, so a bookmark keeps opening the running one.
   *  A week the section does not show is left out too: the default one opens instead. */
  hrefFor(section, week) {
    return SectionNav.format(section, SECTIONS_OWNER.includes(section) || week === this.app.defaultWeekStart() || !this.allows(section, week) ? '' : week);
  }

  /** The address was changed by hand or by a bookmark. */
  onAddress() {
    const { section, week, day } = SectionNav.parse(location.hash), a = this.app;
    if (!section) return;
    if (!this.canOpen(section)) { this.render(); return; }
    this.current = section;
    const start = a.weekOrDefault(week);
    if (start !== a.week.start) a.switchWeek(start);
    this.show(section);
    if (!day) return;
    a.askedDay = day;   // a link of the Home section to a day of the plan
    a._openAskedDay(!a.lineupsPending());
  }

  /** On phones the menu rows scroll sideways: brings the chosen item into view. */
  static reveal(row) {
    const on = row.querySelector('.on');
    if (on && row.scrollWidth > row.clientWidth) row.scrollLeft += on.getBoundingClientRect().left - row.getBoundingClientRect().left - 12;
  }

  show(section) {
    if (!SECTIONS.includes(section) || !this.canOpen(section)) return;
    this.current = section;
    LocalStore.write(STORAGE_KEYS.section, section);
    const start = this.app.weekOrDefault(this.app.week.start);
    if (start !== this.app.week.start) this.app.switchWeek(start);   // a past week was open, this section has none
    this.app.weekTabs.render();   // week links lead to the section on screen
    this.render();
    this.app.calendarView.render();
    this.app.nhl.tick();
    if (section === 'tx') this.app.transactions.open();
    if (this.owner && SECTIONS_OWNER.includes(section)) this.openOwner();   // before the server has told, setOwner does it
    window.scrollTo(0, 0);
  }

  /** Shows the current section, marks its menu item, updates the links and the address. */
  render() {
    const week = this.app.week.start, href = this.hrefFor(this.current, week);
    if (location.hash !== href) history.replaceState(null, '', href);
    document.querySelectorAll('section.view').forEach(v => { v.hidden = v.dataset.view !== this.current; });
    document.querySelector('.main').dataset.section = this.current;   // the plan has its own page width (sidebar.css)
    document.querySelector('.topbtns').hidden = this.current !== 'plan';   // roster buttons only next to the roster
    document.querySelector('.top').hidden = SECTIONS_OWNER.includes(this.current) || SECTIONS_NO_WEEKS.includes(this.current)   // the week's summary is not about the day's games or the league
      || (this.current === 'cal' && this.app.calendarView.outlook);        // nor about several weeks
    Html.byId('weekNav').hidden = !SectionNav.hasWeeks(this.current);
    document.querySelectorAll('#nav .it').forEach(b => {
      const on = b.dataset.sec === this.current;
      b.href = this.hrefFor(b.dataset.sec, week);
      b.classList.toggle('on', on);
      b.setAttribute('aria-current', on ? 'page' : 'false');
    });
    if (this.shown !== this.current) SectionNav.reveal(Html.byId('nav'));
    this.shown = this.current;
  }
}
