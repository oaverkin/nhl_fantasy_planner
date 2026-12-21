"""Matchup opponents and their rosters: to compare how many players play each day."""
from .settings import GOALIE_POSITION_ID, SINGLE_PERIOD_SPLIT
from .utils import team_name

# ESPN injury status -> short label; the page treats OUT, IR and SUSP as not playing, DTD as playing
INJURY = {'OUT': 'OUT', 'INJURY_RESERVE': 'IR', 'DAY_TO_DAY': 'DTD', 'SUSPENSION': 'SUSP'}


class Opponents:
    # the previous matchup, the current one and the next two, like the week tabs on the page. ESPN changes
    # the current matchup number only in the morning ET, hence the margin: a neighbouring matchup does no harm
    MATCHUPS_BEFORE = 1
    MATCHUPS_AHEAD = 3

    def __init__(self, settings, client, rosters=None, packer=None):
        self.s = settings
        self.client = client
        self.packer = packer
        # {team id: {'n': name, 'r': roster rows, 's': {name: season stats}}}: opponents' rosters kept between builds
        self.rosters = {} if rosters is None else rosters

    @classmethod
    def periods(cls, current):
        """Matchup periods shown as week tabs: the previous one, the current one and the next ones."""
        return list(range(max(1, current - cls.MATCHUPS_BEFORE), current + cls.MATCHUPS_AHEAD))

    def build(self, current, history_lineups, schedule, refresh_all=True, stats=None):
        """{'m': {matchup: opponent id}, 't': {id: {'n': name, 'r': roster}}, 'p': {date: {id: lineup}}}.
        schedule: ESPN matchups response for periods(current). history_lineups(ids) returns past days' lineups.
        The current opponent's roster is read on every build, the others only when refresh_all
        (refresh button, server start) or when they are not in memory yet.
        stats {name: season stats} gets the opponents' players (they come in the same roster answer)."""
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
        teams = {str(t): {'n': self.rosters[t]['n'], 'r': self.rosters[t]['r']} for t in need if t in self.rosters}
        if stats is not None:
            for t in sorted(need):
                for name, row in (self.rosters.get(t) or {}).get('s', {}).items():
                    stats.setdefault(name, row)
        # past days' lineups: mine and the opponents' (a day's box score only has the team I played)
        ids = [self.s.team_id] + sorted(need)
        return {'m': opp, 't': teams, 'p': history_lineups(ids)}

    def _team(self, team_id):
        """{'n': name, 'r': roster rows} of one team, or None if ESPN did not return it."""
        t = next((x for x in self.client.team_lineup(team_id).get('teams', []) if x.get('id') == team_id), None)
        if not t:
            return None
        entries = (t.get('roster') or {}).get('entries', [])
        season = {}
        if self.packer:
            for e in entries:
                self.packer.put(season, e['playerPoolEntry']['player'])
        return {'n': team_name(t), 'r': [self.roster_row(e) for e in entries], 's': season}

    @staticmethod
    def roster_row(entry):
        """[name, position, NHL team, slot, injury, player id] from the current lineup."""
        p = entry['playerPoolEntry']['player']
        return [p['fullName'], p['defaultPositionId'], p.get('proTeamId'), entry.get('lineupSlotId'),
                INJURY.get(p.get('injuryStatus'), ''), entry.get('playerId') or p.get('id')]

    @staticmethod
    def lineup_row(entry):
        """[name, position, NHL team, slot, played 1/0, player id]: a past day's lineup from the box score.
        A goalie counts as played only if he started the game (GS)."""
        p = entry['playerPoolEntry']['player']
        z = next((q['stats'] for q in (p.get('stats') or [])
                  if q.get('statSplitTypeId') == SINGLE_PERIOD_SPLIT and q.get('stats')), None)
        played = bool(z) and (p.get('defaultPositionId') != GOALIE_POSITION_ID or bool(z.get('0')))
        return [p['fullName'], p.get('defaultPositionId'), p.get('proTeamId'), entry.get('lineupSlotId'), 1 if played else 0,
                entry.get('playerId') or p.get('id')]
