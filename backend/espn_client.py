"""ESPN client: GET requests only, it never changes anything on the site."""
import json
import urllib.error
import urllib.request

from .settings import ESPN_API, Settings


class EspnError(Exception):
    """An ESPN request error with a message the user can understand."""


class EspnClient:
    def __init__(self, settings: Settings, timeout=30):
        self.s = settings
        self.timeout = timeout
        self.base = ESPN_API.format(season=settings.season)
        self.league = '%s/segments/0/leagues/%s' % (self.base, settings.league_id)

    def get(self, url, filt=None):
        headers = {
            'Cookie': 'espn_s2=%s; SWID=%s' % (self.s.espn_s2, self.s.swid),
            'Accept': 'application/json',
            'User-Agent': 'Mozilla/5.0',
        }
        if filt is not None:
            headers['x-fantasy-filter'] = json.dumps(filt)
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                raise EspnError('ESPN отклонил ключи (%d). Обновите espn_s2 и SWID: удалите espn_config.json '
                                'и запустите программу заново.' % e.code)
            raise EspnError('ESPN ответил ошибкой %d.' % e.code)
        except urllib.error.URLError as e:
            raise EspnError('Нет связи с ESPN: %s' % e.reason)

    # --- requests ---
    def team_roster(self, scoring_period=None):
        """My roster. Without scoring_period ESPN returns the roster of its current period, which changes only
        in the morning ET: at night after the week turns over it is still yesterday's roster without today's adds."""
        url = '%s?forTeamId=%s&view=mRoster&view=mTeam&view=mStatus' % (self.league, self.s.team_id)
        return self.get(url + ('&scoringPeriodId=%d' % scoring_period if scoring_period else ''))

    def teams(self):
        """League teams with owners (needed to find mine by SWID)."""
        return (self.get('%s?view=mTeam' % self.league) or {}).get('teams', [])

    def season_stats_only(self):
        """Player filter part: only season-total actual stats. Without it ESPN sends 7 stat sets per player
        (last 7/15/30 days, projections, previous season), which doubles the response."""
        return {'filterStatsForExternalIds': {'value': [self.s.season]},
                'filterStatsForSourceIds': {'value': [0]},
                'filterStatsForSplitTypeIds': {'value': [0]}}

    def free_agents(self, slot_ids, limit, statuses=('FREEAGENT', 'WAIVERS')):
        f = {'players': {**self.season_stats_only(), 'filterStatus': {'value': list(statuses)},
                         'filterSlotIds': {'value': slot_ids},
                         'sortPercOwned': {'sortPriority': 1, 'sortAsc': False},
                         'limit': limit, 'offset': 0}}
        return self.get('%s?view=kona_player_info' % self.league, filt=f)

    def pro_schedule(self):
        return self.get('%s?view=proTeamSchedules_wl' % self.base)

    def league_settings(self):
        """League settings: acquisitionSettings holds the per-matchup acquisition limit."""
        return self.get('%s?view=mSettings' % self.league)

    def box_score(self, scoring_period):
        """League matchup lineups for a game day; players carry that day's stats."""
        return self.get('%s?view=mBoxscore&scoringPeriodId=%d' % (self.league, scoring_period))

    def transactions(self, scoring_period):
        return self.get('%s?view=mTransactions2&scoringPeriodId=%d' % (self.league, scoring_period))

    def matchups(self, periods):
        """League matchups in the given periods, one request for both uses: who plays whom and the
        category score (scoreByStat), plus teams with records and standings. About 680 KB for 4 periods,
        instead of the whole-season schedule (205 KB) plus mMatchup with rosters (750 KB)."""
        f = {'schedule': {'filterMatchupPeriodIds': {'value': list(periods)}}}
        return self.get('%s?view=mMatchupScore&view=mScoreboard&view=mTeam' % self.league, filt=f)

    def team_lineup(self, team_id):
        """One league team's current roster and lineup with injuries (~140 KB, the whole league is ~1.3 MB)."""
        return self.get('%s?view=mRoster&view=mTeam&forTeamId=%d' % (self.league, team_id))

    def search_players(self, name, limit):
        """Players of any status whose first or last name starts with name."""
        f = {'players': {**self.season_stats_only(), 'filterName': {'value': name},
                         'sortPercOwned': {'sortPriority': 1, 'sortAsc': False},
                         'limit': limit, 'offset': 0}}
        return self.get('%s?view=kona_player_info' % self.league, filt=f)

    def player_card(self, player_id, scoring_period=None):
        """One player as in ESPN's player card pop-up: season and last 7 days totals, stats of single games
        (the last GAMES of them, the previous season's included), ownership, position rank, injury status."""
        f = {'players': {'filterIds': {'value': [player_id]},
                         'filterStatsForTopScoringPeriodIds': {
                             'value': self.CARD_GAMES,
                             'additionalValue': ['00%s' % self.s.season, '01%s' % self.s.season]}}}
        url = '%s?view=kona_playercard' % self.league
        return self.get(url + ('&scoringPeriodId=%d' % scoring_period if scoring_period else ''), filt=f)

    CARD_GAMES = 82    # single games in the player card answer: a whole season, as the ESPN site asks

    def players_by_ids(self, ids):
        f = {'players': {**self.season_stats_only(), 'filterIds': {'value': list(ids)}}}   # no limit: ESPN wants a sort with it
        return self.get('%s?view=kona_player_info' % self.league, filt=f)
