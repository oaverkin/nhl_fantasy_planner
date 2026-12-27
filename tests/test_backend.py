"""Server-side tests on a fake ESPN client (no network). Run: python3 -m unittest discover tests"""
import contextlib
import io
import json
import os
import socket
import struct
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from unittest import mock
from datetime import date, datetime, timedelta
from backend.data_builder import PlannerDataBuilder  # noqa: E402
from backend.espn_client import EspnError  # noqa: E402
from backend.game_results import GameResults  # noqa: E402
from backend.http_server import make_server  # noqa: E402
from backend.lineup_writer import EspnRefused, EspnWriteClient, LineupWriter  # noqa: E402
from backend.matchup_score import MatchupScore  # noqa: E402
from backend.opponents import Opponents  # noqa: E402
from backend.player_card import PlayerCard  # noqa: E402
from backend.plan_store import PlanStore  # noqa: E402
from backend.roster_writer import RosterWriter  # noqa: E402
from backend.scoring_periods import ScoringPeriods  # noqa: E402
from backend.settings import ET  # noqa: E402
from backend.settings import Settings  # noqa: E402
from backend.stats_packer import StatsPacker  # noqa: E402
from backend.week_history import WeekHistory  # noqa: E402

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

NOW_MS = int(time.time() * 1000)


class FakeClient:
    def team_roster(self, scoring_period=None):
        self.roster_periods = getattr(self, 'roster_periods', []) + [scoring_period]
        return {'status': {'currentMatchupPeriod': 10, 'latestScoringPeriod': 64}, 'teams': [
            {'id': 7, 'roster': {'entries': []}},
            {'id': 8, 'transactionCounter': {'matchupAcquisitionTotals': {'10': 4}}, 'roster': {'entries': [
                {'lineupSlotId': 3, 'playerId': 1, 'acquisitionDate': NOW_MS, 'playerPoolEntry': {'player': {
                    'fullName': 'A B', 'defaultPositionId': 1, 'proTeamId': 9, 'injuryStatus': 'DAY_TO_DAY',
                    'stats': [{'id': '002027', 'stats': {'30': 10, '13': 3, '27': 1111.4}}]}}},
                {'lineupSlotId': 8, 'playerPoolEntry': {'player': {
                    'fullName': 'C D', 'defaultPositionId': 4, 'proTeamId': 4}}}]}}]}

    def free_agents(self, slots, limit, statuses=('FREEAGENT', 'WAIVERS')):
        goalie = slots == [5]
        self.fa_limits = getattr(self, 'fa_limits', []) + [(goalie, list(statuses), limit)]
        top = {'id': 500, 'status': 'WAIVERS', 'player': {
            'fullName': 'E F', 'defaultPositionId': 5 if goalie else 3, 'proTeamId': 7,
            'injuryStatus': 'OUT', 'ownership': {'percentOwned': 41.234},
            'stats': [{'id': '002027', 'stats': {'0': 16, '1': 14, '8': 3600, '10': 1.68, '11': 0.9325}}]}}
        if list(statuses) != ['WAIVERS']:
            return {'players': [top]}
        # waivers only: the same player from the top of the list and an obscure one outside the first `limit`
        low = {'id': 600, 'status': 'WAIVERS', 'player': {
            'fullName': 'Low Owned', 'defaultPositionId': 5 if goalie else 4, 'proTeamId': 7,
            'ownership': {'percentOwned': 3.87}}}
        return {'players': [top, low]}

    def pro_schedule(self):
        # period = ET date - offset; let today be period 64
        today = datetime.now(tz=ET).date()
        return {'settings': {'proTeams': [
            {'id': 9, 'abbrev': 'DAL', 'proGamesByScoringPeriod': {
                '64': [{'date': NOW_MS, 'id': 777, 'homeProTeamId': 0, 'awayProTeamId': 9}],
                '65': [{'date': NOW_MS + 86400000, 'id': 555, 'homeProTeamId': 9, 'awayProTeamId': 0}]}},
            {'id': 0, 'abbrev': 'FA', 'proGamesByScoringPeriod': {}}]}}

    def league_settings(self):
        return {'settings': {'acquisitionSettings': {'matchupAcquisitionLimit': 0.7142857142857143,
                                                     'matchupLimitPerScoringPeriod': True}}}

    def box_score(self, sp):
        # ESPN lists the season's matchups; only that day's one has the lineups
        return {'schedule': [{'home': {'teamId': 3}, 'away': {'teamId': 4}}, {'home': {'teamId': 2}, 'away': {'teamId': 8}},
                             {'home': {'teamId': 8, 'rosterForCurrentScoringPeriod': {'entries': [
            {'lineupSlotId': 3, 'playerPoolEntry': {'player': {'fullName': 'A B', 'defaultPositionId': 1, 'stats': [
                {'statSplitTypeId': 5, 'stats': {'13': 1, '14': 2, '16': 3, '15': 1, '25': 20, '26': 1100}}]}}},
            {'lineupSlotId': 7, 'playerPoolEntry': {'player': {'fullName': 'C D', 'defaultPositionId': 4, 'stats': []}}}]}},
            'away': {'teamId': 2, 'rosterForCurrentScoringPeriod': {'entries': [
                {'lineupSlotId': 4, 'playerPoolEntry': {'player': {'fullName': 'Op Live', 'defaultPositionId': 2, 'stats': [
                    {'statSplitTypeId': 5, 'stats': {'13': 2, '16': 2, '26': 900}}]}}}]}}}]}

    def transactions(self, sp):
        return {'transactions': [
            {'status': 'EXECUTED', 'teamId': 8, 'processDate': NOW_MS, 'items': [{'type': 'DROP', 'fromTeamId': 8, 'playerId': 99}]},
            {'status': 'EXECUTED', 'teamId': 8, 'processDate': NOW_MS, 'items': [{'type': 'DROP', 'fromTeamId': 8, 'playerId': 1}]}]}

    def matchups(self, periods):
        # one ESPN answer for both opponents and the category score; only the asked periods come back
        self.matchup_periods = list(periods)
        side = lambda tid, w, l, t, stats: {'teamId': tid, 'cumulativeScore': {
            'wins': w, 'losses': l, 'ties': t, 'scoreByStat': {k: {'score': v, 'result': r} for k, (v, r) in stats.items()}}}
        schedule = [
            {'matchupPeriodId': 9, 'home': {'teamId': 8, 'cumulativeScore': {}}, 'away': {'teamId': 5}},
            {'matchupPeriodId': 10, 'home': side(7, 9, 5, 6, {'13': (7.0, 'WIN')}),
             'away': side(8, 5, 9, 6, {'13': (3.0, 'LOSS'), '27': (1178.38, None)})},
            {'matchupPeriodId': 10, 'home': side(1, 1, 0, 0, {'13': (1.0, 'WIN')}), 'away': side(2, 0, 1, 0, {})},
            {'matchupPeriodId': 11, 'home': {'teamId': 3}, 'away': {'teamId': 8}},
            {'matchupPeriodId': 13, 'home': {'teamId': 8}, 'away': {'teamId': 4}}]
        return {'schedule': [m for m in schedule if m['matchupPeriodId'] in self.matchup_periods],
                'teams': [{'id': 8, 'name': 'Me ', 'playoffSeed': 2, 'record': {'overall': {'wins': 7, 'losses': 3, 'ties': 0}}},
                          {'id': 7, 'location': 'Wash', 'nickname': 'Eagles', 'record': {'overall': {'wins': 7, 'losses': 2, 'ties': 1}}}]}

    def team_lineup(self, team_id):
        self.lineups_asked = getattr(self, 'lineups_asked', []) + [team_id]
        player = lambda name, pos, slot, inj, pid: {'lineupSlotId': slot, 'playerId': pid, 'playerPoolEntry': {'player': {
            'fullName': name, 'defaultPositionId': pos, 'proTeamId': 9, 'injuryStatus': inj,
            'stats': [{'id': '002027', 'stats': {'30': 30, '13': 11}}] if pid == 71 else []}}}
        teams = {
            7: {'id': 7, 'name': 'Eagles', 'roster': {'entries': [player('Op One', 2, 3, 'ACTIVE', 71), player('Op Hurt', 4, 7, 'OUT', 72)]}},
            3: {'id': 3, 'location': 'Gilead', 'nickname': 'Bumblers', 'roster': {'entries': [player('Op G', 5, 5, 'SUSPENSION', 73)]}},
            5: {'id': 5, 'name': 'Old', 'roster': {'entries': []}}}
        return {'teams': [teams[team_id]] if team_id in teams else []}

    def search_players(self, name, limit):
        self.searched = (name, limit)
        pl = lambda n: {'fullName': n, 'defaultPositionId': 1, 'proTeamId': 9}
        return {'players': [
            {'id': 31, 'status': 'ONTEAM', 'onTeamId': 3, 'player': pl('Other Star')},
            {'id': 32, 'status': 'ONTEAM', 'onTeamId': 8, 'player': pl('My Star')},
            {'id': 33, 'status': 'FREEAGENT', 'onTeamId': 0, 'player': pl('Free Star')}]}

    def teams(self):
        return [{'id': 3, 'name': 'Wolves'}, {'id': 8, 'name': 'Me'}]

    def players_by_ids(self, ids):
        return {'players': [{'id': 99, 'player': {'fullName': 'Dropped Guy', 'defaultPositionId': 3, 'proTeamId': 29}}]}


