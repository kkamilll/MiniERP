import { $, $$, api, can, debounce, html, icon, initials, LABELS, loading, mount, onUnauthorized, showError, state, toast } from './core.js';
import { renderLogin, renderChangePassword } from './pages/auth.js';
import { renderDashboard } from './pages/dashboard.js';
import { renderContractors, renderContractor, renderReminder } from './pages/contractors.js';
import { renderProducts, renderMovements, renderProduct, renderReceipt } from './pages/products.js';
import { renderOrders, renderOrder, renderOrderForm } from './pages/orders.js';
import { renderInvoices, renderInvoice, renderInvoiceForm, renderCorrectionForm } from './pages/invoices.js';
import { renderExpenses } from './pages/expenses.js';
import { renderQuotes, renderQuote, renderQuoteForm } from './pages/quotes.js';
import { renderRecurringList, renderRecurring, renderRecurringForm } from './pages/recurring.js';
import { renderBank } from './pages/bank.js';
import { renderInventories, renderInventory, renderInventoryForm } from './pages/inventory.js';
import { renderCash, renderCashDoc } from './pages/cash.js';
import { renderCalendar } from './pages/calendar.js';
import { renderTasks } from './pages/tasks.js';
import { renderReports } from './pages/reports.js';
import { renderUsers, renderSettings, renderAudit } from './pages/admin.js';
import { renderProfile } from './pages/profile.js';

/* ------------------------------- Motyw ------------------------------- */
function applyTheme() {
  const saved = localStorage.getItem('theme');
  const dark = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
applyTheme();

/* ------------------------------- Trasy ------------------------------- */
const ROUTES = [
  ['/dashboard', renderDashboard, 'Pulpit'],
  ['/contractors', renderContractors, 'Kontrahenci'],
  ['/contractors/:id', renderContractor, 'Kontrahent'],
  ['/contractors/:id/reminder', renderReminder, 'Wezwanie do zapłaty', 'manager'],
  ['/products', renderProducts, 'Produkty i magazyn'],
  ['/products/:id', renderProduct, 'Produkt'],
  ['/stock', renderMovements, 'Ruchy magazynowe'],
  ['/stock/receipt', renderReceipt, 'Przyjęcie dostawy'],
  ['/stock/inventory', renderInventories, 'Inwentaryzacja'],
  ['/stock/inventory/new', renderInventoryForm, 'Nowa inwentaryzacja', 'manager'],
  ['/stock/inventory/:id', renderInventory, 'Inwentaryzacja'],
  ['/calendar', renderCalendar, 'Kalendarz'],
  ['/quotes', renderQuotes, 'Oferty'],
  ['/quotes/new', renderQuoteForm, 'Nowa oferta'],
  ['/quotes/:id', renderQuote, 'Oferta'],
  ['/quotes/:id/edit', renderQuoteForm, 'Edycja oferty'],
  ['/recurring', renderRecurringList, 'Faktury cykliczne', 'manager'],
  ['/recurring/new', renderRecurringForm, 'Nowa faktura cykliczna', 'manager'],
  ['/recurring/:id', renderRecurring, 'Faktura cykliczna', 'manager'],
  ['/recurring/:id/edit', renderRecurringForm, 'Edycja faktury cyklicznej', 'manager'],
  ['/bank', renderBank, 'Wyciąg bankowy', 'manager'],
  ['/cash', renderCash, 'Kasa', 'manager'],
  ['/cash/:id', renderCashDoc, 'Dokument kasowy', 'manager'],
  ['/orders', renderOrders, 'Zamówienia'],
  ['/orders/new', renderOrderForm, 'Nowe zamówienie'],
  ['/orders/:id', renderOrder, 'Zamówienie'],
  ['/orders/:id/edit', renderOrderForm, 'Edycja zamówienia'],
  ['/invoices', renderInvoices, 'Faktury', 'employee'],
  ['/invoices/new', renderInvoiceForm, 'Nowa faktura', 'manager'],
  ['/invoices/:id', renderInvoice, 'Faktura'],
  ['/invoices/:id/edit', renderInvoiceForm, 'Edycja faktury', 'manager'],
  ['/invoices/:id/correction', renderCorrectionForm, 'Faktura korygująca', 'manager'],
  ['/expenses', renderExpenses, 'Koszty', 'manager'],
  ['/tasks', renderTasks, 'Zadania'],
  ['/reports', renderReports, 'Raporty', 'manager'],
  ['/users', renderUsers, 'Użytkownicy', 'admin'],
  ['/settings', renderSettings, 'Ustawienia firmy', 'admin'],
  ['/audit', renderAudit, 'Dziennik zdarzeń', 'admin'],
  ['/profile', renderProfile, 'Mój profil'],
].map(([path, fn, title, min]) => ({
  re: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>\\d+)')}$`),
  fn, title, min: min || 'employee', path,
}));

