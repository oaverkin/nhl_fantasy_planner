// Frontend domain logic tests (no browser). Run: node tests/test_domain.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..', 'frontend', 'js');
const order = [
  'config/constants.js', 'config/matchups.js', 'utils/DateUtil.js', 'utils/Html.js', 'utils/SnapshotParser.js', 'data/snapshot.js',
  'domain/LeagueCalendar.js', 'domain/Week.js', 'domain/Schedule.js', 'domain/LeagueData.js', 'domain/AcquisitionLimit.js',
  'domain/PlayerRules.js', 'domain/SlotCalculator.js', 'domain/WeekPlan.js', 'domain/PlanSummary.js', 'domain/PlanSteps.js', 'domain/EspnSwaps.js', 'domain/DayTotals.js', 'domain/EspnLineup.js', 'domain/LineupMoves.js', 'domain/PlanLineup.js', 'domain/EspnUpdate.js', 'domain/MatchupCompare.js', 'domain/MatchupScore.js', 'domain/Favorites.js', 'domain/NhlGames.js', 'domain/NhlCalendar.js', 'domain/NhlOutlook.js', 'domain/Transactions.js', 'ui/PlayerStatsView.js', 'ui/PlayerCard.js', 'ui/FreeAgentList.js', 'ui/SectionNav.js', 'ui/WeekBoard.js', 'ui/DayPanel.js', 'ui/SlotMenu.js', 'ui/RosterTable.js', 'ui/EspnDialog.js', 'ui/EspnUpdateDialog.js', 'ui/EspnSwapsDialog.js', 'ui/StepsStrip.js', 'ui/LineupBar.js', 'ui/MatchupPanel.js', 'ui/ScoreCard.js', 'ui/TodayCard.js', 'ui/SummaryTiles.js', 'owner/OwnerLog.js', 'owner/SeasonResults.js', 'owner/SiteErrors.js', 'owner/OwnerTasks.js', 'owner/OwnerSummary.js', 'owner/SiteUsers.js', 'services/PlanMerger.js', 'services/LocalStore.js', 'services/Repositories.js', 'services/PlanSync.js',
];
const src = order.map(f => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
const api = new Function(src + '\nreturn {OwnerTasks,OwnerSummary,OwnerLog,SeasonResults,SiteErrors,SiteUsers,IR_SLOT_ID,DateUtil,LeagueCalendar,Week,Schedule,LeagueData,AcquisitionLimit,SlotCalculator,WeekPlan,PlanSummary,PlanSteps,EspnSwaps,EspnSwapsDialog,StepsStrip,PlanMerger,PlayerRules,DayTotals,EspnLineup,LineupMoves,PlanLineup,EspnUpdate,EspnUpdateDialog,SlotMenu,LineupBar,MatchupCompare,MatchupScore,NhlGames,NhlCalendar,NhlOutlook,Favorites,FAVORITES_MAX,PlanRepository,PlayerStatsView,PlayerCard,FreeAgentList, SectionNav, WeekBoard,WeekBoard,LineupRepository,MATCHUPS,PlanSync,Transactions,SummaryTiles};')();
const { OwnerTasks, OwnerSummary, OwnerLog, SeasonResults, SiteErrors, SiteUsers, IR_SLOT_ID: IR, DateUtil, LeagueCalendar, Week, Schedule, LeagueData, AcquisitionLimit, SlotCalculator, WeekPlan, PlanSummary, PlanSteps, EspnSwaps, EspnSwapsDialog, StepsStrip, PlanMerger, PlayerRules, DayTotals, EspnLineup, LineupMoves, PlanLineup, EspnUpdate, EspnUpdateDialog, SlotMenu, LineupBar, MatchupCompare, MatchupScore, NhlGames, NhlCalendar, NhlOutlook, Favorites, FAVORITES_MAX, PlanRepository, PlayerStatsView, PlayerCard, FreeAgentList, SectionNav, WeekBoard, LineupRepository, MATCHUPS, PlanSync, Transactions, SummaryTiles } = api;

let passed = 0;
const waiting = [];   // async tests: counted when they are over; a failed one ends the run with an error
const test = (name, fn) => {
  const done = () => { passed++; console.log('ok  ' + name); }, r = fn();
  if (r) waiting.push(r.then(done)); else done();
};

const cal = new LeagueCalendar(MATCHUPS);
const mkData = teams => { const d = new LeagueData(); d.schedule = new Schedule(teams); return d; };

test('length of matchups: 7, 14 and 6 days', () => {
  assert.strictEqual(cal.lengthOf('2026-11-30'), 7);
  assert.strictEqual(cal.lengthOf('2027-02-01'), 14);
  assert.strictEqual(cal.lengthOf('2026-09-29'), 6);
});

test('the acquisition limit is counted by game days: December 21–27 = 4 days = 3 (as on ESPN)', () => {
  const dates = ['2026-12-21', '2026-12-22', '2026-12-26', '2026-12-27'];
  const data = mkData({ 1: ['AAA', dates] });
  data.dataEnd = '2027-01-28';
  const lim = new AcquisitionLimit(cal, data);
  assert.strictEqual(lim.gameDays('2026-12-21'), 4);
  assert.strictEqual(lim.limit('2026-12-21'), 3);   // 4 × 5/7 = 2.86, ESPN rounds to the nearest
});

test('limit: 6 game days = 4, the league rule from ESPN and a limit for the whole matchup', () => {
  const all = []; for (let i = 0; i < 60; i++) all.push(DateUtil.addDays('2026-11-16', i));
  const six = all.filter(d => d !== '2026-11-18');   // November 16–22 minus one day
  const data = mkData({ 1: ['AAA', six] });
  data.dataEnd = '2027-01-28';
  data.histStart = '2026-11-16';
  const lim = new AcquisitionLimit(cal, data);
  assert.strictEqual(lim.gameDays('2026-11-16'), 6);
  assert.strictEqual(lim.limit('2026-11-16'), 4);   // 4,29
  data.acq = { cur: 9, used: {}, rate: 1, pp: 1 };
  assert.strictEqual(lim.limit('2026-11-16'), 6);   // one per game day
  data.acq = { cur: 9, used: {}, rate: 3, pp: 0 };
  assert.strictEqual(lim.limit('2026-11-16'), 3);   // three per matchup
  assert.deepStrictEqual(lim.limitsOf(['2026-11-16', '2026-11-17']), { '2026-11-16': 3 });
});

test('the limit rule comes from the server in acq', () => {
  const d = new LeagueData();
  d.apply({ roster: [], sk: [], g: [], start: '2026-12-21', teams: {}, acq: { cur: 13, used: { 13: 2 }, rate: 0.7142857142857143, pp: 1 } });
  assert.deepStrictEqual(new AcquisitionLimit(cal, d).rule(), { rate: 0.7142857142857143, pp: true });
  d.apply({ roster: [], sk: [], g: [], start: '2026-12-21', teams: {}, acq: { cur: 13, used: {} } });
  assert.deepStrictEqual(new AcquisitionLimit(cal, d).rule(), { rate: 5 / 7, pp: true });   // an old server answer
});

test('limit of a full week = 5, of two weeks = 10', () => {
  const all = []; for (let i = 0; i < 60; i++) all.push(DateUtil.addDays('2026-11-30', i));
  const data = mkData({ 1: ['AAA', all] });
  const lim = new AcquisitionLimit(cal, data);
  assert.strictEqual(lim.limit('2026-11-30'), 5);
  assert.strictEqual(lim.limit('2027-02-01'), 10);
});

const week = new Week('2026-11-30', cal);
const dates = ['2026-12-01', '2026-12-03', '2026-12-04'];
const data = mkData({ 1: ['AAA', dates] });
const calc = new SlotCalculator(week, data);
const P = (name, pos, extra = {}) => ({ name, pos, team: 1, ir: false, added: false, dropped: false, ...extra });

test('slots: 10 forwards for 9 F slots + UTIL, a player over the limit sits on the bench', () => {
  const players = Array.from({ length: 12 }, (_, i) => P('F' + i, 2));
  const d = calc.day(players, 1); // December 1
  assert.deepStrictEqual([d.fF, d.util, d.benchSk], [9, 2, 1]);
});

test('the bench is in the notes only for today and later: past days cannot be fixed', () => {
  const goalies = ['G1', 'G2', 'G3'].map(n => P(n, 5));                       // three goalies, two G slots
  const plan = { players: goalies, plannedAdds: 0, active: goalies, irPlayers: [] };
  const limits = { used: () => 0, limit: () => 5 };
  const past = new PlanSummary(plan, calc, limits, '2026-12-05');            // the whole week has been played
  assert.strictEqual(past.bench, 3);
  assert.strictEqual(past.benchAhead, 0);
  assert.deepStrictEqual(past.benchDays.map(x => [x.iso, x.g, x.past]), [['2026-12-01', 1, true], ['2026-12-03', 1, true], ['2026-12-04', 1, true]]);
  assert.deepStrictEqual(past.warnings(), []);
  const mid = new PlanSummary(plan, calc, limits, '2026-12-03');
  assert.strictEqual(mid.benchAhead, 2);
  assert.deepStrictEqual(mid.warnings(), ['Чт 3 декабря: играют 3 вратаря при 2 слотах G, 1 сядет на скамейку.',
    'Пт 4 декабря: играют 3 вратаря при 2 слотах G, 1 сядет на скамейку.']);
});

test('a player who comes on Thursday does not count before that day', () => {
  const p = P('X', 2, { added: true, from: '2026-12-03' });
  assert.strictEqual(calc.weekTotal([p]), 2);
});

test('a drop from Tuesday keeps the games before that day', () => {
  const p = P('X', 2, { dropped: true, dropFrom: '2026-12-03' });
  assert.strictEqual(calc.weekTotal([p]), 1);
});

test('IR from a day: games before it count, games after it do not', () => {
  const p = P('X', 4, { ir: true, ir0: false, irAt: '2026-12-03' });
  assert.strictEqual(PlayerRules.isIR(p, '2026-12-01'), false);
  assert.strictEqual(PlayerRules.isIR(p, '2026-12-04'), true);
  assert.strictEqual(calc.weekTotal([p]), 1);
});

test('WeekPlan: a waiver add counts from tomorrow', () => {
  const plan = new WeekPlan([]);
  plan.add({ name: 'W', pos: 2, team: 1, wv: true }, week, '2026-12-01');
  assert.strictEqual(plan.players[0].from, '2026-12-02');
  assert.strictEqual(plan.plannedAdds, 1);
});

test('WeekPlan: IR is switched on and off again without a trace', () => {
  const plan = new WeekPlan([P('X', 4)]);
  plan.toggleIR(0, week, '2026-12-02');
  assert.strictEqual(plan.players[0].irAt, '2026-12-02');
  plan.toggleIR(0, week, '2026-12-02');
  assert.strictEqual(plan.players[0].irAt, undefined);
  assert.strictEqual(plan.players[0].ir, false);
});

test('PlanMerger: a planned player was taken and the roster has changed', () => {
  const d = new LeagueData();
  d.roster = [{ name: 'A', pos: 2, team: 1, ir: false, acq: '' }];
  d.skaters = [];
  const prev = new WeekPlan([P('Z', 2, { added: true, from: '2026-12-02' })]);
  const { plans, report } = PlanMerger.merge({ '2026-11-30': prev }, [{ name: 'B', pos: 2, team: 1, ir: false }], d, cal);
  assert.ok([...report].some(m => m.startsWith('Z: нет среди свободных агентов')));
  assert.ok([...report].some(m => m.startsWith('B: больше не в вашем составе')));
  assert.ok([...report].some(m => m.startsWith('A: появился')));
  assert.strictEqual(plans['2026-11-30'].players.length, 1);
});

test('PlanMerger: a taken player is reported with his team, a free one outside the lists stays in the plan', () => {
  const d = new LeagueData();
  d.apply({ roster: [], sk: [], g: [], teams: {}, start: '2026-11-30',
            pa: [['Y', 2, 1, 0.5, '', 0, 22]], pt: { 11: 'Wolves' } });
  const prev = new WeekPlan([P('Z', 2, { added: true, id: 11, from: '2026-12-02' }),
                             P('Y', 2, { added: true, id: 22, from: '2026-12-03' })]);
  const { plans, report } = PlanMerger.merge({ '2026-11-30': prev }, [], d, cal);
  assert.ok([...report].includes('Z: забрала команда «Wolves», убран из плана'));
  const names = plans['2026-11-30'].players.map(p => p.name);
  assert.deepStrictEqual(names, ['Y']);
  assert.strictEqual(plans['2026-11-30'].players[0].id, 22);
  assert.strictEqual(plans['2026-11-30'].players[0].from, '2026-12-03');
});

test('search: a player of another team is added to the plan without using the limit and survives a refresh', () => {
  const d = new LeagueData();
  d.apply({ roster: [], sk: [], g: [], teams: {}, start: '2026-11-30' });
  d.addSearch('mcd', { p: [['Connor McDavid', 1, 1, 99.9, '', 0, 77, 'Wolves'], ['Free Mcd', 2, 1, 0.1, '', 0, 78, '']],
                       st: { 'Connor McDavid': [1, 2] } });
  assert.strictEqual(d.searchResults('mcd').length, 2);
  assert.deepStrictEqual(d.searchResults('mcdav').map(p => p.name), ['Connor McDavid']);   // no answer yet: filtered from 'mcd'
  assert.strictEqual(d.findPlayer('Free Mcd').ot, undefined);
  const plan = new WeekPlan([]);
  plan.add(d.findPlayer('Connor McDavid'), week, '2026-12-01');
  assert.strictEqual(plan.players[0].ot, 'Wolves');
  assert.strictEqual(plan.plannedAdds, 0);
  // after a data refresh: still on another team, stays in the plan with the new team name
  d.apply({ roster: [], sk: [], g: [], teams: {}, start: '2026-11-30', pt: { 77: 'Wolves 2' } });
  assert.deepStrictEqual(d.stats['Connor McDavid'], [1, 2]);
  const { plans, report } = PlanMerger.merge({ '2026-11-30': plan }, [], d, cal);
  assert.strictEqual(report.size, 0);
  assert.strictEqual(plans['2026-11-30'].players[0].ot, 'Wolves 2');
});

test('WeekPlan is serialized as {players}', () => {
  assert.deepStrictEqual(JSON.parse(JSON.stringify(new WeekPlan([P('X', 1)]))).players[0].name, 'X');
});

test('DayTotals: the day total as on ESPN (without the bench and IR, ATOI is an average)', () => {
  const sk = (g, toi, slot) => [1, g, 0, g, 1, 0, 0, 0, 0, 20, toi, 0, 3, 1, 1, 0, slot];
  const rows = { A: sk(1, 1200, 3), B: sk(0, 600, 4), C: sk(5, 900, 7), D: sk(5, 900, 8) };
  const t = DayTotals.compute(rows, false);
  assert.strictEqual(t.count, 2);
  assert.strictEqual(t.values[0], 1);       // G
  assert.strictEqual(t.values[9], 900);     // ATOI
  const g = DayTotals.compute({ X: [1, 1, 2, 26, 0, 3600, 0, 0, 5], Y: [0, 0, 0, 0, 0, 0, 0, 0, 7] }, true);
  assert.strictEqual(g.count, 1);
  assert.strictEqual(g.values[2], 2);
  assert.ok(Math.abs(g.values[7] - 26 / 28) < 1e-9);
  assert.strictEqual(DayTotals.compute({}, true), null);
});

test('ATOI: fractions of a second are cut off, as on ESPN', () => {
  // a real day: 8 players, 10399 s in total, average 1299.875 -> ESPN shows 21:39
  const tois = [1189, 1572, 1565, 1096, 1353, 1424, 945, 1255];
  const rows = Object.fromEntries(tois.map((t, i) => [i, [1, 0, 0, 0, 0, 0, 0, 0, 0, 20, t, 0, 0, 0, 0, 0, 3]]));
  assert.strictEqual(PlayerStatsView.format('ATOI', DayTotals.compute(rows, false).values[9]), '21:39');
  assert.strictEqual(PlayerStatsView.format('ATOI', 59.99), '0:59');
});

test('dropped players are added to the plan as locked', () => {
  const plan = WeekPlan.fresh([{ name: 'A', pos: 2, team: 1, ir: false }], '2026-11-30', [{ name: 'Gone', pos: 2, team: 1, date: '2026-12-01' }]);
  assert.ok(plan.withDrops([]).players.length >= 1);
});

test('WeekPlan.carryFrom: a drop last week removes the player, undoing the drop brings him back', () => {
  const roster = [{ name: 'A', pos: 2, team: 1, ir: false }, { name: 'Tyson', pos: 2, team: 1, ir: false }];
  const w1 = WeekPlan.fresh(roster, '2026-11-30');
  w1.drop(1, new Week('2026-11-30', cal), '2026-12-02');
  const w2 = WeekPlan.fresh(roster, '2026-12-07').carryFrom([w1], roster, '2026-12-07');
  assert.deepStrictEqual(w2.players.map(p => p.name), ['A']);
  w1.undrop(1);
  w2.carryFrom([w1], roster, '2026-12-07');
  assert.deepStrictEqual(w2.players.map(p => p.name).sort(), ['A', 'Tyson']);
});

test('WeekPlan.carryFrom: an IR move of an earlier week holds on the later ones', () => {
  const W1 = '2026-11-30', W2 = '2026-12-07', W3 = '2026-12-14', roster = [P('Back', 4, { ir: true }), P('Hurt', 4)];
  const plans = [W1, W2, W3].map(w => WeekPlan.fresh(roster, w)), week = { defaultDay: () => W1 };
  const carry = () => { plans[1].carryFrom([plans[0]], roster, W2); plans[2].carryFrom(plans.slice(0, 2), roster, W3); };
  const row = (k, name) => plans[k].players.find(p => p.name === name);
  const steps = () => PlanSteps.days([W1, W2, W3].map((start, k) => ({ start, plan: plans[k] })), roster, W1).flatMap(d => d.steps.map(s => s.kind + ' ' + s.player.name));
  plans[0].toggleIR(0, week, W1);
  plans[0].toggleIR(1, week, W1);
  plans[1].toggleIR(0, week, W1);   // the same move planned by hand on the next week too
  carry();
  [1, 2].forEach(k => {
    assert.deepStrictEqual([row(k, 'Back').ir, row(k, 'Back').irAt, row(k, 'Back').irCarried], [false, undefined, true]);
    assert.deepStrictEqual([row(k, 'Hurt').ir, row(k, 'Hurt').irCarried], [true, true]);
  });
  assert.deepStrictEqual(steps(), ['ir Hurt', 'unir Back']);
  // moved again on a later week: a step of its own, and it holds from there on
  plans[1].toggleIR(0, { defaultDay: () => W2 }, W1);
  carry();
  assert.deepStrictEqual([row(1, 'Back').irAt, row(2, 'Back').ir, row(2, 'Back').irCarried], [W2, true, undefined]);
  assert.deepStrictEqual(steps(), ['ir Hurt', 'unir Back', 'ir Back']);
  // a refresh keeps all of it
  const d = mkData({ 1: ['BOS', []] });
  d.roster = roster;
  const merged = PlanMerger.merge({ [W1]: plans[0], [W2]: plans[1], [W3]: plans[2] }, roster, d, cal, W1).plans;
  [W1, W2, W3].forEach((w, k) => { plans[k] = merged[w]; });
  carry();
  assert.deepStrictEqual(steps(), ['ir Hurt', 'unir Back', 'ir Back']);
  assert.deepStrictEqual([row(1, 'Hurt').ir, row(2, 'Hurt').ir, row(2, 'Back').ir], [true, true, true]);
  // cancelled on the first week: everything is as on ESPN again
  plans[0].cancelIR(0); plans[0].cancelIR(1);
  carry();
  [1, 2].forEach(k => assert.deepStrictEqual([row(k, 'Back').ir, row(k, 'Back').irAt, row(k, 'Hurt').ir, row(k, 'Hurt').irCarried], [true, undefined, false, undefined]));
  assert.deepStrictEqual(steps(), []);
});

test('WeekPlan.carryFrom: a player added earlier is on the roster all week and does not use the limit', () => {
  const roster = [{ name: 'A', pos: 2, team: 1, ir: false }];
  const w1 = WeekPlan.fresh(roster, '2026-11-30');
  w1.add({ name: 'New', id: 5, pos: 4, team: 1 }, new Week('2026-11-30', cal), '2026-12-02');
  const w2 = WeekPlan.fresh(roster, '2026-12-07').carryFrom([w1], roster, '2026-12-07');
  const n = w2.players.find(p => p.name === 'New');
  assert.ok(n && n.carried && !n.added && !n.from);
  assert.strictEqual(w2.plannedAdds, 0);
  // dropped on the second week -> gone on the third; the add cancelled on the first -> gone from the second too
  w2.drop(w2.players.indexOf(n), new Week('2026-12-07', cal), '2026-12-02');
  const w3 = WeekPlan.fresh(roster, '2026-12-14').carryFrom([w1, w2], roster, '2026-12-14');
  assert.ok(!w3.players.some(p => p.name === 'New'));
  w1.remove(w1.players.findIndex(p => p.name === 'New'));
  w2.carryFrom([w1], roster, '2026-12-07');
  assert.ok(!w2.players.some(p => p.name === 'New'));
});

// Opponent in matchup 10 (November 30 – December 6): team 7. Today is December 2.
// NHL team 1 plays on December 1, 2 and 4, team 2 only on December 1.
const vsData = () => {
  const d = new LeagueData();
  d.apply({ roster: [], sk: [], g: [], start: '2026-11-30', tid: 8,
            teams: { 1: ['AAA', ['2026-12-01', '2026-12-02', '2026-12-04']], 2: ['BBB', ['2026-12-01']] },
            op: { m: { 10: 7 }, t: { 7: { n: 'Eagles', r: [
              ...Array.from({ length: 12 }, (_, i) => ['F' + i + ' X', 2, 1, 3, '']),
              ['Hurt Guy', 3, 1, 7, 'OUT'], ['Doubt Guy', 4, 1, 4, 'DTD'], ['On IR', 4, 1, 8, 'IR'],
              ['G1 A', 5, 1, 5, ''], ['G2 B', 5, 1, 5, ''], ['G3 C', 5, 1, 7, '']] } },
                  p: { '2026-12-01': {
                    8: [['Me F', 2, 1, 3, 1], ['Me Bench', 2, 2, 7, 0], ['Me IR', 2, 1, 8, 0], ['Me G', 5, 1, 5, 0]],
                    7: [['Op F', 2, 1, 3, 1], ['Op G', 5, 2, 5, 1]] } } } });
  return d;
};

test('MatchupCompare: the opponent by the matchup of the week', () => {
  const vs = new MatchupCompare(vsData(), cal, '2026-12-02');
  assert.strictEqual(vs.opponentOf('2026-11-30').name, 'Eagles');
  assert.strictEqual(vs.opponentOf('2026-12-07'), null);
  assert.strictEqual(vs.days(new Week('2026-12-07', cal), new WeekPlan([])), null);
});

test('MatchupCompare: a past day by the box score: a game on the bench counts, IR does not, a goalie without a start did not play', () => {
  const vs = new MatchupCompare(vsData(), cal, '2026-12-02');
  const d = vs.days(week, new WeekPlan([]))[1];   // December 1
  assert.ok(d.past);
  assert.deepStrictEqual([d.me.sk, d.me.g, d.me.benchSk], [1, 0, 1]);
  assert.deepStrictEqual(d.me.names, [{ name: 'Me Bench', why: 'bench' }]);
  assert.deepStrictEqual([d.op.sk, d.op.g], [1, 1]);
});

test('MatchupCompare: today the opponent has his own lineup, an injured player is on the bench', () => {
  const vs = new MatchupCompare(vsData(), cal, '2026-12-02');
  const d = vs.days(week, new WeekPlan([]))[2];   // December 2
  assert.ok(d.today);
  // 12 F and a D (DTD) are in slots and count; on the bench an injured player and the third goalie
  assert.deepStrictEqual([d.op.sk, d.op.g, d.op.benchSk, d.op.benchG], [13, 2, 1, 1]);
  assert.deepStrictEqual(d.op.names.map(n => n.why), ['inj', 'bench']);
});

test('MatchupCompare: a future day of the opponent is the best lineup, the extra ones on the bench, DTD plays', () => {
  const vs = new MatchupCompare(vsData(), cal, '2026-12-02');
  const plan = new WeekPlan([P('Mine', 2)]);
  const d = vs.days(week, plan)[4];   // December 4
  // 12 F: 9 in F, 2 in UTIL, 1 does not fit; D (DTD) in a D slot; OUT on the bench; IR does not count
  assert.deepStrictEqual([d.op.sk, d.op.benchSk, d.op.g, d.op.benchG], [12, 2, 2, 1]);
  assert.deepStrictEqual(d.op.names.map(n => n.why), ['inj', 'over', 'g3']);
  assert.strictEqual(d.me.sk, 1);     // my day follows the plan
  const t = MatchupCompare.totals(vs.days(week, plan));
  assert.strictEqual(t.op.bench, 2 + 3);   // Dec 2: injury and goalie; Dec 4: injury, did not fit, goalie
});

test('matchup title: number and dates, the month is capitalized', () => {
  assert.strictEqual(cal.title('2026-12-28'), 'Тур 14 (28 Декабря – 3 Января)');
  assert.strictEqual(cal.title('2027-01-04'), 'Тур 15 (4–10 Января)');
  assert.strictEqual(new Week('2027-02-01', cal).title, 'Тур 19 (1–14 Февраля)');
});

test('tabs: the past week comes before the current one, finished matchups are marked', () => {
  assert.deepStrictEqual(cal.weeksFrom('2026-12-07', 3, '2027-01-28', 1), ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21']);
  assert.deepStrictEqual(cal.weeksFrom('2026-12-07', 3, '2027-01-28'), ['2026-12-07', '2026-12-14', '2026-12-21']);
  assert.deepStrictEqual(cal.weeksFrom('2026-09-30', 3, '2027-01-28', 1), ['2026-09-29', '2026-10-05', '2026-10-12']);   // the season's first matchup
  assert.ok(cal.isPast('2026-11-30', '2026-12-07'));
  assert.ok(!cal.isPast('2026-12-07', '2026-12-07'));
  assert.ok(cal.isPast('2026-12-08', '2026-12-07'));   // no such week in the calendar
});

test('tabs: the running matchup is always there, even without a schedule; others without a schedule are not offered', () => {
  const end = '2027-01-28';   // the end of the built-in snapshot
  assert.deepStrictEqual(cal.weeksFrom('2027-01-24', 3, end, 1), ['2027-01-11', '2027-01-18']);
  assert.deepStrictEqual(cal.weeksFrom('2027-01-29', 3, end, 1), ['2027-01-18', '2027-01-25']);   // covered only in part
  ['2027-02-01', '2027-02-03', '2027-02-08', '2027-02-14'].forEach(d =>                           // the 14-day matchup
    assert.deepStrictEqual(cal.weeksFrom(d, 3, end, 1), ['2027-02-01'], d));
  assert.deepStrictEqual(cal.weeksFrom('2027-02-15', 3, end, 1), ['2027-02-15']);
  for (let d = MATCHUPS[0][1]; d <= MATCHUPS[MATCHUPS.length - 1][2]; d = DateUtil.addDays(d, 1)) {
    assert.ok(cal.weekContaining(d, cal.weeksFrom(d, 3, end, 1)), d);
  }
  assert.strictEqual(cal.weeksFrom('2027-06-01', 3, end, 1).length, 1);   // after the season the page opens too
});

test('history is asked for from the past matchup, even if it has no tab yet', () => {
  assert.strictEqual(cal.historyStart('2026-12-07', 3, 1), '2026-11-30');
  assert.strictEqual(cal.historyStart('2027-02-03', 3, 1), '2027-01-25');
  assert.strictEqual(cal.historyStart('2027-02-16', 3, 1), '2027-02-01');
  assert.strictEqual(cal.historyStart('2026-09-30', 3, 1), '2026-09-29');   // the season's first matchup
});

test('a past week by the box scores: came, left, IR', () => {
  const w = new Week('2026-11-30', cal), lu = {};
  w.days.forEach(({ iso }, i) => {
    lu[iso] = [['Stay', 2, 1, 3, 1], ['Hurt', 4, 1, i < 3 ? 4 : IR, 0]];
    if (i >= 2) lu[iso].push(['New', 1, 1, 7, 0]);        // arrived on Wednesday
    if (i < 4) lu[iso].push(['Gone', 5, 1, 5, 1]);       // last day on Thursday
  });
  const byName = Object.fromEntries(WeekPlan.fromLineups(w, lu).players.map(p => [p.name, p]));
  assert.ok(Object.values(byName).every(p => p.locked && !p.added));
  assert.deepStrictEqual([byName.Stay.from, byName.Stay.dropped, byName.Stay.ir], [undefined, false, false]);
  assert.strictEqual(byName.New.from, '2026-12-02');
  assert.deepStrictEqual([byName.Gone.dropped, byName.Gone.dropFrom], [true, '2026-12-04']);
  assert.deepStrictEqual([byName.Hurt.ir0, byName.Hurt.ir, byName.Hurt.irAt], [false, true, '2026-12-03']);
  assert.ok(!PlayerRules.isIR(byName.Hurt, '2026-12-02') && PlayerRules.isIR(byName.Hurt, '2026-12-03'));
  assert.strictEqual(WeekPlan.fromLineups(w, {}), null);
  const copy = new WeekPlan([{ name: 'X', added: true, edit: 'from' }]).locked();
  assert.deepStrictEqual(copy.players[0], { name: 'X', added: true, locked: true });
});

test('merge: the plan of a finished week is not touched', () => {
  const d = mkData({ 1: ['AAA', dates] });
  d.roster = [{ name: 'B', pos: 2, team: 1, ir: false }];
  const old = new WeekPlan([{ name: 'Gone FA', pos: 2, team: 1, added: true, dropped: false }]);
  const { plans, report } = PlanMerger.merge({ '2026-11-30': old }, d.roster, d, cal, '2026-12-07');
  assert.strictEqual(plans['2026-11-30'], old);
  assert.strictEqual(report.size, 0);
});

test('history from the past week: the schedule is there from hs, the limit of the past week follows its games', () => {
  const d = new LeagueData();
  d.apply({ roster: [], sk: [], g: [], start: '2026-12-07', hs: '2026-11-30', teams: { 1: ['AAA', ['2026-12-01', '2026-12-08']] } });
  assert.ok(d.hasSchedule('2026-11-30') && !d.hasSchedule('2026-11-29'));
  assert.ok(d.isOffDay('2026-11-30') && !d.isOffDay('2026-12-01'));
  assert.strictEqual(new AcquisitionLimit(cal, d).gameDays('2026-11-30'), 1);
  d.apply({ roster: [], sk: [], g: [], start: '2026-12-07', teams: {} });   // an old server answer without hs
  assert.strictEqual(d.histStart, '2026-12-07');
  assert.strictEqual(new AcquisitionLimit(cal, d).gameDays('2026-11-30'), 7);   // no data: count as game days
});

const scoreData = () => {
  const d = new LeagueData();
  d.apply({ roster: [], sk: [], g: [], start: '2026-12-07', teams: {}, tn: 'Black Sea Rangers', tid: 8,
    sc: { m: { 11: { t: [8, 1], w: [[5, 9, 6], [9, 5, 6]],
      v: [[7, 11, 18, -9, 11, 9, 0, 1, 483, 1178.38095238, 0, 46, 11, 12, 5, 2, 37, 1, 0.5, 0.97368421],
        [7, 12, 19, -13, 12, 9, 0, 1, 593, 1179.88, 0, 54, 25, 19, 3, 2, 39, 0, 2.50173732, 0.88636364]],
      r: [0, -1, -1, 1, -1, 0, 0, 0, -1, -1, 0, -1, -1, -1, 1, 0, -1, 1, 1, 1] } },
    rec: { 1: ['Gilead Billy-Bumblers', 7, 2, 1, 1], 8: ['Black Sea Rangers', 7, 3, 0, 2] } } });
  return d;
};

test('MatchupScore: the score of the matchup, as on ESPN', () => {
  const s = MatchupScore.of(scoreData(), cal, '2026-12-07');
  assert.deepStrictEqual([s.me.name, MatchupScore.wltText(s.me.wlt), MatchupScore.recordText(s.me)], ['Black Sea Rangers', '5-9-6', '7-3-0, 2nd']);
  assert.deepStrictEqual([s.op.name, MatchupScore.wltText(s.op.wlt), MatchupScore.recordText(s.op)], ['Gilead Billy-Bumblers', '9-5-6', '7-2-1, 1st']);
  assert.ok(MatchupScore.won(s, 'me', 3) && !MatchupScore.won(s, 'op', 3));   // +/-: -9 beats -13
  assert.ok(MatchupScore.won(s, 'op', 1) && !MatchupScore.won(s, 'me', 0) && !MatchupScore.won(s, 'op', 0));  // a tie is not highlighted
  assert.strictEqual(MatchupScore.of(scoreData(), cal, '2026-12-14'), null);
  assert.strictEqual(MatchupScore.of(new LeagueData(), cal, '2026-12-07'), null);
});

test('MatchupScore: category values in the format of ESPN', () => {
  assert.strictEqual(MatchupScore.format('ATOI', 1178.38095238), '19:38');   // fractions are dropped
  assert.strictEqual(MatchupScore.format('ATOI', 1179.88), '19:39');
  assert.strictEqual(MatchupScore.format('GAA', 2.50173732), '2.502');
  assert.strictEqual(MatchupScore.format('GAA', 0.5), '0.500');
  assert.strictEqual(MatchupScore.format('GAA', 'Infinity'), '0.000');   // goalies without minutes yet
  assert.strictEqual(MatchupScore.format('SV%', 0.88636364), '.8864');
  assert.strictEqual(MatchupScore.format('+/-', -13), '-13');
  assert.strictEqual(MatchupScore.format('SHFT', 593), '593');
  assert.deepStrictEqual([1, 2, 3, 4, 11, 12, 13, 21, 22].map(MatchupScore.ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);
});

test('MatchupScore: a future week: the matchup has not started, the score is 0-0-0 and the categories are zeros', () => {
  const d = scoreData();
  d.opp = { m: { 12: 3 }, t: { 3: { n: 'Kuznya Brozzers', r: [] } }, p: {} };
  d.score.rec[3] = ['Kuznya Brozzers', 3, 7, 0, 9];
  assert.strictEqual(MatchupScore.pick(d, cal, '2026-12-07', '2026-12-10').score.period, 11);   // current week: its own score
  const f = MatchupScore.pick(d, cal, '2026-12-14', '2026-12-10');
  assert.strictEqual(f.start, '2026-12-14');
  const s = f.score;
  assert.ok(s.upcoming);
  assert.deepStrictEqual([s.me.name, s.op.name, MatchupScore.recordText(s.op)], ['Black Sea Rangers', 'Kuznya Brozzers', '3-7-0, 9th']);
  assert.deepStrictEqual([MatchupScore.wltText(s.me.wlt), MatchupScore.wltText(s.op.wlt)], ['0-0-0', '0-0-0']);
  assert.strictEqual(s.me.vals.length, 20);
  assert.ok(s.me.vals.every(v => v === 0) && s.op.vals.every(v => v === 0));
  assert.ok(s.results.every((_, i) => !MatchupScore.won(s, 'me', i) && !MatchupScore.won(s, 'op', i)));
  assert.deepStrictEqual(['ATOI', 'GAA', 'SV%'].map(l => MatchupScore.format(l, 0)), ['0:00', '0.000', '.0000']);
  assert.strictEqual(MatchupScore.pick(d, cal, '2026-12-21', '2026-12-10'), null);   // opponent unknown
  assert.strictEqual(MatchupScore.pick(new LeagueData(), cal, '2026-12-14', '2026-12-10'), null);
});

test('MatchupScore: the current week before the first game: ESPN has no score yet, the card shows 0-0-0', () => {
  const d = scoreData();
  d.opp = { m: { 12: 3 }, t: { 3: { n: 'Kuznya Brozzers', r: [] } }, p: {} };
  // Monday of matchup 12: ESPN still keeps matchup 11 as current, so there is no score for 12
  const f = MatchupScore.pick(d, cal, '2026-12-14', '2026-12-14');
  assert.ok(f && f.score.upcoming);
  assert.strictEqual(f.score.op.name, 'Kuznya Brozzers');
  assert.ok(MatchupScore.pick(d, cal, '2026-12-14', cal.end('2026-12-14')).score.upcoming);   // last day of the week
  // a finished week without a score shows nothing
  assert.strictEqual(MatchupScore.pick(d, cal, '2026-12-14', DateUtil.addDays(cal.end('2026-12-14'), 1)), null);
});

test('NhlGames: the games of the day, each once, with the time, score and clock', () => {
  const d = mkData({ 1: ['DAL', ['2026-12-21']], 2: ['MTL', ['2026-12-21']], 3: ['EDM', ['2026-12-21']], 4: ['VAN', ['2026-12-21']] });
  d.games = {
    1: { '2026-12-21': ['MTL', 0, 501, 1, 2, 3, '', 2000, '2nd - 4:12'] },
    2: { '2026-12-21': ['DAL', 1, 501, 1, 3, 2, '', 2000, '2nd - 4:12'] },
    3: { '2026-12-21': ['VAN', 1, 502, 0, 0, 0, '', 1000, ''] },
    4: { '2026-12-21': ['EDM', 0, 502, 0, 0, 0, '', 1000, ''], '2026-12-22': ['EDM', 1, 503, 0, 0, 0, '', 9000, ''] },
  };
  const g = NhlGames.ofDay(d, '2026-12-21');
  assert.deepStrictEqual(g.map(x => x.id), [502, 501]);                 // by start time, each game once
  assert.deepStrictEqual([g[1].away.abbr, g[1].away.goals, g[1].home.abbr, g[1].home.goals], ['DAL', 2, 'MTL', 3]);
  assert.deepStrictEqual([g[1].state, g[1].clock, g[0].start], [1, '2nd - 4:12', 1000]);
  // older rows without the start and clock still give games
  d.games = { 1: { '2026-12-21': ['MTL', 0, 501, 2, 2, 3, 'OT'] } };
  assert.deepStrictEqual(NhlGames.ofDay(d, '2026-12-21').map(x => [x.start, x.suffix, x.home.abbr]), [[null, 'OT', 'MTL']]);
});

test('NhlGames: the players of a game and what to show before and after the start', () => {
  const d = mkData({});
  d.roster = [{ name: 'Mine', pos: 1, team: 1, ir: false, acq: '', out: '' },
    { name: 'Gone', pos: 1, team: 1, ir: false, acq: '', out: '2026-12-21' },
    { name: 'Later', pos: 1, team: 1, ir: false, acq: '2026-12-22', out: '' },
    { name: 'Other', pos: 4, team: 9, ir: false, acq: '', out: '' }];
  const game = { id: 1, state: 0, home: { team: 2 }, away: { team: 1 } };
  const mine = NhlGames.inGame(game, NhlGames.myPlayers(d, '2026-12-21'));
  assert.deepStrictEqual(mine.map(p => p.name), ['Mine']);
  const opp = NhlGames.oppPlayers({ roster: [['G1', 5, 2, 5, '', 1], ['F1', 1, 2, 7, 'DTD', 2], ['Hurt', 3, 2, 8, 'OUT', 3]] });
  assert.deepStrictEqual(NhlGames.inGame(game, opp).map(p => [p.name, p.bench, p.ir]), [['F1', true, false], ['Hurt', false, true], ['G1', false, false]]);
  const season = { Mine: [30, 10, 12] };
  assert.deepStrictEqual(NhlGames.statsFor(mine[0], game, {}, season), { cells: [10, 12], tag: 'сезон', slot: null });
  const live = { ...game, state: 1 }, row = [0, 1, 0, 1, 0, 0, 0, 0, 0, 20, 900, 0, 2, 0, 0, 0, 3];
  const s = NhlGames.statsFor(mine[0], live, { Mine: row }, season);
  assert.deepStrictEqual([s.tag, s.cells.length, s.cells[0], s.slot], ['матч', 15, 1, 3]);
  assert.strictEqual(NhlGames.statsFor(mine[0], { ...game, state: 2 }, {}, season).tag, 'не играл');
});

test("NhlGames: the live score completes the data, yesterday's lineups come from the box score, when to ask again", () => {
  const d = new LeagueData();
  d.games = { 1: { '2026-12-20': ['MTL', 0, 400, 2, 1, 2, '', 1, ''], '2026-12-21': ['MTL', 0, 501, 0, 0, 0, '', 2, ''] } };
  d.dayStats = { '2026-12-21': { Old: [1] } };
  d.oppDay = { '2026-12-21': { Theirs: [1] } };
  d.applyLive({ day: '2026-12-21', gm: { 1: { '2026-12-21': ['MTL', 0, 501, 1, 2, 0, '', 2, '1st - 5:00'] }, 2: { '2026-12-21': ['DAL', 1, 501, 1, 0, 2, '', 2, '1st - 5:00'] } },
    ds: { '2026-12-21': { New: [2] } }, od: {} });
  assert.deepStrictEqual([d.games[1]['2026-12-21'][3], d.games[1]['2026-12-21'][8], d.games[2]['2026-12-21'][0]], [1, '1st - 5:00', 'DAL']);
  assert.strictEqual(d.games[1]['2026-12-20'][2], 400);                       // other days stay
  assert.deepStrictEqual(Object.keys(d.dayStats['2026-12-21']), ['New']);
  assert.deepStrictEqual(Object.keys(d.oppDay['2026-12-21']), ['Theirs']);   // an empty part keeps what was there
  d.applyLive(null);
  assert.deepStrictEqual(NhlGames.lineupPlayers([['A', 1, 5, 7, 1, 9], ['B', 4, 5, 8, 0, 10], ['C', 5, 5, 5, 1, 11]])
    .map(p => [p.name, p.team, p.bench, p.ir]), [['A', 5, true, false], ['B', 5, false, true], ['C', 5, false, false]]);
  const g = (state, start) => ({ state, start });
  assert.strictEqual(NhlGames.anyLive([g(2, 1), g(0, 5000)], 4000), false);   // finished, next one not yet
  assert.strictEqual(NhlGames.anyLive([g(2, 1), g(0, 5000)], 6000), true);    // should have started
  assert.strictEqual(NhlGames.anyLive([g(1, 1)], 0), true);
  assert.strictEqual(NhlGames.anyLive([g(0, null)], 9e12), false);            // no start time: not asked
});

test('free agents: "+" is off when the limit is used up on ESPN, not by the planned adds', () => {
  const button = (used, plannedAdds, past = false, ot = '') => {
    const list = new FreeAgentList({ isPastWeek: () => past, week: { start: '2026-12-28' }, plan: { plannedAdds }, limits: { used: () => used, limit: () => 5 } });
    return list.addButtonHtml({ name: 'A', ot }, list.limitReached());
  };
  assert.ok(!button(2, 3).includes('disabled') && !button(4, 9).includes('disabled'));
  assert.ok(button(5, 0).includes('disabled title="Лимит добавлений на эту неделю уже исчерпан на ESPN"'));
  assert.ok(!button(5, 0, false, 'Rivals').includes('disabled'));   // a trade does not use the limit
  assert.ok(button(0, 0, true).includes('Неделя закончилась'));
});

test('Favorites: add, remove and the limit of 50', () => {
  const f = new Favorites();
  assert.strictEqual(f.toggle('A'), 'added');
  assert.ok(f.has('A'));
  assert.strictEqual(f.toggle('A'), 'removed');
  assert.ok(!f.has('A'));
  for (let i = 0; i < FAVORITES_MAX; i++) f.toggle('P' + i);
  assert.strictEqual(FAVORITES_MAX, 50);
  assert.ok(f.full);
  assert.strictEqual(f.toggle('Extra'), 'full');
  assert.ok(!f.has('Extra') && f.size === 50);
  assert.strictEqual(f.toggle('P0'), 'removed');            // removing works with a full list too
  assert.strictEqual(f.toggle('Extra'), 'added');
});

test('Favorites: from the file without junk and duplicates, not over the limit', () => {
  const many = Array.from({ length: 60 }, (_, i) => 'N' + i);
  assert.strictEqual(new Favorites(many).size, 50);
  assert.deepStrictEqual(new Favorites(['A', 'A', '', 5, null, 'B']).names, ['A', 'B']);
  assert.deepStrictEqual(new Favorites({ players: [] }).names, []);
  assert.deepStrictEqual(JSON.parse(JSON.stringify({ _fav: new Favorites(['A']) })), { _fav: ['A'] });
});

test('favorites in the plans file do not turn into a week', () => {
  const plans = PlanRepository.fromRaw({ '2026-12-14': { players: [] }, _fav: ['A'] });
  assert.deepStrictEqual(Object.keys(plans), ['2026-12-14']);
});

test('moves ESPN makes tomorrow: the next week is on the new roster, the current one does not change', () => {
  const roster = [
    { name: 'Stay', pos: 2, team: 1, ir: false, acq: '', out: '' },
    { name: 'Kadri', pos: 1, team: 1, ir: false, acq: '', out: '2026-12-21' },        // dropped today, leaves tomorrow
    { name: 'Nichushkin', pos: 3, team: 1, ir: false, acq: '2026-12-21', out: '' },   // added today, arrives tomorrow
  ];
  const names = plan => plan.players.map(p => p.name);
  const cur = WeekPlan.fresh(roster, '2026-12-14', [], '2026-12-20');
  assert.deepStrictEqual(names(cur), ['Stay', 'Kadri']);                 // Kadri plays the current week to the end
  assert.ok(!cur.players[1].dropped);
  const next = WeekPlan.fresh(roster, '2026-12-21', [], '2026-12-27');
  assert.deepStrictEqual(names(next), ['Stay', 'Nichushkin']);
  assert.strictEqual(next.players[1].from, undefined);                   // from the week's first day
  // mid-week: the leaving player is a "ghost" until tomorrow, the arriving one counts from tomorrow
  const mid = WeekPlan.fresh(roster.map(r => ({ ...r, out: r.out && '2026-12-17', acq: r.acq && '2026-12-17' })), '2026-12-14', [], '2026-12-20');
  assert.deepStrictEqual(mid.players.map(p => [p.name, !!p.dropped, p.dropFrom, p.from, !!p.locked]),
    [['Stay', false, undefined, undefined, false], ['Kadri', true, '2026-12-17', undefined, true], ['Nichushkin', false, undefined, '2026-12-17', false]]);
});

test("the saved plan of the next week picks up tomorrow's moves on ESPN", () => {
  const roster = [
    { name: 'Stay', pos: 2, team: 1, ir: false, acq: '', out: '' },
    { name: 'Kadri', pos: 1, team: 1, ir: false, acq: '', out: '2026-12-21' },
    { name: 'Nichushkin', pos: 3, team: 1, ir: false, acq: '2026-12-21', out: '' },
  ];
  const saved = new WeekPlan([
    { name: 'Stay', pos: 2, team: 1, ir: false, added: false, dropped: false },
    { name: 'Kadri', pos: 1, team: 1, ir: false, added: false, dropped: true, dropFrom: '2026-12-21' },   // was in the plan
    { name: 'Kempe', pos: 3, team: 1, ir: false, added: true, dropped: false, from: '2026-12-21' },
  ]);
  saved.carryFrom([], roster, '2026-12-21', '2026-12-27');
  assert.deepStrictEqual(saved.players.map(p => p.name), ['Stay', 'Kempe', 'Nichushkin']);
});

test("a drop on ESPN wins over the planned one: the row is locked, the date is ESPN's, the day cannot be chosen", () => {
  const planned = () => new WeekPlan([
    { name: 'Stay', pos: 2, team: 1, ir: false, added: false, dropped: false },
    { name: 'Kastelic', pos: 1, team: 1, ir: false, added: false, dropped: true, dropFrom: '2026-12-23', edit: 'drop' },
    { name: 'Kadri', pos: 1, team: 1, ir: false, added: false, dropped: true, dropFrom: '2026-12-22', edit: 'drop' },
    // gone from the week's first day: a planned row and a locked ghost saved earlier both go away
    { name: 'Coyle', pos: 1, team: 1, ir: false, added: false, dropped: true, dropFrom: '2026-12-22', edit: 'drop' },
    { name: 'Leonard', pos: 1, team: 1, ir: false, added: false, dropped: true, dropFrom: '2026-12-21', locked: true },
  ]);
  const roster = [{ name: 'Stay', pos: 2, team: 1, ir: false, acq: '', out: '' },
    { name: 'Kadri', pos: 1, team: 1, ir: false, acq: '', out: '2026-12-24' }];   // ESPN lets him go from Thursday
  const ghost = (name, dropFrom) => ({ name, pos: 1, team: 1, ir: false, ir0: false, added: false, dropped: true, dropFrom, locked: true });
  const drops = [ghost('Kastelic', '2026-12-22'), ghost('Coyle', '2026-12-21'), ghost('Leonard', '2026-12-21')];
  const check = plan => {
    const k = plan.players.find(p => p.name === 'Kastelic'), d = plan.players.find(p => p.name === 'Kadri');
    assert.deepStrictEqual([k.locked, k.dropFrom, k.edit], [true, '2026-12-22', undefined]);
    assert.deepStrictEqual([d.locked, d.dropFrom, d.edit], [true, '2026-12-24', undefined]);
    plan.setDay(plan.players.indexOf(k), '2026-12-25');
    assert.strictEqual(k.dropFrom, '2026-12-22');
    assert.strictEqual(plan.players.filter(p => p.name === 'Kastelic').length, 1);
    assert.deepStrictEqual(plan.players.map(p => p.name).sort(), ['Kadri', 'Kastelic', 'Stay']);   // no Coyle, no Leonard
  };
  // a saved plan opened again (or brought from another window)
  check(planned().withDrops(drops, roster, '2026-12-21', '2026-12-27').carryFrom([], roster, '2026-12-21', '2026-12-27'));
  // a refresh from ESPN
  const d = new LeagueData();
  d.roster = roster;
  d.drops = drops.map(g => ({ name: g.name, pos: g.pos, team: g.team, date: g.dropFrom }));
  const prevRoster = roster.concat(['Kastelic', 'Coyle'].map(name => ({ name, pos: 1, team: 1, ir: false })));
  const { plans } = PlanMerger.merge({ '2026-12-21': planned() }, prevRoster, d, cal, '2026-12-21');
  check(plans['2026-12-21']);
  // a new plan of the week
  assert.deepStrictEqual(WeekPlan.fresh(roster, '2026-12-21', d.dropsFor('2026-12-21', '2026-12-27'), '2026-12-27')
    .players.map(p => p.name), ['Stay', 'Kadri', 'Kastelic']);
});

test('LeagueData: the leaving date from the roster row', () => {
  const d = new LeagueData();
  d.apply({ roster: [['A', 1, 1, 0, '', '2026-12-21'], ['B', 1, 1, 0, '2026-12-21']], sk: [], g: [], start: '2026-12-14', teams: {} });
  assert.deepStrictEqual(d.roster.map(r => [r.name, r.acq, r.out]), [['A', '', '2026-12-21'], ['B', '2026-12-21', '']]);
});

test('injury status: from the roster and the agents, not saved in the plan, gone after the recovery', () => {
  const d = new LeagueData(), base = { g: [], start: '2026-12-21', teams: {} };
  d.apply({ ...base, roster: [['Rob', 2, 9, 0, '', '', 'DTD', 1], ['Fit', 2, 9, 0, '', '', '', 2]], sk: [['Agent', 2, 9, 5, 'SUSP', 0, 3]] });
  assert.deepStrictEqual(['Rob', 'Fit', 'Agent', 'Nobody'].map(n => d.injuryOf(n)), ['DTD', '', 'SUSP', '']);
  assert.ok(!JSON.stringify(WeekPlan.fresh(d.roster, '2026-12-21')).includes('DTD'));
  d.apply({ ...base, roster: [['Rob', 2, 9, 0, '', '', '', 1]], sk: [] });
  assert.strictEqual(d.injuryOf('Rob'), '');
  // data the browser saved before the injury was added: the id is in its place
  d.apply({ ...base, roster: [['Rob', 2, 9, 0, '', '', 4233875]], sk: [] });
  assert.deepStrictEqual([d.injuryOf('Rob'), d.idOf('Rob')], ['', 4233875]);
});

test("merge: tomorrow's moves on ESPN are in the report", () => {
  const d = mkData({ 1: ['AAA', dates] });
  d.roster = [{ name: 'Kadri', pos: 1, team: 1, ir: false, acq: '', out: '2026-12-21' },
    { name: 'Nichushkin', pos: 3, team: 1, ir: false, acq: '2026-12-21', out: '' }];
  const prev = [{ name: 'Kadri', pos: 1, team: 1, ir: false, acq: '', out: '' }];
  const { plans, report } = PlanMerger.merge({ '2026-12-21': WeekPlan.fresh(prev, '2026-12-21') }, prev, d, cal, '2026-12-20');
  assert.deepStrictEqual(plans['2026-12-21'].players.map(p => p.name), ['Nichushkin']);
  assert.ok(report.has('Nichushkin: появился в вашем составе'));
  assert.ok(report.has('Kadri: убран на ESPN, в составе до 20 декабря включительно'));
});

test('stats of a planned player of another team are there after a page reload', () => {
  // after a reload there are no search results: stats come only with the server data (st)
  const row = [32, 10, 17, 27, -4, 32, 11, 0, 0, 738, 1176, 1, 99, 34, 9, 0];
  const payload = { roster: [], sk: [], g: [], start: '2026-12-21', teams: {}, pt: { 3114802: 'Gilead Billy-Bumblers' }, st: { 'Adrian Kempe': row } };
  const d = new LeagueData();
  d.apply(payload);
  assert.deepStrictEqual(d.searches, {});
  assert.deepStrictEqual(d.stats['Adrian Kempe'], row);
  d.apply({ ...payload, st: {} });                                  // the server sent no stats: as it was before the fix
  assert.strictEqual(d.stats['Adrian Kempe'], undefined);
});

test('player ids for the card: from the roster, agents, dropped players, opponents and search', () => {
  const d = new LeagueData();
  d.apply({
    start: '2026-12-14', teams: {}, roster: [['A B', 1, 9, 0, '', '', '', 11], ['Old Row', 1, 9, 0, '']],
    sk: [['Sk', 2, 9, 5, '', 0, 21]], g: [['Gk', 5, 9, 5, '', 0, 22]], pa: [], dr: [['Gone', 3, 4, '2026-12-15', 31]],
    op: { m: {}, t: { 7: { n: 'Eagles', r: [['Op One', 2, 9, 3, '', 41]] } }, p: { '2026-12-14': { 7: [['Op Past', 4, 9, 7, 0, 42]] } } },
  });
  assert.deepStrictEqual(['A B', 'Sk', 'Gk', 'Gone', 'Op One', 'Op Past'].map(n => d.idOf(n)), [11, 21, 22, 31, 41, 42]);
  assert.strictEqual(d.idOf('Old Row'), undefined);          // an older answer without ids: no card
  d.addSearch('sta', { p: [['Other Star', 1, 9, 2, '', 0, 51, 'Wolves']], st: {} });
  assert.strictEqual(d.idOf('Other Star'), 51);
  d.apply({ start: '2026-12-14', teams: {}, roster: [], sk: [], g: [] });
  assert.strictEqual(d.idOf('Other Star'), 51);              // found players keep their id after a refresh
});

test('player card: the name is a link only with a known id, the game log as on ESPN', () => {
  const d = new LeagueData();
  d.ids = { 'Jason Robertson': 4233875 };
  assert.ok(PlayerCard.link(d, 'Jason Robertson').includes('data-a="card" data-name="Jason Robertson"'));
  assert.strictEqual(PlayerCard.link(d, 'No <Id>'), 'No &lt;Id&gt;');
  assert.deepStrictEqual(PlayerCard.logLabels(false).slice(0, 10), ['G', 'A', 'PTS', '+/-', 'PIM', 'PPP', 'SHP', 'GWG', 'SHFT', 'TOI']);
  assert.deepStrictEqual(PlayerCard.logLabels(true), ['W', 'GA', 'SV', 'SO', 'MIN', 'GAA', 'SV%']);
  assert.strictEqual(PlayerCard.oppText(['2026-12-20', 'WPG', 0, null]), '@WPG');
  assert.strictEqual(PlayerCard.oppText(['2026-12-16', 'WSH', 1, null]), 'WSH');
  assert.strictEqual(PlayerCard.dateText('2026-12-05'), '05.12');
  const inj = (type, back = '', season = false) => Object.values(PlayerCard.injuryText({ type, back, season }, '2026-12-25'));
  assert.deepStrictEqual(inj('Lower Body', '2026-12-27'), ['вернётся примерно 27 декабря', 'нижняя часть тела']);
  assert.deepStrictEqual(inj('Knee', '2027-04-01', true), ['до конца сезона', 'колено']);
  assert.deepStrictEqual(inj('Spleen', '2026-12-24'), ['ожидался 24 декабря', 'Spleen']);
  assert.deepStrictEqual([inj('constructor'), Object.values(PlayerCard.injuryText(null)), Object.values(PlayerCard.injuryText(undefined))], [['', 'constructor'], ['', ''], ['', '']]);
  assert.deepStrictEqual([0, 3, -1].map(v => PlayerCard.format('+/-', v)), ['+0', '+3', '-1']);   // as in the ESPN pop-up
  assert.strictEqual(PlayerCard.format('ATOI', 1183.6), '19:43');
  const log = Array.from({ length: 15 }, (_, i) => [DateUtil.addDays('2026-12-21', -i), 'X', 1, null]);
  assert.strictEqual(PlayerCard.visibleLog(log, false).length, 5);
  assert.strictEqual(PlayerCard.visibleLog(log, true).length, 15);
  assert.deepStrictEqual(PlayerCard.visibleLog(undefined, false), []);
});

test('the list of NHL teams: English names in alphabetical order, an unknown team by its abbreviation', () => {
  const s = new Schedule({ 21: ['TOR', []], 1: ['BOS', []], 25: ['ANA', []], 999: ['NEW', []] });
  assert.deepStrictEqual(s.teamList().map(t => t.name), ['Anaheim Ducks', 'Boston Bruins', 'NEW', 'Toronto Maple Leafs']);
  assert.deepStrictEqual(s.teamList()[0], { id: 25, name: 'Anaheim Ducks' });
  assert.ok(LeagueData.fromSnapshot().schedule.teamList().every(t => t.name.length > 4));   // all 32 have a name
});

test('free agents: filters by position and team, sorting when the position changes', () => {
  const d = mkData({ 1: ['BOS', dates], 21: ['TOR', dates] });
  const agent = (name, pos, team) => ({ name, pos, team, own: 1, inj: '', wv: false });
  d.skaters = [agent('Center', 1, 1), agent('Wing', 2, 21), agent('Def', 4, 21)];
  d.goalies = [agent('Goalie', 5, 21), agent('Goalie2', 5, 1)];
  const list = new FreeAgentList({ data: d, week, today: '2026-11-30', plan: new WeekPlan([]), calc: new SlotCalculator(week, d), favorites: new Favorites([]) });
  const names = (pos, team = 0) => {
    list.setPos(pos);
    return list.entries({ kind: pos === 'G' ? 'g' : 'sk', pos, team, days: [], sort: list.sort, query: '' }).map(e => e.p.name).sort();
  };
  assert.deepStrictEqual(names(''), ['Center', 'Def', 'Wing']);
  assert.deepStrictEqual(names('F'), ['Center', 'Wing']);
  assert.deepStrictEqual(names('D'), ['Def']);
  assert.deepStrictEqual(names('G'), ['Goalie', 'Goalie2']);
  assert.deepStrictEqual(names('G', 21), ['Goalie']);
  assert.deepStrictEqual(names('', 21), ['Def', 'Wing']);
  list.sortBy('s3'); list.setPos('D');
  assert.strictEqual(list.sort, 's3');       // the same stat columns
  list.setPos('G');
  assert.strictEqual(list.sort, 'delta');    // goalies have other columns
  list.sortBy('own'); list.sortBy('own'); list.setPos('F');
  assert.deepStrictEqual([list.sort, list.reversed], ['own', true]);
});

test('free agents: the day filter keeps those who play on all the chosen days', () => {
  const [mon, tue, wed, thu] = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'];
  const d = mkData({ 1: ['BOS', [mon, wed]], 21: ['TOR', [tue, wed]], 25: ['ANA', [wed]] });
  const agent = (name, pos, team, wv = false) => ({ name, pos, team, own: 1, inj: '', wv });
  d.skaters = [agent('Bos', 1, 1), agent('Tor', 2, 21), agent('TorDef', 4, 21), agent('TorWaiver', 2, 21, true), agent('Ana', 2, 25)];
  const app = { data: d, week, today: mon, plan: new WeekPlan([]), calc: new SlotCalculator(week, d), favorites: new Favorites(['Taken']) };
  const list = new FreeAgentList(app);
  const names = (f = {}) => list.entries({ kind: 'sk', pos: '', team: 0, days: [...list.days], sort: 'delta', query: '', ...f }).map(e => e.p.name).sort();
  assert.strictEqual(names().length, 5);              // no days: everybody
  list.toggleDay(wed); list.toggleDay(tue);
  assert.deepStrictEqual(names(), ['Tor', 'TorDef', 'TorWaiver']);
  assert.deepStrictEqual(names({ pos: 'D' }), ['TorDef']);   // together with the other filters
  assert.deepStrictEqual(names({ team: 1 }), []);
  assert.deepStrictEqual(list.missingFavorites({ team: 0, days: [], query: '' }), ['Taken']);
  assert.deepStrictEqual(list.missingFavorites({ team: 0, days: [tue], query: '' }), []);   // his games are unknown
  app.today = tue;
  assert.deepStrictEqual(names(), ['Tor', 'TorDef']);        // a waiver player can play from tomorrow only
  list.toggleDay(tue);
  assert.deepStrictEqual(names(), ['Ana', 'Bos', 'Tor', 'TorDef', 'TorWaiver']);
  assert.deepStrictEqual([mon, tue, wed, thu].map(x => list.dayAvailable(x)), [false, true, true, false]);   // past; no games
  app.week = new Week('2026-12-07', cal);
  list.pruneDays();
  assert.strictEqual(list.days.size, 0);                     // another week: the selection is cleared
});

const stepsOf = (weeks, roster, today) => PlanSteps.days(weeks, roster, today)
  .map(d => [d.iso, d.late, d.steps.map(s => s.kind + ' ' + s.player.name)]);

test('plan steps: by day, drops first, then adds; what is done on ESPN is not shown', () => {
  const plan = new WeekPlan([
    P('New', 2, { added: true, from: '2026-12-03' }), P('Old', 2, { dropped: true, dropFrom: '2026-12-03' }),
    P('Late', 4, { dropped: true, dropFrom: '2026-12-01' }), P('Gone', 4, { dropped: true, dropFrom: '2026-12-04', locked: true }),
    P('Hurt', 4, { ir: true, ir0: false, irAt: '2026-12-04' }), P('InIr', 4, { ir: true, ir0: false, irAt: '2026-12-04' }),
    P('Arrived', 2, { from: '2026-12-02' }), P('Kept', 2)]);
  const roster = [P('Old', 2), P('Late', 4), P('Hurt', 4), P('InIr', 4, { ir: true }), P('Kept', 2)];
  assert.deepStrictEqual(stepsOf([{ start: '2026-11-30', plan }], roster, '2026-12-02'), [
    ['2026-12-01', true, ['drop Late']],
    ['2026-12-03', false, ['drop Old', 'add New']],
    ['2026-12-04', false, ['ir Hurt']]]);
});

test('plan steps: a waiver claim is due a day before the date', () => {
  const plan = new WeekPlan([P('W', 2, { added: true, wv: true, from: '2026-12-03' })]);
  const day = today => PlanSteps.days([{ start: '2026-11-30', plan }], [], today)[0];
  assert.deepStrictEqual([day('2026-12-02').steps[0].due, day('2026-12-02').late, day('2026-12-03').late], ['2026-12-02', false, true]);
});

test('plan steps: carrying over to the next week does not repeat the steps', () => {
  const roster = [P('Old', 2), P('Hurt', 4)];
  const first = new WeekPlan([P('Old', 2, { dropped: true, dropFrom: '2026-12-03' }), P('New', 2, { added: true, from: '2026-12-03' }),
    P('Hurt', 4, { ir: true, ir0: false, irAt: '2026-12-04' })]);
  const next = new WeekPlan([P('Old', 2), P('Hurt', 4, { ir: true, ir0: false, irAt: '2026-12-07' })]).carryFrom([first], roster, '2026-12-07');
  const weeks = [{ start: '2026-11-30', plan: first }, { start: '2026-12-07', plan: next }];
  assert.deepStrictEqual(stepsOf(weeks, roster, '2026-12-01'), [
    ['2026-12-03', false, ['drop Old', 'add New']], ['2026-12-04', false, ['ir Hurt']]]);
  // dropping the carried player on the next week is a step of its own
  next.drop(next.players.findIndex(p => p.name === 'New'), new Week('2026-12-07', cal), '2026-12-01');
  assert.deepStrictEqual(stepsOf(weeks, roster, '2026-12-01')[2], ['2026-12-07', false, ['drop New']]);
});

// a player taken and dropped in one week, before ESPN has him
const shortStay = () => {
  const d = mkData({ 1: ['BOS', dates] }), plan = new WeekPlan([]);
  plan.add({ name: 'Strome', id: 7, pos: 1, team: 1 }, week, '2026-11-30');
  plan.setDay(0, '2026-12-02');
  plan.drop(0, week, '2026-11-30');
  return { d, plan, p: plan.players[0] };
};

test('a player added in the plan can be dropped in the same matchup: dates, limit, games, steps', () => {
  const { d, plan, p } = shortStay();
  assert.deepStrictEqual([p.added, p.dropped, p.from, p.dropFrom], [true, true, '2026-12-02', '2026-12-03']);
  plan.setDay(0, '2026-12-02');                                // not on the day he comes
  assert.strictEqual(p.dropFrom, '2026-12-03');
  assert.deepStrictEqual([WeekPlan.canSet(p, '2026-12-02'), WeekPlan.canSet(p, '2026-12-04')], [false, true]);
  plan.setDay(0, '2026-12-04');
  assert.strictEqual(plan.plannedAdds, 1);                     // the add is used up all the same
  assert.deepStrictEqual([plan.has('Strome'), plan.kept.length], [true, 0]);
  const calc = new SlotCalculator(week, d), here = dates.filter(x => x >= '2026-12-02' && x < '2026-12-04').length;
  assert.ok(here > 0);
  assert.deepStrictEqual([calc.weekTotal(plan.players), calc.contribution(plan.players, p)], [here, here]);
  assert.deepStrictEqual(stepsOf([{ start: '2026-11-30', plan }], [], '2026-11-30'), [
    ['2026-12-02', false, ['add Strome']], ['2026-12-04', false, ['drop Strome']]]);
  // he has come to ESPN: only the drop is left
  assert.deepStrictEqual(stepsOf([{ start: '2026-11-30', plan }], [P('Strome', 1)], '2026-12-02'), [['2026-12-04', false, ['drop Strome']]]);
  // he is not on the roster next week
  assert.strictEqual(new WeekPlan([]).carryFrom([plan], [], '2026-12-07').players.length, 0);
  plan.undrop(0);
  assert.deepStrictEqual([p.dropped, p.dropFrom, p.edit, p.from], [false, undefined, 'from', '2026-12-02']);
  p.from = '2026-12-06';                                       // Sunday: no day left to drop him
  plan.drop(0, week, '2026-11-30');
  assert.deepStrictEqual([WeekPlan.firstDrop(p, week, '2026-11-30'), p.dropped], ['', false]);
});

test('PlanMerger: a planned drop of an added player survives a refresh and his arrival on ESPN', () => {
  const merge = (over, roster = []) => {
    const { plan } = shortStay(), d = new LeagueData();
    d.apply({ roster: [], sk: [], g: [], teams: {}, start: '2026-11-30', ...over });
    d.roster = roster;
    const r = PlanMerger.merge({ '2026-11-30': plan }, [], d, cal, '2026-11-30');
    return { report: [...r.report], rows: r.plans['2026-11-30'].players.map(p => [p.name, p.added, p.dropped, p.from, p.dropFrom]) };
  };
  const came = acq => [{ name: 'Strome', pos: 1, team: 1, ir: false, acq }];
  assert.deepStrictEqual(merge({ pa: [['Strome', 1, 1, 0.5, '', 0, 7]] }).rows, [['Strome', true, true, '2026-12-02', '2026-12-03']]);
  assert.deepStrictEqual(merge({ pt: { 7: 'Wolves' } }), { report: ['Strome: забрала команда «Wolves», убран из плана'], rows: [] });
  assert.deepStrictEqual(merge({}, came('2026-12-02')).rows, [['Strome', false, true, '2026-12-02', '2026-12-03']]);
  assert.deepStrictEqual(merge({}, came('2026-12-04')).rows, [['Strome', false, true, '2026-12-04', '2026-12-05']]);   // came later
  const late = merge({}, came('2026-12-06'));
  assert.deepStrictEqual([late.rows[0][2], late.report.some(m => m.includes('сброс отменён'))], [false, true]);
  // both already made on ESPN: ESPN's row only
  const gone = [{ ...came('2026-12-02')[0], out: '2026-12-03' }];
  assert.deepStrictEqual(merge({}, gone).rows, [['Strome', false, true, '2026-12-02', '2026-12-03']]);
});

test('note: 25 of 24 on the roster on a single day, although it is 24 by the end of the week', () => {
  const players = Array.from({ length: 23 }, (_, i) => P('K' + i, 2, { team: 9 }));
  players.push(P('Old', 2, { team: 9, dropped: true, dropFrom: '2026-12-04' }), P('New', 2, { team: 9, added: true, from: '2026-12-03' }));
  const limits = { used: () => 0, limit: () => 5 };
  const notes = today => new PlanSummary(new WeekPlan(players), calc, limits, today).warnings();
  assert.deepStrictEqual(notes('2026-12-01'), ['Чт 3 декабря: в составе 25 игроков при максимуме 24. Добавьте игрока позже или уберите кого-то раньше.']);
  assert.deepStrictEqual(notes('2026-12-04'), []);   // that day is over
  players[23].dropFrom = '2026-12-03';
  assert.deepStrictEqual(notes('2026-12-01'), []);
});

test('roster over the limit: all days, the worst day in the header and a mark at the day in "What to do"', () => {
  const week = new Week('2026-12-28', cal), today = '2026-12-23';
  const players = Array.from({ length: 22 }, (_, i) => P('K' + i, 2, { team: 9 }));
  players.push(P('Out1', 4, { team: 9, dropped: true, dropFrom: '2026-12-28' }), P('Out2', 2, { team: 9, dropped: true, dropFrom: '2026-12-30' }),
    P('In1', 1, { team: 9, added: true, from: '2026-12-28' }), P('In2', 4, { team: 9, added: true, from: '2026-12-28' }));
  const plan = new WeekPlan(players), limits = { used: () => 0, limit: () => 5 };
  const sum = () => new PlanSummary(plan, new SlotCalculator(week, mkData({ 9: ['AAA', []] })), limits, today);
  assert.strictEqual(sum().activeCount, 24);
  assert.deepStrictEqual(sum().worstDay, { iso: '2026-12-28', n: 25 });
  assert.deepStrictEqual(sum().warnings(), ['Пн 28 – Вт 29 декабря: в составе 25 игроков при максимуме 24. Добавьте игрока позже или уберите кого-то раньше.']);
  const over = () => PlanSteps.markOver(PlanSteps.days([{ start: week.start, plan }], [], today), [{ week, plan }], today).map(d => [d.iso, d.over]);
  assert.deepStrictEqual(over(), [['2026-12-28', 25], ['2026-12-30', 0]]);
  players[23].dropFrom = '2026-12-28';
  assert.strictEqual(sum().worstDay, null);
  assert.deepStrictEqual(over(), [['2026-12-28', 0]]);
  // different counts and gaps are separate ranges, a range may cross a month
  assert.deepStrictEqual(PlanSummary.overRanges([{ iso: '2026-12-28', n: 25 }, { iso: '2026-12-29', n: 26 }, { iso: '2026-12-31', n: 26 }, { iso: '2027-01-01', n: 26 }]),
    [{ from: '2026-12-28', to: '2026-12-28', n: 25 }, { from: '2026-12-29', to: '2026-12-29', n: 26 }, { from: '2026-12-31', to: '2027-01-01', n: 26 }]);
  assert.strictEqual(PlanSummary.rangeLabel('2026-12-31', '2027-01-01'), 'Чт 31 декабря – Пт 1 января');
});

// planned moves against a roster of 24 (one more in IR); matchup 13 ends on Sunday 2026-12-27, its limit is 5
const swapLimits = new AcquisitionLimit(cal, Object.assign(new LeagueData(), { hasSchedule: () => false, acq: { cur: 13, used: {} } }));
const swapDays = (steps, iso = '2026-12-25') => ({ iso, steps });
const swapsOf = (steps, players, over = {}) => {
  const roster = Array.from({ length: over.n || 23 }, (_, i) => [i + 1, 'M' + (i + 1), 7, 1]).concat([[50, 'Hurt', IR, 1], [51, 'Star', 7, 0]]);
  const check = { roster, players, used: over.used || {}, day: over.day || '2026-12-25', next: over.next || null };
  return new EspnSwaps(over.days || [swapDays(steps)], check, p => p.id, swapLimits, over.today || '2026-12-25');
};
const stepAdd = (name, id, pos, x = {}) => ({ kind: 'add', player: { name, id, pos, team: 1, ...x } });
const stepDrop = (name, id, pos) => ({ kind: 'drop', player: { name, id, pos, team: 1 } });
const ticks = rows => rows.map(r => [r.name, r.on]);
const sent = s => EspnSwaps.body(s.requests).swaps.map(r => [r.add, r.drop]);
const isFree = { st: 'free' }, swapData = mkData({ 1: ['AAA', []] });

test('moves on ESPN: the drop of a player who is not there yet waits for his arrival', () => {
  const strome = { name: 'Strome', id: 60, pos: 1, added: true, dropped: true };
  const s = swapsOf([{ kind: 'add', player: strome }, { kind: 'drop', player: strome }, stepDrop('Gone', 77, 2)], { 60: isFree });
  assert.deepStrictEqual([s.waiting.map(r => r.name), s.gone.map(r => r.name), s.drops.length, s.adds.length], [['Strome'], ['Gone'], 0, 1]);
});

test('moves on ESPN: with a full roster an add goes together with a drop, with a free place on its own', () => {
  const steps = [stepDrop('M1', 1, 2), stepDrop('M2', 2, 4), stepAdd('X', 60, 4)];
  const full = swapsOf(steps, { 60: isFree });
  assert.deepStrictEqual([sent(full), full.rosterAfter, full.budget.left, full.problem], [[[60, 2], [null, 1]], 23, 5, '']);   // of the same position
  assert.ok(EspnSwapsDialog.notesHtml(full).includes('взять <b>X</b> и сбросить <b>M2</b>') && EspnSwapsDialog.notesHtml(full).includes('Без замены: <b>M1</b>'));
  assert.deepStrictEqual(sent(swapsOf(steps, { 60: isFree }, { n: 22 })), [[60, null], [null, 1], [null, 2]]);
  assert.strictEqual(EspnSwapsDialog.sendLabel(full), 'Отправить: 2 сброса, 1 добор');
  // one free place for two adds: the roster is full only after the first of them
  const last = swapsOf([stepDrop('M1', 1, 4), stepAdd('X', 60, 4), stepAdd('Y', 61, 2)], { 60: isFree, 61: isFree }, { n: 22 });
  assert.deepStrictEqual([sent(last), last.rosterAfter], [[[60, null], [61, 1]], 24]);
  assert.ok(EspnSwapsDialog.notesHtml(full).includes('>Состав полный, поэтому'));
  assert.ok(EspnSwapsDialog.notesHtml(last).includes('На свободное место в составе: <b>X</b>. После этого состав будет полным, поэтому уйдут одним запросом: взять <b>Y</b> и сбросить <b>M1</b>'));
  // a drop from IR makes no place
  const hurt = swapsOf([stepDrop('Hurt', 50, 2), stepAdd('X', 60, 2)], { 60: isFree });
  assert.deepStrictEqual([hurt.problem, hurt.rosterAfter], ['room', 25]);
});

test('moves on ESPN: nobody is dropped for a taken player', () => {
  const taken = { st: 'taken', team: 'Rivals' };
  const s = swapsOf([stepDrop('M1', 1, 2), stepDrop('M2', 2, 4), stepAdd('X', 60, 2), stepAdd('Y', 61, 4)], { 60: taken, 61: isFree });
  assert.deepStrictEqual([ticks(s.adds), ticks(s.drops), sent(s)], [[['Y', true], ['X', false]], [['M1', false], ['M2', true]], [[61, 2]]]);
  const html = EspnSwapsDialog.listHtml(s, swapData);
  assert.ok(html.includes('забрала команда «Rivals»') && html.includes('Не отмечен: X взять сейчас нельзя'));
  s.set(1, true);                                       // the user still wants to drop him
  assert.deepStrictEqual(sent(s), [[61, 2], [null, 1]]);
  s.set(60, true);
  assert.strictEqual(s.chosenAdds.length, 1);           // a taken player is never sent
  assert.ok(EspnSwapsDialog.resultHtml(s.requests[0], { error: '<b>x' }).includes('&lt;b&gt;x'));
});

test('moves on ESPN: a drop alone', () => {
  const s = swapsOf([stepDrop('M1', 1, 2)], {}, { used: { 13: 5 } });
  assert.deepStrictEqual([sent(s), s.problem, EspnSwapsDialog.sendLabel(s)], [[[null, 1]], '', 'Сбросить M1']);
  s.set(1, false);
  assert.deepStrictEqual([sent(s), EspnSwapsDialog.sendLabel(s)], [[], 'Отправить на ESPN']);
  const star = swapsOf([stepDrop('Star', 51, 2)], {});
  assert.deepStrictEqual([sent(star), star.drops[0].why.includes('не разрешает')], [[], true]);
});

test('moves on ESPN: not enough places or adds, the order of the adds', () => {
  const s = swapsOf([stepDrop('M1', 1, 2), stepAdd('X', 60, 2), stepAdd('Y', 61, 2)], { 60: isFree, 61: isFree }, { used: { 13: 4 } });
  assert.deepStrictEqual([s.problem, s.rosterAfter], ['room', 25]);
  assert.ok(EspnSwapsDialog.notesHtml(s).includes('отметьте ещё 1 сброс') && EspnSwapsDialog.countsHtml(s).includes('25 из 24'));
  s.moveUp(61);
  s.moveUp(61);                                         // already the first
  s.set(60, false);
  assert.deepStrictEqual([ticks(s.adds), sent(s), s.problem], [[['Y', true], ['X', false]], [[61, 1]], '']);
  const few = swapsOf([stepAdd('X', 60, 2), stepAdd('Y', 61, 2)], { 60: isFree, 61: isFree }, { n: 20, used: { 13: 4 } });
  assert.deepStrictEqual([few.problem, few.mustWait], ['moves', false]);
  assert.ok(EspnSwapsDialog.countsHtml(few).includes('не хватает 1'));
  const many = swapsOf(Array.from({ length: 8 }, (_, i) => stepDrop('M' + (i + 1), i + 1, 2)), {});
  assert.strictEqual(many.problem, 'many');
});

test('moves on ESPN: who cannot be added', () => {
  const why = (now, x) => EspnSwaps.why({ name: 'X', ...x }, 60, now);
  assert.strictEqual(why({ st: 'free' }, { wv: true }), '');
  assert.ok(why({ st: 'waivers' }).includes('заявку') && why({ st: 'mine' }).includes('уже в вашем'));
  assert.ok(why({ st: 'taken', team: 'R' }, { ot: 'R' }).includes('обмен'));
  assert.ok(why({ st: 'none' }) && why(undefined) && EspnSwaps.why({ name: 'X' }, undefined, undefined));
});

test("moves on ESPN: only those due, after the first game tomorrow's as well", () => {
  const days = [swapDays([stepDrop('M1', 1, 2)], '2026-12-24'), swapDays([stepAdd('X', 60, 2)], '2026-12-25'),
    swapDays([stepAdd('Y', 61, 2)], '2026-12-26'), swapDays([{ kind: 'ir', player: { name: 'I' } }], '2026-12-26')];
  const free = { 60: isFree, 61: isFree }, when = (s, r) => EspnSwapsDialog.whenHtml(s, r).replace(/<[^>]*>/g, '');
  const s = swapsOf(null, free, { days, n: 20 });
  assert.deepStrictEqual([ticks(s.drops), ticks(s.adds), s.later], [[['M1', true]], [['X', true]], { n: 1, iso: '2026-12-26' }]);
  assert.deepStrictEqual([when(s, s.drops[0]), when(s, s.adds[0])], ['просрочено, в плане Чт 24 декабря', 'сегодня']);
  assert.ok(EspnSwapsDialog.listHtml(s, swapData).includes('Ещё 1 ход в плане на потом'));
  s.set(60, false);
  s.turn();                                             // the first game starts while the window is open: the choice is kept
  assert.deepStrictEqual([ticks(s.adds), s.later.n], [[['X', false], ['Y', true]], 0]);
  assert.deepStrictEqual(s.adds.map(r => when(s, r)), ['в плане на сегодня', 'с завтрашнего дня']);
  assert.ok(EspnSwapsDialog.warnHtml(s, 'T').includes('с завтрашнего дня, Сб 26 декабря'));
  // after midnight ET ESPN still counts from yesterday until its own day changes: today's moves are shown all the same
  assert.deepStrictEqual(swapsOf(null, free, { days, n: 20, day: '2026-12-24' }).adds.map(r => r.name), ['X']);
  const none = swapsOf(null, free, { days: days.slice(2), n: 20 });
  assert.ok(!none.adds.length && EspnSwapsDialog.emptyHtml(none).includes('Ближайший: Сб 26 декабря'));
  assert.ok(EspnSwapsDialog.noneHtml([]).includes('Запланированных изменений нет'));
  assert.ok(EspnSwapsDialog.noneHtml([days[3]]).includes('IR'));   // only an IR move is planned
});

test('"What to do": matchups fold, the nearest one with moves is open', () => {
  const weeks = ['2026-12-21', '2026-12-28', '2027-01-04'], [w1, w2, w3] = weeks;
  const strip = new StepsStrip({ calendar: cal, weeks, today: '2026-12-25', defaultWeekStart: () => w1 });
  const day = (iso, week, x) => ({ iso, week, late: false, over: 0, steps: [], ...x });
  const open = days => strip.weeksHtml(days).match(/aria-expanded="\w+"/g).map(x => x.includes('true'));
  const late = day('2026-12-24', w1, { late: true }), next = day('2026-12-28', w2), last = day('2027-01-04', w3, { over: 25 });
  const html = strip.weeksHtml([late, next, last]);
  assert.deepStrictEqual(html.match(/Тур \d+/g), ['Тур 13', 'Тур 14', 'Тур 15']);
  assert.ok(html.includes('следующая неделя') && html.includes('Чт 24 декабря') && !html.includes('Пн 28 декабря'));
  assert.ok(html.includes('есть просроченные') && html.includes('не хватает места в составе'));   // seen on a folded matchup too
  assert.deepStrictEqual(open([late, next, last]), [true, false, false]);
  assert.deepStrictEqual(open([next, last]), [true, false]);   // a matchup without moves is not listed
  assert.strictEqual(strip.weeksHtml([]), '');
  strip.folds.set(w2, false).set(w3, true);   // the user's choice is stronger
  assert.deepStrictEqual(open([next, last]), [false, true]);
  assert.ok(StepsStrip.swapsHtml().includes('Сделать ходы на ESPN'));
});

test('"What to do": the cross cancels a move, "Put back" restores it', () => {
  const [w1, w2] = ['2026-12-21', '2026-12-28'], today = '2026-12-25', data = Object.assign(new LeagueData(), { dropsFor: () => [] });
  data.roster = Array.from({ length: 24 }, (_, i) => ({ name: 'K' + i, pos: 2, team: 9, ir: false }));
  const plans = {}, planOf = w => WeekPlan.forWeek(w, { plans, weeks: [w1, w2], data, calendar: cal, today });
  plans[w1] = planOf(w1);
  Object.assign(plans[w1].players[0], { dropped: true, dropFrom: '2026-12-26' });
  plans[w1].players.push(P('New', 2, { team: 9, added: true, from: '2026-12-26' }));
  plans[w2] = planOf(w2);
  Object.assign(plans[w2].players.find(p => p.name === 'New'), { dropped: true, dropFrom: '2026-12-30' });   // comes on one week, leaves on the next
  Object.assign(plans[w2].players.find(p => p.name === 'K1'), { ir0: false, ir: true, irAt: '2026-12-29' });
  const weeks = () => [w1, w2].map(w => ({ start: w, week: new Week(w, cal), plan: planOf(w) }));
  const steps = () => PlanSteps.markOver(PlanSteps.days(weeks(), data.roster, today), weeks(), today);
  const list = () => steps().flatMap(d => d.steps.map(s => `${d.iso.slice(5)} ${s.kind} ${s.player.name}`));
  const all = ['12-26 drop K0', '12-26 add New', '12-29 ir K1', '12-30 drop New'];
  assert.deepStrictEqual(list(), all);
  // a drop: he stays, the add does not fit any more
  let c = PlanSteps.cancel(weeks(), w1, 'K0', 'drop');
  assert.deepStrictEqual(list(), all.slice(1));
  assert.ok(planOf(w2).players.some(p => p.name === 'K0'));
  let html = StepsStrip.noticeHtml(c, steps());
  assert.ok(html.includes('Не хватает места в составе: Сб 26 декабря будет 25 из 24') && html.includes('<b>New</b>') && html.includes('steprestore'));
  PlanSteps.restore(weeks(), c);
  assert.deepStrictEqual(list(), all);
  // an add: his drop on the next week goes too
  c = PlanSteps.cancel(weeks(), w1, 'New', 'add');
  assert.deepStrictEqual([list(), c.withDrop], [['12-26 drop K0', '12-29 ir K1'], true]);
  html = StepsStrip.noticeHtml(c, steps());
  assert.ok(html.includes('Отменено добавление: <b>New</b>, вместе с его сбросом') && !html.includes('Не хватает'));
  PlanSteps.restore(weeks(), c);
  assert.deepStrictEqual(list(), all);
  c = PlanSteps.cancel(weeks(), w2, 'K1', 'ir');
  assert.deepStrictEqual([list(), planOf(w2).players.find(p => p.name === 'K1').ir], [all.filter(x => !x.includes('ir')), false]);
  PlanSteps.restore(weeks(), c);
  assert.deepStrictEqual(list(), all);
  assert.strictEqual(PlanSteps.cancel(weeks(), w1, 'K5', 'drop'), null);   // nothing planned
  assert.strictEqual(StepsStrip.noticeHtml(null, []), '');
});

test("moves on ESPN: the new matchup's limit applies from the first game of the last day", () => {
  const days = [swapDays([stepAdd('X', 60, 2), stepDrop('M1', 1, 2)], '2026-12-28')], opts = { days, n: 20, day: '2026-12-27', today: '2026-12-27', next: 1000 };
  const s = swapsOf(null, { 60: isFree }, { ...opts, used: { 13: 5 } });
  assert.deepStrictEqual([s.lastDay, ticks(s.adds), s.mustWait, s.budget], [true, [['X', true]], true, { week: '2026-12-28', limit: 5, left: 5 }]);
  assert.ok(EspnSwapsDialog.warnHtml(s, 'T').includes('лимит следующего тура') && EspnSwapsDialog.sendLabel(s).includes('eu-clock'));
  s.set(60, false);                                     // Monday's drop waits too: made now it would count from Sunday
  assert.deepStrictEqual([sent(s), s.mustWait], [[[null, 1]], true]);
  s.set(60, true);
  s.turn();                                             // the next matchup: a fresh limit
  assert.deepStrictEqual([s.day, s.lastDay, s.budget.left, s.mustWait, s.problem], ['2026-12-28', false, 5, false, '']);
  // with adds left Monday's moves are not shown on Sunday
  const has = swapsOf(null, { 60: isFree }, { ...opts, used: { 13: 4 } });
  assert.deepStrictEqual([has.adds.length, has.drops.length, has.later.n], [0, 0, 2]);
  // more adds than left on the last day: they wait for the new limit
  const two = [swapDays([stepAdd('X', 60, 2), stepAdd('Y', 61, 2)], '2026-12-27')];
  assert.strictEqual(swapsOf(null, { 60: isFree, 61: isFree }, { ...opts, days: two, used: { 13: 4 } }).mustWait, true);
  assert.deepStrictEqual([1, 61000, 3600000, 3661001].map(EspnSwapsDialog.clock), ['00:01', '01:01', '1:00:00', '1:01:02']);
  assert.deepStrictEqual([1, 2, 5, 11, 21].map(n => EspnSwapsDialog.count(n, EspnSwapsDialog.MOVES)), ['1 ход', '2 хода', '5 ходов', '11 ходов', '21 ход']);
});

test('page address: section and matchup', () => {
  assert.deepStrictEqual(SectionNav.parse('#vs/2026-12-28'), { section: 'vs', week: '2026-12-28', day: '' });
  assert.strictEqual(SectionNav.parse('#plan/2026-12-28/2026-12-30').day, '2026-12-30');
  assert.deepStrictEqual(SectionNav.parse('#agents'), { section: 'agents', week: '', day: '' });   // old bookmarks
  assert.deepStrictEqual(SectionNav.parse('#nope/2026-12-28'), { section: '', week: '', day: '' });
  assert.deepStrictEqual(SectionNav.parse(''), { section: '', week: '', day: '' });
  // the default week is not written to the address
  const nav = Object.create(SectionNav.prototype);
  nav.app = { defaultWeekStart: () => '2026-12-21', isPastWeek: w => w < '2026-12-21' };
  assert.strictEqual(nav.hrefFor('vs', '2026-12-21'), '#vs');
  assert.strictEqual(nav.hrefFor('vs', '2026-12-28'), '#vs/2026-12-28');
});

test('matchups: no list in the NHL games section, no past one in the free agents section', () => {
  const nav = Object.create(SectionNav.prototype);
  nav.app = { defaultWeekStart: () => '2026-12-21', isPastWeek: w => w < '2026-12-21' };
  assert.strictEqual(nav.allows('agents', '2026-12-14'), false);
  assert.strictEqual(nav.allows('agents', '2026-12-28'), true);
  assert.strictEqual(nav.allows('plan', '2026-12-14'), true);
  assert.strictEqual(nav.hrefFor('agents', '2026-12-14'), '#agents');   // leads to the running week
  assert.strictEqual(nav.hrefFor('plan', '2026-12-14'), '#plan/2026-12-14');
  assert.deepStrictEqual(['plan', 'vs', 'agents', 'score', 'nhl', 'cal'].filter(SectionNav.hasWeeks), ['plan', 'vs', 'agents', 'score', 'cal']);
});

test("owner's sections: no matchup in the address, matchups lead to the plan, closed to everyone else", () => {
  const nav = Object.create(SectionNav.prototype);
  nav.app = { defaultWeekStart: () => '2026-12-21', isPastWeek: () => false };
  assert.strictEqual(nav.hrefFor('home', '2026-12-28'), '#home');
  nav.current = 'owner';
  assert.strictEqual(nav.weekSection, 'plan');
  nav.current = 'vs';
  assert.strictEqual(nav.weekSection, 'vs');
  nav.owner = false;
  nav.show('home');                     // returns before it touches the page
  assert.strictEqual(nav.current, 'vs');
  // until the server has told who has come, they open only for the owner of the last visit
  const can = (owner, wasOwner) => { Object.assign(nav, { owner, wasOwner }); return nav.canOpen('home'); };
  assert.deepStrictEqual([can(null, true), can(null, false), can(false, true), can(true, false)], [true, false, false, true]);
  assert.strictEqual(nav.canOpen('plan'), true);
});

// --- the lineup set on ESPN ---
const LD = '2026-12-26', LT = '2026-12-23';
const lineupData = (rows, games = {}) => {
  const d = mkData({ 1: ['AAA', [LD]], 2: ['BBB', []] });   // team 1 plays that day, team 2 does not
  d.lineups = { [LD]: rows }; d.games = games;
  return d;
};
const fill = (n, pos, slot, team = 1, tag = '') => Array.from({ length: n }, (_, i) => [`${tag}p${pos}s${slot}t${team}n${i}`, pos, team, slot, '', 0]);

test('ESPN lineup: a player with a game on the bench while one without a game holds a slot', () => {
  const x = EspnLineup.day(lineupData([...fill(8, 2, 3), ...fill(1, 2, 3, 2), ...fill(5, 4, 4), ['Connor', 2, 1, 6, '', 0], ['Walker', 4, 1, 6, '', 0],
    ['Kempe', 3, 1, 7, '', 0], ['Idle', 3, 2, 7, '', 0], ['Hurt', 3, 1, 7, 'OUT', 0], ['InIR', 4, 1, 8, 'IR', 0]]), LD, LT);
  assert.deepStrictEqual([x.real, x.best, x.lost.map(p => p.name)], [15, 16, ['Kempe']]);
  assert.strictEqual(x.byName.get('Idle').lost, false);
  assert.deepStrictEqual(x.rows.slice(-1)[0].name, 'InIR');
});

test('ESPN lineup: the slots are held by those who play, the bench is not a mistake', () => {
  const x = EspnLineup.day(lineupData([...fill(9, 2, 3), ...fill(6, 4, 4), ...fill(2, 2, 6), ...fill(2, 5, 5), ...fill(2, 2, 7), ...fill(1, 5, 7)]), LD, LT);
  assert.deepStrictEqual([x.real, x.best, x.lost.length], [19, 19, 0]);
  assert.strictEqual(EspnLineup.day(lineupData([]), '2026-12-27', LT), null);   // the day is not loaded
});

test('ESPN lineup: once the game has started a benched player cannot be put in', () => {
  const rows = [['G1', 5, 2, 5, '', 0], ['G3', 5, 1, 7, '', 0]];
  assert.strictEqual(EspnLineup.day(lineupData(rows), LD, LD).best, 1);
  const x = EspnLineup.day(lineupData(rows, { 1: { [LD]: ['BBB', 1, 5, 1, 0, 0, '', 0, ''] } }), LD, LD);
  assert.deepStrictEqual([x.real, x.best, x.lost.length], [0, 0, 0]);
});

test('ESPN lineup: a past day from the box score, without "could be put in"', () => {
  const d = lineupData([]);
  d.teamId = 8;
  d.opp.p = { [LD]: { 8: [['A', 2, 1, 3, 1, 1], ['B', 2, 1, 7, 1, 2], ['C', 2, 1, 3, 0, 3]] } };
  const x = EspnLineup.day(d, LD, '2026-12-28');
  assert.deepStrictEqual([x.past, x.real, x.best, x.lost.length], [true, 1, 1, 0]);
});

test('ESPN lineup: a day without an answer is removed, the others stay', () => {
  const d = lineupData([]);
  d.lineups['2026-12-27'] = [['Old', 2, 1, 3, '', 1]];
  d.setLineups([LD, '2026-12-27'], { [LD]: [['New', 2, 1, 3, '', 1]] });
  assert.deepStrictEqual(d.lineups, { [LD]: [['New', 2, 1, 3, '', 1]] });
});

// --- the lineup planned on the page ---
const planOf = rows => rows.map(([name, pos, team, slot]) => ({ name, pos, team, ir: slot === 8, added: false, dropped: false }));
const planDay = (rows, moves = {}, players = planOf(rows), games = {}, today = LT) => PlanLineup.day(lineupData(rows, games), players, LD, today, '2026-12-21', moves);
const slotsOf = day => Object.fromEntries(day.rows.map(r => [r.name, r.slot]));

test('plan lineup: without moves as on ESPN, a past day and a day without data are null', () => {
  const rows = [['A', 2, 1, 3, '', 1], ['B', 4, 1, 7, '', 2], ['C', 4, 1, 8, 'IR', 3]], x = planDay(rows);
  assert.deepStrictEqual(slotsOf(x), { A: 3, B: 7, C: 8 });
  assert.deepStrictEqual([x.real, x.best, x.lost.map(p => p.name), x.rows.some(r => r.moved)], [1, 2, ['B'], false]);
  assert.strictEqual(planDay(rows, {}, planOf(rows), {}, '2026-12-28'), null);
  assert.strictEqual(PlanLineup.day(lineupData(rows), planOf(rows), '2026-12-27', LT, '2026-12-21'), null);
});

test('note: an injured player in a slot on a game day', () => {
  const rows = [['Hurt', 2, 1, 3, 'IR', 1], ['Susp', 4, 1, 6, 'SUSP', 2], ['Dtd', 2, 1, 3, 'DTD', 3], ['Bench', 2, 1, 7, 'OUT', 4], ['InIR', 2, 1, 8, 'IR', 5], ['Idle', 2, 2, 3, 'OUT', 6]];
  const names = (...a) => PlanSummary.injuredInSlots([null, planDay(...a)]).map(x => x.name);
  assert.deepStrictEqual(names(rows), ['Hurt', 'Susp']);
  assert.deepStrictEqual(names(rows, { Hurt: 7 }), ['Susp']);                 // benched on the page
  assert.deepStrictEqual(names(rows, {}, planOf(rows).slice(1)), ['Susp']);   // dropped in the plan
  assert.deepStrictEqual(names(rows, {}, planOf(rows), { 1: { [LD]: ['BBB', 1, 5, 1, 0, 0, '', 0, ''] } }, LD), []);   // the game has started
  const week = new Week('2026-12-21', cal), plan = new WeekPlan(planOf(rows)), one = planDay(rows.slice(0, 1));
  const sum = (...lineups) => new PlanSummary(plan, new SlotCalculator(week, lineupData(rows)), { used: () => 0, limit: () => 5 }, LT, lineups);
  assert.deepStrictEqual(sum(one, { ...one, iso: '2026-12-27' }).warnings(),
    ['Hurt (IR) сейчас не играет, но стоит в слоте: Сб 26 декабря, Вс 27 декабря. Посадите его на скамейку или переведите в IR.']);
  assert.deepStrictEqual(sum().warnings(), []);
  assert.strictEqual(sum(one).total, sum().total);   // the plan's numbers do not depend on it
});

test('plan lineup: a move, a swap of slots, a slot that is not allowed', () => {
  const rows = [...fill(9, 2, 3), ['U1', 2, 1, 6, '', 0], ['U2', 4, 1, 6, '', 0], ['Bn', 3, 1, 7, '', 0], ['Gl', 5, 1, 7, '', 0]];
  const x = planDay(rows);
  assert.deepStrictEqual(PlanLineup.options(x, 'Gl').map(o => [o.slot, o.free]), [[5, true]]);   // a goalie: G only
  assert.strictEqual(PlanLineup.options(x, 'Bn').length, 11);   // nine in F and two in UTIL to replace
  assert.strictEqual(PlanLineup.move(x, 'Bn', 5), false);
  assert.strictEqual(PlanLineup.move(x, 'Bn', 6, 'U1'), true);
  assert.deepStrictEqual([slotsOf(x).Bn, slotsOf(x).U1], [6, 7]);
  assert.strictEqual(PlanLineup.move(x, 'Bn', 3, 'p2s3t1n0'), true);   // F for UTIL: they change places
  assert.deepStrictEqual([slotsOf(x).Bn, slotsOf(x).p2s3t1n0], [3, 6]);
  assert.strictEqual(PlanLineup.move(x, 'p2s3t1n1', 6, 'U2'), true);   // a defenseman cannot take F: to the bench
  assert.strictEqual(slotsOf(x).U2, 7);
  // saved and laid over the same ESPN lineup again: the same slots
  assert.deepStrictEqual(slotsOf(planDay(rows, PlanLineup.moves(x))), slotsOf(x));
});

test('plan lineup: a started game and IR do not move', () => {
  const rows = [['On', 2, 1, 7, '', 0], ['Ir', 2, 1, 8, 'IR', 0], ['Free', 2, 2, 3, '', 0]];
  const x = planDay(rows, { On: 3, Ir: 3, Free: 6 }, planOf(rows), { 1: { [LD]: ['BBB', 1, 5, 1, 0, 0, '', 0, ''] } }, LD);
  assert.deepStrictEqual(slotsOf(x), { On: 7, Ir: 8, Free: 6 });
  assert.deepStrictEqual([PlanLineup.options(x, 'On'), PlanLineup.options(x, 'Ir')], [[], []]);
});

test('plan lineup: no more slots than the limit if the roster on ESPN has changed', () => {
  const rows = [...fill(2, 5, 5), ['G3', 5, 1, 7, '', 0]];
  assert.deepStrictEqual(slotsOf(planDay(rows, { G3: 5 })), { p5s5t1n0: 5, p5s5t1n1: 5, G3: 7 });   // both places are taken
  assert.strictEqual(slotsOf(planDay(rows, { G3: 5, p5s5t1n0: 7 })).G3, 5);
  assert.strictEqual(slotsOf(planDay(rows, { G3: 5, Gone: 7 })).G3, 7);   // the one he replaced has left the roster
});

test('plan lineup: a dropped player frees his slot, an added one takes a free slot', () => {
  const rows = [...fill(2, 5, 5), ['G3', 5, 1, 7, '', 0]], players = planOf(rows);
  Object.assign(players[0], { dropped: true, dropFrom: '2026-12-25' });
  players.push({ name: 'New', pos: 2, team: 1, ir: false, added: true, dropped: false, from: '2026-12-25' }, { name: 'Late', pos: 2, team: 1, added: true, from: '2026-12-27' });
  const x = planDay(rows, { G3: 5 }, players);
  assert.deepStrictEqual(slotsOf(x), { p5s5t1n1: 5, G3: 5, New: 3 });
  assert.deepStrictEqual([x.gone.map(r => r.name), x.byName.get('New').espn, x.byName.get('New').moved], [['p5s5t1n0'], null, false]);
  assert.deepStrictEqual(PlanLineup.moves(x), { G3: 5, New: 3 });   // kept until he is on the ESPN roster
  assert.strictEqual(slotsOf(planDay(rows, { New: 7 }, players)).New, 7);   // benched on purpose: stays there
  const ir = planOf(rows); Object.assign(ir[0], { ir: true, ir0: false, irAt: LD });
  assert.strictEqual(slotsOf(planDay(rows, {}, ir)).p5s5t1n0, 8);   // a planned IR move
  Object.assign(ir[0], { irAt: undefined, irCarried: true });
  assert.strictEqual(slotsOf(planDay(rows, {}, ir)).p5s5t1n0, 8);   // planned on an earlier week
});

test('seat players: those who play are in slots, the others stay, UTIL is freed for another position', () => {
  const rows = [...fill(8, 2, 3), ['Idle', 2, 2, 3, '', 0], ['Hurt', 2, 1, 7, 'OUT', 0], ['Bn', 2, 1, 7, '', 0], ...fill(2, 4, 6), ...fill(1, 4, 4), ['Bn2', 2, 1, 7, '', 0]];
  const x = planDay(rows);
  PlanLineup.fill(x);
  const s = slotsOf(x);
  assert.deepStrictEqual([s.Bn, s.Idle, s.Hurt, s.Bn2], [3, 7, 7, 6]);   // Bn2: a defenseman left UTIL for D
  assert.deepStrictEqual([x.real, x.lost.length, Object.keys(PlanLineup.moves(x)).length], [x.best, 0, 4]);
  const again = PlanLineup.moves(x); PlanLineup.fill(x);
  assert.deepStrictEqual(PlanLineup.moves(x), again);
});

test('seat players: always gives the most games and never exceeds the slots', () => {
  let seed = 7;
  const rnd = n => (seed = seed * 48271 % 2147483647) % n, cap = { F: 9, D: 6, U: 2, G: 2 };
  for (let t = 0; t < 400; t++) {
    const left = { ...cap }, rows = [];
    for (let i = 0; i < 26; i++) {
      const pos = [2, 2, 4, 5][rnd(4)], own = { 2: 'F', 4: 'D', 5: 'G' }[pos], kind = [own, pos === 5 ? 'G' : 'U', 'bench'][rnd(3)];
      const slot = kind !== 'bench' && left[kind] ? (left[kind]--, { F: 3, D: 4, U: 6, G: 5 }[kind]) : 7;
      rows.push(['x' + i, pos, 1 + rnd(2), slot, rnd(8) ? '' : 'OUT', 0]);
    }
    const x = planDay(rows), best = x.best;
    PlanLineup.fill(x);
    const n = { F: 0, D: 0, U: 0, G: 0, bench: 0 };
    x.rows.forEach(r => { n[EspnLineup.kind(r.slot)]++; });
    assert.ok(Object.keys(cap).every(k => n[k] <= cap[k]), 'over the limit');
    assert.deepStrictEqual([x.real, x.best], [best, best]);
    assert.deepStrictEqual(slotsOf(planDay(rows, PlanLineup.moves(x))), slotsOf(x));
  }
});

test('lineup moves: storage, past days, what is done on ESPN is forgotten', () => {
  const m = new LineupMoves({ [LD]: { A: 3, B: 'x', C: 99 }, '2026-12-20': { A: 7 }, bad: { A: 3 }, '2026-12-21': null });
  assert.deepStrictEqual(m.toJSON(), { [LD]: { A: 3 }, '2026-12-20': { A: 7 } });
  m.dropPast('2026-12-21');
  m.set(LD, { A: 3, B: 7, New: 3 });
  m.settle(LD, [['A', 2, 1, 3, '', 0], ['B', 2, 1, 3, '', 0]]);
  assert.deepStrictEqual(m.toJSON(), { [LD]: { B: 7, New: 3 } });
  m.clear([LD]);
  assert.deepStrictEqual([m.toJSON(), new LineupMoves(null).toJSON(), new LineupMoves([1]).toJSON()], [{}, {}, {}]);
  assert.deepStrictEqual(PlanRepository.fromRaw({ _lineup: { [LD]: { A: 3 } } }), {});   // not taken for a week's plan
});

test('sending to ESPN: only the lineup moves, the rest with a reason', () => {
  const rows = [['A', 2, 1, 7, '', 11], ['B', 2, 2, 3, '', 12], ['On', 2, 3, 7, '', 13], ['Ir', 4, 1, 8, 'IR', 14], ['NoId', 4, 1, 7, '', null]];
  const players = planOf(rows); Object.assign(players[3], { ir: false, ir0: true, irAt: '2026-12-24' });
  players.push({ name: 'New', pos: 2, team: 1, added: true, from: '2026-12-25' });
  const moves = { A: 3, B: 7, On: 3, Ir: 4, NoId: 4, New: 3 }, d = lineupData(rows, { 3: { [LD]: ['X', 1, 5, 1] } });
  d.schedule = new Schedule({ 1: ['AAA', [LD]], 2: ['BBB', []], 3: ['CCC', [LD]] });
  const u = EspnUpdate.day(PlanLineup.day(d, players, LD, LD, '2026-12-21', moves), moves);
  assert.deepStrictEqual(u.changes, [{ id: 11, name: 'A', from: 7, to: 3 }, { id: 12, name: 'B', from: 3, to: 7 }]);
  assert.deepStrictEqual(u.skipped.map(s => s.name), ['On', 'Ir', 'NoId', 'New']);
  assert.deepStrictEqual(EspnUpdate.body([u]), { days: { [LD]: [{ id: 11, from: 7, to: 3 }, { id: 12, from: 3, to: 7 }] } });
});

test('sending to ESPN: a day is not sent while a player dropped in the plan holds the slot on ESPN', () => {
  const rows = [['Old', 5, 1, 5, '', 1], ['G2', 5, 1, 5, '', 2], ['G3', 5, 1, 7, '', 3]], players = planOf(rows), moves = { G3: 5 };
  Object.assign(players[0], { dropped: true, dropFrom: '2026-12-25' });
  const u = EspnUpdate.day(planDay(rows, moves, players), moves);
  assert.ok(u.changes.length === 1 && u.blocked.includes('Old') && u.blocked.includes('G'));
  assert.strictEqual(EspnUpdate.day(planDay(rows), {}).blocked, '');
  const html = EspnUpdateDialog.dayHtml(u, true);
  assert.ok(!html.includes('checkbox') && html.includes('Не будет отправлено'));
  assert.ok(EspnUpdateDialog.dayHtml({ ...u, blocked: '' }, true).includes('G3: Bench → <b>G</b>'));
  assert.ok(EspnUpdateDialog.dayHtml(u, true, { error: '<b>x' }).includes('Не применено: &lt;b&gt;x'));
  assert.deepStrictEqual([1, 2, 5, 11, 21, 112].map(EspnUpdateDialog.plural), ['изменение', 'изменения', 'изменений', 'изменений', 'изменение', 'изменений']);
});

test('sending to ESPN: the window shows all matchups, not only the open one, the last matchup is sent first', async () => {
  const day = (iso, blocked = '') => ({ iso, changes: [{ id: 1, name: 'A', from: 3, to: 7 }], skipped: [], blocked, lost: [] });
  const week = start => ({ start, week: new Week(start, cal), error: '' }), sent = [], shown = [];
  const dlg = Object.create(EspnUpdateDialog.prototype);
  const lineups = Object.fromEntries(['2026-12-21', '2026-12-28', '2027-01-04'].flatMap(s => new Week(s, cal).days.map(d => [d.iso, []])));
  Object.assign(dlg, { busy: false, off: new Set(), _draw: (body, buttons) => shown.push(body + buttons), _focusCancel: () => {},
    weeks: [{ ...week('2026-12-21'), days: [] }, { ...week('2026-12-28'), days: [day('2026-12-28'), day('2027-01-02', 'занят')] }, { ...week('2027-01-04'), days: [day('2027-01-10')] }],
    app: { today: '2026-12-27', data: { teamName: 'T', lineups }, openPlans: () => [], refreshLineups: async () => ({}),
      liveApi: { updateLineup: async b => { sent.push(Object.keys(b.days)); if (sent.length === 3) throw new Error('сбой'); return { days: Object.fromEntries(Object.keys(b.days).map(k => [k, { ok: 1 }])) }; } } } });
  dlg._review();
  assert.ok(!shown[0].includes('Тур 13') && shown[0].includes('Тур 14') && shown[0].includes('Тур 15') && shown[0].includes('Обновить на ESPN: 2 изменения'));
  await dlg.send();
  assert.deepStrictEqual(sent, [['2027-01-10'], ['2026-12-28']]);   // the blocked day stays
  assert.ok(!shown[2].includes('Проверить снова'));
  await dlg.send();                                                  // the first request fails: the other is not sent
  assert.strictEqual(sent.length, 3);
  assert.ok(shown[4].includes('Ошибка: сбой') && shown[4].includes('не отправлялось') && shown[4].includes('могло примениться'));
  dlg.off.add('2027-01-10');
  dlg._review();
  assert.ok(shown[5].includes('Обновить на ESPN: 1 изменение<') && !/data-euweek="2027-01-04" checked/.test(shown[5]));
});

test('sending to ESPN: a slot is not freed for a player who is not there yet', () => {
  const f = 'ABCDEFGHI'.split('').map((n, i) => [n, 2, 1, 3, '', i + 1]), u = [['U1', 2, 1, 6, '', 11], ['U2', 2, 1, 6, '', 12]];
  const add = { name: '<New', pos: 2, team: 1, added: true };
  const send = (rows, act, players = [...planOf(rows), add]) => {
    const d = planDay(rows, {}, players); act(d);
    const m = PlanLineup.moves(d); return EspnUpdate.day(planDay(rows, m, players), m);
  };
  const short = x => [x.changes.map(c => `${c.name}${c.from}${c.to}`), x.skipped.map(s => s.name), x.blocked];
  const full = [...f, ...u], x = send(full, d => assert.ok(PlanLineup.move(d, '<New', 3, 'A')));
  assert.deepStrictEqual(short(x), [[], ['<New', 'A'], '']);          // A plays: he keeps his place until New is there
  assert.ok(!x.lost.includes('A'));                                    // so he is not left on the bench
  assert.ok(x.skipped[1].why.includes('место в плане занимает <New'));
  assert.ok(EspnUpdateDialog.dayHtml(x, true).includes('занимает &lt;New'));
  // through UTIL: A to UTIL, U1 to the bench, New to F: both stay
  const chain = send(full, d => { PlanLineup.move(d, 'A', 6, 'U1'); PlanLineup.move(d, '<New', 3, 'U1'); });
  assert.deepStrictEqual(short(chain), [[], ['<New', 'U1', 'A'], '']);
  // another player takes a place as well: that swap is sent
  const both = [...full, ['Z', 2, 1, 7, '', 20]];
  const y = send(both, d => { PlanLineup.move(d, '<New', 3, 'A'); PlanLineup.move(d, 'Z', 3, 'B'); });
  assert.deepStrictEqual(short(y), [['B37', 'Z73'], ['<New', 'A'], '']);
  // a player without a game may leave, and so may one the user benches while there is room
  const idle = [['A', 2, 3, 3, '', 1], ...full.slice(1)];
  assert.deepStrictEqual(short(send(idle, d => PlanLineup.move(d, '<New', 3, 'A')))[0], ['A37']);
  assert.deepStrictEqual(short(send(f.slice(0, 5), d => PlanLineup.move(d, 'A', 7)))[0], ['A37']);
  // on the ESPN roster at last: the whole swap goes
  assert.deepStrictEqual(short(send([...full, ['<New', 2, 1, 7, '', 30]], d => PlanLineup.move(d, '<New', 3, 'A'), planOf([...full, ['<New', 2, 1, 7]])))[0], ['A37', '<New73']);
});

test('lineup moves: if the slot on ESPN has changed since, ESPN is right', () => {
  const m = new LineupMoves(), row = (name, slot) => [name, 4, 1, slot, '', 1];
  m.set(LD, { Walker: 7, Same: 7, New: 3 }, { Walker: 6, Same: 6, New: null });
  assert.deepStrictEqual(m.toJSON(), { [LD]: { Walker: [7, 6], Same: [7, 6], New: 3 } });
  const saved = new LineupMoves(JSON.parse(JSON.stringify(m)));
  // Walker was in UTIL when he was benched in the plan, now he is in D; New has just come to ESPN's bench
  assert.deepStrictEqual(saved.settle(LD, [row('Walker', 4), row('Same', 6), row('New', 7)]), [{ name: 'Walker', slot: 7, espn: 4 }]);
  assert.deepStrictEqual(saved.toJSON(), { [LD]: { Same: [7, 6], New: 3 } });
  assert.deepStrictEqual(saved.settle(LD, [row('Same', 7)]), []);   // made on ESPN: done, nothing to tell
  assert.deepStrictEqual(saved.day(LD), { New: 3 });
  const old = new LineupMoves({ [LD]: { Walker: 7 } });              // saved before the slot was remembered: stays
  assert.deepStrictEqual([old.settle(LD, [row('Walker', 4)]), old.toJSON()], [[], { [LD]: { Walker: 7 } }]);
  const x = planDay([['A', 2, 1, 7, '', 1]], { A: 3 }, [...planOf([['A', 2, 1, 7]]), { name: 'P', pos: 2, team: 1, added: true }]);
  assert.deepStrictEqual(PlanLineup.espnSlots(x), { A: 7 });
  assert.strictEqual(LineupBar.staleHtml([]), '');
  assert.ok(LineupBar.staleHtml([{ iso: LD, name: '<A', slot: 7, espn: 4 }]).includes('&lt;A, Сб 26 декабря (в плане Bench, на ESPN D)'));
});

test('plan: whether there is anything to undo with the reset button', () => {
  const changed = (...rows) => new WeekPlan(rows.map(r => ({ name: 'A', pos: 2, team: 1, ir: false, ir0: false, added: false, dropped: false, ...r }))).changed;
  assert.deepStrictEqual([changed(), changed({}), changed({ carried: true }), changed({ dropped: true, locked: true })], [false, false, false, false]);
  assert.deepStrictEqual([changed({}, { added: true }), changed({ dropped: true }), changed({ ir: true, irAt: LD })], [true, true, true]);
});

test('slot menu and the bar above the table: texts and escaping', () => {
  const rows = [...fill(2, 5, 5, 2), ['G"3', 5, 1, 7, '', 0]], x = planDay(rows), html = SlotMenu.html(x.byName.get('G"3'), PlanLineup.options(x, 'G"3'), 'Сб');
  assert.ok(html.includes('вместо: p5s5t2n0 (нет игры)') && html.includes('data-swap="p5s5t2n1"'));
  assert.ok(LineupBar.text([x]).includes('есть место'));
  PlanLineup.move(x, 'G"3', 5, 'p5s5t2n0');
  assert.ok(LineupBar.text([x]).includes('слотов: <b>2</b>, дней: <b>1</b>'));
  assert.ok(SlotMenu.html(x.byName.get('p5s5t2n0'), PlanLineup.options(x, 'p5s5t2n0'), 'Сб').includes('data-swap="G&quot;3"'));
});

test('the day of a move: dropped, added, days off the roster', () => {
  const mon = '2026-12-28', wed = '2026-12-30', thu = '2026-12-31', tue = '2026-12-29';
  const on = (p, iso) => { const m = PlayerRules.moveOn(p, iso, mon); return [m.away, m.gone, m.move]; };
  const out = { dropped: true, dropFrom: wed }, added = { added: true, from: wed };
  assert.deepStrictEqual([tue, wed, thu].map(d => on(out, d)), [[false, false, ''], [true, true, 'out'], [true, true, '']]);
  assert.deepStrictEqual([tue, wed, thu].map(d => on(added, d)), [[true, false, ''], [false, false, 'in'], [false, false, '']]);
  // came and left in one week: hatched on both sides, only the days after the drop are "gone"
  const both = { from: tue, dropped: true, dropFrom: thu };
  assert.deepStrictEqual([mon, tue, wed, thu].map(d => on(both, d)), [[true, false, ''], [false, false, 'in'], [false, false, ''], [true, true, 'out']]);
  assert.deepStrictEqual(on({ dropped: true }, mon), [true, true, 'out']);   // no date: from the week's first day
  assert.deepStrictEqual(on({}, mon), [false, false, '']);
});

test('ESPN slots in the browser: only of the own team and only from today on', () => {
  const box = {}, had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: k => (k in box ? box[k] : null), setItem: (k, v) => { box[k] = v; } } });
  try {
    const repo = new LineupRepository(), rows = [['Old', 2, 1, 3, '', 1]];
    assert.deepStrictEqual(repo.load(8, '2026-12-28'), {});
    repo.save(8, { '2026-12-27': rows, '2026-12-28': rows, '2026-12-29': rows }, '2026-12-28');
    assert.deepStrictEqual(repo.load(8, '2026-12-28'), { '2026-12-28': rows, '2026-12-29': rows });
    assert.deepStrictEqual(repo.load(8, '2026-12-29'), { '2026-12-29': rows });
    assert.deepStrictEqual(repo.load(3, '2026-12-28'), {});
  } finally {
    if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete globalThis.localStorage;
  }
});

