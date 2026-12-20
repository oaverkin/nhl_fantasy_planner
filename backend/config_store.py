"""Keeps the ESPN keys in a file next to the project."""
import getpass
import json
import os
import sys
from dataclasses import asdict

from .settings import CONFIG_PATH, Settings, current_season
from .team_lookup import parse_team_link


class ConfigStore:
    def __init__(self, path=CONFIG_PATH):
        self.path = path

    def load(self, interactive=True):
        """Reads the settings; without keys asks for them in the console and saves them."""
        s = Settings()
        raw = {}
        if os.path.exists(self.path):
            with open(self.path, encoding='utf-8') as f:
                raw = json.load(f)
            raw['swid'] = raw.pop('SWID', raw.get('swid', ''))
            for k, v in raw.items():
                if hasattr(s, k) and k != 'season':   # old versions wrote season themselves; it does not pin the season
                    setattr(s, k, v)
        # the season follows the date; season_override in the file pins it by hand
        self._season_override = raw.get('season_override')
        s.season = self._season_override or current_season()
        need_keys = not s.espn_s2 or not s.swid
        need_team = 'team_id' not in raw or 'league_id' not in raw
        if (need_keys or need_team or 'season' in raw) and interactive:
            if need_keys:
                self._ask_keys(s)
            if need_team:
                self._ask_team(s)
            self.save(s)              # also drops the outdated season field
        return s

    def save(self, s):
        data = asdict(s)
        data.pop('season')            # the season follows the date, it is not written to the file
        if getattr(self, '_season_override', None):
            data['season_override'] = self._season_override
        data['SWID'] = data.pop('swid')
        with open(self.path, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        try:
            os.chmod(self.path, 0o600)
        except OSError:
            pass
        print('Ключи сохранены в', self.path)

    @staticmethod
    def _ask_team(s):
        print('Вставьте ссылку на страницу вашей команды на fantasy.espn.com (из неё берутся лига и команда).')
        print('Если лига та же, что по умолчанию, просто нажмите Enter: команда определится по вашему SWID.')
        while True:
            text = input('Ссылка: ').strip()
            found = parse_team_link(text)
            if found or not text:
                break
            print('В ссылке нет leagueId и teamId. Откройте страницу своей команды и скопируйте адрес целиком.')
        s.league_id = found.get('league_id', s.league_id)
        s.team_id = found.get('team_id', 0)       # 0: found by SWID at start

    @staticmethod
    def _ask_keys(s):
        print('Нужны два ключа ESPN из вашего браузера (cookies сайта fantasy.espn.com): espn_s2 и SWID.')
        print('Ввод скрыт, вставьте значение и нажмите Enter. Ключи сохранятся только в espn_config.json.')
        s.espn_s2 = getpass.getpass('espn_s2: ').strip().strip('"')
        s.swid = getpass.getpass('SWID: ').strip().strip('"')
        if not s.espn_s2 or not s.swid:
            sys.exit('Ключи не введены.')
