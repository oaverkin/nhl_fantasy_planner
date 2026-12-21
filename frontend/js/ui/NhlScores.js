// "NHL games" section («Матчи НХЛ»): NHL games of yesterday, today or tomorrow (ET game day) as cards; a click opens
// the game's players, mine and the opponent's of that day's matchup: season stats before the game,
// game stats once it has started. While today's games are on, the score is asked again every minute.
class NhlScores {
  constructor(app) {
    this.app = app;
    this.offset = 0;           // the day shown: -1 yesterday, 0 today, 1 tomorrow
    this.open = new Set();     // ids of the games opened
    this.lastLive = 0;         // when today's score was last asked (ms)
    this.liveAt = null;        // when it was last received
    this.busy = false;
  }

  get day() { return DateUtil.addDays(this.app.today, this.offset); }

  toggle(id) { this.open.has(id) ? this.open.delete(id) : this.open.add(id); this.render(); }

  setDay(offset) {
    if (offset === this.offset) return;
    this.offset = offset;
    this.render();
    this.tick();
  }

  /** Asks today's score again when the section shows today, the tab is on screen and a game is on. */
  async tick() {
    const a = this.app;
    if (!a.live || this.busy || this.offset || a.nav.current !== 'nhl' || document.hidden) return;
    if (Date.now() - this.lastLive < LIVE_POLL_MS || !NhlGames.anyLive(NhlGames.ofDay(a.data, a.today), Date.now())) return;
    this.busy = true;
    this.lastLive = Date.now();
    try {
      a.data.applyLive(await a.liveApi.fetchLive());
      this.liveAt = new Date();
      this.liveError = '';
    } catch (e) {
      this.liveError = e.message;
    } finally {
      this.busy = false;
    }
    this.render();
  }

  render() {
    const a = this.app, iso = this.day, games = NhlGames.ofDay(a.data, iso);
    Html.byId('nhlCount').textContent = NhlGames.ofDay(a.data, a.today).length || '';
    Html.byId('nhlDay').textContent = DayPanel.dayLong(iso);
    Html.byId('nhlDays').innerHTML = [[-1, 'Вчера'], [0, 'Сегодня'], [1, 'Завтра']].map(([k, label]) =>
      `<button type="button" data-nday="${k}" class="${k === this.offset ? 'on' : ''}" aria-pressed="${k === this.offset}">${label}</button>`).join('');
    Html.byId('nhlLive').innerHTML = this.liveNote(games);
    const box = Html.byId('nhlGames');
    if (!games.length) {
      box.innerHTML = `<p class="empty">${this.offset ? 'В этот день' : 'Сегодня'} игр НХЛ нет или данные ещё не загружены.</p>`;
      return;
    }
    box.innerHTML = games.map(g => this.gameHtml(g, this.sides(iso))).join('');
  }

  /** Under the title: when today's score was refreshed, or why it was not. */
  liveNote(games) {
    if (this.offset || !this.app.live) return '';
    if (this.liveError) return `<span class="bad">Счёт не обновился: ${Html.text(this.liveError)}</span>`;
    if (!NhlGames.anyLive(games, Date.now())) return '';
    const at = this.liveAt ? ' · обновлено в ' + this.liveAt.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
    return `<span class="live">● Идут игры: счёт обновляется раз в минуту${at}</span>`;
  }

  /** Both fantasy teams of the day: players, the opponent's name, and that day's game stats of each. */
  sides(iso) {
    const a = this.app, d = a.data, weekStart = a.calendar.weekContaining(iso, a.weeks);
    const opp = weekStart ? a.compare.opponentOf(weekStart) : null;
    // a past day: the lineups as they were in ESPN's box score; today and later: the current rosters
    const past = iso < a.today ? (d.opp.p || {})[iso] || {} : {};
    const mineRows = past[String(d.teamId)], oppRows = opp && past[opp.id];
    return {
      iso, oppName: opp ? opp.name : 'Соперник',
      mine: mineRows ? NhlGames.lineupPlayers(mineRows) : NhlGames.myPlayers(d, iso),
      theirs: oppRows ? NhlGames.lineupPlayers(oppRows) : NhlGames.oppPlayers(opp),
      mineDay: (d.dayStats || {})[iso], theirsDay: (d.oppDay || {})[iso],
    };
  }

