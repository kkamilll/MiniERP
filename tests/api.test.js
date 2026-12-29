// Testy integracyjne: uruchamiają serwer na tymczasowej bazie i sprawdzają kluczowe scenariusze.
// Uruchom: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const ROOT = path.resolve(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minierp-test-'));
const YEAR = new Date().getFullYear();
const ADMIN_PW = 'Poczatkowe123';
const NEW_PW = 'NoweKonto2026x';
let port;
let server;
let base;
let mockMf;

const freePort = () => new Promise((res) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});

/** Prosty klient HTTP z obsługą ciasteczka i tokenu CSRF. */
class Client {
  cookie = '';
  csrf = '';
  async req(method, url, body, headers = {}) {
    const h = { Accept: 'application/json', ...headers };
    if (this.cookie) h.Cookie = this.cookie;
    if (method !== 'GET') {
      h['Content-Type'] = 'application/json';
      if (this.csrf && !('X-CSRF-Token' in headers)) h['X-CSRF-Token'] = this.csrf;
    }
    const res = await fetch(base + url, { method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}), redirect: 'manual' });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    let data = null;
    try { data = await res.json(); } catch { /* brak JSON */ }
    return { status: res.status, data, headers: res.headers };
  }
  get(u) { return this.req('GET', u); }
  post(u, b, h) { return this.req('POST', u, b, h); }
  put(u, b) { return this.req('PUT', u, b); }
  del(u) { return this.req('DELETE', u); }
  async login(username, password) {
    const r = await this.post('/api/auth/login', { username, password });
    if (r.status === 200) this.csrf = r.data.csrf;
    return r;
  }
}

const admin = new Client();

before(async () => {
  // Atrapa API białej listy VAT (Ministerstwo Finansów)
  const http = await import('node:http');
  mockMf = http.createServer((req, res) => {
    const nip = /nip\/(\d+)/.exec(req.url)?.[1];
    res.setHeader('Content-Type', 'application/json');
    if (nip === '5260250274') {
      res.end(JSON.stringify({ result: { subject: { name: 'MINISTERSTWO FINANSÓW', nip, statusVat: 'Czynny', regon: '000002217', workingAddress: 'ŚWIĘTOKRZYSKA 12, 00-916 WARSZAWA', accountNumbers: ['61109010140000071219812874'] } } }));
    } else {
      res.end(JSON.stringify({ result: { subject: null } }));
    }
  });
  await new Promise((r) => mockMf.listen(0, '127.0.0.1', r));
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, VAT_WHITELIST_URL: `http://127.0.0.1:${mockMf.address().port}`, BACKUP_KEEP: '3', PORT: String(port), DB_FILE: path.join(dir, 'test.db'), ADMIN_PASSWORD: ADMIN_PW, HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Serwer nie wystartował')), 10000);
    server.stdout.on('data', (d) => { if (String(d).includes('Mini ERP działa')) { clearTimeout(t); resolve(); } });
    server.stderr.on('data', (d) => process.stderr.write(d));
  });
});

after(() => {
  server?.kill();
  mockMf?.close();
  setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 300);
});

