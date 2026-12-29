import crypto from 'node:crypto';
import { config } from '../config.js';
import { getSettings, q } from '../db.js';
import { HttpError } from '../http.js';
import { route } from '../router.js';
import {
  checkLimit, checkPasswordStrength, clearSessionCookie, createSession, destroySession, destroyUserSessions,
  DUMMY_HASH, hashPassword, hit, releaseHit, sessionCookie, verifyPassword,
} from '../security.js';
import { validate } from '../validate.js';
import { generateRecoveryCodes, generateSecret, hashRecovery, otpauthUri, verifyTotp } from '../totp.js';

const publicUser = (u) => ({
  id: u.id ?? u.user_id,
  username: u.username,
  full_name: u.full_name,
  email: u.email,
  role: u.role,
  must_change_password: !!u.must_change_password,
  totp_enabled: !!u.totp_enabled,
});

/* Logowanie dwuetapowe: po poprawnym haśle klient dostaje krótkotrwały „bilet”, który wymienia na sesję po podaniu kodu. */
const pending = new Map();
const MAX_PENDING = 5000;
setInterval(() => { const now = Date.now(); for (const [k, v] of pending) if (v.exp < now) pending.delete(k); }, 60_000).unref();

function registerFailure(ctx, user) {
  const now = Date.now();
  if (user && !(user.locked_until && user.locked_until > now)) {
    const failed = user.failed_attempts + 1;
    if (failed >= config.login.maxFailedPerUser) {
      q.run('UPDATE users SET failed_attempts = 0, locked_until = ? WHERE id = ?', now + config.login.lockMinutes * 60_000, user.id);
      ctx.audit('account_locked', 'user', user.id, { username: user.username });
    } else {
      q.run('UPDATE users SET failed_attempts = ? WHERE id = ?', failed, user.id);
    }
  }
}

function finishLogin(ctx, user, details = null) {
  q.run(
    "UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = datetime('now','localtime') WHERE id = ?",
    user.id,
  );
  // Nowa sesja przy każdym logowaniu (ochrona przed session fixation)
  if (ctx.session) destroySession(ctx.session.token_hash);
  const { token, csrf } = createSession(user.id, ctx.ip, ctx.req.headers['user-agent']);
  ctx.res.setHeader('Set-Cookie', sessionCookie(token));
  ctx.user = { id: user.id, username: user.username };
  ctx.audit('login', 'user', user.id, details);
  return { user: publicUser(user), csrf, settings: getSettings() };
}

/** Sprawdza kod z aplikacji albo jednorazowy kod awaryjny. Zwraca opis metody lub null. */
function checkSecondFactor(user, code) {
  const c = String(code || '').trim().replace(/\s/g, '');
  const step = verifyTotp(user.totp_secret, c, user.totp_last_step);
  if (step !== null) {
    q.run('UPDATE users SET totp_last_step = ? WHERE id = ?', step, user.id);
    return 'totp';
  }
  if (/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/i.test(c)) {
    const codes = JSON.parse(user.recovery_codes || '[]');
    const h = hashRecovery(c);
    const idx = codes.indexOf(h);
    if (idx >= 0) {
      codes.splice(idx, 1);
      q.run('UPDATE users SET recovery_codes = ? WHERE id = ?', JSON.stringify(codes), user.id);
      return 'recovery';
    }
  }
  return null;
}

const GENERIC_FAIL = 'Nieprawidłowy login lub hasło. Po 5 nieudanych próbach konto jest blokowane na 15 minut.';

