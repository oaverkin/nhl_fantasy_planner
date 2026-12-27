// Texts of the Telegram bot's messages (bot.js), in Telegram's HTML. Nothing is asked or kept here.
import { addDays, weekday } from './dates.js';

const SITE = 'https://nhl.averinteractive.com/';
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

// in the order of CATEGORY_IDS (matchup_score.js); near: the difference that still counts as a close category
const CATEGORIES = [['Голы'], ['Передачи'], ['Очки'], ['Плюс-минус', { near: 2 }], ['Штрафные минуты'], ['Очки в большинстве'],
  ['Очки в меньшинстве'], ['Победные голы'], ['Смены'], ['Среднее время на льду', { near: 30, show: minSec }], ['Хет-трики'], ['Броски'], ['Хиты'],
  ['Блоки'], ['Очки защитников'], ['Победы вратарей'], ['Сейвы'], ['Шатауты'], ['Коэффициент надёжности', { near: 0.2, show: (v) => v.toFixed(3) }],
  ['Процент сейвов', { near: 0.005, show: (v) => v.toFixed(4).replace(/^0/, '') }]];
const CLOSE_SHOWN = 6;

const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const link = (url, text) => `<a href="${esc(url)}">${esc(text)}</a>`;

/** Fractions of a second are dropped, as on ESPN. */
function minSec(v) { return `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`; }

/** plural(3, 'гол', 'гола', 'голов') -> 'гола' */
export function plural(n, one, few, many) {
  const t = n % 100, d = n % 10;
  return t > 10 && t < 20 ? many : d === 1 ? one : d > 1 && d < 5 ? few : many;
}
const GOALS = ['гол', 'гола', 'голов'], ASSISTS = ['передача', 'передачи', 'передач'];
const WINS = ['победа', 'победы', 'побед'], SHUTOUTS = ['шатаут', 'шатаута', 'шатаутов'], SAVES = ['сейв', 'сейва', 'сейвов'];
const many = (n, forms) => `${n} ${plural(n, ...forms)}`;
const some = (n, forms) => (n === 1 ? forms[0] : many(n, forms));

const playerLink = (id, name) => link(`https://www.espn.com/nhl/player/_/id/${id}`, name);
const wlt = (w) => w.join(':');

/** The value of a category; ESPN sends GAA as "Infinity" while the goalies have no minutes. */
const num = (v) => (Number.isFinite(+v) ? +v : 0);

/** "Блоки 24:23", mine first. */
function category(i, values) {
  const [, { show } = {}] = CATEGORIES[i], [a, b] = values.map((v) => num(v[i]));
  return show ? `${show(a)} : ${show(b)}` : `${a}:${b}`;
}

/** "2-й период" from the scoreboard's "12:31 - 2nd". */
function period(row) {
  const [state, , suffix, clock] = row;
  if (state === 2) return 'матч окончен';
  if (suffix) return suffix === 'SO' ? 'буллиты' : 'овертайм';
  if (/end/i.test(clock)) return 'перерыв';
  const n = /([123])(st|nd|rd)/.exec(clock || '');
  return n ? `${n[1]}-й период` : '';
}

/** "EDM 3:2 CGY, 2-й период", the player's team first; '' without a score. game: {id, h: [team id, abbreviation], a: the same}. */
export function gameLine(game, team, row) {
  if (!game || !row || !row[0]) return '';
  const home = game.h[0] === team, [own, other] = home ? [game.h, game.a] : [game.a, game.h];
  // the scoreboard knows better which side is home; a team it calls by another id is taken by side
  const mine = row[1][String(own[0])] || row[1][home ? 'home' : 'away'], theirs = row[1][mine && mine[1] ? 'away' : 'home'];
  if (!mine || !theirs) return '';
  return [link(`https://www.espn.com/nhl/game?gameId=${game.id}`, `${own[1]} ${mine[0]}:${theirs[0]} ${other[1]}`), period(row)].filter(Boolean).join(', ');
}