test('ESPN slots: the old ones are thrown away when the team changes', () => {
  const d = new LeagueData(), answer = tid => ({ roster: [], sk: [], g: [], teams: {}, start: '2026-12-21', tid });
  d.apply(answer(8));
  d.lineups = { '2026-12-28': [] };
  d.apply(answer(8));
  assert.deepStrictEqual(Object.keys(d.lineups), ['2026-12-28']);
  d.apply(answer(3));
  assert.deepStrictEqual(d.lineups, {});
});

// --- the NHL calendar ---
const calendarOf = (players, today = '2026-12-28', extra = {}) => {
  const week = new Week('2026-12-28', cal);
  const data = mkData({ 1: ['BOS', ['2026-12-27', '2026-12-28', '2026-12-30']], 2: ['BUF', ['2026-12-28', '2026-12-29']], 3: ['CGY', ['2026-12-29', '2026-12-30']] });
  data.games = { 1: { '2026-12-28': ['BUF', 1, 10], '2026-12-30': ['CGY', 0, 12] } };
  const calc = new SlotCalculator(week, data);
  return { data, week, calc, c: new NhlCalendar({ data, calc, week, players, today, ...extra }) };
};
const squad = (n, pos, team) => Array.from({ length: n }, (_, i) => ({ name: `${pos}-${team}-${i}`, pos, team }));

