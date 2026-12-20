"""Соперники по матчам и их составы: для сравнения числа играющих по дням."""
from .settings import GOALIE_POSITION_ID, SINGLE_PERIOD_SPLIT

# статус травмы ESPN -> короткая метка; OUT, IR и SUSP на странице считаются неиграющими, DTD играющим
INJURY = {'OUT': 'OUT', 'INJURY_RESERVE': 'IR', 'DAY_TO_DAY': 'DTD', 'SUSPENSION': 'SUSP'}


class Opponents:
    # прошлый матч, текущий и два следующих, как вкладки недель на странице. Номер текущего матча ESPN
    # меняет только утром по ET, поэтому берём с запасом: соседний матч лишним не будет
    MATCHUPS_BEFORE = 1
    MATCHUPS_AHEAD = 3

    def __init__(self, settings, client, rosters=None):
        self.s = settings
        self.client = client
        # {team id: {'n': name, 'r': roster rows}}: opponents' rosters kept between builds
        self.rosters = {} if rosters is None else rosters

    @classmethod
    def periods(cls, current):
        """Matchup periods shown as week tabs: the previous one, the current one and the next ones."""
        return list(range(max(1, current - cls.MATCHUPS_BEFORE), current + cls.MATCHUPS_AHEAD))

    def build(self, current, history_lineups, schedule, refresh_all=True):
        """{'m': {matchup: opponent id}, 't': {id: {'n': name, 'r': roster}}, 'p': {date: {id: lineup}}}.
        schedule: ESPN matchups response for periods(current). history_lineups(ids) returns past days' lineups.
        The current opponent's roster is read on every build, the others only when refresh_all
        (refresh button, server start) or when they are not in memory yet."""
        if not current:
            return {}
        wanted = self.periods(current)
        opp = {}
        for m in schedule.get('schedule', []):
            mp = m.get('matchupPeriodId')
            if mp not in wanted:
                continue
            ids = [(m.get(k) or {}).get('teamId') for k in ('home', 'away')]
            if self.s.team_id in ids:
                other = next((i for i in ids if i != self.s.team_id), None)
                if other:
                    opp[str(mp)] = other
        need, now = set(opp.values()), opp.get(str(current))
        for tid in [t for t in self.rosters if t not in need]:
            del self.rosters[tid]
        for tid in sorted(need):
            if refresh_all or tid == now or tid not in self.rosters:
                team = self._team(tid)
                if team:
                    self.rosters[tid] = team
        teams = {str(t): self.rosters[t] for t in need if t in self.rosters}
        # past days' lineups: mine and the opponents' (a day's box score only has the team I played)
        ids = [self.s.team_id] + sorted(need)
        return {'m': opp, 't': teams, 'p': history_lineups(ids)}

    def _team(self, team_id):
        """{'n': name, 'r': roster rows} of one team, or None if ESPN did not return it."""
        t = next((x for x in self.client.team_lineup(team_id).get('teams', []) if x.get('id') == team_id), None)
        if not t:
            return None
        name = (t.get('name') or '%s %s' % (t.get('location', ''), t.get('nickname', ''))).strip()
        return {'n': name, 'r': [self.roster_row(e) for e in (t.get('roster') or {}).get('entries', [])]}

    @staticmethod
    def roster_row(entry):
        """[имя, позиция, команда НХЛ, слот, травма] — по текущей расстановке."""
        p = entry['playerPoolEntry']['player']
        return [p['fullName'], p['defaultPositionId'], p.get('proTeamId'), entry.get('lineupSlotId'),
                INJURY.get(p.get('injuryStatus'), '')]

    @staticmethod
    def lineup_row(entry):
        """[имя, позиция, команда НХЛ, слот, сыграл 1/0] — расстановка за прошедший день из боксскора.
        Вратарь считается сыгравшим, только если начинал матч (GS)."""
        p = entry['playerPoolEntry']['player']
        z = next((q['stats'] for q in (p.get('stats') or [])
                  if q.get('statSplitTypeId') == SINGLE_PERIOD_SPLIT and q.get('stats')), None)
        played = bool(z) and (p.get('defaultPositionId') != GOALIE_POSITION_ID or bool(z.get('0')))
        return [p['fullName'], p.get('defaultPositionId'), p.get('proTeamId'), entry.get('lineupSlotId'), 1 if played else 0]
