"""A player's card, like the pop-up on the ESPN site: who he is, season and last 7 days totals, game log."""
from datetime import timedelta

from .espn_client import EspnError
from .opponents import INJURY
from .settings import GOALIE_POSITION_ID, SINGLE_PERIOD_SPLIT, WAIVER_STATUS
from .utils import et_date


class PlayerCard:
    # game log rows: the ESPN pop-up shows 5 and 15 after "Show more"
    LOG_ROWS = 15

    def __init__(self, settings, client, packer, team_label):
        self.s = settings
        self.client = client
        self.packer = packer
        self.team_label = team_label     # league team name by id

    def build(self, player_id, schedule, periods, today):
        """{id, name, num, pos, team, inj, injury, own, ownCh, rank, st, owner, season, l7, log}.
        injury: see injury().
        season, l7: packed stats as in the page's columns, or None. log: [[date, opponent, home 1/0, stats or None]],
        newest first: the player's team games up to today, or up to tomorrow when the team does not play today,
        with his stats where he played (a backup goalie's games without a start show as dashes, as on ESPN)."""
        entry = next((e for e in self.client.player_card(player_id, periods.period_of(today)).get('players', [])
                      if (e.get('id') or (e.get('player') or {}).get('id')) == player_id), None)
        p = (entry or {}).get('player')
        if not p or 'fullName' not in p:
            raise EspnError('ESPN не нашёл игрока %s.' % player_id)
        goalie = p.get('defaultPositionId') == GOALIE_POSITION_ID
        sets = {z.get('id'): z.get('stats') for z in p.get('stats') or [] if z.get('stats')}
        pack = lambda s: self.packer.pack_row(s, goalie) if s else None
        own = p.get('ownership') or {}
        status = entry.get('status') or ''
        return {
            'id': player_id,
            'name': p['fullName'],
            'num': p.get('jersey') or '',
            'pos': p.get('defaultPositionId'),
            'team': p.get('proTeamId'),
            'inj': INJURY.get(p.get('injuryStatus'), ''),
            'injury': self.injury(p),
            'own': round((own.get('percentOwned') or 0) * 10) / 10,
            'ownCh': round((own.get('percentChange') or 0) * 10) / 10,
            'rank': ((entry.get('ratings') or {}).get('0') or {}).get('positionalRanking'),
            'st': 'W' if status == WAIVER_STATUS else 'T' if status == 'ONTEAM' else 'F',
            'owner': self.team_label(entry['onTeamId']) if status == 'ONTEAM' and entry.get('onTeamId') else '',
            'season': pack(sets.get('00%s' % self.s.season)),
            'l7': pack(sets.get('01%s' % self.s.season)),
            'log': self.game_log(p, goalie, schedule, today),
        }

    @staticmethod
    def injury(p):
        """{type, back, season} of a player who is not healthy: ESPN's name of the injury, the expected return date
        ('' if not known) and whether he is out for the season. None if ESPN tells nothing. Only the card's answer has it."""
        d = p.get('injuryDetails') or {}
        if not d or not INJURY.get(p.get('injuryStatus')):
            return None
        back = d.get('expectedReturnDate') or []
        out = {'type': d.get('type') or '', 'back': '%04d-%02d-%02d' % tuple(back) if len(back) == 3 else '',
               'season': bool(d.get('outForSeason'))}
        return out if any(out.values()) else None

    def game_log(self, p, goalie, schedule, today):
        abbr, games = {}, {}       # NHL team abbreviations; {game id: (date, home team, away team)}
        for t in schedule['settings']['proTeams']:
            abbr[t['id']] = t.get('abbrev', '?')
            for gl in (t.get('proGamesByScoringPeriod') or {}).values():
                for g in gl:
                    games[str(g['id'])] = (et_date(g['date']), g.get('homeProTeamId'), g.get('awayProTeamId'))
        # this season's single games the player played: {game id: (his team then, stats)}
        played = {}
        for z in p.get('stats') or []:
            if (z.get('statSplitTypeId') == SINGLE_PERIOD_SPLIT and z.get('seasonId') == self.s.season
                    and not z.get('statSourceId') and z.get('stats')):
                played[str(z.get('externalId'))] = (z.get('proTeamId') or p.get('proTeamId'), z['stats'])
        team = p.get('proTeamId')
        rows = {}
        for gid, (day, home, away) in games.items():
            if gid in played:
                side = played[gid][0]       # a traded player's old games are with his old team
                stats = self.packer.pack_row(played[gid][1], goalie)
            elif team in (home, away):
                side, stats = team, None
            else:
                continue
            rows[gid] = [day.isoformat(), abbr.get(away if side == home else home, '?'), 1 if side == home else 0, stats]
        # one game that is not over yet at most: today's, or tomorrow's when the team has no game today
        last = today if any(r[0] == today.isoformat() for r in rows.values()) else today + timedelta(days=1)
        log = sorted((r for r in rows.values() if r[0] <= last.isoformat()), key=lambda r: r[0], reverse=True)
        return log[:self.LOG_ROWS]
