"""My fantasy team from ESPN's team_roster response: name, roster rows, acquisitions used."""
from .espn_client import EspnError
from .opponents import INJURY
from .settings import IR_SLOT_ID
from .utils import et_date, team_name


class MyTeam:
    def __init__(self, settings, resp, packer):
        self.s = settings
        self.resp = resp
        self.packer = packer
        self.team = self._find(resp)
        if not self.team:
            raise EspnError('Команда %s не найдена. Проверьте ключи и team_id.' % settings.team_id)

    def _find(self, resp):
        return next((t for t in (resp or {}).get('teams', []) if t.get('id') == self.s.team_id), None)

    @property
    def name(self):
        return team_name(self.team)

    @property
    def entries(self):
        return self.team['roster']['entries']

    def player_ids(self):
        return {e['playerId'] for e in self.entries if 'playerId' in e}

    def acquisitions(self):
        """{'cur': current matchup period, 'used': {matchup: acquisitions made}}."""
        tc = self.team.get('transactionCounter') or {}
        return {'cur': (self.resp.get('status') or {}).get('currentMatchupPeriod'),
                'used': tc.get('matchupAcquisitionTotals') or {}}

    def roster(self, stats, next_resp=None, tomorrow=None):
        """[name, position, NHL team, IR 1/0, acquired date, left date or '', injury, player id]. Today's roster plus the
        changes ESPN applies tomorrow: a player arriving tomorrow gets acquired = tomorrow, a leaving one gets the left date."""
        out = [self._row(e, stats) for e in self.entries]
        entries = self._next_entries(next_resp)
        if entries is None:
            return out
        today_ids = {e.get('playerId') for e in self.entries}
        next_ids = {e.get('playerId') for e in entries}
        day = tomorrow.isoformat()
        for row, e in zip(out, self.entries):
            if e.get('playerId') not in next_ids:
                row[5] = day
        for e in entries:
            if e.get('playerId') not in today_ids:
                row = self._row(e, stats)
                row[4] = day
                out.append(row)
        return out

    def _next_entries(self, next_resp):
        """Tomorrow's roster entries, or None without an answer (last day of the season, an error)."""
        entries = ((self._find(next_resp) or {}).get('roster') or {}).get('entries')
        return entries if entries else None

    def _row(self, e, stats):
        p = e['playerPoolEntry']['player']
        self.packer.put(stats, p)
        acquired = et_date(e['acquisitionDate']).isoformat() if e.get('acquisitionDate') else ''
        return [p['fullName'], p['defaultPositionId'], p['proTeamId'], 1 if e.get('lineupSlotId') == IR_SLOT_ID else 0, acquired,
                '', INJURY.get(p.get('injuryStatus'), ''), e.get('playerId') or p.get('id')]


def acquisition_rule(client):
    """Acquisition limit rule from the league settings: {'rate': number, 'pp': 1/0}.
    pp=1: rate acquisitions per game day of the matchup (ours is 5/7), otherwise rate per matchup."""
    a = (client.league_settings().get('settings') or {}).get('acquisitionSettings') or {}
    rate = a.get('matchupAcquisitionLimit')
    if not isinstance(rate, (int, float)) or rate < 0:
        return {}                  # -1 or missing: no per-matchup limit, or it is unknown
    return {'rate': rate, 'pp': 1 if a.get('matchupLimitPerScoringPeriod') else 0}