test('nagłówki bezpieczeństwa i pliki statyczne', async () => {
  const r = await fetch(`${base}/`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  // path traversal
  const t = await fetch(`${base}/..%2fserver.js`);
  assert.equal(t.status, 404);
  const t2 = await fetch(`${base}/%2e%2e/package.json`);
  assert.equal(t2.status, 404);
});

test('API wymaga logowania', async () => {
  const c = new Client();
  assert.equal((await c.get('/api/contractors')).status, 401);
});

test('logowanie, wymuszona zmiana hasła, CSRF', async () => {
  const bad = await admin.login('admin', 'zlehaslo');
  assert.equal(bad.status, 401);
  const r = await admin.login('admin', ADMIN_PW);
  assert.equal(r.status, 200);
  assert.equal(r.data.user.must_change_password, true);
  assert.match(r.headers.get('set-cookie'), /HttpOnly/);
  assert.match(r.headers.get('set-cookie'), /SameSite=Strict/);

  // przed zmianą hasła dostęp zablokowany
  const blocked = await admin.get('/api/contractors');
  assert.equal(blocked.status, 403);

  // brak tokenu CSRF
  const noCsrf = await admin.post('/api/auth/password', { current_password: ADMIN_PW, new_password: NEW_PW }, { 'X-CSRF-Token': '' });
  assert.equal(noCsrf.status, 403);

  // słabe hasło
  const weak = await admin.post('/api/auth/password', { current_password: ADMIN_PW, new_password: 'abc' });
  assert.equal(weak.status, 400);

  const ok = await admin.post('/api/auth/password', { current_password: ADMIN_PW, new_password: NEW_PW });
  assert.equal(ok.status, 200);
  assert.equal((await admin.get('/api/contractors')).status, 200);
});

test('żądanie z obcej domeny jest blokowane', async () => {
  const r = await admin.post('/api/contractors', { name: 'X' }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  const r2 = await admin.post('/api/contractors', { name: 'X' }, { 'Sec-Fetch-Site': 'cross-site' });
  assert.equal(r2.status, 403);
});

test('walidacja danych kontrahenta', async () => {
  const badNip = await admin.post('/api/contractors', { name: 'Firma', nip: '1234567890' });
  assert.equal(badNip.status, 400);
  assert.equal(badNip.data.field, 'nip');
  const noName = await admin.post('/api/contractors', { name: '' });
  assert.equal(noName.status, 400);
  const badEmail = await admin.post('/api/contractors', { name: 'A', email: 'nie-email' });
  assert.equal(badEmail.status, 400);
});

let clientId;
let productId;

test('kontrahent - CRUD i ochrona przed SQL injection w wyszukiwaniu', async () => {
  const r = await admin.post('/api/contractors', { name: '<script>alert(1)</script> Klient', nip: '526-025-02-74', kind: 'client', __proto__: { x: 1 }, id: 999 });
  assert.equal(r.status, 200);
  clientId = r.data.id;
  assert.notEqual(clientId, 999, 'nie można narzucić id (mass assignment)');
  const g = await admin.get(`/api/contractors/${clientId}`);
  assert.equal(g.data.nip, '5260250274');
  const s = await admin.get(`/api/contractors?q=${encodeURIComponent("' OR 1=1 --")}`);
  assert.equal(s.status, 200);
  assert.equal(s.data.total, 0);
  const sortInj = await admin.get('/api/contractors?sort=name;DROP TABLE users&dir=asc');
  assert.equal(sortInj.status, 200);
});

test('produkt, zamówienie, realizacja i stan magazynowy', async () => {
  const p = await admin.post('/api/products', { sku: 'TEST-1', name: 'Produkt testowy', price_net: '100,00', vat_rate: 23, stock: '10', min_stock: 2 });
  assert.equal(p.status, 200);
  productId = p.data.id;

  const o = await admin.post('/api/orders', {
    contractor_id: clientId, order_date: `${YEAR}-12-01`, status: 'new',
    items: [{ product_id: productId, name: 'Produkt testowy', qty: '3', unit: 'szt.', price_net: '100', vat_rate: 23 }],
  });
  assert.equal(o.status, 200);
  const order = (await admin.get(`/api/orders/${o.data.id}`)).data;
  assert.equal(order.total_net, 30000);
  assert.equal(order.total_gross, 36900);
  assert.match(order.number, new RegExp(`^ZAM/1/${YEAR}$`));

  // za duża ilość przy realizacji
  const big = await admin.post('/api/orders', {
    contractor_id: clientId, order_date: `${YEAR}-12-01`,
    items: [{ product_id: productId, name: 'X', qty: '50', price_net: '1', vat_rate: 23 }],
  });
  const fail = await admin.post(`/api/orders/${big.data.id}/status`, { status: 'completed' });
  assert.equal(fail.status, 409);

  const done = await admin.post(`/api/orders/${o.data.id}/status`, { status: 'completed' });
  assert.equal(done.status, 200);
  assert.equal((await admin.get(`/api/products/${productId}`)).data.stock, 7);

  // anulowanie przywraca stan
  await admin.post(`/api/orders/${o.data.id}/status`, { status: 'cancelled' });
  assert.equal((await admin.get(`/api/products/${productId}`)).data.stock, 10);
  await admin.post(`/api/orders/${o.data.id}/status`, { status: 'completed' });
  assert.equal((await admin.get(`/api/products/${productId}`)).data.stock, 7);

  // faktura z zamówienia
  const inv = await admin.post(`/api/orders/${o.data.id}/invoice`);
  assert.equal(inv.status, 200);
  const again = await admin.post(`/api/orders/${o.data.id}/invoice`);
  assert.equal(again.status, 409);
  const i = (await admin.get(`/api/invoices/${inv.data.id}`)).data;
  assert.equal(i.total_gross, 36900);
  assert.match(i.number, /^FV\/1\/\d{2}\/\d{4}$/);
  assert.equal(i.buyer.nip, '5260250274');

  // płatność
  assert.equal((await admin.post(`/api/invoices/${inv.data.id}/pay`, { paid_at: `${YEAR}-12-05` })).status, 200);
  assert.equal((await admin.put(`/api/invoices/${inv.data.id}`, {})).status, 400);
  const edit = await admin.put(`/api/invoices/${inv.data.id}`, {
    contractor_id: clientId, issue_date: `${YEAR}-12-01`, sale_date: `${YEAR}-12-01`, due_date: `${YEAR}-12-15`,
    items: [{ name: 'X', qty: 1, price_net: '1', vat_rate: 23 }],
  });
  assert.equal(edit.status, 409, 'opłaconej faktury nie można edytować');

  // kontrahenta z fakturami nie można usunąć
  assert.equal((await admin.del(`/api/contractors/${clientId}`)).status, 409);
});

test('raporty i pulpit', async () => {
  const d = await admin.get('/api/dashboard');
  assert.equal(d.status, 200);
  assert.ok(d.data.finance);
  const r = await admin.get(`/api/reports?from=${YEAR}-01-01&to=${YEAR}-12-31`);
  assert.equal(r.status, 200);
  assert.ok(r.data.sales.net >= 30000);
  assert.equal((await admin.get('/api/reports?from=x&to=y')).status, 400);
});

test('role: pracownik nie ma dostępu do kosztów, faktur (zapis) i administracji', async () => {
  const u = await admin.post('/api/users', { username: 'jan', full_name: 'Jan Test', role: 'employee', password: 'Pracownik2026' });
  assert.equal(u.status, 200);
  const emp = new Client();
  await emp.login('jan', 'Pracownik2026');
  assert.equal((await emp.post('/api/auth/password', { current_password: 'Pracownik2026', new_password: 'NoweKonto2026p' })).status, 200);

  assert.equal((await emp.get('/api/expenses')).status, 403);
  assert.equal((await emp.get('/api/users')).status, 403);
  assert.equal((await emp.get('/api/audit')).status, 403);
  assert.equal((await emp.get('/api/admin/backup')).status, 403);
  assert.equal((await emp.post('/api/invoices', {})).status, 403);
  assert.equal((await emp.del(`/api/contractors/${clientId}`)).status, 403);
  const dash = await emp.get('/api/dashboard');
  assert.equal(dash.status, 200);
  assert.equal(dash.data.finance, undefined, 'pracownik nie widzi finansów');
  // może dodać zadanie i kontrahenta
  assert.equal((await emp.post('/api/tasks', { title: 'Zadanie pracownika' })).status, 200);
  assert.equal((await emp.post('/api/contractors', { name: 'Nowy klient' })).status, 200);
});

test('ostatni administrator nie może zostać zdegradowany', async () => {
  const me = (await admin.get('/api/auth/me')).data.user;
  const r = await admin.put(`/api/users/${me.id}`, { full_name: 'A', role: 'employee', active: true });
  assert.equal(r.status, 400);
});

test('blokada konta po 5 nieudanych próbach', async () => {
  await admin.post('/api/users', { username: 'ofiara', full_name: 'Test Blokady', role: 'employee', password: 'Dobrekonto123' });
  const c = new Client();
  for (let i = 0; i < 5; i++) assert.equal((await c.login('ofiara', 'zle-haslo')).status, 401);
  // nawet poprawne hasło nie działa w trakcie blokady
  assert.equal((await c.login('ofiara', 'Dobrekonto123')).status, 401);
});

test('wylogowanie unieważnia sesję', async () => {
  const c = new Client();
  await c.login('admin', NEW_PW);
  const cookie = c.cookie;
  assert.equal((await c.get('/api/auth/me')).status, 200);
  await c.post('/api/auth/logout');
  const stale = new Client();
  stale.cookie = cookie;
  assert.equal((await stale.get('/api/auth/me')).data.user, null);
  assert.equal((await stale.get('/api/contractors')).status, 401);
});

test('kopia zapasowa dla administratora', async () => {
  const r = await fetch(`${base}/api/admin/backup`, { headers: { Cookie: admin.cookie } });
  assert.equal(r.status, 200);
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(buf.subarray(0, 15).toString(), 'SQLite format 3');
});

/* ------------------------- Nowe funkcje ------------------------- */

const D = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

test('płatności częściowe faktury', async () => {
  const inv = await admin.post('/api/invoices', {
    contractor_id: clientId, issue_date: D(-40), sale_date: D(-40), due_date: D(-10),
    items: [{ name: 'Usługa', qty: 1, price_net: '1000', vat_rate: 23 }],
  });
  assert.equal(inv.status, 200);
  const id = inv.data.id;
  assert.equal((await admin.post(`/api/invoices/${id}/pay`, { amount: '2000' })).status, 400, 'nadpłata odrzucona');
  const p1 = await admin.post(`/api/invoices/${id}/pay`, { amount: '230,00', paid_at: D(-5) });
  assert.equal(p1.status, 200);
  assert.equal(p1.data.status, 'unpaid');
  let i = (await admin.get(`/api/invoices/${id}`)).data;
  assert.equal(i.paid_amount, 23000);
  assert.equal(i.overdue, 1);
  assert.equal((await admin.put(`/api/invoices/${id}`, { contractor_id: clientId, issue_date: D(-40), sale_date: D(-40), due_date: D(-10), items: [{ name: 'X', qty: 1, price_net: '1', vat_rate: 23 }] })).status, 409, 'po wpłacie edycja zablokowana');
  assert.equal((await admin.post(`/api/invoices/${id}/cancel`)).status, 409, 'po wpłacie anulowanie zablokowane');

  // lista: filtr częściowo opłaconych i przeterminowanych
  const partial = await admin.get('/api/invoices?status=partial');
  assert.ok(partial.data.items.some((x) => x.id === id));

  // wezwanie do zapłaty
  const rem = await admin.get(`/api/contractors/${clientId}/reminder`);
  assert.equal(rem.status, 200);
  assert.ok(rem.data.invoices.some((x) => x.id === id && x.remaining === 100000));

  // dopłata reszty → opłacona
  const p2 = await admin.post(`/api/invoices/${id}/pay`, {});
  assert.equal(p2.data.status, 'paid');
  i = (await admin.get(`/api/invoices/${id}`)).data;
  assert.equal(i.payments.length, 2);
  // usunięcie jednej wpłaty przywraca status nieopłaconej
  assert.equal((await admin.del(`/api/invoices/${id}/payments/${i.payments[1].id}`)).status, 200);
  i = (await admin.get(`/api/invoices/${id}`)).data;
  assert.equal(i.status, 'unpaid');
  assert.equal(i.paid_amount, 23000);
});

test('faktura korygująca', async () => {
  const inv = await admin.post('/api/invoices', {
    contractor_id: clientId, issue_date: D(0), sale_date: D(0), due_date: D(14),
    items: [{ name: 'Towar A', qty: 10, price_net: '100', vat_rate: 23 }, { name: 'Towar B', qty: 1, price_net: '50', vat_rate: 8 }],
  });
  const id = inv.data.id;
  const same = await admin.post(`/api/invoices/${id}/correction`, {
    issue_date: D(0), reason: 'Bez zmian',
    items: [{ name: 'Towar A', qty: 10, price_net: '100', vat_rate: 23 }, { name: 'Towar B', qty: 1, price_net: '50', vat_rate: 8 }],
  });
  assert.equal(same.status, 400, 'korekta bez zmian odrzucona');

  const k1 = await admin.post(`/api/invoices/${id}/correction`, {
    issue_date: D(0), reason: 'Zwrot towaru',
    items: [{ name: 'Towar A', qty: 8, price_net: '100', vat_rate: 23 }, { name: 'Towar B', qty: 1, price_net: '50', vat_rate: 8 }],
  });
  assert.equal(k1.status, 200);
  const c1 = (await admin.get(`/api/invoices/${k1.data.id}`)).data;
  assert.equal(c1.kind, 'correction');
  assert.match(c1.number, /^KOR\/1\//);
  assert.equal(c1.total_net, -20000);
  assert.equal(c1.total_gross, -24600);
  assert.equal(c1.items_before.length, 2);
  assert.equal(c1.items.length, 2);
  assert.equal(c1.corrected_number, inv.data.id ? (await admin.get(`/api/invoices/${id}`)).data.number : '');

  // oryginał nie może być już edytowany ani anulowany
  const orig = (await admin.get(`/api/invoices/${id}`)).data;
  assert.equal(orig.corrections.length, 1);
  assert.equal((await admin.post(`/api/invoices/${id}/cancel`)).status, 409);
  assert.equal((await admin.post(`/api/invoices/${k1.data.id}/correction`, { issue_date: D(0), reason: 'x', items: [] })).status, 409, 'nie koryguje się korekty');

  // druga korekta liczy się od stanu po pierwszej; korekta do zera
  const k2 = await admin.post(`/api/invoices/${id}/correction`, { issue_date: D(0), reason: 'Zwrot całości', items: [] });
  assert.equal(k2.status, 200);
  const c2 = (await admin.get(`/api/invoices/${k2.data.id}`)).data;
  assert.equal(c2.total_net, -85000);
  // tylko ostatnią korektę można anulować
  assert.equal((await admin.post(`/api/invoices/${k1.data.id}/cancel`)).status, 409);
  assert.equal((await admin.post(`/api/invoices/${k2.data.id}/cancel`)).status, 200);

  // rozliczenie korekty „do zwrotu”
  const pay = await admin.post(`/api/invoices/${k1.data.id}/pay`, {});
  assert.equal(pay.data.status, 'paid');
  assert.equal(pay.data.paid_amount, -24600);

  // raport sumuje faktury z korektami
  const r = await admin.get(`/api/reports?from=${D(0)}&to=${D(0)}`);
  assert.equal(r.data.sales.corrections, 1);
});

test('przyjęcie dostawy (PZ), import produktów i kontrahentów', async () => {
  const sup = await admin.post('/api/contractors', { name: 'Hurtownia', kind: 'supplier' });
  const imp = await admin.post('/api/products/import', {
    rows: [
      { sku: 'IMP-1', name: 'Importowany 1', price_net: '10,50', purchase_price: '6', vat_rate: 23, stock: '5' },
      { sku: 'IMP-2', name: 'Importowany 2', price_net: '1', vat_rate: 8 },
      { sku: 'zły kod!', name: 'Błędny' },
    ],
  });
  assert.equal(imp.status, 200);
  assert.equal(imp.data.created, 2);
  assert.equal(imp.data.errors.length, 1);
  const again = await admin.post('/api/products/import', { rows: [{ sku: 'IMP-1', name: 'Nowa nazwa', price_net: '11' }], update: true });
  assert.equal(again.data.updated, 1);

  const list = (await admin.get('/api/products?q=IMP-')).data.items;
  const p1 = list.find((p) => p.sku === 'IMP-1');
  assert.equal(p1.name, 'Nowa nazwa');
  assert.equal(p1.stock, 5);

  const pz = await admin.post('/api/stock/receipt', {
    receipt_date: D(0), contractor_id: sup.data.id, document_no: 'WZ 77', update_prices: true, create_expense: true,
    items: [{ product_id: p1.id, qty: '10', purchase_price: '7,00' }],
  });
  assert.equal(pz.status, 200);
  assert.match(pz.data.number, /^PZ\/1\/\d{4}$/);
  assert.equal(pz.data.value_net, 7000);
  const det = (await admin.get(`/api/products/${p1.id}?details=1`)).data;
  assert.equal(det.stock, 15);
  assert.equal(det.purchase_price, 700);
  assert.ok(det.movements.some((m) => m.ref.includes('WZ 77')));
  const exp = (await admin.get('/api/expenses?q=PZ%2F')).data.items;
  assert.equal(exp.length, 1);
  assert.equal(exp[0].paid, 0);
  // szybkie opłacenie kosztu
  assert.equal((await admin.post(`/api/expenses/${exp[0].id}/pay`, { paid: true })).data.paid, 1);

  const ci = await admin.post('/api/contractors/import', { rows: [{ name: 'Import Sp. z o.o.', nip: '7740001454' }, { name: '' }] });
  assert.equal(ci.data.created, 1);
  assert.equal(ci.data.errors.length, 1);
  assert.equal((await admin.post('/api/contractors/import', { rows: [{ name: 'Inna', nip: '7740001454' }] })).data.skipped, 1, 'duplikat NIP pomijany');
});

test('koszty z terminem płatności, pulpit, liczniki i wyszukiwarka', async () => {
  const bad = await admin.post('/api/expenses', { expense_date: D(0), due_date: D(-1), category: 'Biuro', description: 'X', amount_net: '10', paid: false });
  assert.equal(bad.status, 400);
  const e = await admin.post('/api/expenses', { expense_date: D(-20), due_date: D(-3), category: 'Media', description: 'Prąd', amount_net: '100', paid: false });
  assert.equal(e.status, 200);
  const overdue = await admin.get('/api/expenses?paid=overdue');
  assert.ok(overdue.data.items.some((x) => x.id === e.data.id && x.overdue === 1));

  const d = (await admin.get('/api/dashboard')).data;
  assert.ok(d.finance.payables.overdue >= 1);
  assert.ok(d.finance.overdue.n >= 1);
  const b = (await admin.get('/api/badges')).data;
  assert.ok(b.invoices >= 1 && b.expenses >= 1);

  const s = (await admin.get('/api/search?q=Import')).data.results;
  assert.ok(s.some((x) => x.type === 'contractor'));
  assert.ok(s.some((x) => x.type === 'product'));

  const r = (await admin.get(`/api/reports?from=${YEAR}-01-01&to=${YEAR}-12-31`)).data;
  assert.ok(r.aging.d30 > 0);
  assert.ok(r.debtors.length >= 1);
  assert.ok(Array.isArray(r.monthly) && r.monthly.length === 12);
});

test('uprawnienia do nowych funkcji i kopie automatyczne', async () => {
  await admin.post('/api/users', { username: 'magazynier', full_name: 'Mag Azynier', role: 'employee', password: 'Magazyn2026a' });
  const emp = new Client();
  await emp.login('magazynier', 'Magazyn2026a');
  await emp.post('/api/auth/password', { current_password: 'Magazyn2026a', new_password: 'Magazyn2026b' });
  assert.equal((await emp.post('/api/products/import', { rows: [{ sku: 'A', name: 'A' }] })).status, 403);
  assert.equal((await emp.post('/api/contractors/import', { rows: [{ name: 'A' }] })).status, 403);
  assert.equal((await emp.get(`/api/contractors/${clientId}/reminder`)).status, 403);
  assert.equal((await emp.get('/api/admin/backups')).status, 403);
  const prod = (await admin.get('/api/products?q=IMP-1')).data.items[0];
  assert.equal((await emp.post('/api/stock/receipt', { receipt_date: D(0), create_expense: true, items: [{ product_id: prod.id, qty: 1 }] })).status, 403);
  assert.equal((await emp.post('/api/stock/receipt', { receipt_date: D(0), items: [{ product_id: prod.id, qty: 1 }] })).status, 200, 'pracownik może przyjąć dostawę');
  assert.equal((await emp.post('/api/stock/receipt', { receipt_date: D(0), update_prices: true, items: [{ product_id: prod.id, qty: 1, purchase_price: '1' }] })).status, 403, 'pracownik nie zmienia cen zakupu');
  const badges = (await emp.get('/api/badges')).data;
  assert.equal(badges.invoices, undefined);

  const mk = await admin.post('/api/admin/backups');
  assert.equal(mk.status, 200);
  const lst = (await admin.get('/api/admin/backups')).data;
  assert.ok(lst.items.some((x) => x.name === mk.data.name));
  const dl = await fetch(`${base}/api/admin/backups/file?name=${mk.data.name}`, { headers: { Cookie: admin.cookie } });
  assert.equal(dl.status, 200);
  assert.equal(Buffer.from(await dl.arrayBuffer()).subarray(0, 15).toString(), 'SQLite format 3');
  assert.equal((await admin.get('/api/admin/backups/file?name=..%2F..%2Fserver.js')).status, 400);
});

test('pobieranie danych z białej listy VAT po NIP', async () => {
  const r = await admin.get('/api/nip/5260250274');
  assert.equal(r.status, 200);
  assert.equal(r.data.name, 'MINISTERSTWO FINANSÓW');
  assert.equal(r.data.address, 'Świętokrzyska 12');
  assert.equal(r.data.postal_code, '00-916');
  assert.equal(r.data.city, 'Warszawa');
  assert.equal(r.data.status_vat, 'Czynny');
  assert.equal(r.data.accounts.length, 1);
  assert.equal((await admin.get('/api/nip/7740001454')).status, 404);
  assert.equal((await admin.get('/api/nip/1234567890')).status, 400, 'zła suma kontrolna');
});

test('oferty: tworzenie, statusy i zamiana na zamówienie', async () => {
  const emp = new Client();
  await emp.login('magazynier', 'Magazyn2026b');
  const bad = await emp.post('/api/quotes', { contractor_id: clientId, quote_date: D(0), valid_until: D(-1), items: [{ name: 'X', qty: 1, price_net: '1', vat_rate: 23 }] });
  assert.equal(bad.status, 400, 'ważność przed datą oferty');
  const r = await emp.post('/api/quotes', { contractor_id: clientId, quote_date: D(0), items: [{ name: 'Usługa wdrożenia', qty: 2, price_net: '500', vat_rate: 23 }] });
  assert.equal(r.status, 200, 'pracownik może przygotować ofertę');
  let qt = (await emp.get(`/api/quotes/${r.data.id}`)).data;
  assert.match(qt.number, /^OF\/\d+\/\d{4}$/);
  assert.equal(qt.valid_until, D(30), 'domyślna ważność z ustawień');
  assert.equal(qt.total_gross, 123000);
  assert.equal((await emp.post(`/api/quotes/${qt.id}/status`, { status: 'sent' })).status, 200);
  assert.ok((await emp.get('/api/quotes?status=open')).data.items.some((x) => x.id === qt.id));
  assert.equal((await emp.del(`/api/quotes/${qt.id}`)).status, 403);

  const o = await emp.post(`/api/quotes/${qt.id}/order`);
  assert.equal(o.status, 200);
  const order = (await admin.get(`/api/orders/${o.data.id}`)).data;
  assert.equal(order.total_gross, 123000);
  assert.equal(order.items[0].name, 'Usługa wdrożenia');
  assert.match(order.notes, /OF\//);
  qt = (await emp.get(`/api/quotes/${qt.id}`)).data;
  assert.equal(qt.status, 'accepted');
  assert.equal(qt.order_number, order.number);
  assert.equal((await emp.post(`/api/quotes/${qt.id}/order`)).status, 409, 'drugi raz nie');
  assert.equal((await emp.put(`/api/quotes/${qt.id}`, { contractor_id: clientId, quote_date: D(0), items: [{ name: 'X', qty: 1, price_net: '1', vat_rate: 23 }] })).status, 409);
  assert.equal((await admin.del(`/api/quotes/${qt.id}`)).status, 409, 'nie usuwa się oferty z zamówieniem');
  const search = (await emp.get(`/api/search?q=${encodeURIComponent(qt.number)}`)).data.results;
  assert.ok(search.some((x) => x.type === 'quote' && x.id === qt.id));
});

test('faktury cykliczne', async () => {
  const emp = new Client();
  await emp.login('magazynier', 'Magazyn2026b');
  const body = {
    name: 'Abonament serwisowy', contractor_id: clientId, interval_months: 1, next_date: D(-65), payment_days: 7,
    notes: 'Okres: {nazwa_miesiaca} {rok}', items: [{ name: 'Abonament {miesiac}', qty: 1, price_net: '300', vat_rate: 23 }],
  };
  assert.equal((await emp.post('/api/recurring', body)).status, 403);
  const r = await admin.post('/api/recurring', body);
  assert.equal(r.status, 200);
  const run = await admin.post(`/api/recurring/${r.data.id}/run`);
  assert.equal(run.status, 200);
  assert.equal(run.data.created, 3, 'zaległe okresy wystawione');
  const t = (await admin.get(`/api/recurring/${r.data.id}`)).data;
  assert.equal(t.generated_count, 3);
  assert.ok(t.next_date > D(0));
  assert.equal(t.invoices.length, 3);
  const inv = (await admin.get(`/api/invoices/${run.data.ids[0]}`)).data;
  assert.equal(inv.issue_date, D(-65));
  assert.equal(inv.due_date, D(-58));
  assert.equal(inv.items[0].name, `Abonament ${D(-65).slice(5, 7)}/${D(-65).slice(0, 4)}`);
  assert.match(inv.notes, /^Okres: [a-ząćęłńóśźż]+ \d{4}$/);
  assert.equal(inv.recurring_name, 'Abonament serwisowy');
  assert.equal((await admin.post(`/api/recurring/${r.data.id}/run`)).status, 409, 'nic zaległego');
  assert.equal((await admin.post('/api/recurring/run')).data.created, 0);
  // data końcowa wyłącza szablon
  const r2 = await admin.post('/api/recurring', { ...body, name: 'Krótki', next_date: D(-40), end_date: D(-35) });
  assert.equal((await admin.post(`/api/recurring/${r2.data.id}/run`)).data.created, 1);
  assert.equal((await admin.get(`/api/recurring/${r2.data.id}`)).data.active, 0);
});

test('kasa: KP z wpłaty gotówką, KW, raport kasowy', async () => {
  const before = (await admin.get('/api/cash/summary')).data.balance;
  const inv = await admin.post('/api/invoices', {
    contractor_id: clientId, issue_date: D(0), sale_date: D(0), due_date: D(0), payment_method: 'cash',
    items: [{ name: 'Sprzedaż za gotówkę', qty: 1, price_net: '100', vat_rate: 23 }],
  });
  const p = await admin.post(`/api/invoices/${inv.data.id}/pay`, {});
  assert.match(p.data.cash, /^KP\/\d+\/\d{4}$/);
  let s = (await admin.get('/api/cash/summary')).data;
  assert.equal(s.balance, before + 12300);
  const kp = (await admin.get('/api/cash?kind=in')).data.items.find((x) => x.number === p.data.cash);
  assert.equal(kp.invoice_id, inv.data.id);
  assert.equal((await admin.del(`/api/cash/${kp.id}`)).status, 409, 'KP z faktury usuwa się przez wpłatę');

  assert.equal((await admin.post('/api/cash', { kind: 'out', entry_date: D(0), amount: '999999', description: 'Za dużo' })).status, 409, 'brak środków');
  const kw = await admin.post('/api/cash', { kind: 'out', entry_date: D(0), amount: '23', description: 'Zakup drobny' });
  assert.equal(kw.status, 200);
  assert.match(kw.data.number, /^KW\//);
  s = (await admin.get(`/api/cash/summary?from=${D(0)}&to=${D(0)}`)).data;
  assert.equal(s.closing, s.opening + s.income - s.outcome);

  // koszt zapłacony gotówką → KW; cofnięcie zapłaty usuwa KW
  const e = await admin.post('/api/expenses', { expense_date: D(0), category: 'Biuro', description: 'Kawa', amount_net: '10', vat_rate: 23, paid: false });
  const pay = await admin.post(`/api/expenses/${e.data.id}/pay`, { cash: true });
  assert.match(pay.data.cash, /^KW\//);
  assert.ok((await admin.get('/api/cash?kind=out')).data.items.some((x) => x.number === pay.data.cash));
  await admin.post(`/api/expenses/${e.data.id}/pay`, { paid: false });
  assert.ok(!(await admin.get('/api/cash?kind=out')).data.items.some((x) => x.number === pay.data.cash));

  // usunięcie wpłaty usuwa KP
  const full = (await admin.get(`/api/invoices/${inv.data.id}`)).data;
  assert.equal(full.payments[0].cash_number, p.data.cash);
  await admin.del(`/api/invoices/${inv.data.id}/payments/${full.payments[0].id}`);
  assert.equal((await admin.get('/api/cash/summary')).data.balance, before - 2300);

  const emp = new Client();
  await emp.login('magazynier', 'Magazyn2026b');
  assert.equal((await emp.get('/api/cash')).status, 403);
});

test('korekta ze zwrotem towaru na magazyn', async () => {
  const prod = await admin.post('/api/products', { sku: 'ZWR-1', name: 'Towar zwrotny', price_net: '10', vat_rate: 23, stock: 10 });
  const inv = await admin.post('/api/invoices', {
    contractor_id: clientId, issue_date: D(0), sale_date: D(0), due_date: D(14),
    items: [{ product_id: prod.data.id, name: 'Towar zwrotny', qty: 5, price_net: '10', vat_rate: 23 }],
  });
  const k = await admin.post(`/api/invoices/${inv.data.id}/correction`, {
    issue_date: D(0), reason: 'Zwrot', restock: true,
    items: [{ product_id: prod.data.id, name: 'Towar zwrotny', qty: 3, price_net: '10', vat_rate: 23 }],
  });
  assert.equal(k.status, 200);
  const p = (await admin.get(`/api/products/${prod.data.id}`)).data;
  assert.equal(p.stock, 12, 'zwrócone 2 szt. wróciły na stan');
});

test('kalendarz i rejestry VAT', async () => {
  const cal = await admin.get(`/api/calendar?from=${D(-70)}&to=${D(-10)}`);
  assert.equal(cal.status, 200);
  assert.ok(cal.data.events.some((e) => e.type === 'invoice'));
  assert.equal((await admin.get(`/api/calendar?from=${D(0)}&to=${D(100)}`)).status, 400);
  const emp = new Client();
  await emp.login('magazynier', 'Magazyn2026b');
  const ec = (await emp.get(`/api/calendar?from=${D(-70)}&to=${D(-10)}`)).data;
  assert.ok(!ec.events.some((e) => ['invoice', 'expense', 'recurring'].includes(e.type)), 'pracownik nie widzi finansów');
  assert.equal((await emp.get(`/api/reports/vat-register?from=${D(-30)}&to=${D(0)}`)).status, 403);

  const reg = (await admin.get(`/api/reports/vat-register?type=sales&from=${D(-400)}&to=${D(400)}`)).data;
  const sum = reg.rows.reduce((a, r) => a + r.vat, 0);
  assert.equal(sum, reg.totals.vat);
  assert.equal(reg.totals.rates[23].vat + reg.totals.rates[8].vat + reg.totals.rates[5].vat, reg.totals.vat);
  assert.ok(reg.rows.some((r) => r.kind === 'correction' && r.net < 0), 'korekty w rejestrze');
  const pur = (await admin.get(`/api/reports/vat-register?type=purchases&from=${D(-400)}&to=${D(400)}`)).data;
  assert.equal(pur.type, 'purchases');
  assert.ok(pur.rows.length > 0);
});

test('zabezpieczenia: obcy nagłówek Host (DNS rebinding) i popularne hasła', async () => {
  const http = await import('node:http');
  const status = (host) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: '/api/auth/me', headers: { Host: host } }, (r) => { r.resume(); res(r.statusCode); }).on('error', rej));
  assert.equal(await status('zla-strona.example'), 421);
  assert.equal(await status(`zla-strona.example:${port}`), 421);
  assert.notEqual(await status(`localhost:${port}`), 421);
  const u = await admin.post('/api/users', { username: 'slabe', full_name: 'Słabe Hasło', role: 'employee', password: 'Qwerty12345' });
  assert.equal(u.status, 400, 'popularne hasło odrzucone');
  const u2 = await admin.post('/api/users', { username: 'slabe2', full_name: 'Słabe Hasło', role: 'employee', password: 'Firma1234567' });
  assert.equal(u2.status, 400, 'ciąg cyfr odrzucony');
});

test('logowanie dwuetapowe (2FA), kody awaryjne i sesje', async () => {
  const { totpAt, currentStep } = await import('../src/totp.js');
  await admin.post('/api/users', { username: 'dwuetap', full_name: 'Dwa Etapy', role: 'manager', password: 'Startowe2026k' });
  const u = new Client();
  await u.login('dwuetap', 'Startowe2026k');
  await u.post('/api/auth/password', { current_password: 'Startowe2026k', new_password: 'Bezpieczne2026k' });
  assert.equal((await u.post('/api/auth/2fa/setup', { password: 'zle' })).status, 400);
  const setup = await u.post('/api/auth/2fa/setup', { password: 'Bezpieczne2026k' });
  assert.equal(setup.status, 200);
  assert.match(setup.data.uri, /^otpauth:\/\/totp\//);
  assert.equal((await u.post('/api/auth/2fa/enable', { code: '000000' })).status, 400);
  const step = currentStep();
  const en = await u.post('/api/auth/2fa/enable', { code: totpAt(setup.data.secret, step) });
  assert.equal(en.status, 200);
  assert.equal(en.data.recovery_codes.length, 10);

  const c = new Client();
  const l1 = await c.login('dwuetap', 'Bezpieczne2026k');
  assert.equal(l1.data.two_factor, true);
  assert.equal((await c.get('/api/auth/me')).data.user, null, 'samo hasło nie loguje');
  assert.equal((await c.get('/api/invoices')).status, 401);
  assert.equal((await c.post('/api/auth/2fa', { ticket: l1.data.ticket, code: '123456' })).status, 401);
  assert.equal((await c.post('/api/auth/2fa', { ticket: 'zmyslony', code: totpAt(setup.data.secret, step + 1) })).status, 401);
  const ok = await c.post('/api/auth/2fa', { ticket: l1.data.ticket, code: totpAt(setup.data.secret, step + 1) });
  assert.equal(ok.status, 200);
  c.csrf = ok.data.csrf;
  assert.equal((await c.get('/api/auth/me')).data.user.totp_enabled, true);

  // ten sam kod drugi raz nie działa (ochrona przed powtórzeniem)
  const c2 = new Client();
  const l2 = await c2.login('dwuetap', 'Bezpieczne2026k');
  assert.equal((await c2.post('/api/auth/2fa', { ticket: l2.data.ticket, code: totpAt(setup.data.secret, step + 1) })).status, 401);
  const rec = await c2.post('/api/auth/2fa', { ticket: l2.data.ticket, code: en.data.recovery_codes[0].toLowerCase() });
  assert.equal(rec.status, 200, 'kod awaryjny działa');
  assert.equal(rec.data.recovery_left, 9);
  const c3 = new Client();
  const l3 = await c3.login('dwuetap', 'Bezpieczne2026k');
  assert.equal((await c3.post('/api/auth/2fa', { ticket: l3.data.ticket, code: en.data.recovery_codes[0] })).status, 401, 'kod awaryjny jednorazowy');

  // sesje: lista i wylogowanie pozostałych
  const list = (await c.get('/api/auth/sessions')).data;
  assert.ok(list.length >= 2);
  assert.equal(list.filter((s) => s.current).length, 1);
  const other = list.find((s) => !s.current);
  assert.equal((await c.post('/api/auth/sessions/revoke', { id: other.id })).status, 200);
  assert.equal((await c.post('/api/auth/sessions/revoke', { id: 'others' })).status, 200);
  assert.equal((await c.get('/api/auth/sessions')).data.length, 1);
  assert.equal((await c2.get('/api/auth/me')).data.user, null, 'inna sesja wylogowana');

  // administrator wyłącza 2FA użytkownikowi, który zgubił telefon
  const id = (await admin.get('/api/users?q=dwuetap')).data.items[0].id;
  assert.equal((await admin.post(`/api/users/${id}/reset-2fa`)).status, 200);
  const c4 = new Client();
  const l4 = await c4.login('dwuetap', 'Bezpieczne2026k');
  assert.equal(l4.status, 200);
  assert.equal(l4.data.two_factor, undefined);
});

test('szyfrowana kopia zapasowa', async () => {
  const { decryptBackup } = await import('../src/backupcrypt.js');
  assert.equal((await admin.post('/api/admin/backup/encrypted', { password: 'krotkie' })).status, 400);
  const res = await fetch(`${base}/api/admin/backup/encrypted`, {
    method: 'POST', headers: { Cookie: admin.cookie, 'X-CSRF-Token': admin.csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'MojeTajneHaslo-Kopii' }),
  });
  assert.equal(res.status, 200);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.subarray(0, 8).toString(), 'MERPENC1');
  assert.ok(!buf.includes(Buffer.from('SQLite format 3')), 'treść nie jest czytelna');
  assert.throws(() => decryptBackup(buf, 'zle-haslo-kopii'), /hasło/i);
  const files = decryptBackup(buf, 'MojeTajneHaslo-Kopii');
  const dbf = files.find((f) => f.name === 'minierp.db');
  assert.equal(dbf.data.subarray(0, 15).toString(), 'SQLite format 3');
});

test('załączniki do kosztów', async () => {
  const e = await admin.post('/api/expenses', { expense_date: D(0), category: 'Biuro', description: 'Z fakturą PDF', amount_net: '100', vat_rate: 23 });
  const upload = (body, name) => fetch(`${base}/api/attachments?entity=expense&id=${e.data.id}`, {
    method: 'POST', headers: { Cookie: admin.cookie, 'X-CSRF-Token': admin.csrf, 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) }, body,
  });
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(100, 65)]);
  const up = await upload(pdf, '../../faktura <zła>.pdf');
  assert.equal(up.status, 200);
  const info = await up.json();
  assert.equal(info.mime, 'application/pdf');
  assert.ok(!info.name.includes('/') && !info.name.includes('<'), 'nazwa oczyszczona');
  assert.equal((await upload(Buffer.from('<script>alert(1)</script>'), 'x.pdf')).status, 415, 'html udający PDF odrzucony');
  const nocsrf = await fetch(`${base}/api/attachments?entity=expense&id=${e.data.id}`, { method: 'POST', headers: { Cookie: admin.cookie }, body: pdf });
  assert.equal(nocsrf.status, 403, 'CSRF wymagany także przy przesyłaniu plików');
  const list = (await admin.get(`/api/attachments?entity=expense&id=${e.data.id}`)).data;
  assert.equal(list.length, 1);
  const dl = await fetch(`${base}/api/attachments/${list[0].id}`, { headers: { Cookie: admin.cookie } });
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-disposition'), /^attachment/);
  assert.match(dl.headers.get('content-security-policy'), /sandbox/);
  assert.ok(Buffer.from(await dl.arrayBuffer()).equals(pdf));
  assert.equal((await admin.get('/api/expenses?q=Z%20fakturą')).data.items[0].files, 1);
  const emp = new Client();
  await emp.login('magazynier', 'Magazyn2026b');
  assert.equal((await emp.get(`/api/attachments/${list[0].id}`)).status, 403);
  await admin.del(`/api/expenses/${e.data.id}`);
  assert.equal((await admin.get(`/api/attachments/${list[0].id}`)).status, 404, 'załącznik usunięty razem z kosztem');
});