test('NhlCalendar: opponents, the second game in two days, light days, players of the teams', () => {
  const { c } = calendarOf([...squad(2, 1, 1), { name: 'Gone', pos: 1, team: 1, dropped: true }], '2026-12-29', { opponent: squad(1, 4, 2) });
  const bos = c.rows.find(r => r.id === 1), buf = c.rows.find(r => r.id === 2);
  assert.deepStrictEqual(bos.cells.map(x => x && [x.opp, x.home, x.second]), [['BUF', true, true], null, ['CGY', false, false], null, null, null, null]);
  assert.strictEqual(bos.cells[0].room, null);          // the 28th is over
  assert.deepStrictEqual([bos.games, bos.light, bos.gain.F, bos.mine.length], [2, 1, 1, 2]);
  assert.strictEqual(buf.cells[1].opp, '');             // the opponent is unknown, the game still shows
  assert.strictEqual(buf.theirs.length, 1);
  assert.deepStrictEqual(c.days.slice(0, 4).map(d => [d.games, d.open]), [[1, false], [1, true], [1, true], [0, false]]);
});

test('NhlCalendar: the gain is the same as for a free agent of that team', () => {
  const cases = [[], squad(11, 1, 1), squad(12, 4, 1), [...squad(9, 1, 1), ...squad(8, 4, 1)], [...squad(11, 1, 2), ...squad(3, 5, 1)]];
  cases.forEach(players => {
    const { c, calc } = calendarOf(players), base = calc.weekTotal(players);
    c.rows.forEach(r => [['F', 1], ['D', 4], ['G', 5]].forEach(([k, pos]) =>
      assert.strictEqual(r.gain[k], calc.weekTotal([...players, { name: 'new', pos, team: r.id, added: true, from: '2026-12-28' }]) - base, `${players.length} ${r.abbr} ${k}`)));
  });
  // forwards and UTIL are full: only a defenseman fits
  const bos = calendarOf(squad(11, 1, 1)).c.rows.find(r => r.id === 1);
  assert.deepStrictEqual([bos.gain.F, bos.gain.D, NhlCalendar.skaterGain(bos)], [0, 2, 2]);
});

