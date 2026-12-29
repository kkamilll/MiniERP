// Test demo i interfejsu w prawdziwej przeglądarce. Lokalnie pomijany, gdy brak Chrome albo zbudowanego demo.
// Uruchom: npm ci && npm run build-demo && npm test
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, openBrowser, serveDir } from './browser.js';

const DIST = path.resolve(import.meta.dirname, '..', 'dist');
const ready = CHROME && fs.existsSync(path.join(DIST, 'index.html'));
if (!ready && process.env.CI) throw new Error('W CI wymagane są Chrome i zbudowane demo');
const opts = { skip: ready ? false : 'brak Chrome albo katalogu dist/' };

let site;
let page;
const text = () => page.run("document.querySelector('#view').innerText");
const click = (sel) => page.run(`document.querySelector(${JSON.stringify(sel)}).click()`);

before(async () => {
  if (!ready) return;
  site = await serveDir(DIST, '/MiniERP/');
  page = await openBrowser();
  await page.open(site.url);
  await page.waitFor("document.querySelector('#view .kpis')", 30_000);
});
after(async () => {
  await page?.close();
  site?.close();
});

test('demo startuje zalogowane i otwiera każdą stronę bez błędów', opts, async () => {
  const routes = ['/dashboard', '/calendar', '/tasks', '/contractors', '/contractors/1', '/contractors/1/reminder', '/quotes', '/quotes/1', '/quotes/new',
    '/orders', '/orders/1', '/orders/new', '/invoices', '/invoices/1', '/invoices/1/correction', '/invoices/new', '/recurring', '/recurring/1', '/recurring/new',
    '/products', '/products/1', '/stock', '/stock/receipt', '/stock/inventory', '/stock/inventory/new', '/expenses', '/bank', '/cash', '/cash/1', '/reports',
    '/users', '/settings', '/audit', '/profile'];
  for (const r of routes) {
    await page.go(r);
    assert.doesNotMatch(await text(), /Nie udało się wczytać|Nie znaleziono|Brak uprawnień/, r);
  }
  assert.deepEqual(page.errors, []);
});

test('każda pozycja menu prowadzi do istniejącej strony', opts, async () => {
  const links = await page.run("[...document.querySelectorAll('[data-nav]')].map((a) => a.dataset.nav)");
  assert.ok(links.includes('/bank') && links.includes('/stock/inventory'));
  for (const l of links) {
    await page.go(l);
    assert.doesNotMatch(await text(), /Nie znaleziono strony/, l);
  }
});

test('kliknięcie na liście nie uruchamia obsługi poprzednio otwartej listy', opts, async () => {
  await page.go('/contractors');
  await page.waitFor("document.querySelector('#view tbody tr[data-id=\"1\"]')");
  await page.go('/expenses');
  await page.waitFor("document.querySelector('#view tbody tr[data-id]')");
  await page.run("document.querySelector('#view tbody tr[data-id]').dataset.id = '1'");
  await click('#view tbody tr[data-id="1"] td');
  assert.equal(await page.run('location.hash'), '#/expenses');
});

test('dane użytkownika są wyświetlane jako tekst, nie jako HTML', opts, async () => {
  const id = await page.run(`(async () => {
    const { api } = await import('./js/core.js');
    return (await api('/api/contractors', { method: 'POST', body: { name: '<img src=x onerror="window.xss=1">' } })).id;
  })()`);
  await page.go(`/contractors/${id}`);
  assert.match(await text(), /<img src=x/);
  assert.equal(await page.run('window.xss'), undefined);
});

test('inwentaryzacja i załączniki działają z poziomu interfejsu', opts, async () => {
  await page.go('/stock/inventory/new');
  await page.run("(() => { const i = document.querySelector('[data-count]'); i.value = '77'; i.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await click('[data-save]');
  await page.waitFor("document.querySelector('dialog button[type=submit]')");
  await click('dialog button[type=submit]');
  await page.waitFor("/^#\\/stock\\/inventory\\/\\d+$/.test(location.hash) && document.querySelector('#view .kpis')");
  assert.match(await text(), /INW\/1\//);

  await page.go('/contractors/1');
  await page.waitFor("document.querySelector('[data-files] [data-drop]')");
  await page.run(`(() => {
    const drop = document.querySelector('[data-files] [data-drop]');
    const dt = new DataTransfer();
    dt.items.add(new File(['%PDF-1.4 test'], 'umowa.pdf'));
    drop.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  })()`);
  await page.waitFor("document.querySelector('[data-files] [data-get]')?.textContent === 'umowa.pdf'");
  assert.deepEqual(page.errors, []);
});

test('pracownik nie widzi finansów ani administracji', opts, async () => {
  await click('#logoutBtn');
  await page.waitFor("document.querySelector('#loginForm')");
  await page.run("(() => { const f = document.querySelector('#loginForm'); f.username.value = 'pracownik'; f.password.value = 'demo'; f.requestSubmit(); })()");
  await page.waitFor("document.querySelector('#view .kpis')");
  const links = await page.run("[...document.querySelectorAll('[data-nav]')].map((a) => a.dataset.nav)");
  for (const l of ['/expenses', '/bank', '/cash', '/reports', '/users', '/settings', '/audit']) assert.ok(!links.includes(l), l);
  await page.run("location.hash = '#/users'");
  await page.waitFor("/Brak uprawnień/.test(document.querySelector('#view').textContent)");
});
