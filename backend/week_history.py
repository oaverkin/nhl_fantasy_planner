"""То, что уже произошло с начала прошлой (или этой) недели: статистика по дням, расстановки и убранные игроки."""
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
        self.cache = cache        # {(вид, период): ответ} для завершённых дней, общий для всех сборок
        self._boxes = None

    def _get(self, kind, sp, latest, fetch):
        """Ответ ESPN за период; завершённые дни (раньше latestScoringPeriod) берутся из кэша."""
        if self.cache is None or sp >= latest:
            return fetch(sp)
        key = (kind, sp)
        if key not in self.cache:
            self.cache[key] = fetch(sp)
        return self.cache[key]

    def _week_boxes(self, latest, start, today):
        """[(дата, боксскор)] за дни с start по сегодня; запрашиваются один раз на сборку."""
        if self._boxes is None:
            self._boxes = [(day, self._get('box', sp, latest, self.client.box_score))
                           for sp, day in self.periods.week_periods(latest, start, today)]
        return self._boxes

    def day_stats(self, latest, start, today):
        """{дата: {имя: [статы..., слот]}}: кто из вашего состава играл в этот день.
        Слот в конце массива: 7 скамейка, 8 IR (в итог дня ESPN они не входят)."""
        out = {}
        for day, resp in self._week_boxes(latest, start, today):
            rows = self._my_day_rows(resp)
            if rows:
                out[day.isoformat()] = rows
        return out

    def lineups(self, latest, start, today, team_ids):
        """{дата: {id команды: [строки Opponents.lineup_row]}} за прошедшие дни с start (сегодня не входит)."""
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
            roster = (side or {}).get('rosterForCurrentScoringPeriod')
            if not roster:
                continue
            rows = {}
            for e in roster.get('entries', []):
                p = e['playerPoolEntry']['player']
                z = next((q for q in (p.get('stats') or [])
                          if q.get('statSplitTypeId') == SINGLE_PERIOD_SPLIT and q.get('stats')), None)
                if z:
                    goalie = p.get('defaultPositionId') == GOALIE_POSITION_ID
                    rows[p['fullName']] = self.packer.pack_row(z['stats'], goalie) + [e.get('lineupSlotId')]
            return rows
        return {}

    def drops(self, latest, start, today, on_roster, stats):
        """Убранные с даты start игроки, которых нет в составе: [имя, позиция, команда, дата сброса по ET]."""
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
            out.append([q['fullName'], q['defaultPositionId'], q['proTeamId'], dropped[p['id']]])
        return out
