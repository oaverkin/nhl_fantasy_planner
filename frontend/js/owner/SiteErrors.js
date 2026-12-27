// The site's errors in the owner's panel: 5xx answers of the main site, the ones marked as fixed at the end.
class SiteErrors {
  static LOGS = 'https://dash.cloudflare.com/?to=/:account/workers-and-pages/observability/';
  static LOG_DAYS = 7;       // Cloudflare keeps its logs this long
  static WHERE = {
    '/api/data': 'Обновление данных', '/api/live': 'Матчи НХЛ', '/api/lineups': 'Расстановка с ESPN', '/api/search': 'Поиск игрока',
    '/api/player': 'Карточка игрока', '/api/plans': 'Планы', '/api/me': 'Вход и выбор команды', '/api/teams': 'Список команд',
    '/api/espn/lineup': 'Отправка состава на ESPN', '/owner': 'Панель владельца', '/cron': 'Проверка статусов раз в час', '/cron/bot': 'Бот Telegram',
  };

  static where(api) { return SiteErrors.WHERE[api] || (api.startsWith('/api/owner/') ? 'Панель владельца' : api); }

  static times(n) {
    const few = n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14);
    return `${n} ${few ? 'раза' : 'раз'}`;
  }

  /** @param list the answer of /api/owner/errors, already in the order to show */
  static html(list, now = Date.now()) {
    const open = list.filter(x => !x.fixed), fixed = list.filter(x => x.fixed);
    return (open.map(x => SiteErrors.rowHtml(x, now)).join('') || '<p class="note ow-none">Неисправленных ошибок нет</p>') +
      (fixed.length ? `<div class="ow-sub">Исправлены · ${fixed.length}</div>` + fixed.map(x => SiteErrors.rowHtml(x, now)).join('') : '');
  }

  static rowHtml(x, now) {
    const old = now - x.last > SiteErrors.LOG_DAYS * 86400000;
    const link = old ? '<small>в Cloudflare уже удалена</small>' : `<a href="${SiteErrors.LOGS}" target="_blank" rel="noopener">Cloudflare ↗</a>`;
    const note = [Html.text(SiteErrors.where(x.api)), 'код ' + x.status, SiteErrors.times(x.n)];
    if (x.n > 1) note.push('впервые ' + OwnerLog.time(x.first));
    if (x.fixed) note.push('исправлено ' + OwnerLog.time(x.fixed));
    return `<div class="ow-ev${x.fixed ? ' ow-fixed' : ''}"><span class="step-ic ${x.fixed ? 'a' : 'r'}" aria-hidden="true">${x.fixed ? '✓' : '!'}</span>` +
      `<div><p>${Html.text(x.text)}</p><small>${note.join(' · ')}</small>${x.ray && !old ? `<small>запрос <code>${Html.text(x.ray)}</code></small>` : ''}</div>` +
      `<div class="ow-t"><time datetime="${new Date(x.last).toISOString()}">${OwnerLog.time(x.last)}</time>${link}` +
      `<button type="button" data-error="${x.id}" data-last="${x.last}" data-fixed="${x.fixed ? '' : 1}">${x.fixed ? 'Вернуть' : 'Исправлено'}</button></div></div>`;
  }
}