class CardClient(FakeClient):
    """A player card answer shaped like ESPN's kona_playercard (checked on Jason Robertson, Dec 20, 2026)."""
    cards = 0

    def player_card(self, player_id, scoring_period=None):
        CardClient.cards += 1
        self.card_period = scoring_period
        if player_id != 4233875:
            return {'players': []}
        game = lambda gid, season, team, stats: {'id': '05' + gid, 'externalId': gid, 'seasonId': season, 'proTeamId': team,
                                                 'statSourceId': 0, 'statSplitTypeId': 5, 'stats': stats}
        return {'players': [{'id': 4233875, 'status': 'ONTEAM', 'onTeamId': 3, 'ratings': {'0': {'positionalRanking': 5}},
                             'player': {'id': 4233875, 'fullName': 'Jason Robertson', 'jersey': '21', 'defaultPositionId': 2,
                                        'proTeamId': 9, 'injuryStatus': 'ACTIVE', 'injuryDetails': {'type': 'Knee'},
                                        'ownership': {'percentOwned': 99.57, 'percentChange': 0.04}, 'stats': [
            {'id': '002027', 'seasonId': 2027, 'statSourceId': 0, 'statSplitTypeId': 0,
             'stats': {'30': 34, '13': 18, '14': 25, '16': 43, '15': 14, '27': 1183.64705882}},
            {'id': '012027', 'seasonId': 2027, 'statSourceId': 0, 'statSplitTypeId': 1,
             'stats': {'30': 3, '13': 1, '14': 2, '27': 1177.33333333}},
            {'id': '102027', 'seasonId': 2027, 'statSourceId': 1, 'statSplitTypeId': 0, 'stats': {'30': 84, '13': 42}},
            game('1', 2027, 9, {'30': 1, '14': 1, '15': -3, '29': 5, '26': 1318, '27': 1318}),
            game('3', 2027, 6, {'30': 1, '13': 2, '26': 1200}),        # with his old team before a trade
            game('9', 2026, 9, {'30': 1, '13': 3, '26': 1000})]}}]}   # the previous season: not in the log


DAY = 86400000


def card_schedule(today_ms):
    """DAL (9) games: 3 days ago at 6 (he played for 6 then), 2 days ago, yesterday (did not play), today, two ahead."""
    g = lambda gid, days, home, away: {'id': int(gid), 'date': today_ms + days * DAY, 'homeProTeamId': home, 'awayProTeamId': away}
    return {'settings': {'proTeams': [
        {'id': 9, 'abbrev': 'DAL', 'proGamesByScoringPeriod': {
            '1': [g('1', -2, 52, 9)], '2': [g('2', -1, 9, 4)], '3': [g('4', 0, 9, 6)],
            '4': [g('5', 1, 52, 9)], '5': [g('8', 2, 9, 52)]}},
        {'id': 6, 'abbrev': 'BUF', 'proGamesByScoringPeriod': {'0': [g('3', -3, 6, 4)], '3': [g('4', 0, 9, 6)]}},
        {'id': 52, 'abbrev': 'WPG', 'proGamesByScoringPeriod': {}},
        {'id': 4, 'abbrev': 'EDM', 'proGamesByScoringPeriod': {}}]}}


class LeagueLog(FakeClient):
    """The league's transactions by the period they were made in; today is period 64."""
    def transactions(self, sp):
        self.log_asked = getattr(self, 'log_asked', []) + [sp]
        item = lambda kind, pid, a, b: {'type': kind, 'playerId': pid, 'fromTeamId': a, 'toTeamId': b}
        tr = lambda tid, kind, t, items, **kw: {'id': tid, 'type': kind, 'status': 'EXECUTED', 'teamId': 3, 'proposedDate': t, 'items': items, **kw}
        lineup = item('LINEUP', 5, 0, 0)
        return {'transactions': {
            64: [tr('swap', 'FREEAGENT', NOW_MS, [item('ADD', 11, 0, 3), item('DROP', 12, 3, 0)]),
                 tr('slots', 'FUTURE_ROSTER', NOW_MS, [lineup]),
                 tr('drop', 'ROSTER', NOW_MS - 5, [item('DROP', 13, 3, 0), lineup])],
            63: [tr('swap', 'FREEAGENT', NOW_MS, [item('ADD', 11, 0, 3), item('DROP', 12, 3, 0)]),   # the same one in two answers
                 tr('claim', 'WAIVER', NOW_MS - 900, [item('ADD', 14, 0, 8)], teamId=8, processDate=NOW_MS - DAY),
                 tr('lost', 'WAIVER', NOW_MS - 900, [item('ADD', 14, 0, 3)], status='FAILED_INVALIDPLAYERSOURCE')],
            62: [tr('trade', 'TRADE_ACCEPT', NOW_MS - 2 * DAY, [item('TRADE', 11, 3, 8), item('TRADE', 14, 8, 3)], relatedTransactionId='p1'),
                 {'id': 'hidden', 'type': 'TRADE_ACCEPT', 'teamId': 8, 'proposedDate': NOW_MS - 2 * DAY - 1, 'items': [], 'relatedTransactionId': 'p2'},
                 {'id': 'undone', 'type': 'TRADE_ACCEPT', 'teamId': 8, 'proposedDate': NOW_MS - 2 * DAY - 2, 'items': [], 'relatedTransactionId': 'p3'}],
            61: [{'id': 'veto', 'type': 'TRADE_VETO', 'status': 'EXECUTED', 'teamId': 8, 'proposedDate': NOW_MS, 'relatedTransactionId': 'p3'},
                 tr('pick', 'DRAFT', 1, [item('DRAFT', 11, 0, 3)])]}.get(sp, [])}

    def players_by_ids(self, ids):
        self.named = getattr(self, 'named', []) + [ids]
        return {'players': [{'id': i, 'player': {'fullName': 'Player %d' % i, 'defaultPositionId': 1, 'proTeamId': 9}} for i in ids if i != 14]}


class FakeBoard:
    def fetch(self, day):
        return {'777': [2, {'home': [4, 1], 'away': [1, 0], '0': [4, 1], '9': [1, 0]}, 'OT']}


class FailingClient(FakeClient):
    def team_roster(self, scoring_period=None):
        raise EspnError('тест ошибки')


class StatsPackerTest(unittest.TestCase):
    def test_skater_and_goalie(self):
        p = StatsPacker(2027)
        sk = p.pack({'defaultPositionId': 2, 'stats': [{'id': '002027', 'stats': {'30': 28, '13': 12, '27': 1111.2}}]})
        self.assertEqual(len(sk), 16)
        self.assertEqual((sk[0], sk[1], sk[10]), (28, 12, 1111))
        g = p.pack({'defaultPositionId': 5, 'stats': [{'id': '002027', 'stats': {'0': 16, '8': 55725, '10': 1.6797}}]})
        self.assertEqual((g[0], g[5], g[6]), (16, 929, 1.68))

    def test_no_stats(self):
        self.assertIsNone(StatsPacker(2027).pack({'stats': [{'id': '012027'}]}))


