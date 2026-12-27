"""The league's transactions for /api/transactions: adds, drops, waivers and trades of all teams, as in ESPN's Recent Activity."""
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from .scoring_periods import ScoringPeriods

# How a player moved, by ESPN's transaction type. A drop alone comes as ROSTER; the rest of ROSTER is lineup changes
HOW = {'FREEAGENT': 'fa', 'WAIVER': 'wv', 'TRADE_ACCEPT': 'tr', 'ROSTER': ''}
MOVES = ('ADD', 'DROP', 'TRADE')


class TransactionLog:
    # a day read while it may still go on (today, yesterday: ESPN's day ends about 3:00 ET) is asked again after this long
    REUSE_SECONDS = 30
    WORKERS = 6

    def __init__(self, settings, client, team_names):
        self.s = settings
        self.client = client
        self.team_names = team_names   # function: {league team id: name}
        self._days = {}                # {date the transactions were made on: (time.monotonic(), whether the day was over, entries)}
        self._players = {}             # {player id: [name, position, NHL team]}
        self._lock = threading.Lock()

    def build(self, start, end, schedule, today):
        """{'tx': [entries], 'teams': {id: name}, 'players': {id: [name, position, NHL team]}, 'trades': 1/0}.
        An entry: {id, t: when (ms), h: HOW, tm: the team that made it, m: [[player id, from team, to team]]}, the newest first; team 0
        is no team. trades: whether ESPN shows who was traded; without keys it hides that, and such a trade has an empty m.
        The days are ESPN's; one more on each side is added, since the page shows the reader's own dates."""
        with self._lock:
            periods = ScoringPeriods(schedule)
            first = periods.day_of(1)
            days = []
            if first:      # a request for a period outside the season gets the current one's transactions
                d, last = max(first, start - timedelta(days=1)), min(today, end + timedelta(days=1))
                while d <= last:
                    days.append(d)
                    d += timedelta(days=1)
            self._read(days, periods, today)
            rows = {x['id']: x for d in days for x in self._days[d][2]}
            vetoed = {x['r'] for x in rows.values() if x['h'] == 'veto'}
            tx = [{k: v for k, v in x.items() if k != 'r'} for x in rows.values()
                  if x['h'] != 'veto' and not (x['h'] == 'tr' and x['r'] in vetoed)]
            tx.sort(key=lambda x: (-x['t'], x['id']))
            ids = sorted({m[0] for x in tx for m in x['m']})
            self._name([i for i in ids if i not in self._players])
            return {'tx': tx, 'teams': {str(i): n for i, n in self.team_names().items()},
                    'players': {str(i): self._players[i] for i in ids if i in self._players},
                    'trades': 1 if self.s.espn_s2 and self.s.swid else 0}

    def _read(self, days, periods, today):
        now = time.monotonic()
        ask = [d for d in days if d not in self._days
               or not (self._days[d][1] or now - self._days[d][0] < self.REUSE_SECONDS)]
        if not ask:
            return
        with ThreadPoolExecutor(self.WORKERS) as pool:
            answers = list(pool.map(lambda d: self.client.transactions(periods.period_of(d)), ask))
        for d, r in zip(ask, answers):
            entries = [self.entry(t) for t in r.get('transactions') or []]
            self._days[d] = (now, d < today - timedelta(days=1), [x for x in entries if x])

    @staticmethod
    def entry(t):
        """An entry of build() with r, the trade it is about; None for what is not shown: lineups, the draft, claims that failed."""
        kind, status = t.get('type'), t.get('status')
        x = {'id': t.get('id'), 't': t.get('processDate') or t.get('proposedDate'), 'h': HOW.get(kind), 'tm': t.get('teamId'), 'm': [],
             'r': t.get('relatedTransactionId')}
        if kind == 'TRADE_VETO':
            return {**x, 'h': 'veto'}
        x['m'] = [[i.get('playerId'), i.get('fromTeamId') or 0, i.get('toTeamId') or 0]
                  for i in t.get('items') or [] if i.get('type') in MOVES]
        if kind == 'TRADE_ACCEPT' and not status and not x['m']:
            return x       # what ESPN answers without keys: the trade was accepted, the players are hidden
        return x if x['h'] is not None and status == 'EXECUTED' and x['m'] else None

    def _name(self, ids):
        if not ids:
            return
        for e in self.client.players_by_ids(ids).get('players') or []:
            p = e.get('player') or {}
            if p.get('fullName'):
                self._players[e.get('id') or p.get('id')] = [p['fullName'], p.get('defaultPositionId'), p.get('proTeamId')]
