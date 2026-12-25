"""App start: keys, server, opening the browser."""
import logging
import sys
import threading
import webbrowser

from .config_store import ConfigStore
from .data_builder import PlannerDataBuilder
from .espn_client import EspnClient, EspnError
from .http_server import make_server
from .lineup_writer import LineupWriter
from .roster_writer import RosterWriter
from .plan_store import PlanStore
from .team_lookup import find_team_id


def resolve_team(settings, client, store):
    """Finds my team by SWID and stores its number in espn_config.json."""
    try:
        teams = client.teams()
    except EspnError as e:
        sys.exit(str(e))
    tid = find_team_id(teams, settings.swid)
    if not tid:
        names = ', '.join('%s: %s' % (t.get('id'), t.get('name') or t.get('nickname') or '?') for t in teams)
        sys.exit('Не нашёл вашу команду по SWID. Впишите teamId в espn_config.json (команды лиги: %s).' % names)
    settings.team_id = tid
    store.save(settings)
    print('Ваша команда определена: teamId', tid)


def main():
    # warnings about data parts that failed to load (see PlannerDataBuilder._safely), one line each
    logging.basicConfig(level=logging.WARNING, format='%(asctime)s  %(message)s', datefmt='%H:%M:%S')
    store = ConfigStore()
    settings = store.load()
    client = EspnClient(settings)
    if not settings.team_id:
        resolve_team(settings, client, store)
    builder = PlannerDataBuilder(settings, client)
    try:
        plans = PlanStore()
        server = make_server(builder, settings.port, plans=plans, lineup_writer=LineupWriter(settings, client),
                             roster_writer=RosterWriter(settings, client))
    except OSError:
        sys.exit('Порт %s занят. Закройте другой запуск программы или смените port в espn_config.json.' % settings.port)
    url = 'http://127.0.0.1:%s/' % settings.port
    print('Планировщик запущен:', url)
    print('Планы сохраняются в:', plans.path)
    print('Остановить: Ctrl+C')
    threading.Timer(0.7, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\nОстановлено.')
