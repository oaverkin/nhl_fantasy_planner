"""Сборка данных для страницы: состав, вейверы, расписание, статистика, добавления, история недели."""
import logging
import threading
import time
from datetime import datetime, timedelta, timezone

from .espn_client import EspnClient, EspnError
from .game_results import GameResults
from .matchup_score import MatchupScore
from .opponents import Opponents
from .scoring_periods import ScoringPeriods
from .settings import ET, FORECAST_DAYS, IR_SLOT_ID, WAIVER_STATUS, Settings
from .stats_packer import StatsPacker
from .utils import et_date
from .week_history import WeekHistory

log = logging.getLogger(__name__)


class PlannerDataBuilder:
    SKATER_SLOTS = [0, 1, 2, 4]
    GOALIE_SLOTS = [5]

    def __init__(self, settings: Settings, client: EspnClient, game_results: GameResults = None):
        self.s = settings
        self.client = client
        self.packer = StatsPacker(settings.season)
        self.game_results = game_results or GameResults()
        self.past = {}        # боксскоры и транзакции завершённых дней: не меняются, повторно не запрашиваем
        self.opp_rosters = {} # opponents' rosters: the current one is re-read every build, the others on the button
        self.acq_rule = None  # правило лимита добавлений из настроек лиги: перечитывается не при автообновлении
        # one build at a time: two tabs or windows must not query ESPN in parallel or touch the caches together
        self._lock = threading.Lock()
        self._last = None     # (time.monotonic(), key, data) of the last build, reused by auto-refreshes

    # an auto-refresh or page load gets the last result if it is this fresh; the refresh button always rebuilds
    REUSE_SECONDS = 300

    # насколько раньше текущего понедельника можно просить историю: прошлый матч длиной до 14 дней
    MAX_HISTORY_DAYS = 21

    def build(self, want_ids=(), hist_start=None, auto=False):
        """Data for the page. Builds run one at a time; with auto=True a result of the same request built less
        than REUSE_SECONDS ago is returned as is (another tab has just asked for it). See _build for the args."""
        key = (tuple(sorted(want_ids)), hist_start)
        with self._lock:
            if auto and self._last and self._last[1] == key and time.monotonic() - self._last[0] < self.REUSE_SECONDS:
                return self._last[2]
            data = self._build(want_ids, hist_start, auto)
            self._last = (time.monotonic(), key, data)
            return data

    def _build(self, want_ids=(), hist_start=None, auto=False):
        """want_ids: id игроков, запланированных к добавлению; для них проверяется, свободны ли они ещё.
        hist_start: с какой даты нужна история (статистика по дням, расстановки, сбросы, счёт матчей),
        обычно начало прошлого матча; по умолчанию с понедельника текущей недели.
        auto: автообновление страницы — настройки лиги берутся из памяти, если уже читались."""
        today = datetime.now(tz=ET).date()
        start = today - timedelta(days=today.weekday())       # неделя начинается с понедельника по ET
        end = start + timedelta(days=FORECAST_DAYS - 1)
        hs = hist_start if hist_start and start - timedelta(days=self.MAX_HISTORY_DAYS) <= hist_start <= start else start
        stats = {}
        schedule = self.client.pro_schedule()
        periods = ScoringPeriods(schedule)
        roster_resp = self.client.team_roster(periods.period_of(today))
        # состав на завтрашний игровой день: добавления и сбросы, сделанные после начала сегодняшних игр
        # (например, в воскресенье на следующий матч), ESPN проводит только с него
        next_resp = self._safely(lambda: self.client.team_roster(periods.period_of(today) + 1), None, "tomorrow's roster")
        latest = (roster_resp.get('status') or {}).get('latestScoringPeriod')
        history = WeekHistory(self.s, self.client, self.packer, periods, self._past_cache(periods, hs, latest))
        data = {
            'start': start.isoformat(),
            'hs': hs.isoformat(),
            'ts': datetime.now(timezone.utc).isoformat(),
            'tid': self.s.team_id,
            'tn': self._team_name(roster_resp),
            'acq': self._acquisitions(roster_resp),
            'roster': self._roster(roster_resp, stats, next_resp, today + timedelta(days=1)),
            'sk': self._free_agents(self.SKATER_SLOTS, self.SKATERS_LIMIT, stats),
            'g': self._free_agents(self.GOALIE_SLOTS, self.GOALIES_LIMIT, stats),
            'teams': self._schedule(schedule, hs, end),
            'st': stats,
        }
        # история не критична: при сбое страница работает без неё
        data['dr'] = self._safely(lambda: history.drops(latest, hs, today, self._roster_ids(roster_resp), stats), [], 'dropped players')
        data['ds'] = self._safely(lambda: history.day_stats(latest, hs, today), {}, 'stats by day')
        data['gm'] = self._safely(lambda: self.game_results.build(schedule, hs, end, today), {}, 'NHL game results')
        # правило лимита добавлений перечитывается при запуске сервера и по кнопке «Обновить»;
        # при неудаче остаётся прежнее. Сам лимит недели страница считает по свежему расписанию.
        if not auto or self.acq_rule is None:
            self.acq_rule = self._safely(self._acquisition_rule, None, 'league settings') or self.acq_rule
        data['acq'].update(self.acq_rule or {})
        cur = data['acq']['cur']
        # one request for the matchups of the week tabs: opponents and the category score both come from it
        matchups = self._safely(lambda: self.client.matchups(Opponents.periods(cur)), {}, 'league matchups') if cur else {}
        data['op'] = self._safely(lambda: Opponents(self.s, self.client, self.opp_rosters).build(
            cur, lambda ids: history.lineups(latest, hs, today, ids), matchups, refresh_all=not auto), {}, 'opponents')
        data['sc'] = self._safely(lambda: MatchupScore(self.s).build(cur, matchups), {}, 'matchup score')
        data['pa'], data['pt'] = self._safely(lambda: self._planned(want_ids, data, stats), ([], {}), 'planned players')
        return data

    def _past_cache(self, periods, hs, latest):
        """Кэш завершённых дней (период меньше latestScoringPeriod ESPN); дни раньше hs из него убираются."""
        first = periods.period_of(hs)
        if first is not None:
            for k in [k for k in self.past if k[1] < first]:
                del self.past[k]
        return self.past if latest else None

    @staticmethod
    def _safely(fn, default, what):
        """Optional part of the data: on failure the page gets the default, and the server window gets one
        warning line (the error text never holds the ESPN cookies). A bug here used to go unnoticed."""
        try:
            return fn()
        except EspnError as e:
            log.warning('ESPN: %s not loaded: %s', what, e)
        except Exception as e:
            log.warning('%s not loaded: %s: %s', what, type(e).__name__, e)
        return default

    # --- части ---
    def _my_team(self, resp):
        me = next((t for t in resp.get('teams', []) if t.get('id') == self.s.team_id), None)
        if not me:
            raise EspnError('Команда %s не найдена. Проверьте ключи и team_id.' % self.s.team_id)
        return me

    def _team_name(self, resp):
        me = self._my_team(resp)
        name = me.get('name') or ('%s %s' % (me.get('location', ''), me.get('nickname', ''))).strip()
        return name or ''

    def _acquisitions(self, resp):
        tc = self._my_team(resp).get('transactionCounter') or {}
        return {'cur': (resp.get('status') or {}).get('currentMatchupPeriod'),
                'used': tc.get('matchupAcquisitionTotals') or {}}

    def _acquisition_rule(self):
        """Правило лимита добавлений из настроек лиги: {'rate': число, 'pp': 1/0}.
        pp=1: rate добавлений за каждый игровой день матча (у нас 5/7), иначе rate на весь матч."""
        a = (self.client.league_settings().get('settings') or {}).get('acquisitionSettings') or {}
        rate = a.get('matchupAcquisitionLimit')
        if not isinstance(rate, (int, float)) or rate < 0:
            return {}                  # -1 или нет значения: лимита на матч нет или он неизвестен
        return {'rate': rate, 'pp': 1 if a.get('matchupLimitPerScoringPeriod') else 0}

    def _roster(self, resp, stats, next_resp=None, tomorrow=None):
        """[имя, позиция, команда НХЛ, IR 1/0, дата прихода, дата ухода]. Состав на сегодня плюс изменения,
        которые ESPN проведёт завтра: пришедший завтра получает дату прихода tomorrow, уходящий — дату ухода."""
        out, today_ids = [], set()
        for e in self._my_team(resp)['roster']['entries']:
            today_ids.add(e.get('playerId'))
            out.append(self._roster_row(e, stats))
        entries = self._next_entries(next_resp)
        if entries is None:
            return out
        next_ids = {e.get('playerId') for e in entries}
        day = tomorrow.isoformat()
        for row, e in zip(out, self._my_team(resp)['roster']['entries']):
            if e.get('playerId') not in next_ids:
                row.append(day)
        for e in entries:
            if e.get('playerId') not in today_ids:
                row = self._roster_row(e, stats)
                row[4] = day
                out.append(row)
        return out

    def _next_entries(self, next_resp):
        """Строки состава на завтра или None, если ответа нет (последний день сезона, ошибка)."""
        team = next((t for t in (next_resp or {}).get('teams', []) if t.get('id') == self.s.team_id), None)
        entries = ((team or {}).get('roster') or {}).get('entries')
        return entries if entries else None

    def _roster_row(self, e, stats):
        p = e['playerPoolEntry']['player']
        self._put_stats(stats, p)
        acquired = et_date(e['acquisitionDate']).isoformat() if e.get('acquisitionDate') else ''
        return [p['fullName'], p['defaultPositionId'], p['proTeamId'], 1 if e.get('lineupSlotId') == IR_SLOT_ID else 0, acquired]

    # Сколько свободных агентов брать по проценту владения. При 90 полевых отсекались
    # игроки с владением ниже ~5 % (например, Will Borgen с 4 %); 300 доходит примерно до 0,3 %.
    SKATERS_LIMIT = 300
    GOALIES_LIMIT = 50
    WAIVERS_LIMIT = 50   # на вейверах обычно несколько недавно сброшенных игроков

    def _free_agents(self, slots, limit, stats):
        """Первые limit по проценту владения плюс все игроки на вейверах: недавно сброшенный
        игрок с низким владением (например, 308-й по списку) иначе не попал бы в список."""
        entries = self.client.free_agents(slots, limit).get('players', [])
        seen = {e.get('id') for e in entries}
        for e in self.client.free_agents(slots, self.WAIVERS_LIMIT, (WAIVER_STATUS,)).get('players', []):
            if e.get('id') not in seen:
                seen.add(e.get('id'))
                entries.append(e)
        return [self._agent_row(e, stats) for e in entries]

    def _agent_row(self, entry, stats):
        q = entry['player']
        self._put_stats(stats, q)
        injury = {'OUT': 'OUT', 'INJURY_RESERVE': 'IR', 'DAY_TO_DAY': 'DTD'}.get(q.get('injuryStatus'), '')
        own = round(((q.get('ownership') or {}).get('percentOwned') or 0) * 10) / 10
        return [q['fullName'], q['defaultPositionId'], q['proTeamId'], own, injury,
                1 if entry.get('status') == WAIVER_STATUS else 0, entry.get('id') or q.get('id')]

    def _planned(self, want_ids, data, stats):
        """Запланированные игроки вне списков вейверов: ещё свободные (строки как у sk/g)
        и забранные чужими командами ({id: название команды})."""
        listed = {row[6] for row in data['sk'] + data['g']}
        ids = [i for i in want_ids if i not in listed]
        if not ids:
            return [], {}
        free, taken = [], {}
        for e in self.client.players_by_ids(ids).get('players', []):
            if e.get('status') in ('FREEAGENT', WAIVER_STATUS):
                free.append(self._agent_row(e, stats))
            elif e.get('onTeamId') and e['onTeamId'] != self.s.team_id:
                taken[str(e.get('id'))] = e['onTeamId']
                # игрок другой команды остаётся в плане (обмен): без статов страница показала бы «Статов нет»
                self._put_stats(stats, e.get('player') or {})
        if taken:
            taken = {k: self._team_label(v) for k, v in taken.items()}
        return free, taken

    SEARCH_LIMIT = 25

    def search(self, name):
        """Поиск по имени среди всех игроков лиги, кроме своих. Строки как у sk/g, восьмой элемент:
        название команды-владельца или '' у свободного агента. Делается только по запросу со страницы."""
        rows, stats = [], {}
        for e in self.client.search_players(name, self.SEARCH_LIMIT).get('players', []):
            owner = e.get('onTeamId') or 0
            if e.get('status') == 'ONTEAM' and owner == self.s.team_id:
                continue
            if e.get('status') not in ('FREEAGENT', WAIVER_STATUS, 'ONTEAM') or 'fullName' not in e.get('player', {}):
                continue
            row = self._agent_row(e, stats)
            rows.append(row + [self._team_label(owner) if e.get('status') == 'ONTEAM' else ''])
        return {'p': rows, 'st': stats}

    def _team_label(self, team_id):
        """Название команды лиги по id. Список команд запрашивается один раз за работу сервера."""
        if getattr(self, '_team_names', None) is None:
            self._team_names = {t.get('id'): t.get('name') or ('%s %s' % (t.get('location', ''), t.get('nickname', ''))).strip()
                                for t in self.client.teams()}
        return self._team_names.get(team_id) or 'команда %s' % team_id

    def _roster_ids(self, resp):
        return {e['playerId'] for e in self._my_team(resp)['roster']['entries'] if 'playerId' in e}

    def _schedule(self, schedule, start, end):
        teams = {}
        for t in schedule['settings']['proTeams']:
            days = set()
            for games in (t.get('proGamesByScoringPeriod') or {}).values():
                for g in games:
                    d = et_date(g['date'])
                    if start <= d <= end:
                        days.add(d.isoformat())
            if days:
                teams[str(t['id'])] = [t['abbrev'], sorted(days)]
        return teams

    def _put_stats(self, stats, player):
        packed = self.packer.pack(player)
        if packed is not None:
            stats[player['fullName']] = packed
