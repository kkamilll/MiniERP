/* ================================================================
   Rdzeń: bezpieczne szablony HTML, API, formatowanie, UI
   ================================================================ */

export const state = { user: null, csrf: null, settings: {} };

/* ------------------- Bezpieczne szablony (anty-XSS) ------------------- */
// Każda interpolacja w html`` jest automatycznie escapowana.
// Surowy HTML można wstawić wyłącznie przez raw() – używane tylko dla stałych (ikony).

class SafeHtml {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export const esc = (v) => String(v).replace(/[&<>"'`]/g, (c) => ESC[c]);
export const raw = (s) => new SafeHtml(String(s));

function fmtVal(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof SafeHtml) return v.s;
  if (Array.isArray(v)) return v.map(fmtVal).join('');
  return esc(v);
}

export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += fmtVal(vals[i]) + strings[i + 1];
  return new SafeHtml(out);
}

export function mount(el, content) {
  el.innerHTML = content instanceof SafeHtml ? content.s : esc(content ?? '');
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* ------------------------------- Ikony ------------------------------- */
const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01"/>',
  box: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96 12 12.01l8.73-5.05M12 22.08V12"/>',
  cart: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  wallet: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M16 15h2"/>',
  check: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  chart: '<path d="M18 20V10M12 20V4M6 20v-6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  menu: '<path d="M3 12h18M3 6h18M3 18h18"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 0 1 3 3L12 15l-4 1 1-4z"/>',
  trash: '<path d="M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  print: '<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  key: '<path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  sun: '<circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>',
  left: '<path d="M15 18l-6-6 6-6"/>',
  right: '<path d="M9 18l6-6-6-6"/>',
  money: '<path d="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01"/>',
  layers: '<path d="M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/>',
  log: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 6-10 7L2 6"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  refresh: '<path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  truck: '<path d="M1 3h15v13H1zM16 8h4l3 3v5h-7z"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  repeat: '<path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  cash: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>',
  quote: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 15l2 2 4-4"/>',
  clip: '<path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  bank: '<path d="M3 21h18M3 10h18M5 6l7-3 7 3M4 10v11M20 10v11M8 14v3M12 14v3M16 14v3"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2M9 14l2 2 4-4"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>',
};
export function icon(name) {
  return raw(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`);
}

/* -------------------------------- API -------------------------------- */
export class ApiError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data || {};
  }
}

let unauthorizedHandler = null;
export const onUnauthorized = (fn) => (unauthorizedHandler = fn);

export async function api(path, { method = 'GET', body, query } = {}) {
  let url = path;
  if (query) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') p.set(k, v);
    const s = p.toString();
    if (s) url += (url.includes('?') ? '&' : '?') + s;
  }
  const headers = { Accept: 'application/json' };
  const opts = { method, headers, credentials: 'same-origin', cache: 'no-store' };
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    if (state.csrf) headers['X-CSRF-Token'] = state.csrf;
    opts.body = JSON.stringify(body ?? {});
  }
  let res;
  try {
    res = await fetch(url, opts);
  } catch {
    throw new ApiError(0, 'Brak połączenia z serwerem');
  }
  let data = null;
  try { data = await res.json(); } catch { /* brak treści */ }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) unauthorizedHandler?.();
    if (res.status === 403 && data?.code === 'PASSWORD_CHANGE_REQUIRED') {
      if (state.user) state.user.must_change_password = true;
      location.hash = '#/change-password';
    }
    throw new ApiError(res.status, data?.error || `Błąd serwera (${res.status})`, data);
  }
  return data;
}

/* ---------------------------- Formatowanie ---------------------------- */
const moneyFmt = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyF = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 3 });
export const money = (cents) => `${moneyFmt.format((Number(cents) || 0) / 100)} zł`;
export const moneyPlain = (cents) => moneyFmt.format((Number(cents) || 0) / 100);
export const moneyInput = (cents) => (cents === null || cents === undefined ? '' : (cents / 100).toFixed(2).replace('.', ','));
export const qtyFmt = (n) => qtyF.format(Number(n) || 0);
export const fmtDate = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('.') : '—');
export const fmtDateTime = (s) => (s ? `${fmtDate(s)} ${String(s).slice(11, 16)}` : '—');
export const vatLabel = (r) => (Number(r) < 0 ? 'zw' : `${r}%`);
export const compactMoney = (cents) => {
  const v = (cents || 0) / 100;
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toLocaleString('pl-PL', { maximumFractionDigits: 1 })} mln`;
  if (Math.abs(v) >= 1e3) return `${(v / 1e3).toLocaleString('pl-PL', { maximumFractionDigits: 1 })} tys.`;
  return v.toLocaleString('pl-PL', { maximumFractionDigits: 0 });
};

/** Polska odmiana: plural(5, 'faktura', 'faktury', 'faktur') */
export function plural(n, one, few, many) {
  const d = n % 10;
  const t = n % 100;
  if (n === 1) return one;
  return d >= 2 && d <= 4 && !(t >= 12 && t <= 14) ? few : many;
}

const pad = (n) => String(n).padStart(2, '0');
export const dateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayStr = () => dateStr(new Date());
export const addDays = (s, days) => {
  const d = new Date(`${s}T12:00:00`);
  d.setDate(d.getDate() + days);
  return dateStr(d);
};

/** Parsuje kwotę/ilość wpisaną przez użytkownika (akceptuje przecinek). */
export function parseNum(v) {
  if (typeof v === 'number') return v;
  const n = Number(String(v ?? '').replace(/[\s ]/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

export function calcLine(qty, priceNetCents, vatRate) {
  const net = Math.round(qty * priceNetCents);
  const vat = vatRate > 0 ? Math.round((net * vatRate) / 100) : 0;
  return { net, vat, gross: net + vat };
}

/** Kwota słownie (polski zapis na fakturze). */
export function amountInWords(cents) {
  const units = ['', 'jeden', 'dwa', 'trzy', 'cztery', 'pięć', 'sześć', 'siedem', 'osiem', 'dziewięć'];
  const teens = ['dziesięć', 'jedenaście', 'dwanaście', 'trzynaście', 'czternaście', 'piętnaście', 'szesnaście', 'siedemnaście', 'osiemnaście', 'dziewiętnaście'];
  const tens = ['', '', 'dwadzieścia', 'trzydzieści', 'czterdzieści', 'pięćdziesiąt', 'sześćdziesiąt', 'siedemdziesiąt', 'osiemdziesiąt', 'dziewięćdziesiąt'];
  const hundreds = ['', 'sto', 'dwieście', 'trzysta', 'czterysta', 'pięćset', 'sześćset', 'siedemset', 'osiemset', 'dziewięćset'];
  const groups = [['', '', ''], ['tysiąc', 'tysiące', 'tysięcy'], ['milion', 'miliony', 'milionów'], ['miliard', 'miliardy', 'miliardów']];
  const form = (n) => {
    if (n === 1) return 0;
    const d = n % 10;
    const t = n % 100;
    return d >= 2 && d <= 4 && !(t >= 12 && t <= 14) ? 1 : 2;
  };
  const triple = (n) => {
    const h = Math.floor(n / 100);
    const t = Math.floor((n % 100) / 10);
    const u = n % 10;
    const w = [hundreds[h]];
    if (t === 1) w.push(teens[u]);
    else w.push(tens[t], units[u]);
    return w.filter(Boolean).join(' ');
  };
  const abs = Math.abs(Math.round(cents));
  let zl = Math.floor(abs / 100);
  const gr = abs % 100;
  const zlFull = zl;
  const parts = [];
  let g = 0;
  while (zl > 0 && g < groups.length) {
    const n = zl % 1000;
    if (n > 0) {
      if (g === 0) parts.unshift(triple(n));
      else if (n === 1) parts.unshift(groups[g][0]);
      else parts.unshift(`${triple(n)} ${groups[g][form(n)]}`);
    }
    zl = Math.floor(zl / 1000);
    g++;
  }
  const zlWord = ['złoty', 'złote', 'złotych'][zlFull === 0 ? 2 : form(zlFull)];
  return `${parts.join(' ') || 'zero'} ${zlWord} ${pad(gr)}/100`;
}

/* ------------------------------ Słowniki ------------------------------ */
export const LABELS = {
  orderStatus: { new: 'Nowe', in_progress: 'W realizacji', completed: 'Zrealizowane', cancelled: 'Anulowane' },
  invoiceStatus: { unpaid: 'Nieopłacona', paid: 'Opłacona', cancelled: 'Anulowana' },
  taskStatus: { todo: 'Do zrobienia', in_progress: 'W trakcie', done: 'Zrobione' },
  priority: { low: 'Niski', normal: 'Normalny', high: 'Wysoki' },
  role: { admin: 'Administrator', manager: 'Kierownik', employee: 'Pracownik' },
  payment: { transfer: 'Przelew', cash: 'Gotówka', card: 'Karta' },
  kind: { client: 'Klient', supplier: 'Dostawca', both: 'Klient i dostawca' },
  movement: { in: 'Przyjęcie', out: 'Wydanie', adjust: 'Korekta' },
  invoiceKind: { normal: 'Faktura VAT', correction: 'Faktura korygująca' },
  quoteStatus: { draft: 'Robocza', sent: 'Wysłana', accepted: 'Przyjęta', rejected: 'Odrzucona' },
  interval: { 1: 'Co miesiąc', 2: 'Co 2 miesiące', 3: 'Co kwartał', 6: 'Co pół roku', 12: 'Co rok' },
  cashKind: { in: 'KP – przyjęcie', out: 'KW – wypłata' },
};
export const PERIOD_OPTIONS = [['', 'Cały okres'], ['month', 'Ten miesiąc'], ['prev', 'Poprzedni miesiąc'], ['quarter', 'Ten kwartał'], ['year', 'Ten rok'], ['lastyear', 'Poprzedni rok']];
export const VAT_OPTIONS = [[23, '23%'], [8, '8%'], [5, '5%'], [0, '0%'], [-1, 'zw']];

export const badge = (text, variant = '') => html`<span class="badge ${variant ? `badge-${variant}` : ''}">${text}</span>`;

export function orderBadge(s) {
  return badge(LABELS.orderStatus[s] || s, { new: 'info', in_progress: 'warning', completed: 'success', cancelled: '' }[s]);
}
export function invoiceBadge(inv) {
  if (inv.status === 'paid' && inv.kind === 'correction' && inv.total_gross < 0) return badge('Rozliczona', 'success');
  if (inv.status === 'unpaid' && inv.overdue) return badge('Po terminie', 'danger');
  if (inv.status === 'unpaid' && inv.total_gross < 0) return badge('Do zwrotu', 'info');
  if (inv.status === 'unpaid' && inv.paid_amount) return badge('Częściowo opłacona', 'warning');
  return badge(LABELS.invoiceStatus[inv.status] || inv.status, { unpaid: 'warning', paid: 'success', cancelled: '' }[inv.status]);
}
export function quoteBadge(qt) {
  if (qt.expired) return badge('Wygasła', 'danger');
  return badge(LABELS.quoteStatus[qt.status] || qt.status, { draft: '', sent: 'info', accepted: 'success', rejected: 'warning' }[qt.status]);
}
export function priorityBadge(p) {
  return badge(LABELS.priority[p] || p, { high: 'danger', normal: 'info', low: '' }[p]);
}

/* ------------------------------ Uprawnienia ------------------------------ */
const LEVEL = { employee: 1, manager: 2, admin: 3 };
export const can = (min) => (LEVEL[state.user?.role] || 0) >= (LEVEL[min] || 99);

/* ------------------------------- Toasty ------------------------------- */
export function toast(message, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.textContent = message;
  $('#toasts').append(el);
  setTimeout(() => {
    el.classList.add('hide');
    setTimeout(() => el.remove(), 300);
  }, type === 'error' ? 6000 : 3500);
}

export function showError(err) {
  if (err?.status === 401) return;
  toast(err?.message || 'Wystąpił nieoczekiwany błąd', 'error');
}

/* ------------------------------- Formularze ------------------------------- */
/**
 * def: { name, label, type, options:[[v,l]], required, placeholder, max, full, hint, list, step, min, autocomplete, readonly }
 */
export function field(def, value) {
  const id = `f_${def.name}_${Math.random().toString(36).slice(2, 7)}`;
  const req = def.required ? html`<span class="req" aria-hidden="true">*</span>` : '';
  const common = { id, name: def.name };
  const attrs = (extra = {}) => {
    const a = { ...common, ...extra };
    if (def.required) a.required = true;
    if (def.placeholder) a.placeholder = def.placeholder;
    if (def.max) a.maxlength = def.max;
    if (def.autocomplete) a.autocomplete = def.autocomplete;
    if (def.readonly) a.readonly = true;
    if (def.list) a.list = def.list;
    return raw(Object.entries(a).map(([k, v]) => (v === true ? k : `${k}="${esc(v)}"`)).join(' '));
  };
  let control;
  const v = value ?? def.default ?? '';
  switch (def.type) {
    case 'textarea':
      control = html`<textarea ${attrs({ rows: def.rows || 3 })}>${v}</textarea>`;
      break;
    case 'select':
      control = html`<select ${attrs()}>${def.options.map(([ov, ol]) =>
        html`<option value="${ov}" ${String(ov) === String(v) ? raw('selected') : ''}>${ol}</option>`)}</select>`;
      break;
    case 'checkbox':
      return html`<div class="field ${def.full ? 'full' : ''}"><label class="check" for="${id}">
        <input type="checkbox" ${attrs()} ${v === true || v === 1 || v === '1' ? raw('checked') : ''}> ${def.label}</label>
        ${def.hint ? html`<div class="hint">${def.hint}</div>` : ''}</div>`;
    case 'money':
      control = html`<input type="text" inputmode="decimal" ${attrs({ value: typeof v === 'number' ? moneyInput(v) : v })}>`;
      break;
    case 'qty':
      control = html`<input type="text" inputmode="decimal" ${attrs({ value: typeof v === 'number' ? String(v).replace('.', ',') : v })}>`;
      break;
    default:
      control = html`<input type="${def.type || 'text'}" ${attrs({ value: v })}>`;
  }
  return html`<div class="field ${def.full ? 'full' : ''}">
    <label for="${id}">${def.label}${req}</label>${control}
    ${def.hint ? html`<div class="hint">${def.hint}</div>` : ''}</div>`;
}

export function fields(defs, values = {}) {
  return html`${defs.map((d) => field(d, values[d.name]))}`;
}

export function formGrid(defs, values = {}, cls = '') {
  return html`<div class="form-grid ${cls}">${fields(defs, values)}</div>`;
}

export function readForm(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else out[el.name] = el.value;
  }
  return out;
}

export function clearFormErrors(form) {
  $$('[aria-invalid="true"]', form).forEach((el) => el.removeAttribute('aria-invalid'));
  $$('.form-error', form).forEach((el) => el.remove());
}

export function showFormError(form, err) {
  clearFormErrors(form);
  const box = document.createElement('div');
  box.className = 'form-error';
  box.setAttribute('role', 'alert');
  box.textContent = err?.message || 'Wystąpił błąd';
  const target = $('.modal-body', form) || form;
  target.prepend(box);
  const fieldName = err?.data?.field;
  if (fieldName) {
    const input = form.elements.namedItem(fieldName);
    if (input && input.setAttribute) {
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    }
  } else {
    box.scrollIntoView({ block: 'nearest' });
  }
}

/* -------------------------------- Modale -------------------------------- */
export function modal({ title, body, submitLabel = 'Zapisz', submitClass = 'btn-primary', cancelLabel = 'Anuluj', onSubmit, onOpen, size = '' }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = `modal ${size ? `modal-${size}` : ''}`;
    mount(dlg, html`<form class="modal-form" novalidate>
      <header class="modal-head"><h2>${title}</h2>
        <button type="button" class="icon-btn" data-close aria-label="Zamknij">${icon('x')}</button></header>
      <div class="modal-body">${body}</div>
      <footer class="modal-foot">
        <button type="button" class="btn" data-close>${onSubmit ? cancelLabel : 'Zamknij'}</button>
        ${onSubmit ? html`<button type="submit" class="btn ${submitClass}">${submitLabel}</button>` : ''}
      </footer></form>`);
    document.body.append(dlg);
    const form = $('form', dlg);
    let done = false;
    const close = (value) => {
      if (done) return;
      done = true;
      dlg.close();
      dlg.remove();
      resolve(value);
    };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    $$('[data-close]', dlg).forEach((b) => b.addEventListener('click', () => close(null)));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!onSubmit) return close(null);
      const btn = $('button[type="submit"]', form);
      btn.disabled = true;
      clearFormErrors(form);
      try {
        const result = await onSubmit(form, readForm(form));
        if (result !== false) close(result ?? true);
      } catch (err) {
        if (err?.status !== 401) showFormError(form, err);
      } finally {
        btn.disabled = false;
      }
    });
    dlg.showModal();
    onOpen?.(form, close);
    const first = $('input:not([type=hidden]):not([readonly]), select, textarea', form);
    if (first) first.focus();
  });
}

