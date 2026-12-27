"""The Worker's JS data builder (worker/src) must give the page the same /api/data JSON as the Python one.
The Python builder runs on the fake ESPN clients of test_backend.py while every ESPN answer is recorded;
tests/worker_replay.mjs then replays the answers through the JS builder and the results are compared.
Needs Node.js; skipped without it."""
import inspect
import json
import os
import shutil
import subprocess
import tempfile
import time
import unittest
from datetime import datetime, timedelta

from backend.data_builder import PlannerDataBuilder
from backend.game_results import GameResults
from backend.settings import ET, Settings
from tests.test_backend import NOW_MS, CardClient, FakeBoard, FakeClient, LeagueLog, card_schedule

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NODE = shutil.which('node')


def _plain(x):
    """Tuples and sets as lists, as JSON has them."""
    return json.loads(json.dumps(x, default=list))


class Recorder:
    """Wraps a fake client (or board): every call's answer is stored under 'name[args]', args with defaults."""

    def __init__(self, target, answers, rename=None):
        self._t, self._answers, self._rename = target, answers, rename or {}

    def __getattr__(self, name):
        fn = getattr(self._t, name)
        if not callable(fn):
            return fn
        sig = inspect.signature(fn)

        def call(*a, **kw):
            bound = sig.bind(*a, **kw)
            bound.apply_defaults()
            args = [_plain(v) if not hasattr(v, 'isoformat') else v.isoformat() for v in bound.arguments.values()]
            result = fn(*a, **kw)
            key = self._rename.get(name, name) + json.dumps(args, separators=(',', ':'))
            self._answers[key] = _plain(result)    # stored before the builder changes the answer
            return result
        return call


class Planned(FakeClient):
    """Planned players: one still free, one taken by another team, one unknown."""

    def players_by_ids(self, ids):
        if 99 in ids:
            return super().players_by_ids(ids)
        return {'players': [
            {'id': 700, 'status': 'FREEAGENT', 'player': {'fullName': 'Free Plan', 'defaultPositionId': 2, 'proTeamId': 5,
                                                          'ownership': {'percentOwned': 12.25}}},
            {'id': 701, 'status': 'ONTEAM', 'onTeamId': 3, 'player': {
                'fullName': 'Taken Plan', 'defaultPositionId': 4, 'proTeamId': 6,
                'stats': [{'id': '002027', 'stats': {'30': 5, '13': 1, '27': 900.9}}]}}]}


class LiveScore(Planned):
    """Live score with today's games, a goalie with a tie in rounding and tomorrow's roster changes."""

    def team_roster(self, scoring_period=None):
        r = super().team_roster(scoring_period)
        if scoring_period and scoring_period > 64:
            team = r['teams'][1]
            team['roster']['entries'] = team['roster']['entries'][:1] + [
                {'lineupSlotId': 5, 'playerId': 42, 'playerPoolEntry': {'player': {
                    'fullName': 'New G', 'defaultPositionId': 5, 'proTeamId': 3,
                    'stats': [{'id': '002027', 'stats': {'0': 3, '8': 150, '10': 0.0625, '11': 0.90625}}]}}}]
        return r

    def matchups(self, periods):
        m = super().matchups(periods)
        for x in m['schedule']:
            if x['matchupPeriodId'] == 10:
                for side in (x['home'], x['away']):
                    side['cumulativeScoreLive'] = {'wins': 1, 'losses': 2, 'ties': 3, 'scoreByStat': {
                        '13': {'score': 4.0, 'result': 'TIE'}, '10': {'score': 2.5, 'result': None}}}
        return m


class Card(CardClient):
    """The player card's schedule: games of his team before, today and after, one with his old team."""

    def pro_schedule(self):
        today = datetime.now(tz=ET).date()
        return card_schedule(int(datetime(today.year, today.month, today.day, 12, tzinfo=ET).timestamp() * 1000))


class GoalieCard(Card):
    def player_card(self, player_id, scoring_period=None):
        return {'players': [{'id': player_id, 'status': 'WAIVERS', 'player': {
            'id': player_id, 'fullName': 'Brandon Bussi', 'jersey': '', 'defaultPositionId': 5, 'proTeamId': 9,
            'injuryStatus': 'DAY_TO_DAY', 'injuryDetails': {'expectedReturnDate': [2027, 1, 5], 'outForSeason': False, 'type': 'Lower Body'},
            'ownership': {'percentOwned': 0.25, 'percentChange': -0.35}, 'stats': [
                {'id': '002027', 'stats': {'0': 14, '1': 9, '4': 31, '6': 310, '7': 1, '8': 47640, '10': 2.345, '11': 0.90625}},
                {'id': '012027', 'stats': {}},
                {'id': '051', 'externalId': '1', 'seasonId': 2027, 'statSourceId': 0, 'statSplitTypeId': 5,
                 'stats': {'0': 1, '1': 0, '4': 1, '6': 27, '8': 3480, '10': 1.03, '11': 0.964}}]}}]}