const NAV = [
  { section: 'Główne' },
  { href: '/dashboard', label: 'Pulpit', icon: 'dashboard' },
  { href: '/calendar', label: 'Kalendarz', icon: 'calendar' },
  { href: '/tasks', label: 'Zadania', icon: 'check', badge: 'tasks' },
  { section: 'Sprzedaż' },
  { href: '/contractors', label: 'Kontrahenci', icon: 'building' },
  { href: '/quotes', label: 'Oferty', icon: 'quote', badge: 'quotes' },
  { href: '/orders', label: 'Zamówienia', icon: 'cart', badge: 'orders' },
  { href: '/invoices', label: 'Faktury', icon: 'file', badge: 'invoices', danger: true },
  { href: '/recurring', label: 'Faktury cykliczne', icon: 'repeat', min: 'manager' },
  { section: 'Magazyn' },
  { href: '/products', label: 'Produkty', icon: 'box', badge: 'low_stock', danger: true },
  { href: '/stock/receipt', label: 'Przyjęcie dostawy', icon: 'truck' },
  { href: '/stock', label: 'Ruchy magazynowe', icon: 'layers' },
  { href: '/stock/inventory', label: 'Inwentaryzacja', icon: 'clipboard' },
  { section: 'Finanse', min: 'manager' },
  { href: '/expenses', label: 'Koszty', icon: 'wallet', min: 'manager', badge: 'expenses', danger: true },
  { href: '/cash', label: 'Kasa', icon: 'cash', min: 'manager' },
  { href: '/bank', label: 'Wyciąg bankowy', icon: 'bank', min: 'manager' },
  { href: '/reports', label: 'Raporty', icon: 'chart', min: 'manager' },
  { section: 'Administracja', min: 'admin' },
  { href: '/users', label: 'Użytkownicy', icon: 'users', min: 'admin' },
  { href: '/settings', label: 'Ustawienia firmy', icon: 'settings', min: 'admin' },
  { href: '/audit', label: 'Dziennik zdarzeń', icon: 'log', min: 'admin' },
];

const root = $('#app');
let routeToken = 0;