export function confirmDialog(message, { title = 'Potwierdzenie', confirmLabel = 'Potwierdź', danger = false } = {}) {
  return modal({
    title,
    size: 'sm',
    body: html`<p>${message}</p>`,
    submitLabel: confirmLabel,
    submitClass: danger ? 'btn-danger' : 'btn-primary',
    onSubmit: () => true,
  }).then((r) => r === true);
}

export function showSecret(title, message, secret) {
  return modal({
    title,
    size: 'sm',
    body: html`<p>${message}</p><div class="secret">${secret}</div>
      <p class="muted small">Hasło jest wyświetlane tylko raz. Przekaż je bezpiecznym kanałem – użytkownik zmieni je przy pierwszym logowaniu.</p>`,
  });
}

/* -------------------------------- Tabele -------------------------------- */
/** cols: [{ key, label, render(row), cls, sort }] */
export function table(cols, rows, { empty = 'Brak danych', clickable = false, sort = null, dir = 'desc', cards = true, foot = null } = {}) {
  const arrow = (c) => (c.sort && sort === c.sort ? html` <span class="arrow">${dir === 'asc' ? '▲' : '▼'}</span>` : '');
  return html`<div class="table-wrap"><table class="table ${cards ? 'cards' : ''}">
    <thead><tr>${cols.map((c) => html`<th class="${c.cls || ''}" ${c.sort ? raw(`data-sort="${esc(c.sort)}"`) : ''} scope="col">${c.label}${arrow(c)}</th>`)}</tr></thead>
    <tbody>${rows.length
      ? rows.map((r) => html`<tr data-id="${r.id ?? ''}" class="${clickable ? 'clickable' : ''}">${cols.map((c) =>
        html`<td class="${c.cls || ''}" data-label="${c.label}">${c.render ? c.render(r) : (r[c.key] ?? '—')}</td>`)}</tr>`)
      : html`<tr class="empty"><td colspan="${cols.length}">${empty}</td></tr>`}</tbody>
    ${foot || ''}
  </table></div>`;
}

