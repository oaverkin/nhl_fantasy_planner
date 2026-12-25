// "Пользователи" of the owner's panel: who may sign in, their team and the last visit.
class SiteUsers {
  static NOW_MS = 600000;    // the server saves a visit at most once in 5 minutes

  /** @param d the answer of /api/owner/users: { users, access, more? } */
  static html(d, now = Date.now()) {
    return d.users.map(u => SiteUsers.rowHtml(u, now)).join('') + SiteUsers.note(d);
  }

  static rowHtml(u, now) {
    const tag = (cls, text) => ` <span class="ow-tag ${cls}">${text}</span>`;
    const team = u.team ? `${Html.text(u.team)} · ${Html.text(u.league)}` : 'команда не выбрана';
    return `<div class="ow-us"><div><b>${Html.text(u.email)}</b>${u.owner ? tag('m', 'владелец') : ''}${u.access === false && !u.owner ? tag('k', 'доступ закрыт') : ''}` +
      `<small>${team}</small></div><div class="r">${SiteUsers.seen(u, now)}</div></div>`;
  }

  static seen(u, now) {
    if (!u.last) return u.team ? 'визитов ещё не записано<small>команда выбрана раньше</small>' : '<span class="ow-tag k">ещё не входил</span>';
    const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(u.last).setHours(0, 0, 0, 0)) / 86400000);
    const ago = now - u.last < SiteUsers.NOW_MS ? '<span class="ow-tag a">сейчас на сайте</span>'
      : days <= 0 ? 'сегодня' : days === 1 ? 'вчера' : `${days} дн. назад`;
    return `${ago}<small>${OwnerLog.time(u.last)}</small>`;
  }

  static note(d) {
    if (d.access === 'off') return '<p class="note">Здесь только те, кто уже входил. Чтобы видеть все почты с доступом, добавьте в Worker ключ Cloudflare для чтения (CF_ACCESS_TOKEN и CF_ACCOUNT_ID).</p>';
    if (d.access !== 'ok') return `<p class="ow-err" role="alert">Список доступа не загружен: ${Html.text(d.access)}. Показаны только те, кто уже входил.</p>`;
    return d.more ? '<p class="note">Доступ открыт не только этим почтам: в Cloudflare Access есть правило без почты.</p>' : '';
  }

  /** How many e-mails may sign in, or have signed in when the list is not known. */
  static count(d) { return d.access === 'ok' ? d.users.filter(u => u.access).length : d.users.length; }
}