class BuilderTest(unittest.TestCase):
    def test_search(self):
        client = FakeClient()
        r = PlannerDataBuilder(Settings(), client, GameResults(FakeBoard())).search('sta')
        self.assertEqual(client.searched, ('sta', 25))
        # my own players are not shown; another team's player has its name as the eighth element
        self.assertEqual([(x[0], x[7]) for x in r['p']], [('Other Star', 'Wolves'), ('Free Star', '')])

    def test_build(self):
        client = FakeClient()
        d = PlannerDataBuilder(Settings(), client, GameResults(FakeBoard())).build()
        # free agents are asked with a margin so that obscure players get into the list too
        self.assertIn((False, ['FREEAGENT', 'WAIVERS'], 300), client.fa_limits)
        self.assertIn((True, ['FREEAGENT', 'WAIVERS'], 50), client.fa_limits)
        self.assertEqual(d['roster'][0][:4], ['A B', 1, 9, 0])
        self.assertEqual(d['roster'][1][:4], ['C D', 4, 4, 1])
        self.assertEqual([r[6] for r in d['roster']], ['DTD', ''])   # injury status
        self.assertEqual(d['sk'][0][3:], [41.2, 'OUT', 1, 500])
        # every waiver player is added, even outside the top by ownership; no duplicates
        self.assertEqual([r[6] for r in d['sk']], [500, 600])
        self.assertEqual([r[6] for r in d['g']], [500, 600])
        self.assertEqual(d['sk'][1][3:6], [3.9, '', 1])
        self.assertEqual(list(d['teams']), ['9'])
        self.assertEqual(d['acq'], {'cur': 10, 'used': {'10': 4}, 'rate': 0.7142857142857143, 'pp': 1})
        self.assertIn('A B', d['st'])
        self.assertIn('E F', d['st'])

    def test_week_history(self):
        d = PlannerDataBuilder(Settings(), FakeClient(), GameResults(FakeBoard())).build()
        self.assertEqual(d['tid'], 8)
        self.assertIn('tn', d)
        today = datetime.now(tz=ET).date().isoformat()
        self.assertEqual(d['dr'], [['Dropped Guy', 3, 29, today, 99]])   # player 1 is on the roster, not taken
        row = d['ds'][today]['A B']
        self.assertEqual((row[:4], row[9], row[10], row[16]), ([0, 1, 2, 3], 20, 1100, 3))   # ATOI from the total time, slot 3
        self.assertNotIn('C D', d['ds'][today])               # no day stats: did not play
        g = d['gm']['9'][today]
        self.assertEqual(g[:7], ['FA', 0, 777, 2, 1, 4, 'OT'])    # visiting DAL lost 1-4 in overtime
        self.assertEqual((type(g[7]), g[8]), (int, ''))          # start time in ms; no clock after the game
        # the team I played yesterday and play today: its players' game stats from the same box scores
        yesterday = (datetime.now(tz=ET).date() - timedelta(days=1)).isoformat()
        self.assertIn(today, d['od'])
        self.assertTrue(set(d['od']) <= {yesterday, today})                 # not the whole week
        self.assertEqual(d['od'][today]['Op Live'][:4], [0, 2, 0, 2])
        self.assertEqual(d['od'][today]['Op Live'][-1], 4)
        # opponents' season stats come with their rosters
        self.assertEqual(d['st']['Op One'][:2], [30, 11])
        self.assertNotIn('s', d['op']['t']['7'])

    def test_live_today(self):
        # /api/live: today's games, my and the opponent's game stats today; two requests, shared for 30 s
        class Client(FakeClient):
            asked = []

            def box_score(self, sp):
                Client.asked.append(('box', sp))
                return FakeClient.box_score(self, sp)

            def pro_schedule(self):
                Client.asked.append(('schedule',))
                return FakeClient.pro_schedule(self)

        class Board(FakeBoard):
            days = []

            def fetch(self, day):
                Board.days.append(day)
                return super().fetch(day)
        b = PlannerDataBuilder(Settings(), Client(), GameResults(Board()))
        today = datetime.now(tz=ET).date()
        d = b.live()
        self.assertEqual(sorted(d), ['day', 'ds', 'gm', 'od'])
        self.assertEqual(d['day'], today.isoformat())
        self.assertEqual(d['gm']['9'][today.isoformat()][:7], ['FA', 0, 777, 2, 1, 4, 'OT'])
        self.assertEqual(list(d['gm']['9']), [today.isoformat()])          # today only
        self.assertIn('A B', d['ds'][today.isoformat()])
        self.assertIn('Op Live', d['od'][today.isoformat()])
        self.assertEqual([x[0] for x in Client.asked], ['schedule', 'box'])
        self.assertEqual(Board.days, [today])
        self.assertIs(b.live(), d)                                          # shared: ESPN is not asked again
        self.assertEqual(len(Client.asked), 2)

    def test_lineups_by_day(self):
        # /api/lineups: one roster request per day from today on, reused on auto-refresh, fresh on the button
        today = datetime.now(tz=ET).date()
        tomorrow = today + timedelta(days=1)
        client = FakeClient()
        b = PlannerDataBuilder(Settings(), client, GameResults(FakeBoard()))
        lu = b.lineups(today - timedelta(days=2), tomorrow)['lu']
        self.assertEqual(sorted(client.roster_periods), [64, 65])           # past days are not asked
        self.assertEqual(list(lu), [today.isoformat(), tomorrow.isoformat()])
        self.assertEqual(lu[today.isoformat()], [['A B', 1, 9, 3, 'DTD', 1], ['C D', 4, 4, 8, '', None]])
        b.lineups(today, tomorrow, auto=True)
        self.assertEqual(len(client.roster_periods), 2)
        b.lineups(today, tomorrow)
        self.assertEqual(len(client.roster_periods), 4)
        b.lineups(today, today + timedelta(days=300))
        self.assertEqual(len(client.roster_periods), 4 + b.MAX_LINEUP_DAYS)
        self.assertEqual(b.lineups(tomorrow, today), {'lu': {}})

    def test_lineups_day_without_answer(self):
        class Client(FakeClient):
            broken = ()

            def team_roster(self, scoring_period=None):
                if scoring_period in self.broken:
                    raise EspnError('ESPN ответил ошибкой 503.')
                return super().team_roster(scoring_period)
        today = datetime.now(tz=ET).date()
        tomorrow = today + timedelta(days=1)
        client = Client()
        b = PlannerDataBuilder(Settings(), client, GameResults(FakeBoard()))
        b.lineups(today, tomorrow)
        client.broken = (65,)
        with self.assertLogs('backend.data_builder', 'WARNING'):
            self.assertEqual(list(b.lineups(today, tomorrow)['lu']), [today.isoformat()])   # not yesterday's answer
        client.broken = (64, 65)
        with self.assertLogs('backend.data_builder', 'WARNING'), self.assertRaises(EspnError):
            b.lineups(today, tomorrow)

    def test_live_keeps_past_scoreboards(self):
        b = PlannerDataBuilder(Settings(), FakeClient(), GameResults(FakeBoard()))
        b.game_results.past[date(2000, 1, 1)] = {'1': [2, {}, '']}
        b.live()
        self.assertIn(date(2000, 1, 1), b.game_results.past)                # the regular build's cache stays

    def test_game_side_comes_from_the_scoreboard(self):
        # ESPN's fantasy schedule listed OTT at home, the scoreboard has OTT away winning 5-2: the scoreboard wins
        sched = {'settings': {'proTeams': [{'id': 14, 'abbrev': 'OTT', 'proGamesByScoringPeriod': {'1': [
            {'date': NOW_MS, 'id': 401, 'homeProTeamId': 14, 'awayProTeamId': 4}]}},
            {'id': 4, 'abbrev': 'CHI', 'proGamesByScoringPeriod': {}}]}}

        class Board:
            def fetch(self, day):
                return {'401': [1, {'home': [2, 1], 'away': [5, 0], '4': [2, 1], '14': [5, 0]}, '', '3rd - 4:12']}
        today = datetime.now(tz=ET).date()
        g = GameResults(Board()).build(sched, today, today, today)['14'][today.isoformat()]
        self.assertEqual(g, ['CHI', 0, 401, 1, 5, 2, '', NOW_MS, '3rd - 4:12'])   # in progress: the clock

    def test_roster_for_today_period(self):
        # ESPN is still on period 63 while ET is already on 64: the roster is asked for today, or today's adds would be lost
        client = FakeClient()
        PlannerDataBuilder(Settings(), client, GameResults(FakeBoard())).build()
        self.assertEqual(client.roster_periods, [64, 65])     # and for tomorrow: moves ESPN applies from then

    def test_moves_effective_tomorrow(self):
        class Client(FakeClient):
            def team_roster(self, scoring_period=None):
                resp = super().team_roster(scoring_period)
                if scoring_period == 65:     # tomorrow: 'A B' is dropped, 'New Guy' comes instead
                    me = resp['teams'][1]['roster']['entries']
                    me[0] = {'lineupSlotId': 3, 'playerId': 5, 'playerPoolEntry': {'player': {
                        'fullName': 'New Guy', 'defaultPositionId': 2, 'proTeamId': 4,
                        'stats': [{'id': '002027', 'stats': {'30': 5}}]}}}
                return resp

        d = PlannerDataBuilder(Settings(), Client(), GameResults(FakeBoard())).build()
        tomorrow = (datetime.now(tz=ET).date() + timedelta(days=1)).isoformat()
        self.assertEqual(d['roster'][0][0], 'A B')
        self.assertEqual(d['roster'][0][5], tomorrow)                # leaves from tomorrow
        self.assertEqual(d['roster'][0][7], 1)                       # the player id ends the row
        self.assertEqual(d['roster'][1][5], '')                      # 'C D' stays, no leave date
        self.assertEqual(d['roster'][2], ['New Guy', 2, 4, 0, tomorrow, '', '', 5])
        self.assertIn('New Guy', d['st'])

    def test_no_roster_for_tomorrow(self):
        class Client(FakeClient):
            def team_roster(self, scoring_period=None):
                if scoring_period == 65:
                    raise EspnError('нет периода')
                return super().team_roster(scoring_period)

        d = PlannerDataBuilder(Settings(), Client(), GameResults(FakeBoard())).build()
        self.assertEqual([r[5] for r in d['roster']], ['', ''])       # nobody leaves

    def test_history_from_previous_week(self):
        class Client(FakeClient):
            asked = []

            def box_score(self, sp):
                Client.asked.append(('box', sp))
                return FakeClient.box_score(self, sp)

            def transactions(self, sp):
                Client.asked.append(('tr', sp))
                return FakeClient.transactions(self, sp)

        today = datetime.now(tz=ET).date()
        start = today - timedelta(days=today.weekday())
        prev = start - timedelta(days=7)
        b = PlannerDataBuilder(Settings(), Client(), GameResults(FakeBoard()))
        d = b.build(hist_start=prev)
        self.assertEqual((d['start'], d['hs']), (start.isoformat(), prev.isoformat()))
        n = (today - prev).days + 1                  # days from the start of the previous week to today
        self.assertEqual(len([x for x in Client.asked if x[0] == 'box']), n)
        Client.asked.clear()
        b.build(hist_start=prev)
        # finished days (before period 64) come from the cache, only today is asked again
        self.assertEqual(sorted(Client.asked), [('box', 64), ('tr', 64)])
        # a date too early or empty: history from Monday
        self.assertEqual(b.build(hist_start=start - timedelta(days=60))['hs'], start.isoformat())
        self.assertEqual(b.build()['hs'], start.isoformat())

    def test_planned_players(self):
        class Client(FakeClient):
            def players_by_ids(self, ids):
                self.asked = list(ids)
                return {'players': [
                    {'id': 21, 'status': 'FREEAGENT', 'onTeamId': 0, 'player': {
                        'fullName': 'Free Guy', 'defaultPositionId': 2, 'proTeamId': 9}},
                    {'id': 22, 'status': 'ONTEAM', 'onTeamId': 3, 'player': {
                        'fullName': 'Taken Guy', 'defaultPositionId': 3, 'proTeamId': 26,
                        'stats': [{'id': '002027', 'stats': {'30': 32, '13': 10, '14': 17}}]}},
                    {'id': 23, 'status': 'ONTEAM', 'onTeamId': 8, 'player': {'fullName': 'My Guy'}}]}

            def teams(self):
                return [{'id': 3, 'name': 'Wolves'}, {'id': 8, 'name': 'Me'}]

        c = Client()
        d = PlannerDataBuilder(Settings(), c, GameResults(FakeBoard())).build(want_ids=[21, 22, 23, 500])
        self.assertEqual(c.asked, [21, 22, 23])                    # 500 is already in the waiver list
        self.assertEqual([r[0] for r in d['pa']], ['Free Guy'])
        self.assertEqual(d['pa'][0][6], 21)
        self.assertEqual(d['pt'], {'22': 'Wolves'})                 # my own player does not count as taken
        self.assertEqual(d['st']['Taken Guy'][:3], [32, 10, 17])    # stats of another team's player (a trade) are needed too

    def test_every_shown_player_has_stats(self):
        """General rule: every player the page can show has stats, if ESPN sent them.
        A new source of players that does not store stats fails this test."""
        def with_stats(resp):
            # ESPN adds season stats to every player in the answer
            if isinstance(resp, dict):
                if 'fullName' in resp and not resp.get('stats'):
                    resp['stats'] = [{'id': '002027', 'stats': {'30': 1, '0': 1}}]
                for v in resp.values():
                    with_stats(v)
            elif isinstance(resp, list):
                for v in resp:
                    with_stats(v)
            return resp

        class Client(FakeClient):
            def team_roster(self, scoring_period=None):
                resp = super().team_roster(scoring_period)
                if scoring_period == 65:     # a new player arrives tomorrow
                    resp['teams'][1]['roster']['entries'].append({'lineupSlotId': 7, 'playerId': 5, 'playerPoolEntry': {
                        'player': {'fullName': 'Tomorrow Guy', 'defaultPositionId': 2, 'proTeamId': 4}}})
                return with_stats(resp)

            def free_agents(self, slots, limit, statuses=('FREEAGENT', 'WAIVERS')):
                return with_stats(super().free_agents(slots, limit, statuses))

            def players_by_ids(self, ids):
                pool = {99: {'id': 99, 'player': {'fullName': 'Dropped Guy', 'defaultPositionId': 3, 'proTeamId': 29}},
                        21: {'id': 21, 'status': 'FREEAGENT', 'onTeamId': 0, 'player': {
                            'fullName': 'Free Guy', 'defaultPositionId': 2, 'proTeamId': 9}},
                        22: {'id': 22, 'status': 'ONTEAM', 'onTeamId': 3, 'player': {
                            'fullName': 'Taken Guy', 'defaultPositionId': 3, 'proTeamId': 26}}}
                return with_stats({'players': [pool[i] for i in ids if i in pool]})

        d = PlannerDataBuilder(Settings(), Client(), GameResults(FakeBoard())).build(want_ids=[21, 22])
        shown = {r[0] for r in d['roster'] + d['sk'] + d['g'] + d['pa'] + d['dr']} | {'Taken Guy'}
        self.assertEqual(shown, {'A B', 'C D', 'Tomorrow Guy', 'E F', 'Low Owned', 'Free Guy', 'Dropped Guy', 'Taken Guy'})
        self.assertEqual(sorted(n for n in shown if n not in d['st']), [])

    def test_no_planned_players_no_extra_requests(self):
        d = PlannerDataBuilder(Settings(), FakeClient(), GameResults(FakeBoard())).build()
        self.assertEqual((d['pa'], d['pt']), ([], {}))

    def test_acquisition_rule(self):
        class NoLimit(FakeClient):
            def league_settings(self):
                return {'settings': {'acquisitionSettings': {'matchupAcquisitionLimit': -1}}}

        class Broken(FakeClient):
            def league_settings(self):
                raise EspnError('нет связи')

        self.assertEqual(PlannerDataBuilder(Settings(), NoLimit(), GameResults(FakeBoard())).build()['acq'],
                         {'cur': 10, 'used': {'10': 4}})          # no limit: the page uses the default 5/7
        self.assertEqual(PlannerDataBuilder(Settings(), Broken(), GameResults(FakeBoard())).build()['acq'],
                         {'cur': 10, 'used': {'10': 4}})          # settings did not come: the data is built anyway

    def test_league_settings_not_reread_on_auto_refresh(self):
        class Client(FakeClient):
            calls = 0

            def league_settings(self):
                Client.calls += 1
                return super().league_settings()

        b = PlannerDataBuilder(Settings(), Client(), GameResults(FakeBoard()))
        self.assertEqual(b.build(auto=True)['acq']['pp'], 1)      # the first time they are read on auto-refresh too
        self.assertEqual(b.build(auto=True)['acq']['rate'], 0.7142857142857143)
        self.assertEqual(Client.calls, 1)
        b.build()                                                  # the refresh button re-reads
        self.assertEqual(Client.calls, 2)

        class Broken(Client):
            def league_settings(self):
                raise EspnError('нет связи')

        b.client = Broken()
        self.assertEqual(b.build()['acq']['pp'], 1)                # a failure: the old rule stays

    def test_unknown_team(self):
        s = Settings(team_id=99)
        with self.assertRaises(EspnError):
            PlannerDataBuilder(s, FakeClient()).build()


