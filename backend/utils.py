"""Мелкие общие функции."""
from datetime import datetime

from .settings import ET


def et_date(ms):
    """Дата по времени США (ET) из миллисекунд."""
    return datetime.fromtimestamp(ms / 1000, tz=ET).date()


def team_name(team):
    """League team name from an ESPN team object: 'name', or 'location nickname' in older answers."""
    return (team.get('name') or '%s %s' % (team.get('location', ''), team.get('nickname', ''))).strip()