test('import wyciągu bankowego', async () => {
  const inv = await admin.post('/api/invoices', {
    contractor_id: clientId, issue_date: D(0), sale_date: D(0), due_date: D(14),
    items: [{ name: 'Usługa do wyciągu', qty: 1, price_net: '1000', vat_rate: 23 }],
  });
  const num = (await admin.get(`/api/invoices/${inv.data.id}`)).data.number;
  const exp = await admin.post('/api/expenses', { expense_date: D(0), category: 'Media', description: 'Prąd', document_no: 'EN/777/2026', amount_net: '200', vat_rate: 23, paid: false });
  const dd = D(0).split('-').reverse().join('.');
  const rows = [
    { date: dd, amount: '600,00', title: `Zaplata ${num.replace(/\//g, ' ')} zaliczka`, counterparty: 'Klient' },
    { date: D(0), amount: '-246,00', title: 'Faktura EN/777/2026', counterparty: 'Zakład energetyczny' },
    { date: D(0), amount: '99999,99', title: 'Nieznany przelew', counterparty: 'Ktoś' },
    { date: 'zła data', amount: '1', title: 'x', counterparty: '' },
  ];
  const m = await admin.post('/api/bank/match', { rows });
  assert.equal(m.status, 200);
  const [r1, r2, r3, r4] = m.data.rows;
  assert.equal(r1.status, 'match');
  assert.equal(r1.target.id, inv.data.id);
  assert.equal(r1.confidence, 'number');
  assert.equal(r2.kind, 'expense');
  assert.equal(r2.target.id, exp.data.id);
  assert.equal(r3.status, 'none');
  assert.equal(r4.status, 'invalid');
  const apply = await admin.post('/api/bank/apply', { items: [r1, r2].map((r) => ({ kind: r.kind, id: r.target.id, amount: r.amount / 100, date: r.date, ref: r.ref, title: r.title })) });
  assert.equal(apply.data.invoices, 1);
  assert.equal(apply.data.expenses, 1);
  const after = (await admin.get(`/api/invoices/${inv.data.id}`)).data;
  assert.equal(after.paid_amount, 60000);
  assert.equal(after.status, 'unpaid');
  // ponowny import tego samego wyciągu nie dubluje wpłat
  const m2 = await admin.post('/api/bank/match', { rows });
  assert.equal(m2.data.rows[0].status, 'done');
  const again = await admin.post('/api/bank/apply', { items: [{ kind: 'invoice', id: inv.data.id, amount: 600, date: r1.date, ref: r1.ref, title: 'x' }] });
  assert.equal(again.data.invoices, 0);
  const emp = new Client();
  await emp.login('magazynier', 'Magazyn2026b');
  assert.equal((await emp.post('/api/bank/match', { rows })).status, 403);
});

