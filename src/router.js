import { config } from './config.js';
import { q } from './db.js';
import { HttpError, readJson, sendJson } from './http.js';
import { audit, checkCsrf, checkOrigin, clientIp, hit, loadSession, ROLE_LEVEL } from './security.js';

const routes = [];

/**
 * Rejestruje trasę API.
 * opts.public      – nie wymaga zalogowania
 * opts.min         – minimalna rola ('employee' | 'manager' | 'admin')
 * opts.allowPwChange – dostępna nawet, gdy użytkownik musi zmienić hasło
 * opts.raw         – handler sam wysyła odpowiedź
 */
export function route(method, path, handler, opts = {}) {
  const keys = [];
  const pattern = path.replace(/:(\w+)/g, (_, k) => {
    keys.push(k);
    return '(\\d{1,15})';
  });
  routes.push({ method, re: new RegExp(`^${pattern}$`), keys, handler, opts });
}

function match(method, pathname) {
  let pathMatched = false;
  for (const r of routes) {
    const m = r.re.exec(pathname);
    if (!m) continue;
    pathMatched = true;
    if (r.method !== method) continue;
    const params = {};
    r.keys.forEach((k, i) => (params[k] = m[i + 1]));
    return { route: r, params };
  }
  if (pathMatched) throw new HttpError(405, 'Metoda niedozwolona');
  return null;
}

export function hasRole(user, min) {
  return (ROLE_LEVEL[user?.role] || 0) >= (ROLE_LEVEL[min] || 99);
}

export async function handleApi(req, res, url) {
  res.setHeader('Cache-Control', 'no-store');
  const ip = clientIp(req);
  const rl = hit(`api:${ip}`, config.apiRateLimitPerMinute, 60_000);
  if (!rl.ok) {
    res.setHeader('Retry-After', String(rl.retryAfter));
    throw new HttpError(429, 'Zbyt wiele żądań. Spróbuj za chwilę.');
  }

  const found = match(req.method, url.pathname);
  if (!found) throw new HttpError(404, 'Nie znaleziono');
  const { route: r, params } = found;

  const mutating = req.method !== 'GET' && req.method !== 'HEAD';
  if (mutating) checkOrigin(req);

  const session = loadSession(req);
  let user = null;
  if (session) {
    user = {
      id: session.user_id,
      username: session.username,
      full_name: session.full_name,
      email: session.email,
      role: session.role,
      must_change_password: session.must_change_password,
    };
  }

  if (!r.opts.public) {
    if (!session) throw new HttpError(401, 'Sesja wygasła. Zaloguj się ponownie.');
    if (session.must_change_password && !r.opts.allowPwChange) {
      throw new HttpError(403, 'Musisz najpierw zmienić hasło.', { code: 'PASSWORD_CHANGE_REQUIRED' });
    }
    if (r.opts.min && !hasRole(user, r.opts.min)) {
      throw new HttpError(403, 'Brak uprawnień do tej operacji');
    }
    if (mutating) checkCsrf(req, session);
  }

  // opts.rawBody – handler sam czyta treść (np. przesyłany plik); CSRF i Origin są sprawdzane jak zwykle
  const body = mutating && !r.opts.rawBody ? await readJson(req, config.maxBodyBytes) : {};

  const ctx = {
    req, res, ip, user, session, params, body,
    query: url.searchParams,
    audit(action, entity, entityId, details) {
      audit(ctx, action, entity, entityId, details);
    },
  };

  const result = await r.handler(ctx);
  if (!r.opts.raw && !res.headersSent) sendJson(res, 200, result ?? { ok: true });
}

/* ---------------------- Pomocnik listowania ---------------------- */

const clampInt = (v, d, min, max) => {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : d;
};

/**
 * Bezpieczne listowanie z wyszukiwaniem, filtrowaniem, sortowaniem (biała lista) i paginacją.
 * filters: { nazwaParam: (wartość) => [sqlFragment, ...params] | null }
 */
export function listQuery(ctx, { from, select = '*', where = [], params = [], search = [], sort = {}, defaultSort, filters = {} }) {
  const w = [...where];
  const p = [...params];
  const text = (ctx.query.get('q') || '').trim().slice(0, 100);
  if (text && search.length) {
    const like = `%${text.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    w.push(`(${search.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
    search.forEach(() => p.push(like));
  }
  for (const [name, fn] of Object.entries(filters)) {
    const v = ctx.query.get(name);
    if (v === null || v === '') continue;
    const r = fn(v.slice(0, 50));
    if (r) {
      w.push(r[0]);
      p.push(...r.slice(1));
    }
  }
  const whereSql = w.length ? `WHERE ${w.join(' AND ')}` : '';
  const sortKey = ctx.query.get('sort');
  const dir = ctx.query.get('dir') === 'asc' ? 'ASC' : 'DESC';
  const orderBy = sortKey && Object.hasOwn(sort, sortKey) ? `${sort[sortKey]} ${dir}` : defaultSort;
  const page = clampInt(ctx.query.get('page'), 1, 1, 1e6);
  const pageSize = clampInt(ctx.query.get('pageSize'), 25, 1, 5000);
  const total = q.get(`SELECT COUNT(*) AS n FROM ${from} ${whereSql}`, ...p).n;
  const items = q.all(
    `SELECT ${select} FROM ${from} ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    ...p, pageSize, (page - 1) * pageSize,
  );
  return { items, total, page, pageSize };
}