export function pagination(total, page, pageSize) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(total, page * pageSize);
  return html`<div class="pagination">
    <span>${from}–${to} z ${total}</span>
    <div class="pages">
      <button class="btn btn-sm" data-page="${page - 1}" ${page <= 1 ? raw('disabled') : ''} aria-label="Poprzednia strona">${icon('left')}</button>
      <span>Strona ${page} / ${pages}</span>
      <button class="btn btn-sm" data-page="${page + 1}" ${page >= pages ? raw('disabled') : ''} aria-label="Następna strona">${icon('right')}</button>
    </div></div>`;
}

/* -------------------------------- CSV -------------------------------- */
export function downloadCsv(filename, rows) {
  if (!rows.length) return toast('Brak danych do eksportu', 'info');
  const headers = Object.keys(rows[0]);
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    // Ochrona przed CSV/formula injection w Excelu
    // (liczby ujemne, np. kwoty korekt, zostają liczbami)
    if (/^[=+\-@\t\r]/.test(s) && !/^-\d[\d\s]*([.,]\d+)?$/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const csv = [headers.map(cell).join(';'), ...rows.map((r) => headers.map((h) => cell(r[h])).join(';'))].join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export const csvMoney = (cents) => ((Number(cents) || 0) / 100).toFixed(2).replace('.', ',');

/* ------------------------------- Pomocnicze ------------------------------- */
export function debounce(fn, ms = 300) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export const loading = () => html`<div class="loading"><div class="spinner" role="status" aria-label="Ładowanie"></div></div>`;

export const initials = (name) => String(name || '?').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

/** Wspólne źródła danych do formularzy (z prostym cache). */
const lookupCache = new Map();
export async function lookup(kind, { fresh = false } = {}) {
  if (!fresh && lookupCache.has(kind)) return lookupCache.get(kind);
  let data;
  if (kind === 'contractors') data = (await api('/api/contractors', { query: { pageSize: 5000, sort: 'name', dir: 'asc' } })).items;
  else if (kind === 'products') data = (await api('/api/products', { query: { pageSize: 5000, active: 1, sort: 'name', dir: 'asc' } })).items;
  else if (kind === 'users') data = await api('/api/users/lookup');
  lookupCache.set(kind, data);
  setTimeout(() => lookupCache.delete(kind), 60_000);
  return data;
}
export const invalidateLookup = (kind) => lookupCache.delete(kind);

/* -------------------------------- Import CSV -------------------------------- */
/** Parsuje CSV (separator ; lub , – wykrywany automatycznie, obsługa cudzysłowów). Zwraca tablicę obiektów wg nagłówka. */
export function parseCsv(text) {
  text = String(text).replace(/^\uFEFF/, '');
  const nl = text.indexOf('\n');
  const firstLine = nl < 0 ? text : text.slice(0, nl);
  const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  // Zabezpieczenie przed formułami dodane przy eksporcie (') jest usuwane
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim().replace(/^'(?=[=+\-@])/, '')])));
}

/** Żądanie z plikiem (wysyłka lub pobranie) – z tokenem CSRF. Zwraca Response. */
export async function apiRaw(path, { method = 'GET', body, headers = {}, json } = {}) {
  const h = { ...headers };
  if (method !== 'GET' && state.csrf) h['X-CSRF-Token'] = state.csrf;
  let b = body;
  if (json !== undefined) { h['Content-Type'] = 'application/json'; b = JSON.stringify(json); }
  let res;
  try {
    res = await fetch(path, { method, headers: h, body: b, credentials: 'same-origin', cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'Brak połączenia z serwerem');
  }
  if (!res.ok) {
    let data = null;
    try { data = await res.json(); } catch { /* brak treści */ }
    if (res.status === 401) unauthorizedHandler?.();
    throw new ApiError(res.status, data?.error || `Błąd serwera (${res.status})`, data);
  }
  return res;
}

/** Zapisuje odpowiedź/Blob jako plik na dysku użytkownika. */
export async function saveResponse(res, fallbackName) {
  const cd = res.headers.get('content-disposition') || '';
  const m = /filename\*=UTF-8''([^;]+)/i.exec(cd) || /filename="([^"]+)"/i.exec(cd);
  let name = fallbackName;
  if (m) { try { name = decodeURIComponent(m[1]); } catch { name = m[1]; } }
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Wybór pliku z dysku (bez odczytu treści). */
export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => resolve(input.files?.[0] || null));
    input.click();
  });
}

