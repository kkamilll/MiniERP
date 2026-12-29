// Start demo: ten sam kod API co na serwerze działa w karcie przeglądarki na bazie w pamięci.
// Po odświeżeniu strony dane wracają do stanu początkowego.
import { Buffer } from 'node:buffer';

globalThis.Buffer = Buffer;
globalThis.process = { env: {}, umask() {}, exit() {} };
Number.prototype.unref = () => {}; // w Node timer to obiekt z metodą unref()

const { migrate, q } = await import('../src/db.js');
const { hashPassword } = await import('../src/security.js');
const { errorResponse } = await import('../src/http.js');
const { handleApi } = await import('../src/router.js');
await import('../src/api/index.js');

const PASSWORD = 'demo';
migrate();
q.run("INSERT INTO users (username, full_name, password_hash, role) VALUES ('admin', 'Maria Zielińska', '', 'admin')");
const company = {
  company_name: 'Przykładowa Firma Sp. z o.o.', company_address: 'ul. Testowa 1', company_postal: '00-000', company_city: 'Warszawa',
  company_email: 'biuro@example.com', company_bank: 'PL00 0000 0000 0000 0000 0000 0000',
};
for (const [k, v] of Object.entries(company)) q.run('UPDATE settings SET value = ? WHERE key = ?', v, k);
await import('../scripts/seed-demo.js');
q.run('UPDATE users SET password_hash = ?, must_change_password = 0', await hashPassword(PASSWORD));

/* ------------------- fetch('/api/...') → handleApi() ------------------- */
const UNAVAILABLE = /^\/api\/(admin\/backup|nip\/|auth\/2fa\/|auth\/password$)/;
const nativeFetch = globalThis.fetch.bind(globalThis);
let cookie = '';

async function callApi(path, { method = 'GET', headers = {}, body } = {}) {
  const url = new URL(path, location.origin);
  const data = body instanceof Blob ? new Buffer(await body.arrayBuffer()) : Buffer.from(body ?? '');
  const req = {
    method,
    url: path,
    headers: { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])), cookie, 'user-agent': navigator.userAgent },
    socket: { remoteAddress: '127.0.0.1' },
    resume() {},
    on(event, fn) {
      if (event === 'data' && data.length) queueMicrotask(() => fn(data));
      if (event === 'end') queueMicrotask(fn);
    },
  };
  return new Promise((resolve) => {
    const out = new Headers();
    const set = (k, v) => {
      if (k.toLowerCase() === 'set-cookie') [cookie] = v.split(';');
      else out.set(k, v);
    };
    const res = {
      headersSent: false,
      status: 200,
      setHeader: set,
      writeHead(status, h = {}) { this.status = status; this.headersSent = true; Object.entries(h).forEach(([k, v]) => set(k, v)); },
      end(content) { resolve(new Response(content, { status: this.status, headers: out })); },
      destroy() { resolve(Response.error()); },
    };
    const json = (status, content) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(content)); };
    if (UNAVAILABLE.test(url.pathname) && !(method === 'GET' && url.pathname === '/api/admin/backups')) {
      return json(403, { error: 'Ta funkcja jest wyłączona w demo' });
    }
    handleApi(req, res, url).catch((err) => { const e = errorResponse(err); json(e.status, e.body); });
  });
}

globalThis.fetch = (input, opts) => (String(input).startsWith('/api/') ? callApi(input, opts) : nativeFetch(input, opts));

// Zwykłe odnośniki do plików z API (podgląd załącznika, pobranie kopii)
document.addEventListener('click', async (e) => {
  const link = e.target.closest?.('a[href^="/api/"]');
  if (!link) return;
  e.preventDefault();
  const res = await fetch(link.getAttribute('href'));
  if (!res.ok) return alert((await res.json()).error);
  window.open(URL.createObjectURL(await res.blob()), '_blank', 'noopener');
});

/* ------------------------- Start aplikacji ------------------------- */
await fetch('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: PASSWORD }),
});
document.getElementById('demo-bar').hidden = false;
await import('../js/app.js');