class BuildConcurrencyTest(unittest.TestCase):
    class Counting(FakeClient):
        def __init__(self):
            self.rosters = 0

        def team_roster(self, scoring_period=None):
            self.rosters += 1
            return super().team_roster(scoring_period)

    def test_auto_refresh_reuses_recent_result(self):
        c = self.Counting()
        b = PlannerDataBuilder(Settings(), c, GameResults(FakeBoard()))
        first = b.build(want_ids=[21], auto=True)
        asked = c.rosters
        self.assertIs(b.build(want_ids=[21], auto=True), first)   # second tab: the ready answer, ESPN is not asked
        self.assertEqual(c.rosters, asked)
        b.build(want_ids=[22], auto=True)                           # another request: built again
        self.assertGreater(c.rosters, asked)
        asked = c.rosters
        b.build(want_ids=[22])                                      # the refresh button: always fresh data
        self.assertGreater(c.rosters, asked)
        b.REUSE_SECONDS = 0                                          # the answer is stale
        asked = c.rosters
        b.build(want_ids=[22], auto=True)
        self.assertGreater(c.rosters, asked)

    def test_builds_never_overlap(self):
        class Slow(FakeClient):
            running = peak = 0

            def pro_schedule(self):
                Slow.running += 1
                Slow.peak = max(Slow.peak, Slow.running)
                time.sleep(0.05)
                Slow.running -= 1
                return super().pro_schedule()

        b = PlannerDataBuilder(Settings(), Slow(), GameResults(FakeBoard()))
        threads = [threading.Thread(target=b.build) for _ in range(3)]   # three tabs pressed refresh at once
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(Slow.peak, 1)

    def test_failed_part_is_logged_without_secrets(self):
        class Broken(FakeClient):
            def league_settings(self):
                raise EspnError('ESPN ответил ошибкой 500.')

            def matchups(self, periods):
                raise KeyError('schedule')

        s = Settings(espn_s2='SECRET-S2', swid='{SECRET-SWID}')
        with self.assertLogs('backend', 'WARNING') as logs:
            d = PlannerDataBuilder(s, Broken(), GameResults(FakeBoard())).build()
        text = '\n'.join(logs.output)
        self.assertIn('league settings not loaded: ESPN ответил ошибкой 500.', text)
        self.assertIn("league matchups not loaded: KeyError: 'schedule'", text)
        self.assertNotIn('SECRET', text)
        self.assertEqual(d['sc'], {})                               # the page works without this part


class PlayerCardTest(unittest.TestCase):
    def _card(self, client=None):
        today = datetime.now(tz=ET).date()
        noon = int(datetime(today.year, today.month, today.day, 12, tzinfo=ET).timestamp() * 1000)
        sched = card_schedule(noon)
        return PlayerCard(Settings(), client or CardClient(), StatsPacker(2027), lambda t: {3: 'Wolves'}.get(t)).build(
            4233875, sched, ScoringPeriods(sched), today), today

    def test_header_and_totals(self):
        c, _ = self._card()
        self.assertEqual((c['name'], c['num'], c['pos'], c['team'], c['inj']), ('Jason Robertson', '21', 2, 9, ''))
        self.assertEqual((c['own'], c['ownCh'], c['rank'], c['st'], c['owner']), (99.6, 0.0, 5, 'T', 'Wolves'))
        # the same columns as the page: GP G A PTS +/- ...; ATOI 19:43 and 19:37 as on ESPN (fractions dropped)
        self.assertEqual(c['season'][:5] + [c['season'][10]], [34, 18, 25, 43, 14, 1183])
        self.assertEqual(c['l7'][:3] + [c['l7'][10]], [3, 1, 2, 1177])

    def test_injury(self):
        inj = lambda details, status='OUT': PlayerCard.injury({'injuryStatus': status, 'injuryDetails': details})
        self.assertEqual(inj({'outForSeason': True, 'type': 'Knee'}), {'type': 'Knee', 'back': '', 'season': True})
        self.assertEqual((inj(None), inj({}), inj({'outForSeason': False})), (None, None, None))
        self.assertIsNone(inj({'type': 'Knee'}, 'ACTIVE'))      # an old injury of a healthy player
        self.assertIsNone(self._card()[0]['injury'])

    def test_game_log(self):
        c, today = self._card()
        day = lambda n: (today + timedelta(days=n)).isoformat()
        # newest first: the team plays today, so nothing after today; the previous season left out
        self.assertEqual([r[:3] for r in c['log']], [
            [day(0), 'BUF', 1], [day(-1), 'EDM', 1], [day(-2), 'WPG', 0], [day(-3), 'EDM', 1]])
        self.assertEqual([r[3] is None for r in c['log']], [True, True, False, False])   # dashes where he did not play
        played = c['log'][2][3]
        self.assertEqual((played[2], played[4], played[10], played[12]), (1, -3, 1318, 5))     # A, +/-, TOI 21:58, SOG
        self.assertEqual(c['log'][3][3][1], 2)                   # the game with his old team BUF, against EDM at home

    def test_no_game_today_shows_tomorrow(self):
        today = datetime.now(tz=ET).date()
        noon = int(datetime(today.year, today.month, today.day, 12, tzinfo=ET).timestamp() * 1000)
        sched = card_schedule(noon)
        for t in sched['settings']['proTeams'][:2]:
            del t['proGamesByScoringPeriod']['3']                               # DAL (and BUF) have no game today
        card = PlayerCard(Settings(), CardClient(), StatsPacker(2027), lambda t: '').build(4233875, sched, ScoringPeriods(sched), today)
        day = lambda n: (today + timedelta(days=n)).isoformat()
        self.assertEqual([r[0] for r in card['log'][:2]], [day(1), day(-1)])        # tomorrow, not the game in two days

    def test_log_is_cut_like_espn(self):
        today = datetime.now(tz=ET).date()
        noon = int(datetime(today.year, today.month, today.day, 12, tzinfo=ET).timestamp() * 1000)
        games = {str(i): [{'id': 100 + i, 'date': noon - i * DAY, 'homeProTeamId': 9, 'awayProTeamId': 4}] for i in range(30)}
        sched = {'settings': {'proTeams': [{'id': 9, 'abbrev': 'DAL', 'proGamesByScoringPeriod': games},
                                           {'id': 4, 'abbrev': 'EDM', 'proGamesByScoringPeriod': {}}]}}
        c = PlayerCard(Settings(), CardClient(), StatsPacker(2027), lambda t: '').build(4233875, sched, ScoringPeriods(sched), today)
        self.assertEqual(len(c['log']), PlayerCard.LOG_ROWS)

    def test_goalie(self):
        class Goalie(CardClient):
            def player_card(self, player_id, scoring_period=None):
                return {'players': [{'id': player_id, 'status': 'FREEAGENT', 'player': {
                    'id': player_id, 'fullName': 'Brandon Bussi', 'defaultPositionId': 5, 'proTeamId': 9,
                    'injuryStatus': 'DAY_TO_DAY', 'injuryDetails': {'expectedReturnDate': [2027, 1, 5], 'outForSeason': False, 'type': 'Lower Body'}, 'stats': [
                        {'id': '002027', 'stats': {'0': 14, '1': 9, '4': 31, '6': 310, '7': 1, '8': 47640, '10': 2.34, '11': 0.909}},
                        {'id': '05' + '1', 'externalId': '1', 'seasonId': 2027, 'statSourceId': 0, 'statSplitTypeId': 5,
                         'stats': {'0': 1, '1': 0, '4': 1, '6': 27, '8': 3480, '10': 1.03, '11': 0.964}}]}}]}

        c, _ = self._card(Goalie())
        self.assertEqual((c['inj'], c['st'], c['owner'], c['rank'], c['l7']), ('DTD', 'F', '', None, None))
        self.assertEqual(c['injury'], {'type': 'Lower Body', 'back': '2027-01-05', 'season': False})
        self.assertEqual(c['season'], [14, 9, 31, 310, 1, 794, 2.34, 0.909])   # GS W GA SV SO MIN GAA SV%
        self.assertEqual(c['log'][2][3][:4], [1, 0, 1, 27])

    def test_unknown_player(self):
        today = datetime.now(tz=ET).date()
        sched = card_schedule(NOW_MS)
        with self.assertRaises(EspnError):
            PlayerCard(Settings(), CardClient(), StatsPacker(2027), lambda t: '').build(1, sched, ScoringPeriods(sched), today)

    def test_builder_keeps_cards_for_a_while(self):
        c = CardClient()
        b = PlannerDataBuilder(Settings(), c, GameResults(FakeBoard()))
        CardClient.cards = 0
        self.assertEqual(b.player_card(4233875)['name'], 'Jason Robertson')
        self.assertEqual(c.card_period, 64)                    # asked for today's scoring period, like the ESPN site
        b.player_card(4233875)
        self.assertEqual(CardClient.cards, 1)                  # the second opening comes from memory
        b._cards[4233875] = (time.monotonic() - b.CARD_SECONDS, b._cards[4233875][1])
        b.player_card(4233875)
        self.assertEqual(CardClient.cards, 2)                  # stale: asked again


