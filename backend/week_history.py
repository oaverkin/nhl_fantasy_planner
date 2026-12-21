"""What has already happened since the start of the previous (or this) week: stats by day, lineups, dropped players."""
from .opponents import Opponents
from .scoring_periods import ScoringPeriods
from .settings import GOALIE_POSITION_ID, SINGLE_PERIOD_SPLIT
from .utils import et_date


class WeekHistory:
    def __init__(self, settings, client, packer, periods: ScoringPeriods, cache=None):
        self.s = settings
        self.client = client
        self.packer = packer
        self.periods = periods
        self.cache = cache        # {(view, period): answer} for finished days, shared by all builds
        self._boxes = None

    def _get(self, kind, sp, latest, fetch):
        """ESPN answer for a period; finished days (before latestScoringPeriod) come from the cache."""
        if self.cache is None or sp >= latest:
            return fetch(sp)
        key = (kind, sp)
        if key not in self.cache:
            self.cache[key] = fetch(sp)
        return self.cache[key]

    def _week_boxes(self, latest, start, today):
        """[(date, box score)] for days from start to today; asked once per build."""
        if self._boxes is None:
            self._boxes = [(day, self._get('box', sp, latest, self.client.box_score))
                           for sp, day in self.periods.week_periods(latest, start, today)]
        return self._boxes

    def day_stats(self, latest, start, today):
        """{date: {name: [stats..., slot]}}: who of your roster played that day.
        The slot ends the array: 7 bench, 8 IR (ESPN leaves them out of the day's total)."""
        out = {}
        for day, resp in self._week_boxes(latest, start, today):
            rows = self._my_day_rows(resp)
            if rows:
                out[day.isoformat()] = rows
        return out

    def opponent_today(self, latest, start, today):
        """{today: {name: [stats..., slot]}}: today's game stats of the team I play today (from today's box score,
        already asked for day_stats); empty before ESPN has today's box score."""
        for day, resp in self._week_boxes(latest, start, today):
            if day != today:
                continue
            for m in resp.get('schedule', []):
                sides = [m.get('home') or {}, m.get('away') or {}]
                ids = [x.get('teamId') for x in sides]
                if self.s.team_id in ids:
                    rows = self._day_rows(sides[1] if ids[0] == self.s.team_id else sides[0])
                    return {day.isoformat(): rows} if rows else {}
        return {}

    def lineups(self, latest, start, today, team_ids):
        """{date: {team id: [Opponents.lineup_row rows]}} for past days from start (today excluded)."""
        out = {}
        for day, resp in self._week_boxes(latest, start, today):
            if day >= today:
                continue
            for m in resp.get('schedule', []):
                for side in (m.get('home'), m.get('away')):
                    tid = (side or {}).get('teamId')
                    roster = (side or {}).get('rosterForCurrentScoringPeriod')
                    if tid in team_ids and roster:
                        out.setdefault(day.isoformat(), {})[str(tid)] = [
                            Opponents.lineup_row(e) for e in roster.get('entries', [])]
        return out

    def _my_day_rows(self, resp):
        for m in resp.get('schedule', []):
            side = next((m.get(k) for k in ('home', 'away') if (m.get(k) or {}).get('teamId') == self.s.team_id), None)
            if (side or {}).get('rosterForCurrentScoringPeriod'):
                return self._day_rows(side)
        return {}

    def _day_rows(self, side):
        """{name: [stats..., slot]} of a box score side: the players with stats that day."""
        rows = {}
        for e in ((side or {}).get('rosterForCurrentScoringPeriod') or {}).get('entries', []):
            p = e['playerPoolEntry']['player']
            z = next((q for q in (p.get('stats') or [])
                      if q.get('statSplitTypeId') == SINGLE_PERIOD_SPLIT and q.get('stats')), None)
            if z:
                goalie = p.get('defaultPositionId') == GOALIE_POSITION_ID
                rows[p['fullName']] = self.packer.pack_row(z['stats'], goalie) + [e.get('lineupSlotId')]
        return rows

    def drops(self, latest, start, today, on_roster, stats):
        """Players dropped since start who are not on the roster: [name, position, team, drop date ET, player id]."""
        dropped = {}
        for sp, _ in self.periods.week_periods(latest, start, today):
            for t in self._get('tr', sp, latest, self.client.transactions).get('transactions', []):
                if t.get('status') != 'EXECUTED' or t.get('teamId') != self.s.team_id:
                    continue
                d = et_date(t.get('processDate') or t.get('proposedDate'))
                if d < start:
                    continue
                for it in t.get('items', []):
                    if it.get('type') == 'DROP' and it.get('fromTeamId') == self.s.team_id:
                        dropped[it['playerId']] = d.isoformat()
        ids = [i for i in dropped if i not in on_roster]
        if not ids:
            return []
        out = []
        for p in self.client.players_by_ids(ids).get('players', []):
            q = p['player']
            packed = self.packer.pack(q)
            if packed is not None:
                stats[q['fullName']] = packed
            out.append([q['fullName'], q['defaultPositionId'], q['proTeamId'], dropped[p['id']], p['id']])
        return out