/** Wybór pliku przez użytkownika i odczyt jako tekst (UTF-8, z rezerwą na Windows-1250). */
export function pickTextFile(accept = '.csv,text/csv') {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      if (f.size > 5 * 1024 * 1024) { toast('Plik jest zbyt duży (maks. 5 MB)', 'error'); return resolve(null); }
      const buf = await f.arrayBuffer();
      let text = new TextDecoder('utf-8').decode(buf);
      if (text.includes('\uFFFD')) text = new TextDecoder('windows-1250').decode(buf);
      resolve(text);
    });
    input.click();
  });
}

/** Wartość z wiersza CSV po jednej z możliwych nazw kolumn. */
export const csvGet = (row, ...names) => {
  for (const n of names) {
    const v = row[n.toLowerCase()];
    if (v !== undefined && v !== '') return v;
  }
  return '';
};
export const csvBool = (v, def) => (v === '' ? def : /^(tak|t|1|true|yes|y|x)$/i.test(String(v).trim()));
export const csvVat = (v) => (v === '' ? 23 : /^zw/i.test(v) ? -1 : Number(String(v).replace('%', '').trim()));

/** Wspólny dialog importu CSV: wybór pliku, podgląd, wysłanie do API, raport wyników. */
export async function importCsvDialog({ title, endpoint, mapRow, columnsHint }) {
  const text = await pickTextFile();
  if (text === null) return false;
  const rows = parseCsv(text).map(mapRow);
  if (!rows.length) { toast('Plik nie zawiera danych (wymagany wiersz nagłówka i co najmniej jeden wiersz)', 'error'); return false; }
  const res = await modal({
    title,
    body: html`<p>Znaleziono <strong>${rows.length}</strong> ${plural(rows.length, 'wiersz', 'wiersze', 'wierszy')} do importu.</p>
      <p class="muted small">Rozpoznawane kolumny: ${columnsHint}</p>
      <div class="form-grid">${field({ name: 'update', label: 'Aktualizuj istniejące rekordy (zamiast je pomijać)', type: 'checkbox', full: true }, 0)}</div>`,
    submitLabel: 'Importuj',
    onSubmit: (form, d) => api(endpoint, { method: 'POST', body: { rows, update: d.update } }),
  });
  if (!res) return false;
  await modal({
    title: 'Wynik importu',
    body: html`<dl class="props"><dt>Dodano</dt><dd>${res.created}</dd><dt>Zaktualizowano</dt><dd>${res.updated}</dd><dt>Pominięto (istnieją)</dt><dd>${res.skipped}</dd><dt>Błędy</dt><dd>${res.errors.length}</dd></dl>
      ${res.errors.length ? html`<ul class="small mt">${res.errors.map((e) => html`<li>Wiersz ${e.row}: ${e.error}</li>`)}</ul>` : ''}`,
  });
  return true;
}
