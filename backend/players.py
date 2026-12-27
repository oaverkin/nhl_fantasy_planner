"""Player rows outside my roster: free agents and waivers, planned players, name search."""
from .opponents import INJURY
from .settings import WAIVER_STATUS
from .utils import team_name


class PlayerLists:
    SKATER_SLOTS = [0, 1, 2, 4]
    GOALIE_SLOTS = [5]
    # How many free agents to take by percent owned. With 90 skaters players under ~5 % owned were cut
    # (for example Will Borgen at 4 %); 300 reaches about 0.3 %.
    SKATERS_LIMIT = 300
    GOALIES_LIMIT = 50
    WAIVERS_LIMIT = 50   # waivers usually hold a few recently dropped players
    SEARCH_LIMIT = 25

    def __init__(self, settings, client, packer):
        self.s = settings
        self.client = client
        self.packer = packer
        self._team_names = None   # league team names by id, asked once per server run

    def skaters(self, stats):
        return self._free_agents(self.SKATER_SLOTS, self.SKATERS_LIMIT, stats)

    def goalies(self, stats):
        return self._free_agents(self.GOALIE_SLOTS, self.GOALIES_LIMIT, stats)

    def _free_agents(self, slots, limit, stats):
        """The top `limit` by percent owned plus every player on waivers: a recently dropped player with
        low ownership (say 308th in the list) would be missed otherwise."""
        entries = self.client.free_agents(slots, limit).get('players', [])
        seen = {e.get('id') for e in entries}
        for e in self.client.free_agents(slots, self.WAIVERS_LIMIT, (WAIVER_STATUS,)).get('players', []):
            if e.get('id') not in seen:
                seen.add(e.get('id'))
                entries.append(e)
        return [self.row(e, stats) for e in entries]

    def row(self, entry, stats):
        """[name, position, NHL team, % owned, injury, waivers 1/0, id]; season stats go into stats."""
        q = entry['player']
        self.packer.put(stats, q)
        own = round(((q.get('ownership') or {}).get('percentOwned') or 0) * 10) / 10
        return [q['fullName'], q['defaultPositionId'], q['proTeamId'], own, INJURY.get(q.get('injuryStatus'), ''),
                1 if entry.get('status') == WAIVER_STATUS else 0, entry.get('id') or q.get('id')]

    def planned(self, want_ids, listed, stats):
        """Planned players missing from the free-agent lists (`listed` ids): those still free (rows like
        sk/g) and those taken by other teams ({id: team name})."""
        ids = [i for i in want_ids if i not in listed]
        if not ids:
            return [], {}
        free, taken = [], {}
        for e in self.client.players_by_ids(ids).get('players', []):
            if e.get('status') in ('FREEAGENT', WAIVER_STATUS):
                free.append(self.row(e, stats))
            elif e.get('onTeamId') and e['onTeamId'] != self.s.team_id:
                taken[str(e.get('id'))] = self.team_label(e['onTeamId'])
                # another team's player stays in the plan (a trade): without stats the page shows "no stats"
                self.packer.put(stats, e.get('player') or {})
        return free, taken

    def search(self, name):
        """Name search among all league players except mine. Rows like sk/g, the eighth element is the
        owner team's name, or '' for a free agent. Runs only when the page asks."""
        rows, stats = [], {}
        for e in self.client.search_players(name, self.SEARCH_LIMIT).get('players', []):
            owner = e.get('onTeamId') or 0
            if e.get('status') == 'ONTEAM' and owner == self.s.team_id:
                continue
            if e.get('status') not in ('FREEAGENT', WAIVER_STATUS, 'ONTEAM') or 'fullName' not in e.get('player', {}):
                continue
            rows.append(self.row(e, stats) + [self.team_label(owner) if e.get('status') == 'ONTEAM' else ''])
        return {'p': rows, 'st': stats}

    def team_label(self, team_id):
        return self.league_teams().get(team_id) or 'команда %s' % team_id

    def league_teams(self):
        """{id: league team name}. The team list is asked once per server run."""
        if self._team_names is None:
            self._team_names = {t.get('id'): team_name(t) for t in self.client.teams()}
        return self._team_names
