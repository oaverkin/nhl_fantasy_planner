// Who is asking: the e-mail from Cloudflare Access. Access signs every request it lets through with a JWT
// in the Cf-Access-Jwt-Assertion header; the Worker checks the signature (RS256, keys from the team's
// certs URL), the audience (the Access application's AUD tag), the issuer and the expiry.
// A forged header without Access's private key is refused, so the e-mail can be trusted.

/** A request without valid Access credentials: the page gets 401 with this text. */
export class AuthError extends Error {}

const KEYS_MS = 3600000;       // signing keys are re-read this often (Access rotates them every 6 weeks)
const RETRY_MS = 60000;        // an unknown key id re-reads the keys at most this often
const LEEWAY_S = 60;           // clock difference allowed for exp and nbf

export class AccessAuth {
  /** teamDomain: 'name.cloudflareaccess.com'; aud: the Access application's AUD tag. */
  constructor(teamDomain, aud, fetchFn = (...a) => fetch(...a)) {
    this.issuer = 'https://' + String(teamDomain).replace(/^https?:\/\//, '').replace(/\/+$/, '');
    this.aud = aud;
    this.fetch = fetchFn;
    this.keys = null;          // {kid: CryptoKey}
    this.keysAt = 0;
  }

  /** The signed-in user's e-mail in lower case; throws AuthError when the request is not from Access. */
  async email(request, now = Date.now()) {
    const token = request.headers.get('Cf-Access-Jwt-Assertion');
    if (!token) throw new AuthError('Нет входа через Cloudflare Access. Откройте страницу заново и войдите.');
    const claims = await this.verify(token, now);
    const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
    if (!email) throw new AuthError('В пропуске Cloudflare Access нет почты.');
    return email;
  }

  /** The token's claims if its signature, audience, issuer and time are right. */
  async verify(token, now = Date.now()) {
    const parts = token.split('.');
    if (parts.length !== 3) throw new AuthError('Пропуск Cloudflare Access повреждён.');
    let header, claims;
    try {
      header = JSON.parse(b64text(parts[0]));
      claims = JSON.parse(b64text(parts[1]));
    } catch (e) {
      throw new AuthError('Пропуск Cloudflare Access повреждён.');
    }
    if (header.alg !== 'RS256') throw new AuthError('Пропуск Cloudflare Access подписан не тем способом.');
    const key = await this.key(header.kid, now);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64bytes(parts[2]),
      new TextEncoder().encode(parts[0] + '.' + parts[1]));
    if (!ok) throw new AuthError('Подпись пропуска Cloudflare Access неверна.');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(this.aud)) throw new AuthError('Пропуск Cloudflare Access выдан для другого приложения.');
    if (claims.iss !== this.issuer) throw new AuthError('Пропуск выдан не той командой Cloudflare Access.');
    const t = now / 1000;
    if (!(typeof claims.exp === 'number' && t < claims.exp + LEEWAY_S)) {
      throw new AuthError('Вход через Cloudflare Access истёк. Обновите страницу.');
    }
    if (typeof claims.nbf === 'number' && t < claims.nbf - LEEWAY_S) {
      throw new AuthError('Пропуск Cloudflare Access ещё не действует.');
    }
    return claims;
  }

  /** The public key with this id; the key list is re-read when stale or when the id is new. */
  async key(kid, now) {
    const stale = !this.keys || now - this.keysAt >= KEYS_MS;
    const unknown = this.keys && !this.keys[kid] && now - this.keysAt >= RETRY_MS;
    if (stale || unknown) await this.load(now);
    const key = this.keys && this.keys[kid];
    if (!key) throw new AuthError('Пропуск Cloudflare Access подписан неизвестным ключом.');
    return key;
  }

  /** Each request loads the keys itself: a request may not wait on another request's promise, and the promise
   *  of a request that was cut off never settles. Only the loaded keys are shared. */
  async load(now) {
    try {
      this.keys = await this.fetchKeys();
      this.keysAt = now;
    } catch (e) {
      if (!this.keys) throw new AuthError(`Не удалось получить ключи Cloudflare Access: ${e.message}`);
      // keep the old keys if the certs URL is down for a moment
    }
  }

  async fetchKeys() {
    const r = await this.fetch(this.issuer + '/cdn-cgi/access/certs', { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const keys = {};
    for (const jwk of (await r.json()).keys || []) {
      if (jwk.kty !== 'RSA' || !jwk.kid) continue;
      keys[jwk.kid] = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    }
    return keys;
  }
}

function b64bytes(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function b64text(s) {
  return new TextDecoder().decode(b64bytes(s));
}