route('POST', '/api/auth/login', async (ctx) => {
  const data = validate(ctx.body, {
    username: { type: 'string', required: true, max: 64, label: 'Login' },
    password: { type: 'string', required: true, max: 128, trim: false, label: 'Hasło' },
  });

  // Próbę liczymy przed sprawdzeniem hasła - inaczej wiele żądań naraz ominęłoby limit
  const ipKey = `login:${ctx.ip}`;
  const rl = hit(ipKey, config.login.maxPerIpWindow, config.login.ipWindowMs);
  if (!rl.ok) {
    ctx.res.setHeader('Retry-After', String(rl.retryAfter));
    throw new HttpError(429, 'Zbyt wiele prób logowania z tego adresu. Spróbuj ponownie później.');
  }

  const found = q.get('SELECT id, password_hash FROM users WHERE username = ?', data.username);
  const valid = await verifyPassword(data.password, found ? found.password_hash : DUMMY_HASH);
  // Stan konta czytamy dopiero teraz: w czasie liczenia skrótu inne żądanie mogło je zablokować
  const user = found && q.get('SELECT * FROM users WHERE id = ?', found.id);
  const ok = valid && user?.password_hash === found?.password_hash;
  const now = Date.now();
  const locked = !!(user?.locked_until && user.locked_until > now);

  if (!user || !user.active || locked || !ok) {
    if (!locked) registerFailure(ctx, user);
    ctx.audit('login_failed', 'user', user?.id ?? null, { username: data.username.slice(0, 64) });
    throw new HttpError(401, GENERIC_FAIL);
  }
  releaseHit(ipKey);

  if (user.totp_enabled) {
    for (const [k, v] of pending) if (v.userId === user.id || v.exp < now) pending.delete(k);
    if (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value);
    const ticket = crypto.randomBytes(24).toString('base64url');
    pending.set(ticket, { userId: user.id, exp: now + 5 * 60_000, tries: 0 });
    return { two_factor: true, ticket };
  }
  return finishLogin(ctx, user);
}, { public: true });

route('POST', '/api/auth/2fa', (ctx) => {
  const ipKey = `login:${ctx.ip}`;
  const rl = checkLimit(ipKey, config.login.maxPerIpWindow);
  if (!rl.ok) {
    ctx.res.setHeader('Retry-After', String(rl.retryAfter));
    throw new HttpError(429, 'Zbyt wiele prób logowania z tego adresu. Spróbuj ponownie później.');
  }
  const d = validate(ctx.body, {
    ticket: { type: 'string', required: true, max: 100, label: 'Bilet' },
    code: { type: 'string', required: true, max: 20, label: 'Kod' },
  });
  const p = pending.get(d.ticket);
  if (!p || p.exp < Date.now()) {
    pending.delete(d.ticket);
    throw new HttpError(401, 'Czas na podanie kodu minął. Zaloguj się ponownie.', { code: 'TICKET_EXPIRED' });
  }
  const user = q.get('SELECT * FROM users WHERE id = ?', p.userId);
  const locked = !!(user?.locked_until && user.locked_until > Date.now());
  if (!user || !user.active || !user.totp_enabled || locked) {
    pending.delete(d.ticket);
    throw new HttpError(401, GENERIC_FAIL, { code: 'TICKET_EXPIRED' });
  }
  const method = checkSecondFactor(user, d.code);
  if (!method) {
    hit(ipKey, config.login.maxPerIpWindow, config.login.ipWindowMs);
    p.tries++;
    if (p.tries >= 5) pending.delete(d.ticket);
    registerFailure(ctx, user);
    ctx.audit('login_2fa_failed', 'user', user.id, { username: user.username });
    throw new HttpError(401, p.tries >= 5 ? 'Zbyt wiele błędnych kodów. Zaloguj się ponownie.' : 'Nieprawidłowy kod. Sprawdź, czy zegar w telefonie jest ustawiony automatycznie.',
      p.tries >= 5 ? { code: 'TICKET_EXPIRED' } : { field: 'code' });
  }
  pending.delete(d.ticket);
  const out = finishLogin(ctx, user, { method: method === 'recovery' ? 'kod awaryjny' : '2FA' });
  if (method === 'recovery') out.recovery_left = JSON.parse(q.get('SELECT recovery_codes FROM users WHERE id = ?', user.id).recovery_codes || '[]').length;
  return out;
}, { public: true });