test('NhlCalendar: how many of mine play and how many do not fit', () => {
  const day = players => { const d = calendarOf(players).c.days[0]; return [d.F + d.D, d.overSk, d.G, d.overG]; };
  assert.deepStrictEqual(day([...squad(11, 1, 1), ...squad(6, 4, 1), ...squad(2, 5, 1)]), [17, 0, 2, 0]);
  assert.deepStrictEqual(day([...squad(12, 1, 1), ...squad(7, 4, 1), ...squad(3, 5, 1)]), [19, 2, 3, 1]);
  assert.deepStrictEqual(day(squad(9, 4, 1)), [9, 1, 0, 0]);   // fewer than 17, but defensemen have only 6 + 2 slots
});

test('NhlCalendar: choosing by day and sorting', () => {
  const { c } = calendarOf(squad(1, 1, 3));
  const abbr = (...a) => c.list(...a).map(r => r.abbr);
  assert.deepStrictEqual(abbr(['2026-12-28']), ['BOS', 'BUF']);
  assert.deepStrictEqual(abbr(['2026-12-28', '2026-12-30']), ['BOS']);
  assert.deepStrictEqual(abbr([], 'mine'), ['CGY', 'BOS', 'BUF']);
  assert.deepStrictEqual(abbr([], 'name'), ['BOS', 'BUF', 'CGY']);
});

