"""Maps ESPN scoring periods to calendar dates (ET)."""
from datetime import date, timedelta

from .utils import et_date


class ScoringPeriods:
    """Period number = date - offset. The offset comes from the game schedule, not from today's date:
    at night ESPN still treats yesterday as the current period."""

    def __init__(self, pro_schedule):
        self.schedule = pro_schedule
        counts = {}
        for t in pro_schedule['settings']['proTeams']:
            for sp, games in (t.get('proGamesByScoringPeriod') or {}).items():
                for g in games:
                    k = et_date(g['date']).toordinal() - int(sp)
                    counts[k] = counts.get(k, 0) + 1
        self.offset = max(counts, key=counts.get) if counts else None

    def period_of(self, day):
        """Scoring period number for a date, or None without a schedule."""
        return None if self.offset is None else day.toordinal() - self.offset

    def day_of(self, period):
        """The date of a scoring period, or None without a schedule."""
        return None if self.offset is None else date.fromordinal(period + self.offset)

    def first_game(self, period):
        """When the period's first NHL game starts (ms), or None if there are no games."""
        return min((g['date'] for t in self.schedule['settings']['proTeams']
                    for g in (t.get('proGamesByScoringPeriod') or {}).get(str(period), [])), default=None)

    def game_days(self, start, end):
        """{NHL team id: [abbreviation, [ET dates with a game from start to end]]}; teams without games are left out."""
        teams = {}
        for t in self.schedule['settings']['proTeams']:
            days = set()
            for games in (t.get('proGamesByScoringPeriod') or {}).values():
                for g in games:
                    d = et_date(g['date'])
                    if start <= d <= end:
                        days.add(d.isoformat())
            if days:
                teams[str(t['id'])] = [t['abbrev'], sorted(days)]
        return teams

    def week_periods(self, latest, start, today):
        """[(period, date)] from Monday to today, but not past ESPN's latestScoringPeriod."""
        if not latest or self.offset is None:
            return []
        out, d = [], start
        while d <= today:
            sp = d.toordinal() - self.offset
            if sp <= latest:
                out.append((sp, d))
            d += timedelta(days=1)
        return out