class SeasonCard(Card):
    """Out for the season, no return date."""
    def player_card(self, player_id, scoring_period=None):
        r = super().player_card(player_id, scoring_period)
        r['players'][0]['player'].update(injuryStatus='OUT', injuryDetails={'outForSeason': True, 'type': 'Knee'})
        return r


@unittest.skipIf(NODE is None, 'Node.js is not installed')
class WorkerParityTest(unittest.TestCase):
    def scenario(self, client_cls, runs):
        answers = {}
        client = Recorder(client_cls(), answers)
        board = Recorder(FakeBoard(), answers, {'fetch': 'board'})
        builder = PlannerDataBuilder(Settings(), client, GameResults(board))
        data = None
        for r in runs:
            if 'search' in r:
                data = builder.search(r['search'])
            elif 'tx' in r:
                data = builder.transactions(*(datetime.strptime(d, '%Y-%m-%d').date() for d in r['tx']))
            elif 'live' in r:
                data = builder.live()
            elif 'lineups' in r:
                data = builder.lineups(*(datetime.strptime(d, '%Y-%m-%d').date() for d in r['lineups']))
            elif 'card' in r:
                data = builder.player_card(r['card'])
            else:
                hist = datetime.strptime(r['from'], '%Y-%m-%d').date() if r['from'] else None
                data = builder.build(want_ids=r['want'], hist_start=hist, auto=r['auto'])
        data = _plain(data)
        data.pop('ts', None)
        return {'answers': answers, 'runs': runs}, data

    def test_same_payload_as_python(self):
        today = datetime.now(tz=ET).date()
        monday = today - timedelta(days=today.weekday())
        prev = (monday - timedelta(days=7)).isoformat()
        cases = [
            (FakeClient, [{'want': [], 'from': None, 'auto': False}]),
            (Planned, [{'want': [700, 701, 600, 12345], 'from': prev, 'auto': False}]),
            (LiveScore, [{'want': [700], 'from': prev, 'auto': False}, {'want': [700], 'from': prev, 'auto': True}]),
            (FakeClient, [{'search': 'sta'}]),
            (FakeClient, [{'live': 1}]),                                              # today's score alone
            (FakeClient, [{'want': [], 'from': prev, 'auto': False}, {'live': 1}]),   # after a build: its schedule
            (LiveScore, [{'lineups': [monday.isoformat(), (monday + timedelta(days=9)).isoformat()]}]),   # my ESPN lineups by day
            (Card, [{'card': 4233875}]),
            (Card, [{'want': [], 'from': None, 'auto': False}, {'card': 4233875}, {'card': 4233875}]),
            (GoalieCard, [{'card': 8}]),
            (LeagueLog, [{'tx': [(today - timedelta(days=3)).isoformat(), today.isoformat()]}]),
            (LeagueLog, [{'tx': ['2020-01-01', '2020-01-02']}]),
            (SeasonCard, [{'card': 4233875}]),
        ]
        scenarios, expected = [], []
        for cls, runs in cases:
            sc, data = self.scenario(cls, runs)
            scenarios.append(sc)
            expected.append(data)
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, 'fixture.json')
            with open(path, 'w', encoding='utf-8') as f:
                json.dump({'now': int(time.time() * 1000), 'scenarios': scenarios}, f)
            out = subprocess.run([NODE, os.path.join(ROOT, 'tests', 'worker_replay.mjs'), path],
                                 capture_output=True, text=True, encoding='utf-8', timeout=60)
        self.assertEqual(out.returncode, 0, out.stderr)
        got = json.loads(out.stdout)
        self.assertEqual(got['missing'], [], 'the JS builder asked ESPN for something Python did not')
        for (cls, _), want, have in zip(cases, expected, got['results']):
            for key in want:
                self.assertEqual(have.get(key), want[key], '%s: field %s differs' % (cls.__name__, key))
            self.assertEqual(list(have), list(want), cls.__name__ + ': keys or their order differ')


if __name__ == '__main__':
    unittest.main()
