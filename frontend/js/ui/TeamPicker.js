// Cloud version: the window to choose a league and a team (at the first sign-in and by "сменить команду").
class TeamPicker {
  constructor(app) {
    this.app = app;
    this.leagues = [];       // /api/teams: [{ id, name, teams: [{ id, name, abbrev }], error? }]
    this.required = false;   // the first choice cannot be closed without choosing
    this.opener = null;
  }

  get isOpen() { return !Html.byId('teamPicker').hidden; }

  /** Opens the window and loads the leagues' teams. */
  async open(required = false) {
    this.required = required;
    this.opener = document.activeElement;
    Html.byId('tpClose').hidden = required;
    Html.byId('tpLead').textContent = required
      ? 'Выберите свою команду: планы и данные ESPN будут для неё. Потом её можно сменить в меню слева.'
      : 'Планы каждой команды хранятся отдельно.';
    Html.byId('teamPicker').hidden = false;
    this.message('Загружаю команды лиги…');
    Html.byId('tpSave').disabled = true;
    try {
      this.leagues = (await this.app.liveApi.fetchTeams()).leagues || [];
    } catch (e) {
      this.message('Не удалось загрузить команды: ' + e.message, true);
      return;
    }
    const me = this.app.account.me || {};
    const sel = Html.byId('tpLeague');
    sel.innerHTML = this.leagues.map(l => `<option value="${l.id}">${Html.text(l.name)}</option>`).join('');
    if (this.leagues.some(l => l.id === me.league)) sel.value = String(me.league);
    Html.byId('tpLeagueRow').hidden = this.leagues.length < 2;
    this.fillTeams();
  }

  /** The team list of the selected league. */
  fillTeams() {
    const league = this.leagues.find(l => String(l.id) === Html.byId('tpLeague').value);
    const sel = Html.byId('tpTeam');
    const teams = league ? league.teams : [];
    sel.innerHTML = teams.map(t => `<option value="${t.id}">${Html.text(t.name)}${t.abbrev ? ' (' + Html.text(t.abbrev) + ')' : ''}</option>`).join('');
    const me = this.app.account.me || {};
    if (league && league.id === me.league && teams.some(t => t.id === me.team)) sel.value = String(me.team);
    Html.byId('tpSave').disabled = !teams.length;
    this.message(league && league.error ? 'ESPN не отдал команды этой лиги: ' + league.error : '', !!(league && league.error));
  }

  async save() {
    const league = +Html.byId('tpLeague').value, team = +Html.byId('tpTeam').value;
    if (!league || !team) return;
    Html.byId('tpSave').disabled = true;
    this.message('Сохраняю…');
    try {
      await this.app.account.choose(league, team);
      this.close(true);
    } catch (e) {
      this.message('Не удалось сохранить: ' + e.message, true);
      Html.byId('tpSave').disabled = false;
    }
  }

  close(force = false) {
    if (this.required && !force) return;
    Html.byId('teamPicker').hidden = true;
    if (this.opener && this.opener.isConnected) this.opener.focus();
  }

  message(text, bad = false) {
    const e = Html.byId('tpMsg');
    e.textContent = text;
    e.classList.toggle('bad', bad);
  }
}
