"""Счёт матча по категориям (H2H most categories): общий W-L-T и значения каждой категории, как на ESPN."""

# Категории лиги в порядке таблицы ESPN: G A PTS +/- PIM PPP SHP GWG SHFT ATOI HAT SOG HIT BLK DEF | W SV SO GAA SV%
CATEGORY_IDS = (13, 14, 16, 15, 17, 38, 39, 22, 25, 27, 28, 29, 31, 32, 33, 1, 6, 7, 10, 11)
RESULT = {'WIN': 1, 'LOSS': -1, 'TIE': 0}


class MatchupScore:
    # прошлый и текущий матч: у будущих счёта ещё нет
    MATCHUPS_BEFORE = 1

    def __init__(self, settings, client, finished=None):
        self.s = settings
        self.client = client
        self.finished = {} if finished is None else finished   # {матч: счёт} закончившихся матчей, общий для сборок

    def build(self, current):
        """{'m': {матч: {'t': [мой id, id соперника], 'w': [[В, П, Н] мои, соперника],
        'v': [значения категорий мои, соперника], 'r': [итог категории для меня 1/0/-1/None]}},
        'rec': {id: [название, В, П, Н, место]}}."""
        if not current:
            return {}
        periods = list(range(max(1, current - self.MATCHUPS_BEFORE), current + 1))
        for k in [k for k in self.finished if int(k) not in periods]:
            del self.finished[k]
        # закончившийся матч запрашивается один раз; текущий — каждый раз (в нём и рекорды команд)
        ask = [p for p in periods if p == current or str(p) not in self.finished]
        resp = self.client.matchup_scores(ask)
        out = {k: v for k, v in self.finished.items()}
        for m in resp.get('schedule', []):
            mp = m.get('matchupPeriodId')
            sides = [m.get('home') or {}, m.get('away') or {}]
            ids = [x.get('teamId') for x in sides]
            if mp not in ask or self.s.team_id not in ids:
                continue
            if ids[0] != self.s.team_id:
                sides.reverse()
            mine, theirs = (x.get('cumulativeScore') or {} for x in sides)
            if not mine.get('scoreByStat'):
                continue
            out[str(mp)] = {
                't': [x.get('teamId') for x in sides],
                'w': [[c.get('wins') or 0, c.get('losses') or 0, c.get('ties') or 0] for c in (mine, theirs)],
                'v': [self._values(c) for c in (mine, theirs)],
                'r': [RESULT.get(((mine['scoreByStat'].get(str(k)) or {}).get('result'))) for k in CATEGORY_IDS],
            }
            if mp < current:
                self.finished[str(mp)] = out[str(mp)]
        return {'m': out, 'rec': self._records(resp.get('teams', []))} if out else {}

    @staticmethod
    def _values(score):
        by = score.get('scoreByStat') or {}
        return [(by.get(str(k)) or {}).get('score') for k in CATEGORY_IDS]

    @staticmethod
    def _records(teams):
        rec = {}
        for t in teams:
            o = (t.get('record') or {}).get('overall') or {}
            name = (t.get('name') or '%s %s' % (t.get('location', ''), t.get('nickname', ''))).strip()
            rec[str(t.get('id'))] = [name, o.get('wins') or 0, o.get('losses') or 0, o.get('ties') or 0,
                                     t.get('playoffSeed') or 0]
        return rec
