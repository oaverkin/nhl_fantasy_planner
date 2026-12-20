"""Finding the league and team: from a team page link and by owner (SWID)."""
import re
from urllib.parse import parse_qs, urlparse


def parse_team_link(text):
    """Takes leagueId and teamId (whichever are there) from a fantasy.espn.com team page link.
    An empty string or a non-link gives an empty dict."""
    out = {}
    try:
        q = parse_qs(urlparse((text or '').strip().strip('"')).query)
    except ValueError:
        return out
    for key, name in (('leagueId', 'league_id'), ('teamId', 'team_id')):
        v = (q.get(key) or [''])[0]
        if v.isdigit():
            out[name] = int(v)
    return out


def _norm(swid):
    return re.sub(r'[{}\s]', '', str(swid or '')).lower()


def find_team_id(teams, swid):
    """Number of the team owned by this SWID; None if not found."""
    mine = _norm(swid)
    if not mine:
        return None
    for t in teams or []:
        owners = list(t.get('owners') or [])
        if t.get('primaryOwner'):
            owners.append(t['primaryOwner'])
        if any(_norm(o if isinstance(o, str) else (o or {}).get('id')) == mine for o in owners):
            return t.get('id')
    return None