test('inwentaryzacja', async () => {
  const p = await admin.post('/api/products', { sku: 'INW-1', name: 'Spisywany towar', price_net: '20', purchase_price: '12', vat_rate: 23, stock: 10 });
  const sheet = (await admin.get('/api/inventory/sheet')).data;
  assert.ok(sheet.some((x) => x.id === p.data.id));
  const emp = new Client();
  await emp.login('magazynier', 'Magazyn2026b');
  assert.equal((await emp.post('/api/inventories', { inv_date: D(0), items: [{ product_id: p.data.id, counted: 1 }] })).status, 403);
  const r = await admin.post('/api/inventories', { inv_date: D(0), note: 'Koniec roku', items: [{ product_id: p.data.id, counted: '7' }] });
  assert.equal(r.status, 200);
  assert.match(r.data.number, /^INW\/\d+\/\d{4}$/);
  assert.equal(r.data.changed, 1);
  assert.equal(r.data.diff_value, -3600);
  assert.equal((await admin.get(`/api/products/${p.data.id}`)).data.stock, 7);
  const v = (await admin.get(`/api/inventories/${r.data.id}`)).data;
  assert.equal(v.items[0].diff, -3);
  assert.equal(v.items[0].before, 10);
});

test('healthz, walidacja dat w kalendarzu i odrzucanie tablicy JSON', async () => {
  const hz = await fetch(`${base}/healthz`, { headers: { Host: 'internal-probe:3000' } });
  assert.equal(hz.status, 200);
  assert.deepEqual(await hz.json(), { ok: true });
  assert.equal((await admin.get('/api/calendar?from=2026-02-31&to=2026-02-31')).status, 400);
  assert.equal((await admin.post('/api/contractors', [])).status, 400);
});