test('NhlOutlook: games by matchup from today on, light days, sorting', () => {
  const busy = '2027-01-05', teams = { 1: ['BOS', ['2026-12-28', '2026-12-30', busy, '2027-01-12']], 2: ['BUF', ['2026-12-30', busy, '2027-01-06']] };
  for (let i = 100; i < 116; i++) teams[i] = ['T' + i, [busy]];   // 18 teams play that day: not a light one
  const d = mkData(teams);
  d.dataEnd = '2027-01-12';                     // matchup 16 is not covered to its end
  d.roster = [{ name: 'A', pos: 1, team: 2 }, { name: 'B', pos: 1, team: 2, out: '2026-12-30' }];
  const o = new NhlOutlook(d, cal, '2026-12-29'), row = id => o.rows.find(r => r.id === id);
  assert.deepStrictEqual(o.weeks.map(w => [w.id, w.from]), [[14, '2026-12-29'], [15, '2027-01-04']]);
  assert.deepStrictEqual(row(1).cells.map(c => [c.games, c.light, c.heat]), [[1, 1, 1], [1, 0, 0]]);   // the 28th is over
  assert.deepStrictEqual(row(2).cells.map(c => [c.games, c.light, c.heat]), [[1, 1, 1], [2, 1, 1]]);
  assert.deepStrictEqual([row(2).games, row(2).light, row(2).mine], [3, 2, 1]);
  assert.deepStrictEqual(o.list().slice(0, 2).map(r => r.abbr), ['BUF', 'BOS']);
  assert.strictEqual(o.list('2027-01-04')[0].abbr, 'BUF');
  assert.strictEqual(o.list('name')[0].abbr, 'BOS');
});

