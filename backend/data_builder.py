"""The page's data: puts together my team, free agents, the NHL schedule, week history, opponents and the score.
The parts live in their own modules; this one runs them in order, keeps the caches and the build lock."""
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from .espn_client import EspnClient, EspnError
from .game_results import GameResults
from .matchup_score import MatchupScore
from .my_team import MyTeam, acquisition_rule
from .opponents import Opponents
from .player_card import PlayerCard
from .players import PlayerLists
from .scoring_periods import ScoringPeriods
from .settings import ET, FORECAST_DAYS, Settings
from .stats_packer import StatsPacker
from .transactions import TransactionLog
from .week_history import WeekHistory

log = logging.getLogger(__name__)


class PlannerDataBuilder:
    def __init__(self, settings: Settings, client: EspnClient, game_results: GameResults = None):
        self.s = settings
        self.client = client
        self.packer = StatsPacker(settings.season)
        self.game_results = game_results or GameResults()
        self.players = PlayerLists(settings, client, self.packer)
        self.past = {}        # box scores and transactions of finished days: they never change, asked once
        self.opp_rosters = {} # opponents' rosters: the current one is re-read every build, the others on the button
        self.acq_rule = None  # acquisition limit rule from the league settings: not re-read on auto-refresh
        # one build at a time: two tabs or windows must not query ESPN in parallel or touch the caches together
        self._lock = threading.Lock()
        self._last = None     # (time.monotonic(), key, data) of the last build, reused by auto-refreshes
        self.schedule = None  # NHL schedule of the last build: the player card takes dates and opponents from it
        self.card = PlayerCard(settings, client, self.packer, self.players.team_label)
        self.log = TransactionLog(settings, client, self.players.league_teams)
        self._cards = {}      # {player id: (time.monotonic(), card)}
        self._cards_lock = threading.Lock()
        self._live = None     # (time.monotonic(), answer) of the last /api/live
        self._live_lock = threading.Lock()
        self._lineups = {}    # {date: (time.monotonic(), rows)}: my ESPN lineups for today and later (/api/lineups)
        self._lineups_lock = threading.Lock()

    # an auto-refresh or page load gets the last result if it is this fresh; the refresh button always rebuilds
    REUSE_SECONDS = 300

    # a player's card is asked again after this long: stats change during games
    CARD_SECONDS = 300

    # /api/live answers are shared for this long: several tabs polling during games ask ESPN once
    LIVE_SECONDS = 30

    # /api/lineups: at most this many days per request (the longest matchup), asked this many at a time
    MAX_LINEUP_DAYS = 14
    LINEUP_WORKERS = 4

    # how far before the current Monday history may be asked: the previous matchup is up to 14 days long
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
        """want_ids: ids of players planned to be added; checks whether they are still free.
        hist_start: the date history is needed from (stats by day, lineups, drops, matchup score),
        usually the start of the previous matchup; by default the Monday of the current week.
        auto: page auto-refresh — league settings come from memory if already read."""
        today = datetime.now(tz=ET).date()
        start = today - timedelta(days=today.weekday())       # the week starts on Monday, ET
        end = start + timedelta(days=FORECAST_DAYS - 1)
        hs = hist_start if hist_start and start - timedelta(days=self.MAX_HISTORY_DAYS) <= hist_start <= start else start
        stats = {}
        schedule = self.client.pro_schedule()
        self.schedule = schedule
        periods = ScoringPeriods(schedule)
        roster_resp = self.client.team_roster(periods.period_of(today))
        # roster for tomorrow's game day: adds and drops made after today's games started
        # (say on Sunday for the next matchup) are applied by ESPN only from that day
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
        # history is optional: if it fails, the page works without it
        data['dr'] = self._safely(lambda: history.drops(latest, hs, today, me.player_ids(), stats), [], 'dropped players')
        data['ds'] = self._safely(lambda: history.day_stats(latest, hs, today), {}, 'stats by day')
        data['od'] = self._safely(lambda: history.opponent_days(latest, hs, today), {}, "opponent's stats")
        data['gm'] = self._safely(lambda: self.game_results.build(schedule, hs, end, today), {}, 'NHL game results')
        # the acquisition limit rule is re-read at server start and on the refresh button;
        # if that fails, the old one stays. The week's limit itself is counted by the page from the fresh schedule.
        if not auto or self.acq_rule is None:
            self.acq_rule = self._safely(lambda: acquisition_rule(self.client), None, 'league settings') or self.acq_rule
        data['acq'].update(self.acq_rule or {})
        cur = data['acq']['cur']
        # one request for the matchups of the week tabs: opponents and the category score both come from it
        matchups = self._safely(lambda: self.client.matchups(Opponents.periods(cur)), {}, 'league matchups') if cur else {}
        data['op'] = self._safely(lambda: Opponents(self.s, self.client, self.opp_rosters, self.packer).build(
            cur, lambda ids: history.lineups(latest, hs, today, ids), matchups, refresh_all=not auto, stats=stats),
            {}, 'opponents')
        data['sc'] = self._safely(lambda: MatchupScore(self.s).build(cur, matchups), {}, 'matchup score')
        data['pa'], data['pt'] = self._safely(lambda: self.players.planned(
            want_ids, {row[6] for row in data['sk'] + data['g']}, stats), ([], {}), 'planned players')
        return data

    def _past_cache(self, periods, hs, latest):
        """Cache of finished days (period below ESPN's latestScoringPeriod); days before hs are dropped from it."""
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

    def player_card(self, player_id):
        """A player's card for the page (/api/player); see PlayerCard.build. Kept CARD_SECONDS:
        opening the same player again does not ask ESPN. Does not wait for a running build."""
        now = time.monotonic()
        with self._cards_lock:
            for k in [k for k, (t, _) in self._cards.items() if now - t >= self.CARD_SECONDS]:
                del self._cards[k]
            if player_id in self._cards:
                return self._cards[player_id][1]
        schedule = self.schedule or self.client.pro_schedule()
        self.schedule = schedule
        card = self.card.build(player_id, schedule, ScoringPeriods(schedule), datetime.now(tz=ET).date())
        with self._cards_lock:
            self._cards[player_id] = (time.monotonic(), card)
        return card

    def live(self):
        """Today's score while games are on (/api/live), for the page's NHL scores section:
        {'day': today, 'gm': {team: {today: game row}}, 'ds': {today: my game stats}, 'od': {today: the opponent's}}.
        Two requests: the public NHL scoreboard and ESPN's box score of today. Shared for LIVE_SECONDS;
        does not wait for a running build."""
        with self._live_lock:
            if self._live and time.monotonic() - self._live[0] < self.LIVE_SECONDS:
                return self._live[1]
            today = datetime.now(tz=ET).date()
            schedule = self.schedule or self.client.pro_schedule()
            self.schedule = schedule
            periods = ScoringPeriods(schedule)
            day = today.isoformat()
            out = {'day': day, 'gm': self._safely(lambda: self.game_results.today(schedule, today), {}, 'NHL game results'),
                   'ds': {}, 'od': {}}
            sp = periods.period_of(today)
            if sp is not None:
                box = self.client.box_score(sp)
                history = WeekHistory(self.s, self.client, self.packer, periods)
                for key, rows in (('ds', history.my_rows(box)), ('od', history.opponent_rows(box))):
                    if rows:
                        out[key][day] = rows
            self._live = (time.monotonic(), out)
            return out

    def lineups(self, start, end, auto=False):
        """My lineup as it is set on ESPN for each day from start to end (/api/lineups):
        {'lu': {date: [Opponents.roster_row rows]}}. Days before today are left out: their lineups come from the
        box scores in /api/data. One request per day; with auto=True days read less than REUSE_SECONDS ago are reused.
        A day ESPN did not answer for is left out; if no day was read, the error goes to the page."""
        today = datetime.now(tz=ET).date()
        last = min(end, start + timedelta(days=self.MAX_LINEUP_DAYS - 1))
        days = [start + timedelta(days=i) for i in range((last - start).days + 1)]
        days = [d for d in days if d >= today]
        with self._lineups_lock:
            for d in [d for d in self._lineups if d < today]:
                del self._lineups[d]
            now = time.monotonic()
            ask = [d for d in days if not (auto and d in self._lineups and now - self._lineups[d][0] < self.REUSE_SECONDS)]
            if ask:
                schedule = self.schedule or self.client.pro_schedule()
                self.schedule = schedule
                self._read_lineups(ask, ScoringPeriods(schedule))
            return {'lu': {d.isoformat(): self._lineups[d][1] for d in days if d in self._lineups}}

    def forget_lineups(self, days):
        """These days have just been changed on ESPN: the next /api/lineups reads them and all later ones again
        (ESPN may have copied the change to the days after)."""
        with self._lineups_lock:
            for d in [d for d in self._lineups if d >= min(days)]:
                del self._lineups[d]

    def _read_lineups(self, days, periods):
        """Reads the days into self._lineups; a day that failed is dropped from it, so nothing stale is shown."""
        def read(day):
            sp = periods.period_of(day)
            if sp is None:
                return None
            try:
                teams = self.client.team_roster(sp).get('teams', [])
            except EspnError as e:
                log.warning('ESPN: lineup for %s not loaded: %s', day.isoformat(), e)
                return e
            team = next((t for t in teams if t.get('id') == self.s.team_id), {})
            return [Opponents.roster_row(e) for e in (team.get('roster') or {}).get('entries', [])]

        with ThreadPoolExecutor(self.LINEUP_WORKERS) as pool:
            results = list(pool.map(read, days))
        for day, rows in zip(days, results):
            self._lineups.pop(day, None)
            if isinstance(rows, list) and rows:
                self._lineups[day] = (time.monotonic(), rows)
        if all(isinstance(r, EspnError) for r in results):
            raise results[0]

    def transactions(self, start, end):
        """The league's transactions made from start to end (/api/transactions); see TransactionLog.build.
        Does not wait for a running build."""
        schedule = self.schedule or self.client.pro_schedule()
        self.schedule = schedule
        return self.log.build(start, end, schedule, datetime.now(tz=ET).date())

    def search(self, name):
        """Name search for the page (/api/search); see PlayerLists.search."""
        return self.players.search(name)
