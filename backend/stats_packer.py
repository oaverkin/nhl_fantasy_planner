"""Упаковка статистики игрока в короткий массив в порядке колонок ESPN."""
from .settings import GOALIE_POSITION_ID


class StatsPacker:
    # номера статов ESPN, сверены с таблицей сайта
    SKATER_IDS = (30, 13, 14, 16, 15, 17, 38, 39, 22, 25, 27, 28, 29, 31, 32, 33)  # GP G A PTS +/- PIM PPP SHP GWG SHFT ATOI HAT SOG HIT BLK DEF
    GOALIE_COLUMNS = ('GS', 'W', 'GA', 'SV', 'SO', 'MIN', 'GAA', 'SV%')
    TOI_TOTAL_ID = 26      # за один матч среднее время (27) не приходит, есть только общее

    def __init__(self, season):
        self.stat_set_id = '00%s' % season   # «00» = сезон целиком

    def pack(self, player):
        """Сезонная статистика: список значений или None, если её нет."""
        entry = next((z for z in (player.get('stats') or []) if z.get('id') == self.stat_set_id), None)
        s = (entry or {}).get('stats')
        if not s:
            return None
        return self.pack_row(s, player.get('defaultPositionId') == GOALIE_POSITION_ID)

    def put(self, stats, player):
        """Adds the player's season stats to stats {name: packed row}, if ESPN sent any."""
        packed = self.pack(player)
        if packed is not None:
            stats[player['fullName']] = packed

    def pack_row(self, s, goalie):
        """Упаковывает словарь статов ESPN (за сезон или за один день)."""
        n = lambda k: s.get(str(k)) or 0
        if goalie:
            return [n(0), n(1), n(4), n(6), n(7), round(n(8) / 60), round(n(10), 3), round(n(11), 4)]
        row = [n(k) for k in self.SKATER_IDS]
        row[10] = int(n(27) or n(self.TOI_TOTAL_ID))   # ATOI в секундах; доли отбрасываем, как ESPN
        return row