test('WeekBoard: pucks by slot, the bench and the break', () => {
  const app = off => ({ today: '2026-12-29', defaultWeekStart: () => '2026-12-28', data: { isOffDay: () => off } });
  const c = { fF: 9, fD: 4, util: 1, fG: 2, played: 16, benchSk: 0, benchG: 1, freeSk: 3, freeG: 0 };
  const names = (g, n) => Array.from({ length: n }, (_, i) => g + i);
  const tips = { F: names('f', 9), D: names('d', 4), U: ['u "x"'], G: names('g', 2), bench: ['b'] };
  const day = { iso: '2026-12-29', dom: 29, wd: 'Вт' }, html = new WeekBoard(app(false)).dayHtml(day, c, tips);
  assert.strictEqual(html.split('class="pk on"').length - 1, 16);   // as many pucks as games in slots
  assert.strictEqual(html.split('class="pk"').length - 1, 3);       // free slots
  assert.ok(html.includes('today') && html.includes('<b>16</b> из 19') && html.includes('</i>1<span> на скамейке'));
  assert.ok(!html.includes('полно'));
  assert.ok(html.includes('data-tip="f8"') && html.includes('data-tip="u &quot;x&quot;"') && html.includes('class="wb-b" data-tip="b"'));
  const pause = new WeekBoard(app(true)).dayHtml(day, c, tips);
  assert.ok(pause.includes('Пауза в НХЛ') && !pause.includes('class="pk'));
});