function renderShell() {
  root.className = '';
  const u = state.user;
  mount(root, html`
    <div class="layout">
      <aside class="sidebar" id="sidebar" aria-label="Menu główne">
        <div class="brand"><div class="brand-logo">E</div>
          <div>Mini ERP<small>${state.settings.company_name || ''}</small></div></div>
        <nav class="nav">${NAV.filter((n) => !n.min || can(n.min)).map((n) => n.section
          ? html`<div class="nav-section">${n.section}</div>`
          : html`<a href="#${n.href}" data-nav="${n.href}">${icon(n.icon)}<span>${n.label}</span>${n.badge ? html`<b class="nav-badge ${n.danger ? 'danger' : ''} hidden" data-badge="${n.badge}"></b>` : ''}</a>`)}
        </nav>
        <div class="sidebar-foot">Zalogowano: ${u.username} · ${LABELS.role[u.role]}</div>
      </aside>
      <div class="backdrop" id="backdrop"></div>
      <div class="main">
        <header class="topbar">
          <button class="icon-btn menu-btn" id="menuBtn" aria-label="Otwórz menu" aria-controls="sidebar" aria-expanded="false">${icon('menu')}</button>
          <div class="title" id="pageTitle"></div>
          <div class="gsearch" id="gsearch">
            ${icon('search')}
            <input type="search" id="gsearchInput" placeholder="Szukaj… (Ctrl+K)" aria-label="Wyszukaj w systemie" autocomplete="off" maxlength="100">
            <div class="gsearch-results hidden" id="gsearchResults" role="listbox"></div>
          </div>
          <button class="icon-btn" id="themeBtn" title="Zmień motyw" aria-label="Zmień motyw">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</button>
          <a class="user-chip" href="#/profile" title="Mój profil">
            <div class="who"><strong>${u.full_name}</strong><small>${LABELS.role[u.role]}</small></div>
            <div class="avatar" aria-hidden="true">${initials(u.full_name)}</div>
          </a>
          <button class="icon-btn" id="logoutBtn" title="Wyloguj" aria-label="Wyloguj">${icon('logout')}</button>
        </header>
        <main class="content" id="view" tabindex="-1"></main>
      </div>
    </div>`);

  const sidebar = $('#sidebar');
  const backdrop = $('#backdrop');
  const menuBtn = $('#menuBtn');
  const setMenu = (open) => {
    sidebar.classList.toggle('open', open);
    backdrop.classList.toggle('show', open);
    menuBtn.setAttribute('aria-expanded', String(open));
  };
  menuBtn.addEventListener('click', () => setMenu(!sidebar.classList.contains('open')));
  backdrop.addEventListener('click', () => setMenu(false));
  sidebar.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });

  $('#themeBtn').addEventListener('click', (e) => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('theme', next);
    applyTheme();
    mount(e.currentTarget, icon(next === 'dark' ? 'sun' : 'moon'));
  });

  $('#logoutBtn').addEventListener('click', logout);
  bindGlobalSearch();
}

/* ------------------------- Wyszukiwanie globalne ------------------------- */
const SEARCH_TYPES = {
  contractor: ['Kontrahent', 'building', (id) => `#/contractors/${id}`],
  product: ['Produkt', 'box', (id) => `#/products/${id}`],
  order: ['Zamówienie', 'cart', (id) => `#/orders/${id}`],
  invoice: ['Faktura', 'file', (id) => `#/invoices/${id}`],
  quote: ['Oferta', 'quote', (id) => `#/quotes/${id}`],
};

function bindGlobalSearch() {
  const input = $('#gsearchInput');
  const box = $('#gsearchResults');
  let active = -1;
  const close = () => { box.classList.add('hidden'); active = -1; };
  const highlight = () => $$('a', box).forEach((a, i) => a.classList.toggle('on', i === active));
  const run = debounce(async () => {
    const qv = input.value.trim();
    if (qv.length < 2) return close();
    try {
      const { results } = await api('/api/search', { query: { q: qv } });
      if (input.value.trim() !== qv) return;
      active = -1;
      mount(box, results.length
        ? html`${results.map((r) => {
          const [label, ic, href] = SEARCH_TYPES[r.type];
          return html`<a href="${href(r.id)}" role="option">${icon(ic)}<span><strong>${r.title}</strong><small>${label}${r.sub ? ` · ${r.sub}` : ''}</small></span></a>`;
        })}`
        : html`<div class="empty-state small">Brak wyników dla „${qv}”</div>`);
      box.classList.remove('hidden');
    } catch (err) { showError(err); }
  }, 250);
  input.addEventListener('input', run);
  input.addEventListener('focus', () => { if (input.value.trim().length >= 2 && box.children.length) box.classList.remove('hidden'); });
  input.addEventListener('keydown', (e) => {
    const links = $$('a', box);
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(active + 1, links.length - 1); highlight(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); highlight(); }
    else if (e.key === 'Enter') { const a = links[Math.max(active, 0)]; if (a) { e.preventDefault(); location.hash = a.getAttribute('href'); input.value = ''; close(); input.blur(); } }
    else if (e.key === 'Escape') { close(); input.blur(); }
  });
  box.addEventListener('click', (e) => { if (e.target.closest('a')) { input.value = ''; close(); } });
  document.addEventListener('click', (e) => { if (!e.target.closest('#gsearch')) close(); });
}

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && $('#gsearchInput')) {
    e.preventDefault();
    $('#gsearchInput').focus();
    $('#gsearchInput').select();
  }
});