  gameHtml(g, ctx) {
    const me = NhlGames.inGame(g, ctx.mine), op = NhlGames.inGame(g, ctx.theirs);
    const on = this.open.has(g.id);
    const lead = g.state ? (g.home.goals > g.away.goals ? 'home' : g.away.goals > g.home.goals ? 'away' : '') : '';
    const team = (side, t) => `<span class="ng-team${lead === side ? ' lead' : ''}">` +
      `<img src="https://a.espncdn.com/i/teamlogos/nhl/500/${t.abbr.toLowerCase()}.png" alt="" loading="lazy" width="22" height="22">` +
      `<b>${Html.text(t.abbr)}</b>${g.state ? `<i>${t.goals}</i>` : ''}</span>`;
    const who = (n, cls, title) => n ? `<span class="ng-n ${cls}" title="${title}">${n}</span>` : '';
    const head = `<button type="button" class="ng-head" data-game="${g.id}" aria-expanded="${on}">` +
      `<span class="ng-st ${['pre', 'live', 'fin'][g.state]}">${this.statusHtml(g, ctx.iso)}</span>` +
      `<span class="ng-teams">${team('away', g.away)}${team('home', g.home)}</span>` +
      `<span class="ng-who">${who(me.length, 'me', 'Ваших игроков в этой игре')}${who(op.length, 'op', 'Игроков соперника в этой игре')}</span>` +
      `<span class="ng-arr" aria-hidden="true">${on ? '▴' : '▾'}</span></button>`;
    if (!on) return `<div class="card ng">${head}</div>`;
    const body = `<div class="ng-body">` +
      this.sideHtml('Ваши игроки', me, g, ctx.mineDay) +
      this.sideHtml(Html.text(ctx.oppName), op, g, ctx.theirsDay) +
      `<a class="ng-link" href="https://www.espn.com/nhl/game?gameId=${g.id}" target="_blank" rel="noopener">Страница матча на ESPN →</a></div>`;
    return `<div class="card ng open">${head}${body}</div>`;
  }

  /** Start time in the user's time zone before the game, the period and clock during it, «Финал» after. */
  statusHtml(g, iso) {
    if (g.state === 1) return `<b>LIVE</b> ${Html.text(g.clock || 'идёт')}`;
    if (g.state === 2) return 'Финал' + (g.suffix ? ' ' + g.suffix : '');
    if (!g.start) return 'время уточняется';
    const d = new Date(g.start);
    const time = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    // in Europe an evening game of the ET day starts the next calendar day: the date says so
    const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return local === iso ? time : `${time}<small>${d.getDate()} ${MONTHS[d.getMonth()]}</small>`;
  }

  /** One team's players in the game: skaters and goalies, each a table with its own columns. */
  sideHtml(title, players, g, dayRows) {
    const a = this.app;
    if (!players.length) return `<div class="ng-side"><h3>${title}</h3><p class="dim">Нет игроков в этой игре.</p></div>`;
    const table = goalie => {
      const list = players.filter(p => (PlayerRules.group(p) === 'G') === goalie);
      if (!list.length) return '';
      const labels = goalie ? GOALIE_STAT_LABELS : SKATER_STAT_LABELS.slice(1);
      return `<table class="st ngt"><tr><th class="l">${goalie ? 'Вратари' : 'Полевые'}</th><th></th>` +
        labels.map(l => `<th>${l}</th>`).join('') + '</tr>' +
        list.map((p, n) => {
          const { cells, tag, slot } = NhlGames.statsFor(p, g, dayRows, a.data.stats);
          const bench = slot === BENCH_SLOT_ID || (slot == null && p.bench);
          const ir = slot === IR_SLOT_ID || (slot == null && p.ir);
          const marks = (bench ? ' <span class="bn" title="На скамейке: в счёт не идёт">Б</span>' : '') +
            (ir ? ' <span class="bn" title="В IR: в счёт не идёт">IR</span>' : '') +
            (p.inj ? ` <span class="irt">${Html.text(p.inj)}</span>` : '');
          return `<tr class="${n % 2 ? '' : 'z'}${bench || ir ? ' dm' : ''}"><td class="l">${PlayerCard.link(a.data, p.name)} ` +
            `<span class="pos">${a.data.schedule.abbr(p.team)} ${POSITIONS[p.pos] || ''}</span>${marks}</td>` +
            `<td class="tg${tag === 'матч' ? ' m' : ''}">${tag}</td>` +
            (cells ? labels.map((l, i) => `<td>${PlayerStatsView.format(l, cells[i])}</td>`).join('')
              : `<td colspan="${labels.length}" class="dim"></td>`) + '</tr>';
        }).join('') + '</table>';
    };
    return `<div class="ng-side"><h3>${title}</h3><div class="scroll">${table(false)}${table(true)}</div></div>`;
  }
}