test('SlotCalculator.seats: players by slot, the places on ESPN are kept, the numbers as in day()', () => {
  const week = new Week('2026-12-28', cal), calc = new SlotCalculator(week, mkData({ 1: ['AAA', ['2026-12-28']], 2: ['BBB', []] }));
  const mk = (g, pos, n) => Array.from({ length: n }, (_, i) => ({ name: g + i, pos, team: 1 }));
  const same = (P, kinds = {}) => {
    const s = calc.seats(P, 0, p => kinds[p.name] || ''), c = calc.day(P, 0);
    assert.deepStrictEqual([s.F.length, s.D.length, s.U.length, s.G.length, s.bench.length], [c.fF, c.fD, c.util, c.fG, c.benchSk + c.benchG]);
    assert.strictEqual(new Set(Object.values(s).flat()).size, calc.playing(P, 0).length);   // everyone once
    return Object.fromEntries(Object.entries(s).map(([k, l]) => [k, l.map(p => p.name)]));
  };
  const P = [...mk('f', 2, 11), ...mk('d', 4, 7), ...mk('g', 5, 3), { name: 'idle', pos: 2, team: 2 }];
  // f0 in UTIL and f1, g0 on the bench on ESPN: f0 stays in UTIL, f1 and g0 are the last in line
  const s = same(P, { f0: 'U', f1: 'bench', g0: 'bench' });
  assert.ok(s.U.includes('f0') && s.bench.includes('f1') && s.bench.includes('g0'));
  // room everywhere: a player from UTIL and a benched one take the free slots of their position
  assert.deepStrictEqual(same(mk('f', 2, 3), { f0: 'U', f1: 'bench', f2: 'F' }).F, ['f2', 'f0', 'f1']);
  for (let f = 0; f < 13; f++) for (let d = 0; d < 9; d++) same([...mk('f', 2, f), ...mk('d', 4, d)], { f0: 'U', f1: 'U', d0: 'U', d1: 'bench' });
});

test('WeekBoard: the tooltip with the opponent and the slot on ESPN', () => {
  assert.strictEqual(WeekBoard.tip('A', 'MTL', ['BOS', 1], ''), 'A · MTL vs BOS');
  assert.strictEqual(WeekBoard.tip('A', 'PIT', ['OTT', 0], 'только в плане'), 'A · PIT @OTT · только в плане');
  assert.strictEqual(WeekBoard.tip('A', 'PIT', undefined, ''), 'A · PIT');
  const data = mkData({ 1: ['AAA', ['2026-12-28']] });
  data.lineups = { '2026-12-28': [['One', 2, 1, 0, '', 1], ['Two', 2, 1, 7, '', 2]] };
  const P = [{ name: 'Two', pos: 2, team: 1 }, { name: 'One', pos: 2, team: 1 }, { name: 'New', pos: 2, team: 1, added: true }];
  const week = new Week('2026-12-28', cal), app = { today: '2026-12-25', data, plan: { players: P }, calc: new SlotCalculator(week, data) };
  app.lineupDay = iso => PlanLineup.day(data, P, iso, app.today, week.firstIso);
  assert.deepStrictEqual(new WeekBoard(app).tipsFor('2026-12-28', 0).F, ['One · AAA', 'New · AAA · только в плане', 'Two · AAA · на ESPN: Bench']);
  data.lineups = {};   // not loaded: names without notes
  assert.deepStrictEqual(new WeekBoard(app).tipsFor('2026-12-28', 0).F, ['Two · AAA', 'One · AAA', 'New · AAA']);
  assert.strictEqual(WeekBoard.dayTip({ F: ['a'], D: [], U: ['b'], G: [], bench: ['c'] }), 'F: a\nUTIL: b\nBench: c');
});

test("owner's log: rows by matchup, from the running one to the later ones", () => {
  const log = [
    { t: 3, day: '2027-01-09', mv: [['<A', 3, 7], ['B', 7, 8]] },
    { t: 2, day: '2026-12-26', add: ['C'], drop: ['D'], how: 'fa' },
    { t: 1, day: '2026-12-14', mv: [['E', 7, 3]] }];
  const g = OwnerLog.groups(log, ['2026-12-21', '2026-12-28', '2027-01-04'], cal);
  assert.deepStrictEqual(g.map(x => [x.start, x.rows.length]), [['2026-12-21', 1], ['2026-12-28', 0], ['2027-01-04', 2]]);
  assert.deepStrictEqual(g[2].rows.map(OwnerLog.text), ['<b>&lt;A</b> F → Bench', '<b>B</b> Bench → IR']);
  assert.strictEqual(OwnerLog.text(g[0].rows[0]), 'Добавлен <b>C</b>, убран <b>D</b>');
  assert.strictEqual(OwnerLog.note(g[0].rows[0]), 'Сб 26 декабря · свободный агент');
  const row = (add, drop, how) => ({ kind: 'roster', day: '2026-12-26', t: 1, add, drop, how });
  assert.strictEqual(OwnerLog.text(row(['A', 'B'], ['C'], 'tr')), 'Получены <b>A</b>, <b>B</b>, отдан <b>C</b>');
  assert.strictEqual(OwnerLog.text(row([], ['C'], 'fa')), 'Убран <b>C</b>');
  const linked = OwnerLog.text(OwnerLog.rows({ t: 1, day: '2026-12-26', add: ['C'], drop: ['D'], how: 'fa', p: { C: 5 } })[0]);
  assert.ok(linked.includes('data-name="C" data-id="5"') && linked.endsWith('убран <b>D</b>'));   // a card only with an id
  const html = OwnerLog.html(g, cal);
  assert.ok(html.includes('Тур 14 (28 Декабря – 3 Января)</div><p class="note ow-none">Изменений нет') && !html.includes('<A'));
  const rows = only => OwnerLog.html(g, cal, only).split('class="ow-ev"').length - 1;
  assert.deepStrictEqual(['', 'roster', 'move'].map(rows), [3, 1, 2]);
  const roster = OwnerLog.html(g, cal, 'roster');   // only the matchups with adds and drops
  assert.ok(roster.includes('Тур 13') && !roster.includes('Тур 14') && !roster.includes('Тур 15') && !roster.includes('ow-none'));
  assert.strictEqual(OwnerLog.html(g.slice(1), cal, 'roster'), '<p class="note ow-none">Добавлений и отчислений нет</p>');
  assert.ok(OwnerLog.html(g, cal, 'move').includes('Тур 14 (28 Декабря – 3 Января)</div><p class="note ow-none">Перестановок нет'));
});

test("owner's log: an add made on a matchup's last day after the first game is in the next matchup", () => {
  const log = [{ t: 2, day: '2026-12-27', on: '2026-12-28', mv: [['A', 8, 7]], add: ['C'], drop: ['D'], how: 'fa' }, { t: 1, day: '2026-12-27', add: ['E'], how: 'fa' }];
  const g = OwnerLog.groups(log, ['2026-12-21', '2026-12-28'], cal);
  assert.deepStrictEqual(g.map(x => x.rows.map(r => r.kind + r.t)), [['move2', 'roster1'], ['roster2']]);   // the slots are for the day itself
  assert.strictEqual(OwnerLog.note(g[1].rows[0]), 'Вс 27 декабря, после начала матчей · свободный агент');
  assert.strictEqual(OwnerLog.note(g[0].rows[1]), 'Вс 27 декабря · свободный агент');
});

test("owner's results: the season record after each matchup, the chart with the running one", () => {
  const s = SeasonResults.build([[1, 'X', 6, 12, 2, -1], [2, '<Y', 12, 6, 2, 1], [3, 'Z', 9, 9, 2, 0], [4, 'X', 7, 9, 4, null]]);
  assert.deepStrictEqual(s.rows.map(x => [x.diff, x.record]), [[-6, '0–1'], [6, '1–1'], [0, '1–1–1'], [-2, '1–1–1']]);
  assert.deepStrictEqual([s.record, s.done], ['1–1–1', 3]);
  const html = SeasonResults.html(s);
  assert.ok(html.includes('&lt;Y') && !html.includes('<Y') && html.includes('class="now"') && html.includes('−6') && !html.includes('NaN'));
  assert.strictEqual(SeasonResults.build([]).record, '0–0');
  assert.ok(!SeasonResults.html(SeasonResults.build([])).includes('NaN'));
});

