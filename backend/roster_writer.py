"""Adds free agents to my team on ESPN and drops my players for them (/api/espn/swaps). Used only after the user has
confirmed the list of swaps on the page. No waiver claims, no trades, no IR moves.
A swap is one ESPN transaction: the player is dropped only if the other one is added. A player may also be dropped alone."""
import threading
import time
from datetime import timedelta

from .espn_client import EspnError
from .lineup_writer import EspnRefused, EspnWriteClient
from .my_team import MyTeam
from .scoring_periods import ScoringPeriods
from .settings import WAIVER_STATUS
from .utils import team_name


class RosterWriter:
    MAX_SWAPS = 7            # each one is several requests, and the Worker may make only so many per answer
    READS = 3                # how many times the roster is read for a change ESPN has accepted
    PAUSE = 1.5              # seconds between them

    def __init__(self, settings, client, writer=None, sleep=time.sleep):
        self.s = settings
        self.client = client                              # reads (EspnClient)
        self.writer = writer or EspnWriteClient(settings)
        self.sleep = sleep
        self._lock = threading.Lock()                     # one update at a time

    @classmethod
    def parse(cls, body):
        """[(id to add or None, id to drop or None)] from the page's {'swaps': [{add, drop}]}; ValueError if malformed."""
        swaps = body.get('swaps') if isinstance(body, dict) else None
        if not isinstance(swaps, list) or not 0 < len(swaps) <= cls.MAX_SWAPS:
            raise ValueError('нужно от 1 до %d замен' % cls.MAX_SWAPS)
        rows = [(x.get('add'), x.get('drop')) if isinstance(x, dict) else (None, None) for x in swaps]
        ids = [i for r in rows for i in r if i is not None]
        if not all(type(i) is int and i > 0 for i in ids) or len(set(ids)) != len(ids) or (None, None) in rows:
            raise ValueError('непонятные замены')
        return rows

    def check(self, ids):
        """What the page shows before sending: {'roster': [[id, name, slot, 1 if ESPN lets me drop him]], 'used': {matchup:
        adds made}, 'players': {id: {'st': free, waivers, taken, mine or none, 'team': the owner's name}}, 'day': the date a swap
        made now counts from, 'next': when that becomes the day after (the start of the day's first NHL game, ms) or None,
        'now': the server's time}."""
        roster, current, used = self._read()
        periods, now = ScoringPeriods(self.client.pro_schedule()), int(time.time() * 1000)
        day, first = periods.day_of(current), periods.first_game(current)
        if day and first and first <= now:
            day, first = day + timedelta(days=1), None
        return {'roster': [[i, self._name(p, i), slot, 0 if p.get('droppable') is False else 1] for i, (slot, p) in roster.items()],
                'used': used, 'day': day and day.isoformat(), 'next': first, 'now': now, 'players': {i: {'st': st, **({'team': team} if team else {})}
                                          for i, (st, team, _) in self._players(ids).items()}}

    def apply(self, swaps):
        """Makes parsed swaps one by one: [{'ok': 1} or {'error': text}] in the same order. A failed swap does not stop
        the others, but after one whose result is unknown nothing more is sent."""
        with self._lock:
            out, unknown, state = [], '', None
            for add, drop in swaps:
                if unknown:
                    out.append({'error': 'Не отправлено: неизвестно, чем закончилась предыдущая замена.'})
                    continue
                try:
                    state = state or self._read()        # the roster after a swap is the one before the next
                    unknown, state = self._swap(add, drop, state)
                    out.append({'error': unknown} if unknown else {'ok': 1})
                except EspnError as e:
                    out.append({'error': str(e)})
            return out

    def _swap(self, add, drop, state):
        """One swap on the roster just read (state). EspnError: it was not made. Returns ('', the new state) if it was,
        or the text for an unknown result instead of ''."""
        roster, current, _ = state
        if drop is not None:
            if drop not in roster:
                raise EspnError('Игрока, которого вы сбрасываете, уже нет в вашем составе.')
            p = roster[drop][1]
            if p.get('droppable') is False:
                raise EspnError('%s: ESPN не разрешает сбрасывать этого игрока.' % self._name(p, drop))
        if add is not None:                      # read last, right before sending
            st, team, name = self._players([add])[add]
            if add in roster or st != 'free':
                raise EspnError(self._refusal('mine' if add in roster else st, name, team))
        failure = None
        try:
            self.writer.post(self._body(add, drop, current))
        except EspnRefused:
            raise
        except EspnError as e:
            failure = e   # after a lost connection the swap may still have been made: the roster tells
        for i in range(self.READS):
            if i:
                self.sleep(self.PAUSE)
            try:
                state = self._read()
            except EspnError as e:
                return 'Запрос отправлен, но проверить результат не удалось: %s Проверьте состав на сайте ESPN.' % e, None
            if (add is None or add in state[0]) and (drop is None or drop not in state[0]):
                return '', state
        if failure:
            return '%s Замена могла примениться позже: проверьте состав на сайте ESPN.' % failure, None
        return 'ESPN принял запрос, но состав не поменялся. Проверьте его на сайте ESPN.', None

    @staticmethod
    def _refusal(st, name, team):
        return {'mine': '%s уже в вашем составе.' % name,
                'taken': '%s уже в команде «%s».' % (name, team),
                'waivers': '%s сейчас на вейверах: нужна заявка на сайте ESPN.' % name}.get(st, '%s сейчас недоступен на ESPN.' % name)

    def _players(self, ids):
        """{id: (state, owner's team name or '', player name)} as ESPN has them now."""
        found = {p.get('id'): p for p in (self.client.players_by_ids(ids) or {}).get('players', [])} if ids else {}
        teams, out = None, {}
        for i in ids:
            p = found.get(i) or {}
            owner, status = p.get('onTeamId') or 0, p.get('status')
            st = 'mine' if owner == self.s.team_id else 'taken' if owner else \
                'waivers' if status == WAIVER_STATUS else 'free' if status == 'FREEAGENT' else 'none'
            if st == 'taken' and teams is None:
                teams = {t.get('id'): team_name(t) for t in self.client.teams()}
            out[i] = (st, teams.get(owner) or 'команда %s' % owner if st == 'taken' else '', self._name(p.get('player') or {}, i))
        return out

    def _read(self):
        """({player id: (slot, player)}, ESPN's current period, {matchup: adds made}). The roster is that of
        the next period: after the day's first game ESPN makes the changes from the next day."""
        resp = self.client.team_roster() or {}
        status = resp.get('status') or {}
        # the day's first game moves transactionScoringPeriod to the next day, but ESPN takes changes for latestScoringPeriod (409 otherwise)
        current = status.get('latestScoringPeriod') or status.get('transactionScoringPeriod')
        if not current:
            raise EspnError('ESPN не отдал состав.')
        used = MyTeam(self.s, resp, None).acquisitions()['used']
        if current < (status.get('finalScoringPeriod') or 0):
            resp = self.client.team_roster(current + 1)
        entries = (MyTeam(self.s, resp, None).team.get('roster') or {}).get('entries') or []
        if not entries:
            raise EspnError('ESPN не отдал состав.')
        return ({e.get('playerId'): (e.get('lineupSlotId'), (e.get('playerPoolEntry') or {}).get('player') or {}) for e in entries},
                current, used)

    @staticmethod
    def _name(player, pid):
        return player.get('fullName') or 'Игрок %s' % pid

    def _body(self, add, drop, current):
        """The ESPN transaction. A drop alone is a ROSTER one, as in ESPN's own log; FREEAGENT there always has an add."""
        team, items = self.s.team_id, []
        if add is not None:
            items.append({'playerId': add, 'type': 'ADD', 'toTeamId': team})
        if drop is not None:
            items.append({'playerId': drop, 'type': 'DROP', 'fromTeamId': team})
        return {'isLeagueManager': False, 'teamId': team, 'memberId': '{%s}' % self.s.swid.strip('{} '),
                'type': 'ROSTER' if add is None else 'FREEAGENT', 'scoringPeriodId': current, 'executionType': 'EXECUTE', 'items': items}
