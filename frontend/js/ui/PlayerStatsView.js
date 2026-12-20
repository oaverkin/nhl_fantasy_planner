// Строка со статистикой сезона: полевые (16 колонок) или вратари (8 колонок).
class PlayerStatsView {
  static format(label, v) {
    if (v == null) return '-';
    if (label === 'ATOI') return DateUtil.minSec(v);
    if (label === '+/-') return v > 0 ? '+' + v : '' + v;
    if (label === 'GAA') return (+v).toFixed(2);
    if (label === 'SV%') return (+v).toFixed(3).replace(/^0/, '');
    return String(Math.round(v * 1000) / 1000);
  }

  static html(stats, name, pos) {
    const s = stats[name];
    const labels = pos === GOALIE_ID ? GOALIE_STAT_LABELS : SKATER_STAT_LABELS;
    if (!s) return '<div class="stwrap">Статов нет — нажмите «Обновить данные».</div>';
    return '<div class="stwrap"><table class="st"><tr>' + labels.map(l => '<th>' + l + '</th>').join('') +
      '</tr><tr>' + labels.map((l, i) => '<td>' + PlayerStatsView.format(l, s[i]) + '</td>').join('') + '</tr></table></div>';
  }
}