/* ------------------------------ Liczniki w menu ------------------------------ */
let badgesAt = 0;
async function refreshBadges(force = false) {
  if (!state.user || (!force && Date.now() - badgesAt < 20_000)) return;
  badgesAt = Date.now();
  try {
    const b = await api('/api/badges');
    $$('[data-badge]').forEach((el) => {
      const n = b[el.dataset.badge] || 0;
      el.textContent = n > 99 ? '99+' : String(n);
      el.classList.toggle('hidden', !n);
    });
  } catch { /* liczniki są pomocnicze */ }
}

async function logout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignoruj */ }
  state.user = null;
  state.csrf = null;
  location.hash = '#/login';
  route();
}

async function route() {
  const token = ++routeToken;
  const hash = location.hash.replace(/^#/, '') || '/dashboard';
  const [path, qs] = hash.split('?');
  const query = new URLSearchParams(qs || '');

  if (!state.user) {
    root.className = '';
    return renderLogin(root, { onLogin: afterLogin });
  }
  if (state.user.must_change_password) {
    root.className = '';
    if (path !== '/change-password') location.hash = '#/change-password';
    return renderChangePassword(root, { forced: true, onDone: afterLogin, onLogout: logout });
  }
  if (path === '/login' || path === '/change-password') {
    location.hash = '#/dashboard';
    return;
  }

  if (!$('#view')) renderShell();
  // Nowy, pusty element przy każdej zmianie strony - inaczej zostałyby na nim nasłuchy poprzednich widoków
  const view = $('#view').cloneNode(false);
  $('#view').replaceWith(view);
  const r = ROUTES.find((x) => x.re.test(path));

  // Aktywna pozycja menu: najdłuższy pasujący prefiks (np. /stock/receipt zamiast /stock)
  const navHrefs = [...document.querySelectorAll('[data-nav]')].map((x) => x.dataset.nav);
  const best = navHrefs.filter((h) => path === h || path.startsWith(h + '/')).sort((x, y) => y.length - x.length)[0];
  document.querySelectorAll('[data-nav]').forEach((a) => {
    a.classList.toggle('active', a.dataset.nav === best);
    if (a.classList.contains('active')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });

  if (!r) {
    $('#pageTitle').textContent = 'Nie znaleziono';
    return mount(view, html`<div class="card"><div class="empty-state"><h2>Nie znaleziono strony</h2><p><a href="#/dashboard">Wróć do pulpitu</a></p></div></div>`);
  }
  if (!can(r.min)) {
    $('#pageTitle').textContent = 'Brak dostępu';
    return mount(view, html`<div class="card"><div class="empty-state"><h2>Brak uprawnień</h2><p>Nie masz dostępu do tej sekcji.</p></div></div>`);
  }
  $('#pageTitle').textContent = r.title;
  refreshBadges();
  document.title = `${r.title} · Mini ERP`;
  mount(view, loading());
  window.scrollTo(0, 0);
  const params = r.re.exec(path).groups || {};
  try {
    await r.fn(view, {
      params, query, path,
      isActive: () => token === routeToken,
      setTitle: (t) => { if (token === routeToken) { $('#pageTitle').textContent = t; document.title = `${t} · Mini ERP`; } },
    });
  } catch (err) {
    if (token !== routeToken) return;
    showError(err);
    mount(view, html`<div class="card"><div class="empty-state">${err.status === 404 ? 'Nie znaleziono rekordu.' : 'Nie udało się wczytać strony.'}
      <p><a href="#/dashboard">Wróć do pulpitu</a></p></div></div>`);
  }
}

async function afterLogin() {
  const hash = location.hash.replace(/^#/, '');
  if (!hash || hash === '/login' || hash === '/change-password') location.hash = '#/dashboard';
  root.innerHTML = '';
  route();
}

onUnauthorized(() => {
  if (!state.user) return;
  state.user = null;
  state.csrf = null;
  toast('Sesja wygasła. Zaloguj się ponownie.', 'info');
  route();
});

window.addEventListener('hashchange', route);

/** Odświeża dane firmy w menu (po zapisie ustawień). */
export function refreshShell() {
  root.innerHTML = '';
  route();
}

(async function boot() {
  try {
    const me = await api('/api/auth/me');
    if (me.user) Object.assign(state, { user: me.user, csrf: me.csrf, settings: me.settings });
  } catch { /* niezalogowany */ }
  root.innerHTML = '';
  route();
})();