route('POST', '/api/auth/logout', (ctx) => {
  if (ctx.session) {
    destroySession(ctx.session.token_hash);
    ctx.audit('logout', 'user', ctx.user.id);
  }
  ctx.res.setHeader('Set-Cookie', clearSessionCookie());
  return { ok: true };
}, { allowPwChange: true });

route('GET', '/api/auth/me', (ctx) => {
  if (!ctx.session) return { user: null };
  const u = q.get('SELECT totp_enabled FROM users WHERE id = ?', ctx.user.id);
  return { user: { ...publicUser(ctx.user), totp_enabled: !!u?.totp_enabled }, csrf: ctx.session.csrf_token, settings: getSettings() };
}, { public: true });

/* ---------------------- Konfiguracja 2FA ---------------------- */

async function requirePassword(ctx, password) {
  const rl = hit(`pwcheck:${ctx.user.id}`, 10, 15 * 60_000);
  if (!rl.ok) throw new HttpError(429, 'Zbyt wiele prób. Spróbuj później.');
  const user = q.get('SELECT * FROM users WHERE id = ?', ctx.user.id);
  if (!(await verifyPassword(String(password || ''), user.password_hash))) {
    throw new HttpError(400, 'Hasło jest nieprawidłowe', { field: 'password' });
  }
  return user;
}

route('GET', '/api/auth/2fa', (ctx) => {
  const u = q.get('SELECT totp_enabled, recovery_codes FROM users WHERE id = ?', ctx.user.id);
  return { enabled: !!u.totp_enabled, recovery_left: u.totp_enabled ? JSON.parse(u.recovery_codes || '[]').length : 0 };
});

route('POST', '/api/auth/2fa/setup', async (ctx) => {
  const user = await requirePassword(ctx, ctx.body.password);
  if (user.totp_enabled) throw new HttpError(409, 'Logowanie dwuetapowe jest już włączone');
  const secret = generateSecret();
  q.run('UPDATE users SET totp_pending = ? WHERE id = ?', secret, user.id);
  return { secret, uri: otpauthUri(secret, user.username, getSettings().company_name ? `Mini ERP - ${getSettings().company_name}`.slice(0, 60) : 'Mini ERP') };
});

route('POST', '/api/auth/2fa/enable', (ctx) => {
  const rl = hit(`2fa-enable:${ctx.user.id}`, 10, 15 * 60_000);
  if (!rl.ok) throw new HttpError(429, 'Zbyt wiele prób. Spróbuj później.');
  const d = validate(ctx.body, { code: { type: 'string', required: true, max: 10, label: 'Kod' } });
  const user = q.get('SELECT * FROM users WHERE id = ?', ctx.user.id);
  if (user.totp_enabled) throw new HttpError(409, 'Logowanie dwuetapowe jest już włączone');
  if (!user.totp_pending) throw new HttpError(409, 'Najpierw rozpocznij konfigurację');
  const step = verifyTotp(user.totp_pending, d.code.replace(/\s/g, ''), 0);
  if (step === null) throw new HttpError(400, 'Nieprawidłowy kod - przepisz 6 cyfr z aplikacji (sprawdź też zegar w telefonie)', { field: 'code' });
  const codes = generateRecoveryCodes();
  q.run('UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_enabled = 1, totp_last_step = ?, recovery_codes = ? WHERE id = ?',
    step, JSON.stringify(codes.map(hashRecovery)), user.id);
  destroyUserSessions(user.id, ctx.session.token_hash);
  ctx.audit('2fa_enabled', 'user', user.id);
  return { ok: true, recovery_codes: codes };
});

