"""Игры команд NHL на ближайшие недели: соперник, место, счёт сыгранных матчей."""
import json
import logging
import urllib.request
from datetime import timedelta

from .settings import BOARD_URL
from .utils import et_date

log = logging.getLogger(__name__)


class Scoreboard:
    """Публичное табло NHL за день: {id игры: [состояние 0/1/2, счёт дома, счёт гостей, OT/SO]}."""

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
                scores = {x['homeAway']: int(x.get('score') or 0) for x in e['competitions'][0]['competitors']}
                status = e['status']['type']
                state = {'pre': 0, 'in': 1, 'post': 2}.get(status.get('state'), 0)
                detail = status.get('shortDetail') or ''
                suffix = 'SO' if 'SO' in detail else 'OT' if 'OT' in detail else ''
                out[str(e['id'])] = [state, scores.get('home', 0), scores.get('away', 0), suffix]
            except Exception:
                pass
        return out


class GameResults:
    def __init__(self, scoreboard=None):
        self.scoreboard = scoreboard or Scoreboard()
        self.past = {}       # {дата: табло} за дни раньше вчерашнего: счёт там уже окончательный

    def _board(self, day, today):
        if day >= today - timedelta(days=1):
            return self.scoreboard.fetch(day)
        if day not in self.past:
            board = self.scoreboard.fetch(day)
            if not board:
                return board            # табло не ответило: в кэш не кладём, спросим в следующий раз
            self.past[day] = board
        return self.past[day]

    def build(self, pro_schedule, start, end, today):
        """{id команды: {дата: [соперник, дома(1/0), id игры, состояние, голы свои, чужие, OT/SO]}}"""
        abbr = {t['id']: t['abbrev'] for t in pro_schedule['settings']['proTeams']}
        results = {}
        for old in [k for k in self.past if k < start]:
            del self.past[old]
        d = start
        while d <= min(today, end):
            results.update(self._board(d, today))
            d += timedelta(days=1)
        games = {}
        for t in pro_schedule['settings']['proTeams']:
            for gl in (t.get('proGamesByScoringPeriod') or {}).values():
                for m in gl:
                    day = et_date(m['date'])
                    if not start <= day <= end:
                        continue
                    home = m['homeProTeamId'] == t['id']
                    opp = abbr.get(m['awayProTeamId'] if home else m['homeProTeamId'], '?')
                    row = [opp, 1 if home else 0, m['id']]
                    r = results.get(str(m['id']))
                    row += [r[0], r[1] if home else r[2], r[2] if home else r[1], r[3]] if r else [0, 0, 0, '']
                    games.setdefault(str(t['id']), {})[day.isoformat()] = row
        return games
