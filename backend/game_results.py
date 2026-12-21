"""NHL teams' games for the coming weeks: opponent, home/away, score of played games."""
import json
import logging
import urllib.request
from datetime import timedelta

from .settings import BOARD_URL
from .utils import et_date

log = logging.getLogger(__name__)


class Scoreboard:
    """Public NHL scoreboard for a day: {game id: [state 0/1/2, {team: [goals, home 1/0]}, OT/SO, clock]},
    the team both as its ESPN id and as 'home' / 'away'; clock is the period and time of a game in progress."""

    def fetch(self, day):
        try:
            with urllib.request.urlopen(BOARD_URL % day.strftime('%Y%m%d'), timeout=20) as r:
                j = json.load(r)
        except Exception as e:
            log.warning('NHL scoreboard for %s not loaded: %s', day.isoformat(), e)
            return {}
        out = {}
        for e in j.get('events', []):
            try:
                scores = {}
                for x in e['competitions'][0]['competitors']:
                    side = [int(x.get('score') or 0), 1 if x['homeAway'] == 'home' else 0]
                    scores[x['homeAway']] = side
                    scores[str((x.get('team') or {}).get('id'))] = side
                status = e['status']['type']
                state = {'pre': 0, 'in': 1, 'post': 2}.get(status.get('state'), 0)
                detail = status.get('shortDetail') or ''
                suffix = 'SO' if 'SO' in detail else 'OT' if 'OT' in detail else ''
                out[str(e['id'])] = [state, scores, suffix, detail if state == 1 else '']
            except Exception:
                pass
        return out


class GameResults:
    def __init__(self, scoreboard=None):
        self.scoreboard = scoreboard or Scoreboard()
        self.past = {}       # {date: scoreboard} for days before yesterday: their scores are final

    def _board(self, day, today):
        if day >= today - timedelta(days=1):
            return self.scoreboard.fetch(day)
        if day not in self.past:
            board = self.scoreboard.fetch(day)
            if not board:
                return board            # the scoreboard did not answer: not cached, asked again next time
            self.past[day] = board
        return self.past[day]

    def build(self, pro_schedule, start, end, today):
        """{team id: {date: [opponent, home 1/0, game id, state, own goals, opponent's goals, OT/SO,
        start time in ms, clock of a game in progress]}}"""
        results = {}
        for old in [k for k in self.past if k < start]:
            del self.past[old]
        d = start
        while d <= min(today, end):
            results.update(self._board(d, today))
            d += timedelta(days=1)
        return self._rows(pro_schedule, start, end, results)

    def today(self, pro_schedule, today):
        """Today's games only, as build() gives them: one scoreboard request, the cache of past days untouched."""
        return self._rows(pro_schedule, today, today, self.scoreboard.fetch(today))

    @staticmethod
    def _rows(pro_schedule, start, end, results):
        abbr = {t['id']: t['abbrev'] for t in pro_schedule['settings']['proTeams']}
        games = {}
        for t in pro_schedule['settings']['proTeams']:
            for gl in (t.get('proGamesByScoringPeriod') or {}).values():
                for m in gl:
                    day = et_date(m['date'])
                    if not start <= day <= end:
                        continue
                    home = m['homeProTeamId'] == t['id']
                    opp = abbr.get(m['awayProTeamId'] if home else m['homeProTeamId'], '?')
                    r = results.get(str(m['id']))
                    if r:
                        # the scoreboard knows which side the team is on: ESPN's fantasy schedule
                        # sometimes has home and away swapped (OTT at CHI on Dec 20, 2026 was listed as home)
                        own = r[1].get(str(t['id'])) or r[1].get('home' if home else 'away') or [0, 1 if home else 0]
                        other = r[1].get('away' if own[1] else 'home') or [0, 0]
                        home = bool(own[1])
                        row = [opp, 1 if home else 0, m['id'], r[0], own[0], other[0], r[2], m.get('date'),
                               r[3] if len(r) > 3 else '']
                    else:
                        row = [opp, 1 if home else 0, m['id'], 0, 0, 0, '', m.get('date'), '']
                    games.setdefault(str(t['id']), {})[day.isoformat()] = row
        return games