/** events: [{id, n, goalie, add: {g, a, w, so}, cut: the same, now: {g, a, sv}, was: {g}, where: gameLine}] -> a message. */
export function eventsText(events) {
  return events.map((e) => {
    const { add, cut } = e, who = playerLink(e.id, e.n), blocks = [];
    const today = `сегодня ${e.now.g}+${e.now.a}`;
    const under = (first) => [first, e.where].filter(Boolean).join(' · ');
    if (add.w || add.so) {
      const what = [add.w && 'победа', add.so && 'шатаут'].filter(Boolean).join(' и ');
      blocks.push(`🧤 <b>${who}: ${what}</b>\n${under(many(e.now.sv, SAVES))}`);
    }
    if (add.g || add.a) {
      const what = [add.g && some(add.g, GOALS), add.a && some(add.a, ASSISTS)].filter(Boolean).join(' и ');
      const hat = e.was.g < 3 && e.now.g >= 3 ? ' Хет-трик!' : '';
      blocks.push(`${add.g ? '🚨' : '🍎'} <b>${who}: ${what}${add.g ? '!' : ''}${hat}</b>\n${under(`С${today.slice(1)}`)}`);
    }
    const gone = [cut.g && some(cut.g, ['гол', ...GOALS.slice(1)]), cut.a && some(cut.a, ['передачу', ...ASSISTS.slice(1)]),
      cut.w && 'победу', cut.so && 'шатаут'].filter(Boolean);
    if (gone.length) blocks.push(`✏️ <b>${who}</b>: ${gone.join(' и ')} отменили${e.goalie ? '' : `, ${today}`}`);
    return blocks.join('\n\n');
  }).join('\n\n');
}

/** was: {w, r}, now: {w, v, r}: the score by categories as in MatchupScore. '' if no category has changed its leader. */
export function leadsText(was, now) {
  const lines = [];
  for (const [mark, result, what] of [['📈', 1, 'вы вышли вперёд'], ['📉', -1, 'соперник впереди'], ['🤝', 0, 'сравнялись']]) {
    now.r.forEach((r, i) => {
      if (r === result && was.r[i] !== r) lines.push(`${mark} <b>${CATEGORIES[i][0]}</b>: ${what}, ${category(i, now.v)}`);
    });
  }
  return lines.length ? `${lines.join('\n')}\nСчёт матча: <b>${wlt(now.w[0])}</b> (было ${wlt(was.w[0])})` : '';
}

/** Categories either side may still take, at most CLOSE_SHOWN. */
export function closeOnes(v) {
  return CATEGORIES.flatMap(([name, { near } = {}], i) => {
    const [a, b] = v.map((x) => num(x[i]));
    const limit = near ?? Math.max(1, 0.05 * Math.max(a, b));
    return (a || b) && Math.abs(a - b) <= limit ? [`${name.toLowerCase()} ${category(i, v)}`] : [];
  }).slice(0, CLOSE_SHOWN);
}

/** players: {id: {n, g, a, w, so}}; score: {w, v} or null; before: the score [W, L, T] when the first game started, or null. */
export function summaryText(day, players, score, before) {
  const all = Object.entries(players), sum = (k) => all.reduce((n, [, p]) => n + p[k], 0);
  const out = [`🏒 <b>Итог дня, ${+day.slice(8)} ${MONTHS[+day.slice(5, 7) - 1]}</b>`];
  if (score) out.push(`Счёт матча: <b>${wlt(score.w[0])}</b>${before ? ` (до игр было ${wlt(before)})` : ''}`);
  const total = [many(sum('g'), GOALS), many(sum('a'), ASSISTS)];
  if (sum('w')) total.push(many(sum('w'), WINS));
  if (sum('so')) total.push(many(sum('so'), SHUTOUTS));
  out.push('', all.length ? `<b>Мои игроки:</b> ${total.join(', ')}` : 'Мои игроки в этот день не играли');
  const best = all.filter(([, p]) => p.g + p.a + p.w + p.so).sort(([, x], [, y]) => y.g + y.a - x.g - x.a || y.g - x.g);
  if (best.length) {
    out.push(best.map(([id, p]) => `${playerLink(id, p.n)} ${[p.g + p.a && `${p.g}+${p.a}`, p.w && 'победа', p.so && 'шатаут'].filter(Boolean).join(', ')}`).join(' · '));
  }
  const close = score ? closeOnes(score.v) : [];
  if (close.length) out.push('', `<b>Близкие категории:</b> ${close.join(', ')}`);
  return out.join('\n');
}

export const matchupButton = (s, matchup) => ['Матч на ESPN',
  `https://fantasy.espn.com/hockey/boxscore?leagueId=${s.leagueId}&matchupPeriodId=${matchup}&seasonId=${s.season}&teamId=${s.teamId}`];

/** The plan at the day after the finished one. */
export function planButton(day) {
  const next = addDays(day, 1);
  return ['План на сайте', `${SITE}#plan/${addDays(next, -weekday(next))}/${next}`];
}