class TransactionLogTest(unittest.TestCase):
    def test_adds_drops_waivers_and_trades_of_the_league(self):
        client, today = LeagueLog(), datetime.now(tz=ET).date()
        b = PlannerDataBuilder(Settings(), client, GameResults(FakeBoard()))
        d = b.transactions(today - timedelta(days=3), today)
        self.assertEqual([x['id'] for x in d['tx']], ['swap', 'drop', 'claim', 'trade', 'hidden'])
        self.assertEqual(d['tx'][0], {'id': 'swap', 't': NOW_MS, 'h': 'fa', 'tm': 3, 'm': [[11, 0, 3], [12, 3, 0]]})
        self.assertEqual((d['tx'][2]['t'], d['tx'][2]['h']), (NOW_MS - DAY, 'wv'))      # when the claim went through
        self.assertEqual(d['teams'], {'3': 'Wolves', '8': 'Me'})
        self.assertEqual(d['players']['11'], ['Player 11', 1, 9])
        self.assertNotIn('14', d['players'])          # ESPN did not name him: the page shows the id
        self.assertEqual(d['trades'], 0)              # no keys: the players of trades are hidden
        self.assertEqual(sorted(client.log_asked), [60, 61, 62, 63, 64])   # a day more before, none after today

    def test_finished_days_are_asked_once(self):
        client, today = LeagueLog(), datetime.now(tz=ET).date()
        b = PlannerDataBuilder(Settings(), client, GameResults(FakeBoard()))
        b.transactions(today, today)
        b.transactions(today, today)
        self.assertEqual(sorted(client.log_asked), [63, 64])
        b.log.REUSE_SECONDS = 0
        b.transactions(today - timedelta(days=2), today)
        b.transactions(today - timedelta(days=2), today)
        self.assertEqual(sorted(client.log_asked), [61, 62, 63, 63, 63, 64, 64, 64])
        self.assertEqual(client.log_asked.count(61), 1)

    def test_days_outside_the_season_are_not_asked(self):
        client = LeagueLog()
        d = PlannerDataBuilder(Settings(), client, GameResults(FakeBoard())).transactions(date(2020, 1, 1), date(2020, 1, 2))
        self.assertEqual((d['tx'], getattr(client, 'log_asked', [])), ([], []))


class TeamNameTest(unittest.TestCase):
    def test_team_name(self):
        from backend.utils import team_name
        self.assertEqual(team_name({'name': 'Me '}), 'Me')
        self.assertEqual(team_name({'location': 'Wash', 'nickname': 'Eagles'}), 'Wash Eagles')
        self.assertEqual(team_name({}), '')


class EspnClientTest(unittest.TestCase):
    def test_player_requests_ask_season_stats_only(self):
        from backend.espn_client import EspnClient

        class Recording(EspnClient):
            filters = []

            def get(self, url, filt=None):
                Recording.filters.append(filt)
                return {}

        c = Recording(Settings(season=2027))
        c.free_agents([0], 10)
        c.search_players('kem', 5)
        c.players_by_ids([1, 2])
        for f in Recording.filters:
            p = f['players']
            self.assertEqual((p['filterStatsForExternalIds'], p['filterStatsForSourceIds'], p['filterStatsForSplitTypeIds']),
                             ({'value': [2027]}, {'value': [0]}, {'value': [0]}))
        self.assertEqual(len(Recording.filters), 3)


class OpponentsTest(unittest.TestCase):
    def test_build(self):
        asked, client = [], FakeClient()
        self.assertEqual(Opponents.periods(10), [9, 10, 11, 12])   # the previous, the current and the next two matchups
        op = Opponents(Settings(), client).build(10, lambda ids: asked.append(ids) or {'2026-12-01': {}},
                                                 client.matchups(Opponents.periods(10)))
        self.assertEqual(op['m'], {'9': 5, '10': 7, '11': 3})  # the 13th is past the tabs
        self.assertEqual(op['t']['7'], {'n': 'Eagles', 'r': [['Op One', 2, 9, 3, '', 71], ['Op Hurt', 4, 9, 7, 'OUT', 72]]})
        self.assertEqual(op['t']['3']['n'], 'Gilead Bumblers')
        self.assertEqual(op['t']['3']['r'][0][4], 'SUSP')
        self.assertEqual(op['t']['5']['n'], 'Old')              # the previous matchup's opponent: for the past week tab
        self.assertEqual(asked, [[8, 3, 5, 7]])                  # lineups: mine and all these opponents'
        self.assertEqual(op['p'], {'2026-12-01': {}})
        self.assertEqual(sorted(client.lineups_asked), [3, 5, 7])   # only the opponents, not the whole league
        self.assertEqual(Opponents(Settings(), FakeClient()).build(None, lambda ids: {}, {}), {})

    def test_only_current_opponent_on_auto_refresh(self):
        client, kept = FakeClient(), {}
        sched = client.matchups(Opponents.periods(10))
        Opponents(Settings(), client, kept).build(10, lambda ids: {}, sched)
        client.lineups_asked = []
        op = Opponents(Settings(), client, kept).build(10, lambda ids: {}, sched, refresh_all=False)
        self.assertEqual(client.lineups_asked, [7])              # the current opponent, the others from memory
        self.assertEqual(sorted(op['t']), ['3', '5', '7'])
        client.lineups_asked = []
        Opponents(Settings(), client, kept).build(10, lambda ids: {}, sched)   # the refresh button: all of them
        self.assertEqual(sorted(client.lineups_asked), [3, 5, 7])
        Opponents(Settings(), client, kept).build(11, lambda ids: {}, client.matchups(Opponents.periods(11)))
        self.assertNotIn(5, kept)                                 # the opponent is off the tabs: forgotten

    def test_lineups_from_box_scores(self):
        class Periods:
            def week_periods(self, latest, start, today):
                return [(63, date(2026, 11, 30)), (64, date(2026, 12, 1))]

        class Client(FakeClient):
            calls = 0

            def box_score(self, sp):
                Client.calls += 1
                entry = lambda name, pos, slot, stats: {'lineupSlotId': slot, 'playerPoolEntry': {'player': {
                    'id': len(name), 'fullName': name, 'defaultPositionId': pos, 'proTeamId': 9,
                    'stats': [{'statSplitTypeId': 5, 'stats': stats}] if stats else []}}}
                return {'schedule': [
                    {'home': {'teamId': 8}, 'away': {'teamId': 7}},       # another matchup without lineups
                    {'home': {'teamId': 8, 'rosterForCurrentScoringPeriod': {'entries': [
                        entry('Me', 2, 3, {'13': 1}), entry('Me G', 5, 5, {'6': 0}), entry('Me Bn', 4, 7, None)]}},
                     'away': {'teamId': 7, 'rosterForCurrentScoringPeriod': {'entries': [
                        entry('Op G', 5, 5, {'0': 1, '6': 30})]}}},
                    {'home': {'teamId': 1, 'rosterForCurrentScoringPeriod': {'entries': [entry('X', 2, 3, {'13': 1})]}}}]}

        h = WeekHistory(Settings(), Client(), StatsPacker(2027), Periods())
        out = h.lineups(64, date(2026, 11, 30), date(2026, 12, 1), [8, 7])
        self.assertEqual(list(out), ['2026-11-30'])              # today is not included
        self.assertEqual(out['2026-11-30']['8'], [['Me', 2, 9, 3, 1, 2], ['Me G', 5, 9, 5, 0, 4], ['Me Bn', 4, 9, 7, 0, 5]])
        self.assertEqual(out['2026-11-30']['7'], [['Op G', 5, 9, 5, 1, 4]])   # the player id ends the row
        h.day_stats(64, date(2026, 11, 30), date(2026, 12, 1))
        self.assertEqual(Client.calls, 2)                         # box scores asked once for both calculations

    def test_payload_has_opponents(self):
        d = PlannerDataBuilder(Settings(), FakeClient(), GameResults(FakeBoard())).build()
        self.assertEqual(d['op']['m'], {'9': 5, '10': 7, '11': 3})


