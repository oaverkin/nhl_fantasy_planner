"""The page's data: puts together my team, free agents, the NHL schedule, week history, opponents and the score.
The parts live in their own modules; this one runs them in order, keeps the caches and the build lock."""
import logging
import threading
import time
from datetime import datetime, timedelta, timezone

from .espn_client import EspnClient, EspnError
from .game_results import GameResults
from .matchup_score import MatchupScore
from .my_team import MyTeam, acquisition_rule
from .opponents import Opponents
from .players import PlayerLists
from .scoring_periods import ScoringPeriods
from .settings import ET, FORECAST_DAYS, Settings
from .stats_packer import StatsPacker
from .week_history import WeekHistory

log = logging.getLogger(__name__)


class PlannerDataBuilder:
    def __init__(self, settings: Settings, client: EspnClient, game_results: GameResults = None):
        self.s = settings
        self.client = client
        self.packer = StatsPacker(settings.season)
        self.game_results = game_results or GameResults()
        self.players = PlayerLists(settings, client, self.packer)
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
        me = MyTeam(self.s, roster_resp, self.packer)
        latest = (roster_resp.get('status') or {}).get('latestScoringPeriod')
        history = WeekHistory(self.s, self.client, self.packer, periods, self._past_cache(periods, hs, latest))
        data = {
            'start': start.isoformat(),
            'hs': hs.isoformat(),
            'ts': datetime.now(timezone.utc).isoformat(),
            'tid': self.s.team_id,
            'tn': me.name,
            'acq': me.acquisitions(),
            'roster': me.roster(stats, next_resp, today + timedelta(days=1)),
            'sk': self.players.skaters(stats),
            'g': self.players.goalies(stats),
            'teams': periods.game_days(hs, end),
            'st': stats,
        }
        # история не критична: при сбое страница работает без неё
        data['dr'] = self._safely(lambda: history.drops(latest, hs, today, me.player_ids(), stats), [], 'dropped players')
        data['ds'] = self._safely(lambda: history.day_stats(latest, hs, today), {}, 'stats by day')
        data['gm'] = self._safely(lambda: self.game_results.build(schedule, hs, end, today), {}, 'NHL game results')
        # правило лимита добавлений перечитывается при запуске сервера и по кнопке «Обновить»;
        # при неудаче остаётся прежнее. Сам лимит недели страница считает по свежему расписанию.
        if not auto or self.acq_rule is None:
            self.acq_rule = self._safely(lambda: acquisition_rule(self.client), None, 'league settings') or self.acq_rule
        data['acq'].update(self.acq_rule or {})
        cur = data['acq']['cur']
        # one request for the matchups of the week tabs: opponents and the category score both come from it
        matchups = self._safely(lambda: self.client.matchups(Opponents.periods(cur)), {}, 'league matchups') if cur else {}
        data['op'] = self._safely(lambda: Opponents(self.s, self.client, self.opp_rosters).build(
            cur, lambda ids: history.lineups(latest, hs, today, ids), matchups, refresh_all=not auto), {}, 'opponents')
        data['sc'] = self._safely(lambda: MatchupScore(self.s).build(cur, matchups), {}, 'matchup score')
        data['pa'], data['pt'] = self._safely(lambda: self.players.planned(
            want_ids, {row[6] for row in data['sk'] + data['g']}, stats), ([], {}), 'planned players')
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

    def search(self, name):
        """Name search for the page (/api/search); see PlayerLists.search."""
        return self.players.search(name)
