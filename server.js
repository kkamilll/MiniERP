import http from 'node:http';
import { config } from './src/config.js';
import { db, migrate, q } from './src/db.js';
import { HttpError, sendJson } from './src/http.js';
import { handleApi } from './src/router.js';
import { generatePassword, hashPassword, purgeExpiredSessions, setSecurityHeaders } from './src/security.js';
import { serveStatic } from './src/static.js';

import './src/api/auth.js';
import './src/api/contractors.js';
import './src/api/products.js';
import './src/api/orders.js';
import './src/api/invoices.js';
import './src/api/quotes.js';
import './src/api/cash.js';
import './src/api/attachments.js';
import './src/api/bank.js';
import './src/api/inventory.js';
import { runRecurringSafe } from './src/api/recurring.js';
import './src/api/expenses.js';
import './src/api/tasks.js';
import './src/api/users.js';
import { runAutoBackup } from './src/api/admin.js';
import './src/api/reports.js';

migrate();

// Pierwsze uruchomienie: tworzymy konto administratora z losowym hasłem
if (q.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").n === 0) {
  const password = process.env.ADMIN_PASSWORD || generatePassword();
  q.run(
    'INSERT INTO users (username, full_name, password_hash, role, must_change_password) VALUES (?, ?, ?, ?, 1)',
    'admin', 'Administrator', await hashPassword(password), 'admin',
  );
  console.log('\n==============================================');
  console.log('  Utworzono konto administratora');
  console.log('  Login: admin');
  console.log(`  Hasło: ${password}`);
  console.log('  Przy pierwszym logowaniu zostaniesz poproszony o zmianę hasła.');
  console.log('==============================================\n');
}

function handleError(res, err) {
  let status = 500;
  let body = { error: 'Wystąpił błąd serwera' };
  if (err instanceof HttpError) {
    status = err.status;
    body = { error: err.message, ...(err.extra || {}) };
  } else if (err?.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint failed/.test(err.message)) {
    status = 409;
    body = { error: 'Rekord o takiej wartości już istnieje (np. powtórzony kod lub login)' };
  } else if (err?.code === 'ERR_SQLITE_ERROR' && /FOREIGN KEY constraint failed/.test(err.message)) {
    status = 409;
    body = { error: 'Operacja niemożliwa – rekord jest powiązany z innymi danymi (np. fakturami lub zamówieniami)' };
  } else {
    console.error(new Date().toISOString(), err);
  }
  if (res.headersSent) return res.destroy();
  sendJson(res, status, body);
}

/** Ochrona przed DNS rebinding: obca strona nie może „podszyć się” pod adres naszego serwera. */
function checkHost(req) {
  if (!config.allowedHosts) return;
  let name = '';
  try { name = new URL(`http://${req.headers.host || ''}`).hostname.toLowerCase(); } catch { /* nieprawidłowy */ }
  if (!config.allowedHosts.includes(name)) throw new HttpError(421, 'Nieznany adres serwera. Ustaw ALLOWED_HOSTS, aby zezwolić na tę nazwę.');
}

const server = http.createServer(async (req, res) => {
  setSecurityHeaders(res);
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
      q.get('SELECT 1');
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'HEAD') { res.writeHead(200); return res.end(); }
      return sendJson(res, 200, { ok: true });
    }
    checkHost(req);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      await serveStatic(req, res, url.pathname);
    } else {
      throw new HttpError(405, 'Metoda niedozwolona');
    }
  } catch (err) {
    handleError(res, err);
  }
});

server.headersTimeout = 20_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 100;

setInterval(purgeExpiredSessions, 10 * 60_000).unref();
// Kopia dzienna: przy starcie (po chwili) i co godzinę sprawdzamy, czy dzisiejsza już istnieje
setTimeout(runAutoBackup, 5_000).unref();
setInterval(runAutoBackup, 60 * 60_000).unref();
// Faktury cykliczne: sprawdzenie przy starcie i co godzinę
setTimeout(runRecurringSafe, 8_000).unref();
setInterval(runRecurringSafe, 60 * 60_000).unref();

server.listen(config.port, config.host, () => {
  if (!['127.0.0.1', 'localhost', '::1'].includes(config.host) && !config.cookieSecure) {
    console.warn('UWAGA: aplikacja jest dostępna w sieci bez HTTPS – hasła i dane płyną niezaszyfrowane.');
    console.warn('       Używaj jej tylko w zaufanej sieci firmowej albo postaw przed nią HTTPS (np. Caddy) i ustaw COOKIE_SECURE=true.');
  }
  console.log(`Mini ERP działa: http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`);
});

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  setTimeout(() => process.exit(1), 5_000).unref();
  server.close(() => {
    try { db.close(); } catch { /* ignore */ }
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
