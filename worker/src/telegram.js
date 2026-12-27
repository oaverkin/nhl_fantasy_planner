// Sends messages to a Telegram chat through the Bot API. The token is part of the address, so an address never goes to an error text.

/** retry: whether the same message may be sent again later. */
export class TelegramError extends Error {
  constructor(text, retry) { super(text); this.retry = retry; }
}

export class Telegram {
  static TIMEOUT_MS = 10000;

  constructor(token, chatId, fetchFn = (...a) => fetch(...a)) {
    this.token = token;
    this.chatId = chatId;
    this.fetch = fetchFn;
  }

  /** The bot of the Worker's secrets TELEGRAM_TOKEN and TELEGRAM_CHAT_ID, or null if one is missing. */
  static fromEnv(env, fetchFn) {
    const [token, chat] = [env.TELEGRAM_TOKEN, env.TELEGRAM_CHAT_ID].map((x) => String(x || '').trim());
    return token && chat ? new Telegram(token, chat, fetchFn) : null;
  }

  /** text: Telegram's HTML; buttons: [[label, url]] in one row under the message; silent: without a sound. */
  async send({ text, buttons = [] }, silent = false) {
    const body = { chat_id: this.chatId, text, parse_mode: 'HTML', disable_notification: silent, link_preview_options: { is_disabled: true } };
    if (buttons.length) body.reply_markup = { inline_keyboard: [buttons.map(([label, url]) => ({ text: label, url }))] };
    let r;
    try {
      r = await this.fetch(`https://api.telegram.org/bot${this.token}/sendMessage`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(Telegram.TIMEOUT_MS) });
    } catch (e) {
      throw new TelegramError('Нет связи с Telegram', true);
    }
    if (r.ok) return;
    const why = await r.json().catch(() => ({}));
    const moved = (why.parameters || {}).migrate_to_chat_id;   // the group has become a supergroup
    throw new TelegramError(`Telegram не принял сообщение (${r.status}): ${why.description || ''}`
      + (moved ? `. Новый TELEGRAM_CHAT_ID: ${moved}` : ''), r.status === 429 || r.status >= 500);
  }
}