test('site errors: open ones on top, fixed ones at the end, old ones without a link to Cloudflare', () => {
  const now = Date.UTC(2026, 11, 25), e = (id, more) => ({ id, api: '/api/plans', status: 500, text: 'сбой <b>', n: 1, first: now, last: now, ray: 'r' + id, fixed: null, ...more });
  const html = SiteErrors.html([e(1, { n: 2 }), e(2, { last: now - 8 * 86400000 }), e(3, { fixed: now })], now);
  assert.ok(html.includes('сбой &lt;b&gt;') && html.includes('Планы · код 500 · 2 раза · впервые'));
  assert.ok(html.indexOf('data-error="2"') < html.indexOf('Исправлены · 1') && html.indexOf('Исправлены · 1') < html.indexOf('data-error="3"'));
  assert.strictEqual(html.split('dash.cloudflare.com').length - 1, 2);
  assert.ok(html.includes('data-error="1" data-last="' + now + '" data-fixed="1">Исправлено') && html.includes('data-fixed="">Вернуть'));
  assert.ok(SiteErrors.html([], now).includes('Неисправленных ошибок нет'));
  assert.deepStrictEqual([1, 3, 5, 12, 22].map(SiteErrors.times), ['1 раз', '3 раза', '5 раз', '12 раз', '22 раза']);
  assert.strictEqual(SiteErrors.where('/api/owner/log'), 'Панель владельца');
});

test('users: the visit in words, access, a hint without the key', () => {
  const now = new Date(2026, 11, 25, 12).getTime(), u = more => ({ email: 'a@x.ru', access: true, league: 'L', team: '<T', first: 1, last: now, ...more });
  assert.ok(SiteUsers.seen(u(), now).includes('сейчас на сайте'));
  assert.ok(SiteUsers.seen(u({ last: now - 3600000 }), now).startsWith('сегодня'));
  assert.ok(SiteUsers.seen(u({ last: now - 13 * 3600000 }), now).startsWith('вчера'));
  assert.ok(SiteUsers.seen(u({ last: now - 3 * 86400000 }), now).startsWith('3 дн. назад'));
  assert.ok(SiteUsers.seen(u({ last: null, team: null }), now).includes('ещё не входил'));
  assert.ok(SiteUsers.seen(u({ last: null }), now).includes('визитов ещё не записано'));
  const users = [u({ owner: true }), u({ access: false }), u({ team: null, last: null })];
  const html = SiteUsers.html({ users, access: 'ok' }, now);
  assert.ok(html.includes('&lt;T') && !html.includes('<T') && html.split('доступ закрыт').length === 2 && html.includes('команда не выбрана'));
  assert.deepStrictEqual([SiteUsers.count({ users, access: 'ok' }), SiteUsers.count({ users, access: 'off' })], [2, 3]);
  assert.ok(SiteUsers.note({ access: 'off' }).includes('CF_ACCESS_TOKEN') && SiteUsers.note({ access: 'код <403' }).includes('&lt;403'));
});

/** What the owner's tasks are built from: team 1 plays on December 26 and January 2. roster rows as in /api/data. */
const taskData = (roster, lu, raw = {}, status = {}) => {
  const data = new LeagueData();
  data.apply({ roster, sk: [['New', 2, 1, 5, '', 0, 50]], g: [], start: '2026-12-21', tid: 8, teams: { 1: ['AAA', ['2026-12-26', '2027-01-02']] } });
  data.lineups = lu;
  return { data, plans: PlanRepository.fromRaw(raw), moves: new LineupMoves(raw._lineup), status };
};
const TW = ['2026-12-21', '2026-12-28'], TODAY = '2026-12-25', SAT = '2026-12-26';
const tasksOf = d => OwnerTasks.build(d, TW, cal, TODAY, Date.UTC(2026, 11, 25));
const mate = (name, id, inj = '', ir = 0) => [name, 2, 1, ir, '', '', inj, id];
const inPlan = (name, more = {}) => ({ name, pos: 2, team: 1, ir: false, ir0: false, added: false, dropped: false, ...more });

test('tasks: a lineup move and an add only from the plan, what is done on ESPN goes away', () => {
  const roster = [mate('A', 1), mate('B', 2)], rows = (a, b) => ({ [SAT]: [['A', 2, 1, a, '', 1], ['B', 2, 1, b, '', 2]] });
  const raw = { '2026-12-21': { players: [inPlan('A'), inPlan('B', { dropped: true, dropFrom: '2026-12-27' }), inPlan('New', { id: 50, added: true, from: '2026-12-27' })] }, _lineup: { [SAT]: { A: [3, 7] } } };
  const { planned, todo } = tasksOf(taskData(roster, rows(7, 3), raw));
  assert.deepStrictEqual(planned.map(x => x.key).sort(), ['add|2026-12-21|New', 'drop|2026-12-21|B', 'mv|2026-12-26|A|3']);
  assert.deepStrictEqual(todo, []);   // A is on ESPN's bench, but the plan already seats him
  assert.deepStrictEqual(tasksOf(taskData(roster, rows(3, 3), raw)).planned.map(x => x.kind).sort(), ['add', 'drop']);
  // New came and B left on ESPN
  assert.deepStrictEqual(tasksOf(taskData([mate('A', 1), mate('New', 50)], {}, { ...raw, _lineup: {} })).planned, []);
});

test('tasks: on the bench with a free place, by day', () => {
  const lu = { [SAT]: [['A', 2, 1, 7, '', 1], ['B', 2, 1, 7, 'OUT', 2], ['C', 2, 1, 7, '', 3]], '2027-01-02': [['A', 2, 1, 3, '', 1]] };
  const d = taskData([mate('A', 1), mate('B', 2, 'OUT', 1), mate('C', 3)], lu);
  assert.deepStrictEqual(tasksOf(d).todo.map(x => [x.key, x.week, x.room]), [['bench|2026-12-26|A,C', '2026-12-21', 2]]);
});

test('tasks: on the bench when there is no place', () => {
  // three goalies for two slots
  const g = (name, id) => [name, 5, 1, 0, '', '', '', id], lu = c => ({ [SAT]: [['A', 5, 1, 5, '', 1], ['B', 5, 1, 5, '', 2], ['C', 5, 1, 7, c, 3]] });
  const roster = [g('A', 1), g('B', 2), g('C', 3)], keys = d => { const t = tasksOf(d); return [t.planned, t.todo, t.full].map(l => l.map(x => x.key)); };
  assert.deepStrictEqual(keys(taskData(roster, lu(''))), [[], [], ['full|2026-12-26|C']]);
  assert.deepStrictEqual(keys(taskData(roster, lu('OUT')))[2], []);
  // the plan drops him: no such line; it drops another goalie: there is room for him
  const plan = name => ({ '2026-12-21': { players: ['A', 'B', 'C'].map(n => inPlan(n, { pos: 5, ...(n === name ? { dropped: true, dropFrom: SAT } : {}) })) } });
  assert.deepStrictEqual(keys(taskData(roster, lu(''), plan('C'))).slice(1), [[], []]);
  assert.deepStrictEqual(keys(taskData(roster, lu(''), plan('A'))).slice(1), [['bench|2026-12-26|C'], []]);
  const html = OwnerTasks.html({ planned: [], todo: [], full: tasksOf(taskData(roster, lu(''))).full }, { calendar: cal, today: TODAY });
  assert.ok(html.includes('все места заняты') && html.includes('href="#plan/2026-12-21/2026-12-26"') && !html.includes('только в плане'));
});

test('tasks: a changed status, a place on IR and a healthy player on IR', () => {
  const now = Date.UTC(2026, 11, 25), day = 86400000;
  const roster = [mate('Dtd', 1, 'DTD'), mate('Old', 2, 'DTD'), mate('Hurt', 3, 'OUT'), mate('Well', 4, '', 1), mate('Fine', 5), mate('Same', 6, 'IR', 1)];
  const status = { Dtd: { was: '', t: now - day }, Old: { was: '', t: now - 8 * day }, Fine: { was: 'DTD', t: now - day } };
  assert.deepStrictEqual(tasksOf(taskData(roster, {}, {}, status)).todo.map(x => [x.name, x.canIR, x.back]), [['Dtd', false, false], ['Well', false, true]]);   // both IR slots are taken
  const todo = tasksOf(taskData(roster.slice(0, 4), {}, {}, status)).todo, hurt = todo.find(x => x.name === 'Hurt');
  assert.ok(hurt.canIR && hurt.t === null && OwnerTasks.text(hurt) === '<b>Hurt</b> <span class="ow-tag b">OUT</span>');
  assert.strictEqual(OwnerTasks.text(todo.find(x => x.name === 'Dtd')), '<b>Dtd</b> теперь <span class="ow-tag k">DTD</span>, был здоров');
  assert.ok(OwnerTasks.text(todo.find(x => x.name === 'Well')).includes('здоров, а стоит в IR'));
  const raw = { '2026-12-21': { players: [inPlan('Hurt', { ir: true, irAt: SAT })] } };
  const both = tasksOf(taskData([mate('Hurt', 3, 'OUT')], {}, raw));
  assert.deepStrictEqual([both.planned.map(x => x.key), both.todo], [['ir|2026-12-21|Hurt'], []]);   // one task, not two
});

test("owner's summary: score, today and notes, as on the main page", () => {
  const day = SAT, roster = [mate('Hurt', 1, 'IR'), mate('Fit', 2)], lu = {};
  ['2026-12-26', '2026-12-27'].forEach(iso => { lu[iso] = [['Hurt', 2, 1, 3, 'IR', 1], ['Fit', 2, 1, 3, '', 2]]; });
  const d = taskData(roster, lu);
  d.data.opp = { m: { 13: 5 }, t: { 5: { n: '<Opp', r: [['Foe', 2, 1, 3, '', 9]] } }, p: {} };
  const sum = () => OwnerSummary.build(d, OwnerTasks.build(d, TW, cal, day).weeks[0], cal, day);
  const s = sum(), html = OwnerSummary.html(s, { players: [] }, cal, day, d.data);
  assert.deepStrictEqual([s.today.me.sk, s.today.op.sk], [2, 1]);   // the plan's numbers do not depend on injuries
  assert.deepStrictEqual(s.notes, ['Hurt (IR) сейчас не играет, но стоит в слоте: Сб 26 декабря. Посадите его на скамейку или переведите в IR.']);
  assert.ok(html.includes('href="#score"') && html.includes('href="#vs"') && html.includes('2 : 1') && html.includes('&lt;Opp') && !html.includes('<Opp'));
  assert.deepStrictEqual([s.rink.split('class="pk on"').length - 1, s.hurt], [2, ['Hurt']]);   // today's rink: both play
  const note = id => OwnerSummary.noteHtml('Hurt (IR) <x', ['Hurt'], { idOf: () => id });
  assert.ok(note(7).startsWith('<button') && note(7).includes('data-id="7"') && note(7).endsWith(' (IR) &lt;x') && note(0) === 'Hurt (IR) &lt;x');
  d.moves = new LineupMoves({ [SAT]: { Hurt: [7, 3] } });           // benched in the plan
  assert.deepStrictEqual(sum().notes, []);
  d.data.lineups = {};                                              // not loaded: no false "all is well"
  assert.ok(sum().notes[0].includes('загружена не полностью'));
  d.data.opp = { m: {}, t: {}, p: {} };
  const empty = OwnerSummary.html(sum(), { error: '<E' }, cal, day);
  assert.ok(html.includes('Никого, кроме DTD') && empty.includes('&lt;E'));
  assert.ok(empty.includes('Соперник пока неизвестен') && empty.includes('today-card') && !empty.includes('href="#vs"'));   // the rink does not need an opponent
});

test("owner's summary: the injured by the date of return", () => {
  const p = (name, back, more = {}) => ({ name, inj: 'IR', since: '2026-12-04', back, season: false, ...more });
  const html = OwnerSummary.injuredHtml({ players: [p('Season', '', { season: true }), p('Unknown', '', { since: '' }), p('Later', '2027-01-04'), p('<Late', '2026-12-20')] }, TODAY);
  const text = html.replace(/<\/small>/g, ' ').replace(/<\/div><\/div>/g, '\n').replace(/<[^>]+>/g, '').trim().split('\n').map(x => x.trim());
  assert.deepStrictEqual(text, ['&lt;Late IRс 4 декабря ожидался 20 декабря', 'Later IRс 4 декабря ≈ 4 января', 'Unknown IRс — срок неизвестен', 'Season IRс 4 декабря до конца сезона']);
});

test('tasks: order, links to the matchup and the day, safe text', () => {
  const x = (kind, day, more = {}) => ({ kind, key: kind + day, week: '2026-12-21', day, name: '<X', from: 7, to: 3, blocked: '', due: day, ...more });
  const o = OwnerTasks.order({ planned: [x('mv', '2026-12-26'), x('add', '2026-12-27', { ot: '', wv: true })], todo: [x('bench', '2026-12-27', { names: ['<Y'], room: 1 }), x('inj', '2026-12-26', { inj: 'DTD', was: '', t: 5 })], full: [x('full', '2026-12-27', { names: ['<Z'] })] },
    { 'mv2026-12-26': 1, 'add2026-12-27': 2 });
  assert.deepStrictEqual([o.planned.map(q => q.t), o.todo.map(q => q.kind)], [[2, 1], ['inj', 'bench']]);
  const html = OwnerTasks.html(o, { calendar: cal, today: TODAY, league: 5, team: 8 });
  assert.ok(html.includes('href="#plan/2026-12-21/2026-12-26"') && html.includes('leagueId=5&teamId=8') && html.includes('тур 13') && html.includes('заявка на вейверы 27 декабря'));
  assert.ok(!html.includes('<X') && !html.includes('<Y') && html.split('только в плане').length === 3);
  assert.ok(OwnerTasks.html({ planned: [], todo: [], full: [] }, {}).includes('Задач нет'));
  const ctx = { calendar: cal, today: TODAY, league: 5, team: 8 }, rows = h => h.split('class="ow-ev').length - 1;
  assert.deepStrictEqual(['', 'planned', 'todo', 'full'].map(f => rows(OwnerTasks.html(o, ctx, f))), [5, 2, 2, 1]);
  assert.ok(!OwnerTasks.html(o, ctx, 'todo').includes('только в плане'));
  assert.ok(OwnerTasks.html({ planned: [], todo: o.todo, full: [] }, ctx, 'planned').includes('уже сделано на ESPN') && OwnerTasks.html({ planned: [], todo: [], full: [] }, {}, 'todo').includes('Задач нет'));
});

test('saving plans: a change undone at once is not sent to the server', () => {
  const real = [global.setTimeout, global.clearTimeout], sent = [];
  let waits = null;
  global.setTimeout = fn => { waits = fn; return 1; };
  global.clearTimeout = () => { waits = null; };
  try {
    const app = { live: true, plans: { w: 1 }, liveApi: { savePlans: b => { sent.push(JSON.parse(b).w); return new Promise(() => {}); } }, syncPanel: {} };
    const s = new PlanSync(app), set = w => { app.plans.w = w; s.push(); }, wait = () => { if (waits) { const fn = waits; waits = null; fn(); } };
    s.ready = true; s.last = s.body();
    set(2); set(1); wait();
    assert.deepStrictEqual(sent, []);
    set(2); wait(); set(1); wait();        // taken back while the first save is still on its way
    assert.deepStrictEqual(sent, [2, 1]);
    set(3); s.flush();                     // at once, not after the pause
    assert.deepStrictEqual([sent, waits], [[2, 1, 3], null]);
    s.flush();
    assert.strictEqual(sent.length, 3);
  } finally { [global.setTimeout, global.clearTimeout] = real; }
});

test('summary line: adds made on ESPN are shown apart from the planned ones', () => {
  const text = s => SummaryTiles.addsHtml(s).replace(/<[^>]*>/g, '');
  assert.strictEqual(text({ used: 2, planned: 3, adds: 5, limit: 5, addsOver: false }), 'добавлений 5/5 (на ESPN 2)');
  assert.ok(SummaryTiles.addsHtml({ used: 2, planned: 4, adds: 6, limit: 5, addsOver: true }).includes('<b class="bad">6/5</b>'));
});

test('transactions: filters by type, team and the reader\'s own dates, new ones, days', () => {
  const at = (d, h) => new Date(2026, 11, d, h).getTime();
  const tx = [
    { id: 'd', t: at(27, 1), h: 'tr', tm: 3, m: [[5, 3, 4], [6, 4, 3]] },
    { id: 'c', t: at(26, 23), h: '', tm: 2, m: [[4, 2, 0]] },
    { id: 'b', t: at(26, 9), h: 'wv', tm: 1, m: [[2, 1, 0], [3, 0, 1]] },
    { id: 'a', t: at(20, 9), h: 'fa', tm: 1, m: [[1, 0, 1]] }];
  const all = { kind: '', team: 0, from: '2026-12-20', to: '2026-12-27' };
  const ids = f => Transactions.filter(tx, { ...all, ...f }).map(x => x.id).join('');
  assert.deepStrictEqual([ids({}), ids({ kind: 'add' }), ids({ kind: 'drop' }), ids({ kind: 'trade' })], ['dcba', 'ba', 'cb', 'd']);
  assert.deepStrictEqual([ids({ team: 1 }), ids({ team: 4 }), ids({ team: 1, kind: 'drop' })], ['ba', 'd', 'b']);
  assert.deepStrictEqual([ids({ from: '2026-12-26', to: '2026-12-26' }), ids({ from: '2026-12-27' })], ['cb', 'd']);
  assert.deepStrictEqual(Transactions.moves(tx[2]).map(m => m.kind + m.id), ['add3', 'drop2']);
  assert.deepStrictEqual(Transactions.byDay(tx).map(d => [d.day, d.rows.length]), [['2026-12-27', 1], ['2026-12-26', 2], ['2026-12-20', 1]]);
  assert.deepStrictEqual([Transactions.countNew(tx, at(26, 9)), Transactions.countNew(tx, Transactions.newest(tx)), Transactions.newest([])], [2, 0, 0]);
  assert.deepStrictEqual(Transactions.defaultRange(at(27, 12)), { from: '2026-12-14', to: '2026-12-27' });
  assert.deepStrictEqual(Transactions.kinds({ h: 'tr', m: [] }), ['trade']);   // without keys ESPN hides the players of a trade
});

test('the latest transaction seen is kept with the plans and never goes back', async () => {
  let file = { w: { players: [] }, _tx: 500 };
  const app = { plans: {}, favorites: [], moves: {}, txSeen: 700, replacePlans() {}, syncPanel: { showPlansInfo() {} }, liveApi: { fetchPlans: async () => ({ plans: file, mt: 1 }) } };
  const s = new PlanSync(app);
  await s.load(true);
  assert.strictEqual(app.txSeen, 700);
  assert.strictEqual(JSON.parse(s.body())._tx, 700);
  file = { ...file, _tx: 900 };
  await s.load(true);
  assert.strictEqual(app.txSeen, 900);
  app.txSeen = 0;
  assert.ok(!('_tx' in JSON.parse(s.body())));
});

Promise.all(waiting).then(() => console.log('\nTests passed: ' + passed));
