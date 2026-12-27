"""Moves my players between lineup slots on ESPN (bench included). It never adds, drops or trades players
(adds and drops: roster_writer.py, the only other module that changes anything there) and never touches IR. Used by the local server only, after the user
has confirmed the list of changes on the page (/api/espn/lineup)."""
import json
import threading
import urllib.error
import urllib.request
from datetime import date, datetime

from .espn_client import EspnError
from .scoring_periods import ScoringPeriods
from .settings import BENCH_SLOT_ID, ESPN_WRITE_API, ET, IR_SLOT_ID, LINEUP_SLOTS


class EspnRefused(EspnError):
    """ESPN has answered that it will not make the change: it was not made for sure."""


class EspnWriteClient:
    """POST of a transaction to ESPN's write host, as the ESPN site does it."""

    def __init__(self, settings, timeout=30):
        self.s = settings
        self.timeout = timeout
        self.url = '%s/segments/0/leagues/%s/transactions/' % (ESPN_WRITE_API.format(season=settings.season), settings.league_id)

    def post(self, body):
        req = urllib.request.Request(self.url, data=json.dumps(body).encode('utf-8'), method='POST', headers={
            'Cookie': 'espn_s2=%s; SWID=%s' % (self.s.espn_s2, self.s.swid),
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'X-Fantasy-Source': 'kona',
            'X-Fantasy-Platform': 'espn-fantasy-web',
            'User-Agent': 'Mozilla/5.0',
        })
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                r.read()   # what was really applied is read back from the roster
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                raise EspnRefused('ESPN отклонил ключи (%d). Обновите espn_s2 и SWID: удалите espn_config.json '
                                'и запустите программу заново.' % e.code)
            raise (EspnRefused if e.code < 500 else EspnError)('ESPN не принял изменения (%d)%s' % (e.code, self._reason(e)))
        except (urllib.error.URLError, OSError) as e:
            raise EspnError('Нет ответа ESPN: %s' % getattr(e, 'reason', e))

    @staticmethod
    def _reason(e):
        """ESPN's own explanation from the error answer, if there is one."""
        try:
            text = (json.loads(e.read().decode('utf-8')).get('messages') or [''])[0]
        except (ValueError, OSError, AttributeError, TypeError, LookupError):
            text = ''
        return ': %s' % str(text)[:200] if text else '.'


