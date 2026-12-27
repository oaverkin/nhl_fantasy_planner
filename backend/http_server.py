"""Local HTTP server: serves frontend/, ESPN data at /api/data, today's score at /api/live,
my lineups by day at /api/lineups, changing them on ESPN at /api/espn/lineup, adds and drops there at
/api/espn/swaps, player search at /api/search, the player card at /api/player, the league's transactions at
/api/transactions and plans at /api/plans."""
import json
import mimetypes
import os
from datetime import date, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs

from .espn_client import EspnError
from .plan_store import MAX_BYTES, PlanStore
from .settings import ET, FRONTEND_DIR

ALLOWED_HOSTS = ('127.0.0.1', 'localhost')
MAX_WANT = 50                # how many planned players to check in one request
MIN_SEARCH, MAX_SEARCH = 3, 40   # player search text length


class PlannerHandler(BaseHTTPRequestHandler):
    builder = None          # PlannerDataBuilder, set when the server is created
    plans = None            # PlanStore
    lineup_writer = None    # LineupWriter, or None: lineups cannot be changed on ESPN
    roster_writer = None    # RosterWriter, the same for adds and drops
    static_dir = FRONTEND_DIR

    def log_message(self, *a):
        pass

    # --- responses ---
    def _send(self, code, body, ctype):
        data = body.encode('utf-8') if isinstance(body, str) else body
        try:
            self.send_response(code)
            self.send_header('Content-Type', ctype)
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(data)
        except ConnectionError:
            # the browser left before the answer (page reloaded or tab closed while the data was being built):
            # there is no one to answer, and an error answer to the same closed socket would fail again
            self.close_connection = True

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False), 'application/json; charset=utf-8')

    # --- routes ---
    def do_GET(self):
        host = (self.headers.get('Host') or '').split(':')[0]
        if host not in ALLOWED_HOSTS:
            return self._send(403, 'forbidden', 'text/plain')
        path = self.path.split('?')[0]
        if path == '/api/ping':
            return self._json(200, {'live': True, 'write': self.lineup_writer is not None})
        if path == '/api/data':
            return self._api_data()
        if path == '/api/live':
            return self._api_live()
        if path == '/api/lineups':
            return self._api_lineups()
        if path == '/api/search':
            return self._api_search()
        if path == '/api/player':
            return self._api_player()
        if path == '/api/transactions':
            return self._api_transactions()
        if path == '/api/espn/swaps' and self.roster_writer:
            return self._api_espn_swaps_check()
        if path == '/api/plans':
            plans, mtime = self.plans.read()
            return self._json(200, {'plans': plans, 'mt': mtime, 'file': self.plans.path})
        return self._static(path)

    def do_POST(self):
        host = (self.headers.get('Host') or '').split(':')[0]
        # the X-BSR header makes the browser send a preflight, so other sites cannot write plans
        if host not in ALLOWED_HOSTS or self.headers.get('X-BSR') != '1':
            return self._send(403, 'forbidden', 'text/plain')
        path = self.path.split('?')[0]
        if path == '/api/espn/lineup' and self.lineup_writer:
            return self._api_espn_lineup()
        if path == '/api/espn/swaps' and self.roster_writer:
            return self._api_espn_swaps()
        if path != '/api/plans':
            return self._send(404, 'not found', 'text/plain')
        try:
            mtime = self.plans.write(self._body())
        except (ValueError, OSError) as e:
            return self._json(400, {'error': 'Не удалось сохранить планы: %s' % e})
        self._json(200, {'mt': mtime})

    def _body(self):
        """The JSON body of a POST; ValueError if it is missing, too long or not JSON."""
        n = int(self.headers.get('Content-Length') or 0)
        if not 0 < n <= MAX_BYTES:
            raise ValueError('размер')
        return json.loads(self.rfile.read(n).decode('utf-8'))

    def _api_espn_lineup(self):
        """Changes my lineup on ESPN: {'days': {date: [{id, from, to}]}} -> {'days': {date: {'ok': 1} or {'error': text}}}."""
        try:
            days = self.lineup_writer.parse(self._body())
        except ValueError as e:
            return self._json(400, {'error': 'Не удалось прочитать изменения: %s' % e})
        try:
            self._json(200, {'days': self.lineup_writer.apply(days)})
        except EspnError as e:
            self._json(502, {'error': str(e)})
        except Exception as e:
            self._json(500, {'error': 'Ошибка обновления состава: %s' % e})
        finally:
            self.builder.forget_lineups(days)

    def _api_espn_swaps_check(self):
        """/api/espn/swaps?add=1,2: my roster and where the players to add are now (RosterWriter.check); changes nothing."""
        add = parse_qs(self.path.partition('?')[2]).get('add', [''])[0]
        ids = list(dict.fromkeys(int(x) for x in add.split(',') if x.isdigit()))[:MAX_WANT]
        try:
            self._json(200, self.roster_writer.check(ids))
        except EspnError as e:
            self._json(502, {'error': str(e)})
        except Exception as e:
            self._json(500, {'error': 'Ошибка проверки замен: %s' % e})

    def _api_espn_swaps(self):
        """Adds free agents and drops my players on ESPN: {'swaps': [{add, drop}]} -> {'swaps': [{'ok': 1} or {'error': text}]}."""
        try:
            swaps = self.roster_writer.parse(self._body())
        except ValueError as e:
            return self._json(400, {'error': 'Не удалось прочитать замены: %s' % e})
        try:
            self._json(200, {'swaps': self.roster_writer.apply(swaps)})
        except EspnError as e:
            self._json(502, {'error': str(e)})
        except Exception as e:
            self._json(500, {'error': 'Ошибка замен: %s' % e})
        finally:
            self.builder.forget_lineups([datetime.now(tz=ET).date()])

    def _api_data(self):
        query = self.path.partition('?')[2]
        want = parse_qs(query).get('want', [''])[0]
        ids = [int(x) for x in want.split(',') if x.isdigit()][:MAX_WANT]   # ids of planned players
        try:
            hist = date.fromisoformat(parse_qs(query).get('from', [''])[0])   # start of the previous matchup
        except ValueError:
            hist = None
        try:
            auto = parse_qs(query).get('auto', [''])[0] == '1'   # page auto-refresh, not the button
            self._json(200, self.builder.build(want_ids=ids, hist_start=hist, auto=auto))
        except EspnError as e:
            self._json(502, {'error': str(e)})
        except Exception as e:
            self._json(500, {'error': 'Ошибка обработки данных: %s' % e})

    def _api_live(self):
        try:
            self._json(200, self.builder.live())
        except EspnError as e:
            self._json(502, {'error': str(e)})
        except Exception as e:
            self._json(500, {'error': 'Ошибка счёта игр: %s' % e})

    def _api_lineups(self):
        query = parse_qs(self.path.partition('?')[2])
        try:
            start, end = (date.fromisoformat(query.get(k, [''])[0]) for k in ('from', 'to'))
        except ValueError:
            return self._json(400, {'error': 'Нужны даты from и to'})
        try:
            self._json(200, self.builder.lineups(start, end, query.get('auto', [''])[0] == '1'))
        except EspnError as e:
            self._json(502, {'error': str(e)})
        except Exception as e:
            self._json(500, {'error': 'Ошибка расстановки: %s' % e})

    def _api_search(self):
        name = parse_qs(self.path.partition('?')[2]).get('q', [''])[0].strip()
        if not MIN_SEARCH <= len(name) <= MAX_SEARCH:
            return self._json(400, {'error': 'Нужно от %d до %d символов' % (MIN_SEARCH, MAX_SEARCH)})
        try:
            self._json(200, self.builder.search(name))
        except EspnError as e:
            self._json(502, {'error': str(e)})
        except Exception as e:
            self._json(500, {'error': 'Ошибка поиска: %s' % e})

    def _api_player(self):
        pid = parse_qs(self.path.partition('?')[2]).get('id', [''])[0]
        if not pid.isdigit() or len(pid) > 12:
            return self._json(400, {'error': 'Нужен id игрока'})
        try:
            self._json(200, self.builder.player_card(int(pid)))
        except EspnError as e:
            self._json(502, {'error': str(e)})
        except Exception as e:
            self._json(500, {'error': 'Ошибка карточки игрока: %s' % e})

    def _api_transactions(self):
        query = parse_qs(self.path.partition('?')[2])
        try:
            start, end = (date.fromisoformat(query.get(k, [''])[0]) for k in ('from', 'to'))
        except ValueError:
            return self._json(400, {'error': 'Нужны даты from и to'})
        try:
            self._json(200, self.builder.transactions(start, end))
        except EspnError as e:
            self._json(502, {'error': str(e)})
        except Exception as e:
            self._json(500, {'error': 'Ошибка истории транзакций: %s' % e})

    def _static(self, path):
        rel = 'index.html' if path in ('/', '') else path.lstrip('/')
        full = os.path.realpath(os.path.join(self.static_dir, rel))
        root = os.path.realpath(self.static_dir)
        if not full.startswith(root + os.sep) or not os.path.isfile(full):
            return self._send(404, 'not found', 'text/plain')
        ctype = mimetypes.guess_type(full)[0] or 'application/octet-stream'
        if ctype.startswith('text/') or ctype in ('application/javascript',):
            ctype += '; charset=utf-8'
        with open(full, 'rb') as f:
            self._send(200, f.read(), ctype)


def make_server(builder, port, host='127.0.0.1', plans=None, lineup_writer=None, roster_writer=None):
    handler = type('BoundHandler', (PlannerHandler,), {'builder': builder, 'plans': plans or PlanStore(),
                                                       'lineup_writer': lineup_writer, 'roster_writer': roster_writer})
    return ThreadingHTTPServer((host, int(port)), handler)
