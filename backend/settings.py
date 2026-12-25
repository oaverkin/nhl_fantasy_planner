"""Project settings and constants."""
import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

try:
    from zoneinfo import ZoneInfo
    ET = ZoneInfo('America/New_York')
except Exception:  # no time zone database (for example Windows without tzdata)
    ET = timezone(timedelta(hours=-5))

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FRONTEND_DIR = os.path.join(PROJECT_ROOT, 'frontend')
CONFIG_PATH = os.path.join(PROJECT_ROOT, 'espn_config.json')
PLANS_PATH = os.path.join(PROJECT_ROOT, 'espn_plans.json')   # week plans; kept next to the project (for example in OneDrive)

ESPN_API = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/fhl/seasons/{season}'
ESPN_WRITE_API = 'https://lm-api-writes.fantasy.espn.com/apis/v3/games/fhl/seasons/{season}'   # see lineup_writer.py
GOALIE_POSITION_ID = 5
IR_SLOT_ID = 8
BENCH_SLOT_ID = 7
LINEUP_SLOTS = {3: 9, 4: 6, 6: 2, 5: 2}   # {slot id: places}: F, D, UTIL, G (SLOT_LIMITS on the page)
FORECAST_DAYS = 60            # how many days of schedule the page gets
WAIVER_STATUS = 'WAIVERS'
BOARD_URL = 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl/scoreboard?dates=%s'   # public scoreboard, no keys
SINGLE_PERIOD_SPLIT = 5       # statSplitTypeId of single game day stats


def current_season(today=None):
    """An ESPN season is named by the year it ends: September 2026 to August 2027 is 2027."""
    today = today or datetime.now(tz=ET).date()
    return today.year + 1 if today.month >= 9 else today.year


@dataclass
class Settings:
    """League and server parameters. The access keys (espn_s2, SWID) are kept apart, in ConfigStore."""
    league_id: int = 1069086703
    team_id: int = 8
    season: int = 2027
    port: int = 8765
    espn_s2: str = ''
    swid: str = ''
