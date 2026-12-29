import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.js';
import { q } from './db.js';
import { HttpError } from './http.js';

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export const ROLE_LEVEL = { employee: 1, manager: 2, admin: 3 };
const COOKIE_NAME = config.cookieSecure ? '__Host-erp_sid' : 'erp_sid';

/* ---------------------------- Hasła ---------------------------- */

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password.normalize('NFKC'), salt, SCRYPT.keylen, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024,
  });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(String(password).normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024,
  });
  return crypto.timingSafeEqual(actual, expected);
}

// Stały hash do wyrównania czasu odpowiedzi, gdy użytkownik nie istnieje (utrudnia enumerację kont).
export const DUMMY_HASH = await hashPassword(crypto.randomBytes(16).toString('hex'));

/** Fragmenty najczęściej używanych haseł - takie hasła łamie się w kilka sekund. */
const COMMON = ['haslo', 'password', 'passw0rd', 'qwerty', 'asdfgh', 'zxcvbn', 'admin123', 'administrator', 'minierp', 'polska', 'kochanie', 'zaq12wsx', 'abc123', 'welcome', 'witaj'];

export function checkPasswordStrength(password, username = '') {
  if (typeof password !== 'string' || password.length < 10) return 'Hasło musi mieć co najmniej 10 znaków';
  if (password.length > 128) return 'Hasło może mieć maksymalnie 128 znaków';
  if (!/[a-ząćęłńóśźż]/i.test(password) || !/\d/.test(password)) return 'Hasło musi zawierać litery i cyfry';
  if (username && password.toLowerCase().includes(username.toLowerCase())) return 'Hasło nie może zawierać loginu';
  if (/^(.)\1+$/.test(password)) return 'Hasło jest zbyt proste';
  const flat = password.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
  if (COMMON.some((w) => flat.includes(w)) || /(0123|1234|2345|3456|4567|5678|6789|9876|8765|7654|6543|5432|4321)\d{3}/.test(flat)) {
    return 'Hasło jest zbyt łatwe do odgadnięcia (popularne słowo lub ciąg cyfr) - wymyśl inne';
  }
  return null;
}

export function generatePassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let out = '';
  while (!(/\d/.test(out) && /[a-z]/i.test(out))) {
    out = Array.from({ length: 14 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
  }
  return out;
}

/* ---------------------------- Sesje ---------------------------- */

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k && !Object.hasOwn(out, k)) out[k] = v;
  }
  return out;
}

export function sessionCookie(token) {
  const parts = [`${COOKIE_NAME}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${config.sessionMaxHours * 3600}`];
  if (config.cookieSecure) parts.push('Secure');
  return parts.join('; ');
}

export function clearSessionCookie() {
  const parts = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
  if (config.cookieSecure) parts.push('Secure');
  return parts.join('; ');
}

export function createSession(userId, ip, userAgent) {
  const token = crypto.randomBytes(32).toString('base64url');
  const csrf = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  q.run(
    'INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, last_seen, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)',
    sha256(token), userId, csrf, now, now, ip, String(userAgent || '').slice(0, 200),
  );
  return { token, csrf };
}

export function loadSession(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (!token || token.length > 100) return null;
  const hash = sha256(token);
  const row = q.get(
    `SELECT s.token_hash, s.user_id, s.csrf_token, s.created_at, s.last_seen,
            u.username, u.full_name, u.email, u.role, u.active, u.must_change_password
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`,
    hash,
  );
  if (!row) return null;
  const now = Date.now();
  const idleMs = config.sessionIdleMinutes * 60 * 1000;
  const maxMs = config.sessionMaxHours * 3600 * 1000;
  if (!row.active || now - row.last_seen > idleMs || now - row.created_at > maxMs) {
    q.run('DELETE FROM sessions WHERE token_hash = ?', hash);
    return null;
  }
  if (now - row.last_seen > 30_000) q.run('UPDATE sessions SET last_seen = ? WHERE token_hash = ?', now, hash);
  return row;
}

export function destroySession(tokenHash) {
  q.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
}

export function destroyUserSessions(userId, exceptHash = null) {
  if (exceptHash) q.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', userId, exceptHash);
  else q.run('DELETE FROM sessions WHERE user_id = ?', userId);
}

export function purgeExpiredSessions() {
  const now = Date.now();
  q.run(
    'DELETE FROM sessions WHERE last_seen < ? OR created_at < ?',
    now - config.sessionIdleMinutes * 60 * 1000,
    now - config.sessionMaxHours * 3600 * 1000,
  );
}

/* ------------------------- CSRF / Origin ------------------------ */

export function checkCsrf(req, session) {
  const header = String(req.headers['x-csrf-token'] || '');
  const a = Buffer.from(header);
  const b = Buffer.from(session.csrf_token);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new HttpError(403, 'Nieprawidłowy token bezpieczeństwa (CSRF). Odśwież stronę.');
  }
}

export function checkOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') {
    throw new HttpError(403, 'Żądanie z obcej domeny zostało zablokowane');
  }
  const origin = req.headers.origin;
  if (origin) {
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      throw new HttpError(403, 'Nieprawidłowy nagłówek Origin');
    }
    const rawExpected = config.trustProxy ? req.headers['x-forwarded-host'] || req.headers.host : req.headers.host;
    const expected = String(rawExpected || '').split(',')[0].trim().toLowerCase();
    if (host.toLowerCase() !== expected) throw new HttpError(403, 'Żądanie z obcej domeny zostało zablokowane');
  }
}

/* ------------------------- Rate limiting ------------------------ */

const buckets = new Map();
const MAX_BUCKETS = 50_000;

export function checkLimit(key, max) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset <= now) return { ok: true, retryAfter: 0 };
  return { ok: b.count < max, retryAfter: Math.ceil((b.reset - now) / 1000) };
}

export function hit(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset <= now) {
    if (buckets.size >= MAX_BUCKETS) {
      for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
      if (buckets.size >= MAX_BUCKETS) buckets.delete(buckets.keys().next().value);
    }
    b = { count: 0, reset: now + windowMs };
    buckets.set(key, b);
  }
  b.count++;
  return { ok: b.count <= max, retryAfter: Math.ceil((b.reset - now) / 1000) };
}

/** Oddaje próbę zarezerwowaną przez hit() (np. po udanym logowaniu). */
export function releaseHit(key) {
  const b = buckets.get(key);
  if (b && b.count > 0) b.count--;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.reset <= now) buckets.delete(k);
}, 60_000).unref();

/* --------------------------- Pozostałe -------------------------- */

/**
 * Adres klienta. Każde proxy dopisuje adres na końcu X-Forwarded-For, więc liczymy od prawej:
 * wpisy z lewej strony może podać sam klient i nie wolno im ufać.
 */
export function clientIp(req) {
  if (config.trustProxy) {
    const hops = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    const fwd = hops[Math.max(0, hops.length - config.trustProxy)];
    if (fwd) return fwd.slice(0, 64);
  }
  return String(req.socket.remoteAddress || '').slice(0, 64);
}

export function setSecurityHeaders(res) {
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self' data:",
      "font-src 'self'",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (config.cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

export function audit(ctx, action, entity = null, entityId = null, details = null) {
  q.run(
    'INSERT INTO audit_log (user_id, username, action, entity, entity_id, details, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ctx.user?.id ?? null,
    ctx.user?.username ?? null,
    action,
    entity,
    entityId,
    details == null ? null : (typeof details === 'string' ? details : JSON.stringify(details)).slice(0, 2000),
    ctx.ip ?? null,
  );
}
