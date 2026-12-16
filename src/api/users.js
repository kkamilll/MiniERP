import { q, tx } from '../db.js';
import { HttpError } from '../http.js';
import { listQuery, route } from '../router.js';
import { checkPasswordStrength, destroyUserSessions, generatePassword, hashPassword } from '../security.js';
import { idParam, validate } from '../validate.js';

const BASE = {
  full_name: { type: 'string', required: true, max: 120, label: 'Imię i nazwisko' },
  email: { type: 'email', label: 'E-mail' },
  role: { type: 'enum', values: ['admin', 'manager', 'employee'], required: true, label: 'Rola' },
  active: { type: 'bool', default: 1, label: 'Aktywny' },
};

const SAFE_COLS = 'id, username, full_name, email, role, active, must_change_password, totp_enabled, last_login_at, created_at, (locked_until > CAST(strftime(\'%s\',\'now\') AS INTEGER) * 1000) AS locked';

/** Lista aktywnych użytkowników (do przypisywania zadań) – dostępna dla wszystkich. */
route('GET', '/api/users/lookup', () =>
  q.all('SELECT id, full_name, username FROM users WHERE active = 1 ORDER BY full_name COLLATE NOCASE'));

route('GET', '/api/users', (ctx) => listQuery(ctx, {
  from: 'users',
  select: SAFE_COLS,
  search: ['username', 'full_name', 'email'],
  defaultSort: 'full_name COLLATE NOCASE ASC',
}), { min: 'admin' });

function activeAdminsExcept(id) {
  return q.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?", id).n;
}

route('POST', '/api/users', async (ctx) => {
  const d = validate(ctx.body, {
    username: { type: 'string', required: true, min: 3, max: 64, pattern: /^[a-zA-Z0-9._-]+$/, patternMsg: 'Login może zawierać litery, cyfry oraz . _ -', label: 'Login' },
    password: { type: 'string', max: 128, trim: false, label: 'Hasło' },
    ...BASE,
  });
  const temp = !d.password;
  const password = d.password || generatePassword();
  if (!temp) {
    const weak = checkPasswordStrength(password, d.username);
    if (weak) throw new HttpError(400, weak, { field: 'password' });
  }
  if (q.get('SELECT 1 FROM users WHERE username = ?', d.username)) {
    throw new HttpError(409, 'Użytkownik o takim loginie już istnieje', { field: 'username' });
  }
  const hash = await hashPassword(password);
  const r = q.run(
    'INSERT INTO users (username, full_name, email, password_hash, role, active, must_change_password) VALUES (?, ?, ?, ?, ?, ?, 1)',
    d.username, d.full_name, d.email, hash, d.role, d.active,
  );
  const id = Number(r.lastInsertRowid);
  ctx.audit('create', 'user', id, { username: d.username, role: d.role });
  return { id, temporary_password: temp ? password : undefined };
}, { min: 'admin' });

route('PUT', '/api/users/:id', (ctx) => {
  const id = idParam(ctx);
  const d = validate(ctx.body, BASE);
  tx(() => {
    const u = q.get('SELECT * FROM users WHERE id = ?', id);
    if (!u) throw new HttpError(404, 'Nie znaleziono użytkownika');
    if (id === ctx.user.id && (d.role !== 'admin' || !d.active)) {
      throw new HttpError(400, 'Nie możesz odebrać sobie uprawnień administratora ani dezaktywować własnego konta');
    }
    if (u.role === 'admin' && (d.role !== 'admin' || !d.active) && activeAdminsExcept(id) === 0) {
      throw new HttpError(400, 'W systemie musi pozostać co najmniej jeden aktywny administrator');
    }
    q.run('UPDATE users SET full_name = ?, email = ?, role = ?, active = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?',
      d.full_name, d.email, d.role, d.active, id);
    if (!d.active || d.role !== u.role) destroyUserSessions(id);
    ctx.audit('update', 'user', id, { role: d.role, active: d.active });
  });
  return { id };
}, { min: 'admin' });

route('POST', '/api/users/:id/reset-password', async (ctx) => {
  const id = idParam(ctx);
  const u = q.get('SELECT id, username FROM users WHERE id = ?', id);
  if (!u) throw new HttpError(404, 'Nie znaleziono użytkownika');
  if (id === ctx.user.id) throw new HttpError(400, 'Własne hasło zmień w zakładce „Mój profil”');
  const password = generatePassword();
  q.run('UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?',
    await hashPassword(password), id);
  destroyUserSessions(id);
  ctx.audit('reset_password', 'user', id, { username: u.username });
  return { temporary_password: password };
}, { min: 'admin' });

/** Wyłączenie 2FA użytkownikowi, który stracił telefon i kody awaryjne. */
route('POST', '/api/users/:id/reset-2fa', (ctx) => {
  const id = idParam(ctx);
  const u = q.get('SELECT id, username, totp_enabled FROM users WHERE id = ?', id);
  if (!u) throw new HttpError(404, 'Nie znaleziono użytkownika');
  if (!u.totp_enabled) throw new HttpError(409, 'Ten użytkownik nie ma włączonego logowania dwuetapowego');
  if (id === ctx.user.id) throw new HttpError(400, 'Własne logowanie dwuetapowe wyłączysz w zakładce „Mój profil”');
  q.run('UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_enabled = 0, totp_last_step = 0, recovery_codes = NULL WHERE id = ?', id);
  destroyUserSessions(id);
  ctx.audit('2fa_reset', 'user', id, { username: u.username });
  return { ok: true };
}, { min: 'admin' });

route('POST', '/api/users/:id/logout-all', (ctx) => {
  const id = idParam(ctx);
  destroyUserSessions(id, id === ctx.user.id ? ctx.session.token_hash : null);
  ctx.audit('logout_all', 'user', id);
  return { ok: true };
}, { min: 'admin' });