class MatchupScoreTest(unittest.TestCase):
    def test_build(self):
        client = FakeClient()
        sc = MatchupScore(Settings()).build(10, client.matchups(Opponents.periods(10)))
        self.assertEqual(list(sc['m']), ['10'])                   # the 9th has no category score
        m = sc['m']['10']
        self.assertEqual(m['t'], [8, 7])                          # my team always comes first
        self.assertEqual(m['w'], [[5, 9, 6], [9, 5, 6]])
        self.assertEqual(len(m['v'][0]), 20)
        self.assertEqual((m['v'][0][0], m['v'][1][0], m['r'][0]), (3.0, 7.0, -1))   # G: lost
        self.assertEqual((m['v'][0][9], m['r'][9]), (1178.38, None))                   # ATOI without a result
        self.assertIsNone(m['v'][1][9])
        self.assertEqual(sc['rec'], {'8': ['Me', 7, 3, 0, 2], '7': ['Wash Eagles', 7, 2, 1, 0]})
        self.assertEqual(MatchupScore(Settings()).build(None, {}), {})
        self.assertEqual(MatchupScore(Settings()).build(10, {}), {})   # the schedule did not come

    def test_live_score_wins_over_finished_days(self):
        # in a game day ESPN's cumulativeScore lags behind the site: the live one has today's games
        sb = lambda v, r: {'scoreByStat': {'6': {'score': v, 'result': r}}}
        side = lambda tid, done, live: {'teamId': tid, 'cumulativeScore': {'wins': done[0], 'losses': done[1], 'ties': done[2], **sb(99.0, 'LOSS')},
                                         'cumulativeScoreLive': {'wins': live[0], 'losses': live[1], 'ties': live[2], **sb(126.0, 'WIN')}}
        answer = {'schedule': [{'matchupPeriodId': 12, 'home': side(12, (8, 8, 4), (8, 9, 3)), 'away': side(8, (8, 8, 4), (9, 8, 3))}]}
        m = MatchupScore(Settings()).build(12, answer)['m']['12']
        self.assertEqual(m['w'], [[9, 8, 3], [8, 9, 3]])
        self.assertEqual((m['v'][0][16], m['r'][16]), (126.0, 1))    # SV
        # without the live score the finished days are used
        del answer['schedule'][0]['home']['cumulativeScoreLive'], answer['schedule'][0]['away']['cumulativeScoreLive']
        self.assertEqual(MatchupScore(Settings()).build(12, answer)['m']['12']['w'], [[8, 8, 4], [8, 8, 4]])

    def test_one_matchups_request_per_build(self):
        class Client(FakeClient):
            calls = 0

            def matchups(self, periods):
                Client.calls += 1
                return super().matchups(periods)

        d = PlannerDataBuilder(Settings(), Client(), GameResults(FakeBoard())).build()
        self.assertEqual(Client.calls, 1)                         # opponents and score from one answer
        self.assertEqual((d['op']['m']['10'], d['sc']['m']['10']['t']), (7, [8, 7]))

    def test_payload_has_score(self):
        d = PlannerDataBuilder(Settings(), FakeClient(), GameResults(FakeBoard())).build()
        self.assertEqual(d['sc']['m']['10']['t'], [8, 7])


class ConfigStoreTest(unittest.TestCase):
    def _config(self, data):
        path = os.path.join(tempfile.mkdtemp(), 'c.json')
        with open(path, 'w') as f:
            json.dump(data, f)
        return path

    def test_team_link_sets_league_and_team(self):
        from unittest import mock
        from backend.config_store import ConfigStore
        path = self._config({'espn_s2': 'a', 'SWID': 'b'})
        link = 'https://fantasy.espn.com/hockey/team?leagueId=123&teamId=5&seasonId=2027'
        with mock.patch('builtins.input', return_value=link):
            s = ConfigStore(path).load()
        self.assertEqual((s.league_id, s.team_id), (123, 5))
        again = ConfigStore(path).load(interactive=False)
        self.assertEqual((again.league_id, again.team_id), (123, 5))
        with open(path) as f:
            self.assertNotIn('season', json.load(f))        # the season follows the date, not written to the file

    def test_empty_link_leaves_team_to_lookup(self):
        from unittest import mock
        from backend.config_store import ConfigStore
        path = self._config({'espn_s2': 'a', 'SWID': 'b'})
        with mock.patch('builtins.input', return_value=''):
            s = ConfigStore(path).load()
        self.assertEqual(s.team_id, 0)

    def test_garbage_link_is_asked_again(self):
        from unittest import mock
        from backend.config_store import ConfigStore
        path = self._config({'espn_s2': 'a', 'SWID': 'b'})
        answers = ['https://fantasy.espn.com/hockey/', 'https://x/team?leagueId=7&teamId=4']
        with mock.patch('builtins.input', side_effect=answers):
            s = ConfigStore(path).load()
        self.assertEqual((s.league_id, s.team_id), (7, 4))

    def test_pinned_season_is_kept(self):
        from backend.config_store import ConfigStore
        path = self._config({'espn_s2': 'a', 'SWID': 'b', 'league_id': 1, 'team_id': 2, 'season_override': 2030})
        store = ConfigStore(path)
        s = store.load(interactive=False)
        self.assertEqual(s.season, 2030)
        store.save(s)
        with open(path) as f:
            data = json.load(f)
        self.assertEqual(data['season_override'], 2030)
        self.assertNotIn('season', data)

    def test_old_season_field_is_ignored_and_removed(self):
        from backend.config_store import ConfigStore
        from backend.settings import current_season
        path = self._config({'espn_s2': 'a', 'SWID': 'b', 'league_id': 1, 'team_id': 2, 'season': 2020})
        s = ConfigStore(path).load()
        self.assertEqual(s.season, current_season())
        with open(path) as f:
            self.assertNotIn('season', json.load(f))


class TeamLookupTest(unittest.TestCase):
    def test_find_team_by_swid(self):
        from backend.team_lookup import find_team_id, parse_team_link
        teams = [{'id': 1, 'owners': ['{AAA-1}']}, {'id': 8, 'owners': ['{BBB-2}', '{ccc-3}']}]
        self.assertEqual(find_team_id(teams, 'ccc-3'), 8)
        self.assertEqual(find_team_id(teams, '{AAA-1}'), 1)
        self.assertIsNone(find_team_id(teams, '{zzz}'))
        self.assertIsNone(find_team_id(teams, ''))
        self.assertEqual(parse_team_link('https://x/y?leagueId=9&teamId=3'), {'league_id': 9, 'team_id': 3})
        self.assertEqual(parse_team_link('nonsense'), {})

    def test_current_season(self):
        from datetime import date
        from backend.settings import current_season
        self.assertEqual(current_season(date(2026, 12, 2)), 2027)
        self.assertEqual(current_season(date(2027, 5, 1)), 2027)
        self.assertEqual(current_season(date(2027, 9, 15)), 2028)


class ScoringPeriodsTest(unittest.TestCase):
    def test_offset_does_not_depend_on_today(self):
        sp = ScoringPeriods(FakeClient().pro_schedule())
        d = datetime.now(tz=ET).date()
        start = d - timedelta(days=2)
        r = sp.week_periods(64, start, d + timedelta(days=1))   # by the calendar it is the next day, ESPN is still on 64
        self.assertEqual([x[0] for x in r], [62, 63, 64])
        self.assertEqual(r[-1][1], d)


