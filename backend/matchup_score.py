"""Matchup score by category (H2H most categories): overall W-L-T and every category's values, as on ESPN."""
from .utils import team_name

# League categories in ESPN's table order: G A PTS +/- PIM PPP SHP GWG SHFT ATOI HAT SOG HIT BLK DEF | W SV SO GAA SV%
CATEGORY_IDS = (13, 14, 16, 15, 17, 38, 39, 22, 25, 27, 28, 29, 31, 32, 33, 1, 6, 7, 10, 11)
RESULT = {'WIN': 1, 'LOSS': -1, 'TIE': 0}


class MatchupScore:
    # the previous and the current matchup: future ones have no score yet
    MATCHUPS_BEFORE = 1

    def __init__(self, settings):
        self.s = settings

    def build(self, current, schedule):
        """{'m': {matchup: {'t': [my id, opponent id], 'w': [[W, L, T] mine, opponent's],
        'v': [category values mine, opponent's], 'r': [category result for me 1/0/-1/None]}},
        'rec': {id: [name, W, L, T, seed]}}. schedule is ESPN's matchups() answer (shared with Opponents)."""
        if not current:
            return {}
        periods = list(range(max(1, current - self.MATCHUPS_BEFORE), current + 1))
        out = {}
        for m in schedule.get('schedule', []):
            mp = m.get('matchupPeriodId')
            sides = [m.get('home') or {}, m.get('away') or {}]
            ids = [x.get('teamId') for x in sides]
            if mp not in periods or self.s.team_id not in ids:
                continue
            if ids[0] != self.s.team_id:
                sides.reverse()
            mine, theirs = (self._score(x) for x in sides)
            if not mine.get('scoreByStat'):
                continue
            out[str(mp)] = {
                't': [x.get('teamId') for x in sides],
                'w': [[c.get('wins') or 0, c.get('losses') or 0, c.get('ties') or 0] for c in (mine, theirs)],
                'v': [self._values(c) for c in (mine, theirs)],
                'r': [RESULT.get(((mine['scoreByStat'].get(str(k)) or {}).get('result'))) for k in CATEGORY_IDS],
            }
        return {'m': out, 'rec': self._records(schedule.get('teams', []))} if out else {}

    @staticmethod
    def _score(side):
        """The live score, as the ESPN site shows it: with today's games, finished and in progress.
        cumulativeScore counts finished days only; the live one comes in the same answer."""
        live = side.get('cumulativeScoreLive') or {}
        return live if live.get('scoreByStat') else (side.get('cumulativeScore') or {})

    @staticmethod
    def _values(score):
        by = score.get('scoreByStat') or {}
        return [(by.get(str(k)) or {}).get('score') for k in CATEGORY_IDS]

    @staticmethod
    def _records(teams):
        rec = {}
        for t in teams:
            o = (t.get('record') or {}).get('overall') or {}
            name = team_name(t)
            rec[str(t.get('id'))] = [name, o.get('wins') or 0, o.get('losses') or 0, o.get('ties') or 0,
                                     t.get('playoffSeed') or 0]
        return rec
