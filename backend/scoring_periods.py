"""Соответствие игровых периодов ESPN и календарных дат (ET)."""
from datetime import timedelta

from .utils import et_date


class ScoringPeriods:
    """Номер периода = дата - смещение. Смещение берём из расписания матчей, а не из сегодняшней даты:
    ночью ESPN ещё считает вчерашний день текущим периодом."""

    def __init__(self, pro_schedule):
        counts = {}
        for t in pro_schedule['settings']['proTeams']:
            for sp, games in (t.get('proGamesByScoringPeriod') or {}).items():
                for g in games:
                    k = et_date(g['date']).toordinal() - int(sp)
                    counts[k] = counts.get(k, 0) + 1
        self.offset = max(counts, key=counts.get) if counts else None

    def period_of(self, day):
        """Номер игрового периода для даты или None, если расписания нет."""
        return None if self.offset is None else day.toordinal() - self.offset

    def week_periods(self, latest, start, today):
        """[(период, дата)] от понедельника до сегодня, но не дальше latestScoringPeriod ESPN."""
        if not latest or self.offset is None:
            return []
        out, d = [], start
        while d <= today:
            sp = d.toordinal() - self.offset
            if sp <= latest:
                out.append((sp, d))
            d += timedelta(days=1)
        return out