class LineupWriter:
    MAX_DAYS = 14

    def __init__(self, settings, client, writer=None):
        self.s = settings
        self.client = client                              # reads (EspnClient)
        self.writer = writer or EspnWriteClient(settings)
        self._lock = threading.Lock()                     # one update at a time

    @classmethod
    def parse(cls, body):
        """{date: [(player id, from slot, to slot)]} from the page's {'days': {date: [{id, from, to}]}}; ValueError if malformed."""
        days = body.get('days') if isinstance(body, dict) else None
        if not isinstance(days, dict) or not 0 < len(days) <= cls.MAX_DAYS:
            raise ValueError('нужны дни с изменениями')
        out = {}
        for iso, moves in days.items():
            if not isinstance(moves, list) or not 0 < len(moves) <= 40:
                raise ValueError('нет изменений на %s' % iso)
            rows = [tuple(m.get(k) for k in ('id', 'from', 'to')) if isinstance(m, dict) else () for m in moves]
            if not all(len(r) == 3 and all(type(x) is int for x in r) for r in rows) or len({r[0] for r in rows}) != len(rows):
                raise ValueError('непонятные изменения на %s' % iso)
            out[date.fromisoformat(iso)] = rows
        return out

    def apply(self, days):
        """Applies parsed days one by one: {date: {'ok': 1} or {'error': text}}; 'warn' next to 'ok' if the day after
        could not be kept as it was. A failed day does not stop the others.
        ESPN copies a day's lineup to the days after it that have none of their own, so the last day goes first
        (then its own lineup is already set) and _day puts back the day after."""
        with self._lock:
            periods = ScoringPeriods(self.client.pro_schedule())
            out = {}
            for day in sorted(days, reverse=True):
                try:
                    warn = self._day(day, days[day], periods)
                    out[day.isoformat()] = {'ok': 1, 'warn': warn} if warn else {'ok': 1}
                except EspnError as e:
                    out[day.isoformat()] = {'error': str(e)}
            return dict(sorted(out.items()))

    def _day(self, day, moves, periods):
        """Changes one day and leaves the day after as it was. Returns a warning if the latter failed, otherwise ''."""
        period = periods.period_of(day)
        if period is None or day < datetime.now(tz=ET).date():
            raise EspnError('Этот день уже прошёл или для него нет расписания.')
        entries, current, last = self._read(period)
        self._check(moves, entries)
        if period < current:
            raise EspnError('ESPN уже закрыл этот игровой день.')
        after = self._slots(period + 1) if period < last else None   # not read: nothing is sent
        failure = None
        try:
            self.writer.post(self._body(moves, period, current))
        except EspnError as e:
            failure = e   # after a lost connection the change may still have been made: the roster tells
        try:
            now = self._slots(period)
        except EspnError as e:
            raise failure or EspnError('Запрос отправлен, но проверить результат не удалось: %s Проверьте на сайте этот и следующие дни.' % e)
        if any(now.get(pid) != to for pid, _, to in moves):
            raise failure or EspnError('ESPN принял запрос, но слоты не поменялись. Проверьте этот день на сайте.')
        return self._keep(period + 1, after, current) if after else ''

    def _keep(self, period, before, current):
        """Puts the day back to its slots before the change of the day before it, if ESPN has copied that change here.
        From then on the day has its own lineup, and the days after it follow it again."""
        try:
            def copied():
                return [(pid, slot, before[pid]) for pid, slot in self._slots(period).items()
                        if before.get(pid, slot) != slot and IR_SLOT_ID not in (slot, before[pid])]
            moves = copied()
            if moves:
                try:
                    self.writer.post(self._body(moves, period, current))
                except EspnError:
                    pass   # the roster tells
                moves = copied()
        except EspnError:
            moves = True
        return 'ESPN мог перенести эти изменения и на следующие дни. Проверьте их.' if moves else ''

    def _slots(self, period):
        return {pid: e.get('lineupSlotId') for pid, e in self._read(period)[0].items()}

    def _read(self, period):
        """({player id: roster entry} of my team that day, ESPN's current period, the season's last one)."""
        resp = self.client.team_roster(period) or {}
        team = next((t for t in resp.get('teams', []) if t.get('id') == self.s.team_id), None)
        entries = ((team or {}).get('roster') or {}).get('entries') or []
        status = resp.get('status') or {}
        # the day's first game moves transactionScoringPeriod to the next day, but ESPN takes changes for latestScoringPeriod (409 otherwise)
        current = status.get('latestScoringPeriod') or status.get('transactionScoringPeriod')
        if not entries or not current:
            raise EspnError('ESPN не отдал состав на этот день.')
        return {e.get('playerId'): e for e in entries}, current, status.get('finalScoringPeriod') or 0

    @staticmethod
    def _check(moves, entries):
        """Refuses the day if ESPN's lineup is not the one the user has seen, or the move breaks the lineup rules."""
        slots = {pid: e.get('lineupSlotId') for pid, e in entries.items()}
        for pid, was, to in moves:
            e = entries.get(pid)
            if e is None or slots[pid] != was:
                raise EspnError('Расстановка на ESPN изменилась, пока окно было открыто. Проверьте изменения заново.')
            pool = e.get('playerPoolEntry') or {}
            name = (pool.get('player') or {}).get('fullName', pid)
            if pool.get('lineupLocked'):
                raise EspnError('%s: матч уже начался, ESPN не даст его переставить.' % name)
            if not all(s == BENCH_SLOT_ID or s in LINEUP_SLOTS for s in (was, to)) \
                    or to not in (pool.get('player') or {}).get('eligibleSlots', []):
                raise EspnError('%s: этот слот ему не подходит.' % name)
        slots.update({pid: to for pid, _, to in moves})
        for slot, limit in LINEUP_SLOTS.items():
            if sum(1 for s in slots.values() if s == slot) > limit:
                raise EspnError('Игроков в слоте больше, чем мест.')

    def _body(self, moves, period, current):
        # those going to the bench first: they make room for the others
        items = [{'playerId': pid, 'type': 'LINEUP', 'fromLineupSlotId': was, 'toLineupSlotId': to}
                 for pid, was, to in sorted(moves, key=lambda m: m[2] != BENCH_SLOT_ID)]
        return {'isLeagueManager': False, 'teamId': self.s.team_id, 'memberId': '{%s}' % self.s.swid.strip('{} '),
                'type': 'ROSTER' if period == current else 'FUTURE_ROSTER',
                'scoringPeriodId': period, 'executionType': 'EXECUTE', 'items': items}
