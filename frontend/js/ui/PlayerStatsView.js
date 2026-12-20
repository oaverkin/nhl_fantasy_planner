// Season and game stat values formatted as on the ESPN site (roster, free agents, day panel).
class PlayerStatsView {
  static format(label, v) {
    if (v == null) return '-';
    if (label === 'ATOI') return DateUtil.minSec(v);
    if (label === '+/-') return v > 0 ? '+' + v : '' + v;
    if (label === 'GAA') return (+v).toFixed(2);
    if (label === 'SV%') return (+v).toFixed(3).replace(/^0/, '');
    return String(Math.round(v * 1000) / 1000);
  }
}