route('POST', '/api/auth/2fa/disable', async (ctx) => {
  const user = await requirePassword(ctx, ctx.body.password);
  if (!user.totp_enabled) throw new HttpError(409, 'Logowanie dwuetapowe nie jest włączone');
  if (!checkSecondFactor(user, ctx.body.code)) throw new HttpError(400, 'Nieprawidłowy kod', { field: 'code' });
  q.run('UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_enabled = 0, totp_last_step = 0, recovery_codes = NULL WHERE id = ?', user.id);
  ctx.audit('2fa_disabled', 'user', user.id);
  return { ok: true };
});

route('POST', '/api/auth/2fa/recovery', async (ctx) => {
  const user = await requirePassword(ctx, ctx.body.password);
  if (!user.totp_enabled) throw new HttpError(409, 'Logowanie dwuetapowe nie jest włączone');
  const codes = generateRecoveryCodes();
  q.run('UPDATE users SET recovery_codes = ? WHERE id = ?', JSON.stringify(codes.map(hashRecovery)), user.id);
  ctx.audit('2fa_recovery_regenerated', 'user', user.id);
  return { recovery_codes: codes };
});

/* ------------------------- Aktywne sesje ------------------------- */

route('GET', '/api/auth/sessions', (ctx) => {
  const rows = q.all('SELECT token_hash, created_at, last_seen, ip, user_agent FROM sessions WHERE user_id = ? ORDER BY last_seen DESC', ctx.user.id);
  return rows.map((r) => ({
    id: r.token_hash.slice(0, 16), created_at: r.created_at, last_seen: r.last_seen, ip: r.ip, user_agent: r.user_agent,
    current: r.token_hash === ctx.session.token_hash,
  }));
});

route('POST', '/api/auth/sessions/revoke', (ctx) => {
  const id = String(ctx.body.id || '');
  if (id === 'others') {
    destroyUserSessions(ctx.user.id, ctx.session.token_hash);
    ctx.audit('sessions_revoked', 'user', ctx.user.id, { scope: 'others' });
    return { ok: true };
  }
  if (!/^[0-9a-f]{16}$/.test(id)) throw new HttpError(400, 'Nieprawidłowy identyfikator sesji');
  if (ctx.session.token_hash.startsWith(id)) throw new HttpError(400, 'Aby zakończyć bieżącą sesję, użyj „Wyloguj”');
  const r = q.run("DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ?", ctx.user.id, id);
  if (!r.changes) throw new HttpError(404, 'Nie znaleziono sesji');
  ctx.audit('sessions_revoked', 'user', ctx.user.id, { scope: 'one' });
  return { ok: true };
});

route('POST', '/api/auth/password', async (ctx) => {
  const data = validate(ctx.body, {
    current_password: { type: 'string', required: true, max: 128, trim: false, label: 'Obecne hasło' },
    new_password: { type: 'string', required: true, max: 128, trim: false, label: 'Nowe hasło' },
  });
  const rl = hit(`pwchange:${ctx.user.id}`, 10, 15 * 60_000);
  if (!rl.ok) throw new HttpError(429, 'Zbyt wiele prób. Spróbuj później.');
  const user = q.get('SELECT * FROM users WHERE id = ?', ctx.user.id);
  if (!(await verifyPassword(data.current_password, user.password_hash))) {
    throw new HttpError(400, 'Obecne hasło jest nieprawidłowe', { field: 'current_password' });
  }
  const weak = checkPasswordStrength(data.new_password, user.username);
  if (weak) throw new HttpError(400, weak, { field: 'new_password' });
  if (await verifyPassword(data.new_password, user.password_hash)) {
    throw new HttpError(400, 'Nowe hasło musi różnić się od obecnego', { field: 'new_password' });
  }
  q.run('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', await hashPassword(data.new_password), user.id);
  destroyUserSessions(user.id, ctx.session.token_hash); // wyloguj pozostałe urządzenia
  ctx.audit('password_changed', 'user', user.id);
  return { ok: true };
}, { allowPwChange: true });