class PlanStoreTest(unittest.TestCase):
    def test_roundtrip_and_errors(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = PlanStore(os.path.join(tmp, 'plans.json'))
            self.assertEqual(store.read(), ({}, 0))
            mt = store.write({'2026-11-30': {'players': []}})
            plans, mt2 = store.read()
            self.assertEqual((plans, mt2), ({'2026-11-30': {'players': []}}, mt))
            with self.assertRaises(ValueError):
                store.write([1])


class LineupClient(FakeClient):
    """Both sides of ESPN for LineupWriter: the roster to read and the write host's post().
    As on ESPN, a period without a lineup of its own (own) has that of the one before it."""
    current = 64
    last = 194

    def __init__(self):
        self.posts = []
        self.fail = None        # raised by post()
        self.ignore = False     # accept the request but change nothing
        self.locked = ()
        self.own = {0: {1: 7, 2: 3, 3: 5, 4: 5, 5: 7, 6: 8}}
        self.stuck = ()         # periods whose changes are accepted but not made
        self.eligible = {1: [3, 6, 7, 8], 2: [3, 6, 7, 8], 3: [5, 7, 8], 4: [5, 7, 8], 5: [5, 7, 8], 6: [3, 6, 7, 8]}

    def slots(self, period):
        return self.own[max(p for p in self.own if p <= period)]

    def team_roster(self, scoring_period=None):
        return {'status': {'latestScoringPeriod': self.current, 'transactionScoringPeriod': self.current + 1, 'finalScoringPeriod': self.last}, 'teams': [{'id': 8, 'roster': {'entries': [
            {'playerId': i, 'lineupSlotId': s, 'playerPoolEntry': {'lineupLocked': i in self.locked, 'player': {
                'id': i, 'fullName': 'P%d' % i, 'defaultPositionId': 2, 'proTeamId': 9, 'eligibleSlots': self.eligible[i]}}}
            for i, s in self.slots(scoring_period).items()]}}]}

    def post(self, body):
        self.posts.append(body)
        p = body['scoringPeriodId']
        if not self.ignore and p not in self.stuck:
            self.own[p] = {**self.slots(p), **{x['playerId']: x['toLineupSlotId'] for x in body['items']}}
        if self.fail:
            raise self.fail


class LineupWriterTest(unittest.TestCase):
    def setUp(self):
        self.client = LineupClient()
        self.writer = LineupWriter(Settings(swid='ME'), self.client, self.client)
        self.today = datetime.now(tz=ET).date()

    def _apply(self, *moves, day=None):
        day = day or self.today
        return self.writer.apply({day: list(moves)})[day.isoformat()]

    def test_swap_today_and_later(self):
        self.assertEqual(self._apply((1, 7, 3), (2, 3, 7)), {'ok': 1})
        self.assertEqual(self.client.posts[0], {
            'isLeagueManager': False, 'teamId': 8, 'memberId': '{ME}', 'type': 'ROSTER', 'scoringPeriodId': 64,
            'executionType': 'EXECUTE', 'items': [      # the one leaving the slot goes first
                {'playerId': 2, 'type': 'LINEUP', 'fromLineupSlotId': 3, 'toLineupSlotId': 7},
                {'playerId': 1, 'type': 'LINEUP', 'fromLineupSlotId': 7, 'toLineupSlotId': 3}]})
        self.client.posts.clear()
        self.assertEqual(self._apply((1, 7, 6), day=self.today + timedelta(days=1)), {'ok': 1})
        self.assertEqual([self.client.posts[0][k] for k in ('type', 'scoringPeriodId')], ['FUTURE_ROSTER', 65])

    def test_other_days_stay_as_they_were(self):
        c, before = self.client, dict(self.client.slots(64))
        self.assertEqual(self._apply((1, 7, 3), (2, 3, 7)), {'ok': 1})
        self.assertEqual([p['scoringPeriodId'] for p in c.posts], [64, 65])      # the day after is put back
        self.assertEqual([(c.slots(64)[1], c.slots(64)[2]), c.slots(65), c.slots(90)], [(3, 7), before, before])
        c.posts.clear()
        self.assertEqual(self._apply((1, 3, 6)), {'ok': 1})
        self.assertEqual(len(c.posts), 1)                                       # it has its own lineup now

    def test_several_days_at_once(self):
        c, days = self.client, [self.today + timedelta(days=i) for i in range(4)]
        before = dict(c.slots(64))
        out = self.writer.apply({days[0]: [(1, 7, 3)], days[1]: [(1, 7, 6)], days[3]: [(1, 7, 3), (2, 3, 7)]})
        self.assertEqual(out, {d.isoformat(): {'ok': 1} for d in (days[0], days[1], days[3])})
        self.assertEqual([c.slots(p)[1] for p in range(64, 70)], [3, 6, 7, 3, 7, 7])
        self.assertEqual([c.slots(66), c.slots(68)], [before, before])

    def test_the_day_after_could_not_be_kept(self):
        self.client.stuck = (65,)
        r = self._apply((1, 7, 3))
        self.assertEqual(r['ok'], 1)
        self.assertIn('следующие дни', r['warn'])
        self.client.last = 64                                                   # nothing after the season's last day
        self.assertEqual(self._apply((1, 3, 7)), {'ok': 1})

    def test_refused_without_a_request(self):
        self.client.locked = (2,)
        for moves, text in (
                (((1, 3, 7),), 'изменилась'),            # another slot on ESPN than the user has seen
                (((99, 7, 3),), 'изменилась'),           # not on the roster
                (((2, 3, 7),), 'матч уже начался'),
                (((1, 7, 5),), 'не подходит'),
                (((1, 7, 8),), 'не подходит'),           # IR is never touched
                (((6, 8, 3),), 'не подходит'),
                (((5, 7, 5),), 'больше, чем мест')):     # a third goalie
            self.assertIn(text, self._apply(*moves)['error'])
        self.assertIn('прошёл', self._apply((1, 7, 3), day=self.today - timedelta(days=1))['error'])
        self.client.current = 65
        self.assertIn('закрыл', self._apply((1, 7, 3))['error'])
        self.assertEqual(self.client.posts, [])

    def test_result_is_read_back(self):
        self.client.fail = EspnError('Нет ответа ESPN: timed out')
        self.assertEqual(self._apply((1, 7, 3)), {'ok': 1})      # the answer was lost, the change was made
        self.client.ignore = True
        self.assertIn('timed out', self._apply((1, 3, 7))['error'])
        self.client.fail = None
        self.assertIn('не поменялись', self._apply((1, 3, 7))['error'])

    def test_a_failed_day_does_not_stop_the_others(self):
        tomorrow = self.today + timedelta(days=1)
        out = self.writer.apply({self.today: [(1, 3, 7)], tomorrow: [(1, 7, 3)]})
        self.assertEqual([list(x) for x in out.values()], [['error'], ['ok']])

    def test_parse(self):
        ok = {'id': 1, 'from': 7, 'to': 3}
        self.assertEqual(LineupWriter.parse({'days': {'2027-01-05': [ok]}}), {date(2027, 1, 5): [(1, 7, 3)]})
        for bad in ([], {}, {'days': {}}, {'days': {'x': [ok]}}, {'days': {'2027-01-05': []}}, {'days': {'2027-01-05': [ok, ok]}},
                    {'days': {'2027-01-05': [{'id': '1', 'from': 7, 'to': 3}]}}, {'days': {'2027-01-05': [{'id': True, 'from': 7, 'to': 3}]}},
                    {'days': {'2027-01-05': ['x']}}):
            with self.assertRaises(ValueError):
                LineupWriter.parse(bad)

    def test_request_and_errors(self):
        seen = []

        def answer(code, body):
            def urlopen(req, timeout=None):
                seen.append(req)
                raise urllib.error.HTTPError(req.full_url, code, '', {}, io.BytesIO(body))
            return urlopen
        c = EspnWriteClient(Settings(espn_s2='KEY', swid='{ME}'))
        for code, body, text in ((409, b'{"messages": ["Slot is full"]}', 'Slot is full'), (500, b'<html>', '(500).'),
                                 (400, b'[]', '(400).'), (401, b'', 'ключи')):
            with mock.patch('backend.lineup_writer.urllib.request.urlopen', answer(code, body)), self.assertRaises(EspnError) as e:
                c.post({'items': []})
            self.assertIn(text, str(e.exception))
            self.assertNotIn('KEY', str(e.exception))
        self.assertEqual((seen[0].get_method(), seen[0].host), ('POST', 'lm-api-writes.fantasy.espn.com'))


class SwapClient(FakeClient):
    """Both sides of ESPN for RosterWriter. The day's games have begun: changes show on the roster of the next period only."""
    def __init__(self):
        self.posts = []
        self.fail = None        # raised by post()
        self.ignore = False     # accept the request but change nothing
        self.slow = 0           # how many roster reads after the request still show the old roster
        self.unread = False     # the roster cannot be read after the request
        self.undroppable = ()
        self.mine = {1: 3, 2: 7, 3: 8}
        self.next = dict(self.mine)
        self.first = NOW_MS - 1000      # start of the day's first game
        self.pool = {11: ('FREEAGENT', 0), 12: ('FREEAGENT', 0), 13: ('WAIVERS', 0), 14: ('ONTEAM', 3)}

    def team_roster(self, scoring_period=None):
        if self.posts and self.unread:
            raise EspnError('Нет связи с ESPN.')
        slots = self.next if scoring_period == 65 else self.mine
        if self.posts and scoring_period == 65 and self.slow:
            self.slow, slots = self.slow - 1, self.mine
        return {'status': {'latestScoringPeriod': 64, 'transactionScoringPeriod': 65, 'finalScoringPeriod': 194, 'currentMatchupPeriod': 10}, 'teams': [{
            'id': 8, 'transactionCounter': {'matchupAcquisitionTotals': {'10': 2}}, 'roster': {'entries': [
                {'playerId': i, 'lineupSlotId': slot, 'playerPoolEntry': {'player': {'fullName': 'P%d' % i, 'droppable': i not in self.undroppable}}}
                for i, slot in slots.items()]}}]}

    def players_by_ids(self, ids):
        return {'players': [{'id': i, 'status': self.pool[i][0], 'onTeamId': self.pool[i][1], 'player': {'fullName': 'P%d' % i}}
                            for i in ids if i in self.pool]}

    def pro_schedule(self):
        return {'settings': {'proTeams': [{'id': 9, 'abbrev': 'DAL', 'proGamesByScoringPeriod': {
            '64': [{'date': self.first + 1000}, {'date': self.first}] if self.first else [], '63': [{'date': NOW_MS - 86400000}]}}]}}

    def teams(self):
        return [{'id': 3, 'name': 'Rivals'}, {'id': 8, 'name': 'Mine'}]

    def post(self, body):
        self.posts.append(body)
        if not self.ignore:
            for x in body['items']:
                if x['type'] == 'ADD':
                    self.next[x['playerId']] = 7
                else:
                    del self.next[x['playerId']]
        if self.fail:
            raise self.fail


class RosterWriterTest(unittest.TestCase):
    def setUp(self):
        self.client = SwapClient()
        self.slept = []
        self.writer = RosterWriter(Settings(swid='{ME}'), self.client, self.client, self.slept.append)

    def test_swap_is_one_request(self):
        self.assertEqual(self.writer.apply([(11, 1)]), [{'ok': 1}])
        self.assertEqual(self.client.posts, [{
            'isLeagueManager': False, 'teamId': 8, 'memberId': '{ME}', 'type': 'FREEAGENT', 'scoringPeriodId': 64,
            'executionType': 'EXECUTE', 'items': [
                {'playerId': 11, 'type': 'ADD', 'toTeamId': 8}, {'playerId': 1, 'type': 'DROP', 'fromTeamId': 8}]}])
        self.assertEqual(self.writer.apply([(12, None), (None, 2)]), [{'ok': 1}, {'ok': 1}])
        self.assertEqual([[x['type'] for x in p['items']] for p in self.client.posts[1:]], [['ADD'], ['DROP']])
        self.assertEqual([p['type'] for p in self.client.posts[1:]], ['FREEAGENT', 'ROSTER'])   # as ESPN's own log has them

    def test_nobody_is_dropped_for_a_player_who_is_not_free(self):
        out = self.writer.apply([(14, 1), (13, 2), (99, 3), (11, 1)])
        self.assertEqual(out, [{'error': 'P14 уже в команде «Rivals».'},
                               {'error': 'P13 сейчас на вейверах: нужна заявка на сайте ESPN.'},
                               {'error': 'Игрок 99 сейчас недоступен на ESPN.'}, {'ok': 1}])
        self.assertEqual(len(self.client.posts), 1)
        self.assertEqual(sorted(self.client.next), [2, 3, 11])

    def test_refused_without_a_request(self):
        self.client.undroppable = (2,)
        out = self.writer.apply([(11, 77), (11, 2), (1, 3)])
        for x, text in zip(out, ('уже нет в вашем составе', 'P2: ESPN не разрешает', 'уже в вашем составе')):
            self.assertIn(text, x['error'])
        self.assertEqual(self.client.posts, [])

    def test_result_is_read_back(self):
        self.client.slow = 1                                     # the roster shows the change a little later
        self.assertEqual(self.writer.apply([(11, 1)]), [{'ok': 1}])
        self.assertEqual(self.slept, [1.5])
        self.client.fail = EspnError('Нет ответа ESPN: timed out')
        self.assertEqual(self.writer.apply([(12, 2)]), [{'ok': 1}])      # the answer was lost, the swap was made

    def test_refusal_does_not_stop_the_others(self):
        self.client.ignore, self.client.fail = True, EspnRefused('ESPN не принял изменения (409): Roster is full')
        out = self.writer.apply([(11, 1), (12, 2)])
        self.assertEqual([x['error'][-14:] for x in out], ['Roster is full'] * 2)
        self.assertEqual((len(self.client.posts), self.slept), (2, []))

    def test_nothing_is_sent_after_an_unknown_result(self):
        for setup, text in (({'ignore': True}, 'состав не поменялся'), ({'unread': True}, 'проверить результат не удалось'),
                            ({'ignore': True, 'fail': EspnError('Нет ответа ESPN: timed out')}, 'могла примениться позже')):
            self.setUp()
            self.client.__dict__.update(setup)
            out = self.writer.apply([(11, 1), (12, 2)])
            self.assertIn(text, out[0]['error'])
            self.assertIn('Не отправлено', out[1]['error'])
            self.assertEqual(len(self.client.posts), 1)          # never sent twice

    def test_check(self):
        self.client.undroppable = (2,)
        self.client.pool[1] = ('ONTEAM', 8)
        out = self.writer.check([11, 13, 14, 1, 99])
        self.assertEqual({k: out[k] for k in ('roster', 'used', 'players')}, {
            'roster': [[1, 'P1', 3, 1], [2, 'P2', 7, 0], [3, 'P3', 8, 1]], 'used': {'10': 2},
            'players': {11: {'st': 'free'}, 13: {'st': 'waivers'}, 14: {'st': 'taken', 'team': 'Rivals'}, 1: {'st': 'mine'}, 99: {'st': 'none'}}})
        self.assertEqual((self.writer.check([])['players'], self.client.posts), ({}, []))

    def test_day_a_swap_counts_from(self):
        today = datetime.now(tz=ET).date()
        moves = lambda: [self.writer.check([])[k] for k in ('day', 'next')]
        self.assertEqual(moves(), [(today + timedelta(days=1)).isoformat(), None])   # the first game has started
        self.client.first = int(time.time() * 1000) + 5000
        self.assertEqual(moves(), [today.isoformat(), self.client.first])
        self.client.first = None                                                     # no games that day
        self.assertEqual(moves(), [today.isoformat(), None])

    def test_parse(self):
        self.assertEqual(RosterWriter.parse({'swaps': [{'add': 11, 'drop': 1}, {'add': 12, 'drop': None}, {'drop': 2}]}),
                         [(11, 1), (12, None), (None, 2)])
        for bad in ([], {}, {'swaps': []}, {'swaps': {}}, {'swaps': ['x']}, {'swaps': [{}]}, {'swaps': [{'add': '11', 'drop': 1}]},
                    {'swaps': [{'add': True, 'drop': 2}]}, {'swaps': [{'add': 0, 'drop': 2}]}, {'swaps': [{'add': 11, 'drop': 11}]},
                    {'swaps': [{'add': 11, 'drop': 1}, {'add': 12, 'drop': 1}]}, {'swaps': [{'add': i} for i in range(1, 9)]}):
            with self.assertRaises(ValueError):
                RosterWriter.parse(bad)


class ServerTest(unittest.TestCase):
    def _run(self, client, writer=None, roster_writer=None):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        srv = make_server(PlannerDataBuilder(Settings(), client, GameResults(FakeBoard())), 0,
                          plans=PlanStore(os.path.join(self._tmp.name, 'plans.json')), lineup_writer=writer, roster_writer=roster_writer)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.shutdown)
        port = srv.server_address[1]
        return lambda p: urllib.request.urlopen('http://127.0.0.1:%d%s' % (port, p))

    def test_routes(self):
        get = self._run(FakeClient())
        self.assertEqual(json.load(get('/api/ping')), {'live': True, 'write': False})
        self.assertIn('roster', json.load(get('/api/data')))
        self.assertEqual(json.load(get('/api/data?want=500,x'))['pa'], [])
        self.assertIn('hs', json.load(get('/api/data?from=bad')))
        self.assertIn('acq', json.load(get('/api/data?auto=1')))            # page auto-refresh
        day = datetime.now(tz=ET).date().isoformat()
        self.assertIn(day, json.load(get('/api/lineups?from=%s&to=%s' % (day, day)))['lu'])
        with self.assertRaises(urllib.error.HTTPError) as bad:
            get('/api/lineups?from=x&to=' + day)
        self.assertEqual(bad.exception.code, 400)
        bad.exception.close()
        self.assertIn('tx', json.load(get('/api/transactions?from=%s&to=%s' % (day, day))))
        with self.assertRaises(urllib.error.HTTPError) as bad:
            get('/api/transactions?from=x&to=' + day)
        self.assertEqual(bad.exception.code, 400)
        bad.exception.close()
        self.assertIn('gm', json.load(get('/api/live')))                    # today's score for the NHL section
        self.assertEqual(len(json.load(get('/api/search?q=st%20a'))['p']), 2)
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            get('/api/search?q=ab')                                    # too short: ESPN is not asked
        self.assertEqual(ctx.exception.code, 400)
        self.assertIn(b'<html', get('/').read())

    def test_plans_api(self):
        get = self._run(FakeClient())
        self.assertEqual(json.load(get('/api/plans'))['plans'], {})
        srv_url = get('/api/ping').url.rsplit('/api', 1)[0]
        post = lambda body, hdr: urllib.request.urlopen(urllib.request.Request(
            srv_url + '/api/plans', data=body, headers=hdr, method='POST'))
        with self.assertRaises(urllib.error.HTTPError) as c:      # refused without the X-BSR header
            post(b'{}', {})
        self.assertEqual(c.exception.code, 403)
        with self.assertRaises(urllib.error.HTTPError) as c:      # not a dict
            post(b'[1]', {'X-BSR': '1'})
        self.assertEqual(c.exception.code, 400)
        post(b'{"w": {"players": []}}', {'X-BSR': '1'})
        self.assertEqual(json.load(get('/api/plans'))['plans'], {'w': {'players': []}})

    def test_espn_lineup_route(self):
        client = LineupClient()
        writer = LineupWriter(Settings(swid='{ME}'), client, client)
        url = self._run(client, writer)('/api/ping').url.rsplit('/api', 1)[0]
        self.assertEqual(json.load(urllib.request.urlopen(url + '/api/ping')), {'live': True, 'write': True})
        day = datetime.now(tz=ET).date().isoformat()
        body = json.dumps({'days': {day: [{'id': 1, 'from': 7, 'to': 3}]}}).encode()
        post = lambda b, hdr, base=url: urllib.request.urlopen(urllib.request.Request(
            base + '/api/espn/lineup', data=b, headers=hdr, method='POST'))
        for b, hdr, code in ((body, {}, 403), (b'{}', {'X-BSR': '1'}, 400), (b'x', {'X-BSR': '1'}, 400)):
            with self.assertRaises(urllib.error.HTTPError) as c:
                post(b, hdr)
            self.assertEqual(c.exception.code, code)
        self.assertEqual(client.posts, [])
        self.assertEqual(json.load(post(body, {'X-BSR': '1'})), {'days': {day: {'ok': 1}}})
        other = self._run(LineupClient())('/api/ping').url.rsplit('/api', 1)[0]     # a server without the writer
        with self.assertRaises(urllib.error.HTTPError) as c:
            post(body, {'X-BSR': '1'}, other)
        self.assertEqual(c.exception.code, 404)

    def test_espn_swaps_route(self):
        client = SwapClient()
        url = self._run(client, None, RosterWriter(Settings(swid='{ME}'), client, client))('/api/ping').url.rsplit('/api', 1)[0]
        check = json.load(urllib.request.urlopen(url + '/api/espn/swaps?add=11,x,14,11'))
        self.assertEqual(check['players'], {'11': {'st': 'free'}, '14': {'st': 'taken', 'team': 'Rivals'}})
        body = b'{"swaps": [{"add": 11, "drop": 1}]}'
        post = lambda b, hdr, base=url: urllib.request.urlopen(urllib.request.Request(
            base + '/api/espn/swaps', data=b, headers=hdr, method='POST'))
        for b, hdr, code in ((body, {}, 403), (b'{}', {'X-BSR': '1'}, 400), (b'x', {'X-BSR': '1'}, 400)):
            with self.assertRaises(urllib.error.HTTPError) as c:
                post(b, hdr)
            self.assertEqual(c.exception.code, code)
        self.assertEqual(client.posts, [])
        self.assertEqual(json.load(post(body, {'X-BSR': '1'})), {'swaps': [{'ok': 1}]})
        other = self._run(SwapClient())('/api/ping').url.rsplit('/api', 1)[0]       # a server without the writer
        for call in (lambda: post(body, {'X-BSR': '1'}, other), lambda: urllib.request.urlopen(other + '/api/espn/swaps')):
            with self.assertRaises(urllib.error.HTTPError) as c:
                call()
            self.assertEqual(c.exception.code, 404)

    def test_player_card_route(self):
        get = self._run(CardClient())
        self.assertEqual(json.load(get('/api/player?id=4233875'))['name'], 'Jason Robertson')
        for bad, code in (('/api/player?id=x', 400), ('/api/player', 400), ('/api/player?id=1', 502)):
            with self.assertRaises(urllib.error.HTTPError) as c:
                get(bad)
            self.assertEqual(c.exception.code, code)

    def test_error_and_path_traversal(self):
        get = self._run(FailingClient())
        with self.assertRaises(urllib.error.HTTPError) as c:
            get('/api/data')
        self.assertEqual(c.exception.code, 502)
        with self.assertRaises(urllib.error.HTTPError) as c:
            get('/../backend/settings.py')
        self.assertEqual(c.exception.code, 404)

    def test_client_gone_before_answer(self):
        """The page is reloaded while /api/data is being built: the browser drops the connection.
        The server must not print a traceback (it used to print two BrokenPipeError) and keeps working."""
        started, release = threading.Event(), threading.Event()

        class Slow(FakeClient):
            def pro_schedule(self):
                started.set()
                release.wait(5)
                return super().pro_schedule()

        get = self._run(Slow())
        port = int(get('/api/ping').url.rsplit(':', 1)[1].split('/')[0])
        sock = socket.create_connection(('127.0.0.1', port))
        sock.sendall(b'GET /api/data HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n')
        self.assertTrue(started.wait(5))
        # close with RST, as a browser aborting the request does: the server's next write fails at once
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack('ii', 1, 0))
        sock.close()
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            release.set()
            time.sleep(0.3)                      # the build finishes and the server tries to answer
            self.assertEqual(json.load(get('/api/ping')), {'live': True, 'write': False})
        self.assertEqual(err.getvalue(), '')


if __name__ == '__main__':
    unittest.main()
