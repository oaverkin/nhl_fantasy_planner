// "Результаты" of "Главная" (the site owner's section): the season's matchups, the record after each one and the chart.
class SeasonResults {
  /**
   * @param r rows of /api/owner/results: [matchup, opponent, won, lost, tied categories, result (1, 0, -1; null while it runs)]
   * @returns { rows: [{ id, opp, w, l, t, result, diff, record }], record, done }: record is "8–4" (or "8–4–1" with ties)
   */
  static build(r) {
    const n = { 1: 0, '-1': 0, 0: 0 };
    const rows = r.map(([id, opp, w, l, t, result]) => {
      if (result !== null) n[result]++;
      return { id, opp, w, l, t, result, diff: w - l, record: SeasonResults._record(n) };
    });
    return { rows, record: SeasonResults._record(n), done: n[1] + n[-1] + n[0] };
  }

  static _record(n) { return n[1] + '–' + n[-1] + (n[0] ? '–' + n[0] : ''); }

  static name(result) { return result === null ? 'идёт' : { 1: 'Победа', '-1': 'Поражение', 0: 'Ничья' }[result]; }

  static signed(n) { return n > 0 ? '+' + n : n < 0 ? '−' + -n : '0'; }

  static html(s) {
    return `<div class="ow-res"><div><div class="ow-rec"><b>${s.record}</b><span>побед и поражений<br>сыграно туров: ${s.done}</span></div>${SeasonResults.chart(s.rows)}` +
      '<p class="ow-lg"><i class="w"></i>победа<i class="l"></i>поражение · столбец: на сколько категорий больше выиграно или проиграно, пунктир: тур идёт</p></div>' +
      `<div class="ow-rl" tabindex="0" role="region" aria-label="Результаты по турам"><table class="ow-rt"><thead><tr><th>Тур</th><th class="l">Соперник</th><th>Категории</th><th>Итог</th><th>Сезон</th></tr></thead><tbody>${[...s.rows].reverse().map(SeasonResults._row).join('')}</tbody></table></div></div>`;
  }

  static _row(x) {
    return `<tr><td>${x.id}</td><td class="l">${Html.text(x.opp)}</td><td>${x.w}–${x.l}–${x.t}</td><td class="${x.result === 1 ? 'w' : 'x'}">${SeasonResults.name(x.result)}</td><td>${x.record}</td></tr>`;
  }

  /** A bar per matchup: up for more categories won, down for more lost. */
  static chart(rows) {
    const W = 720, H = 220, max = Math.max(4, ...rows.map(x => Math.abs(x.diff))), step = W / Math.max(rows.length, 13), mid = 106, k = 80 / max;
    const bars = rows.map((x, i) => {
      const h = Math.max(1, Math.abs(x.diff) * k), up = x.diff >= 0, cx = Math.round((i + .5) * step), w = Math.round(step * .7);
      return `<rect class="${x.result === null ? 'now' : x.result === 1 ? 'w' : 'l'}" x="${cx - w / 2}" y="${(up ? mid - h : mid).toFixed(1)}" width="${w}" height="${h.toFixed(1)}" rx="3"><title>Тур ${x.id}: ${Html.text(x.opp)}, ${x.w}–${x.l}–${x.t}, ${SeasonResults.name(x.result)}</title></rect>` +
        `<text class="v" x="${cx}" y="${(up ? mid - h - 6 : mid + h + 16).toFixed(1)}">${SeasonResults.signed(x.diff)}</text><text x="${cx}" y="${H - 4}">${x.id}</text>`;
    }).join('');
    return `<svg class="ow-ch" viewBox="0 0 ${W} ${H}" role="img" aria-label="Разница выигранных и проигранных категорий по турам"><line x1="0" x2="${W}" y1="${mid}" y2="${mid}"/>${bars}</svg>`;
  }
}
