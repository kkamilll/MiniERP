import {
  $, api, badge, dateStr, clearFormErrors, confirmDialog, fields, fmtDate, html, icon, invoiceBadge, LABELS, lookup, money, mount,
  readForm, showError, showFormError, state, table, todayStr, toast,
} from '../core.js';
import { listPage } from '../list.js';
import { itemsEditor } from '../items.js';
import { bindContractorPicker, contractorPicker } from './orders.js';

const INTERVALS = Object.entries(LABELS.interval);

export function renderRecurringList(el) {
  listPage(el, {
    key: 'recurring',
    title: 'Faktury cykliczne',
    subtitle: 'Abonamenty, najem, obsługa – faktury wystawiają się same w zaplanowanym dniu',
    endpoint: '/api/recurring',
    searchPlaceholder: 'Szukaj po nazwie lub nabywcy…',
    actions: html`<button class="btn" type="button" data-run-all>${icon('refresh')} Wystaw zaległe teraz</button>
      <a class="btn btn-primary" href="#/recurring/new">${icon('plus')} Nowa faktura cykliczna</a>`,
    filters: [{ name: 'active', label: 'Stan', options: [['', 'Wszystkie'], ['1', 'Aktywne'], ['0', 'Wyłączone']] }],
    columns: [
      { label: 'Nazwa', sort: 'name', render: (r) => html`<a href="#/recurring/${r.id}" class="strong">${r.name}</a>` },
      { label: 'Nabywca', sort: 'contractor_name', render: (r) => r.contractor_name },
      { label: 'Częstotliwość', render: (r) => LABELS.interval[r.interval_months] },
      { label: 'Następna faktura', sort: 'next_date', render: (r) => (r.active ? fmtDate(r.next_date) : '—') },
      { label: 'Ostatnia', render: (r) => (r.last_invoice_id ? html`<a href="#/invoices/${r.last_invoice_id}">${r.last_invoice_number}</a>` : '—') },
      { label: 'Wystawiono', cls: 'num', render: (r) => r.generated_count },
      { label: 'Stan', render: (r) => (r.active ? badge('Aktywna', 'success') : badge('Wyłączona')) },
      { label: 'Brutto', cls: 'num', render: (r) => html`<span class="strong">${money(r.total_gross)}</span>` },
    ],
    onRowClick: (r) => (location.hash = `#/recurring/${r.id}`),
  });
  $('[data-run-all]', el).addEventListener('click', async () => {
    try {
      const r = await api('/api/recurring/run', { method: 'POST' });
      toast(r.created ? `Wystawiono faktur: ${r.created}` : 'Brak zaległych faktur do wystawienia', r.created ? 'success' : 'info');
      if (r.created) renderRecurringList(el);
    } catch (err) { showError(err); }
  });
}

export async function renderRecurringForm(el, ctx) {
  const id = ctx.params.id;
  const fromId = ctx.query.get('from');
  const [contractors, products, tpl, src] = await Promise.all([
    lookup('contractors'), lookup('products'),
    id ? api(`/api/recurring/${id}`) : null,
    fromId && /^\d+$/.test(fromId) ? api(`/api/invoices/${fromId}`) : null,
  ]);
  if (!ctx.isActive()) return;
  if (tpl) ctx.setTitle(`Edycja: ${tpl.name}`);
  const nextMonth = (() => { const d = new Date(); d.setMonth(d.getMonth() + 1, 1); return dateStr(d); })();
  const v = tpl || {
    name: src ? `Cykliczna – ${src.contractor_name}` : '',
    contractor_id: src?.contractor_id || ctx.query.get('contractor'),
    interval_months: 1, next_date: src ? nextMonth : todayStr(),
    payment_days: parseInt(state.settings.payment_days, 10) || 14,
    payment_method: src?.payment_method || 'transfer', split_payment: src?.split_payment || 0, notes: src?.notes || '', active: 1,
  };
  const items = tpl?.items || src?.items?.map(({ product_id, name, unit, qty, price_net, vat_rate }) => ({ product_id, name, unit, qty, price_net, vat_rate })) || [];
  const pickerOpts = { label: 'Nabywca', filter: (c) => c.kind !== 'supplier' };

  mount(el, html`
    <form id="recForm" novalidate>
      <div class="page-head">
        <div><h1>${tpl ? `Edycja: ${tpl.name}` : 'Nowa faktura cykliczna'}</h1>
          <div class="sub">Faktura wystawi się automatycznie w dniu „następnej faktury”, potem co wybrany okres.</div></div>
        <div class="actions"><a class="btn" href="${tpl ? `#/recurring/${tpl.id}` : '#/recurring'}">Anuluj</a>
          <button class="btn btn-primary" type="submit">Zapisz</button></div>
      </div>
      <div class="stack">
        <div class="card"><div class="card-body"><div class="form-grid cols-3">
          ${fields([{ name: 'name', label: 'Nazwa (dla Ciebie)', required: true, max: 120, placeholder: 'np. Abonament serwisowy – Hotel' }], v)}
          ${contractorPicker(contractors, v.contractor_id, pickerOpts)}
          ${fields([
            { name: 'interval_months', label: 'Częstotliwość', type: 'select', options: INTERVALS },
            { name: 'next_date', label: 'Data następnej faktury', type: 'date', required: true },
            { name: 'end_date', label: 'Wystawiaj do (opcjonalnie)', type: 'date' },
            { name: 'payment_days', label: 'Termin płatności (dni)', type: 'number' },
            { name: 'payment_method', label: 'Forma płatności', type: 'select', options: Object.entries(LABELS.payment) },
            { name: 'split_payment', label: 'Mechanizm podzielonej płatności', type: 'checkbox' },
            { name: 'active', label: 'Aktywna (wystawiaj automatycznie)', type: 'checkbox' },
            { name: 'notes', label: 'Uwagi na fakturze', type: 'textarea', full: true, max: 2000 },
          ], v)}
          <div class="field full hint">W nazwach pozycji i uwagach możesz użyć znaczników: <code>{miesiac}</code> → 01/2027,
            <code>{nazwa_miesiaca}</code> → styczeń, <code>{rok}</code> → 2027. Np. „Abonament za {miesiac}”.</div>
        </div></div></div>
        <div class="card"><div class="card-head"><h2>Pozycje</h2></div><div class="card-body" id="items"></div></div>
      </div>
    </form>`);

  const form = $('#recForm', el);
  bindContractorPicker(form, pickerOpts);
  const editor = itemsEditor($('#items', el), items, products);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    clearFormErrors(form);
    try {
      const d = readForm(form);
      const body = { ...d, payment_days: d.payment_days === '' ? 14 : d.payment_days, items: editor.getItems() };
      const res = tpl
        ? await api(`/api/recurring/${tpl.id}`, { method: 'PUT', body })
        : await api('/api/recurring', { method: 'POST', body });
      toast('Zapisano fakturę cykliczną');
      location.hash = `#/recurring/${res.id}`;
    } catch (err) {
      showFormError(form, err);
    } finally {
      btn.disabled = false;
    }
  });
}

export async function renderRecurring(el, ctx) {
  const r = await api(`/api/recurring/${ctx.params.id}`);
  if (!ctx.isActive()) return;
  ctx.setTitle(r.name);
  const due = r.active && r.next_date <= todayStr();

  mount(el, html`
    <div class="page-head">
      <div><h1>${r.name} ${r.active ? badge('Aktywna', 'success') : badge('Wyłączona')}</h1>
        <div class="sub"><a href="#/contractors/${r.contractor_id}">${r.contractor_name}</a> · ${LABELS.interval[r.interval_months]}</div></div>
      <div class="actions">
        <a class="btn" href="#/recurring">← Lista</a>
        <a class="btn" href="#/recurring/${r.id}/edit">${icon('edit')} Edytuj</a>
        ${due ? html`<button class="btn btn-primary" type="button" data-run>${icon('file')} Wystaw teraz</button>` : ''}
      </div>
    </div>
    <div class="grid grid-2">
      <div class="card"><div class="card-head"><h2>Harmonogram</h2></div><div class="card-body">
        <dl class="props">
          <dt>Następna faktura</dt><dd>${r.active ? html`<strong>${fmtDate(r.next_date)}</strong>` : '— (wyłączona)'}</dd>
          <dt>Kolejne terminy</dt><dd>${r.active ? upcoming(r).map(fmtDate).join(', ') : '—'}</dd>
          <dt>Koniec</dt><dd>${r.end_date ? fmtDate(r.end_date) : 'bezterminowo'}</dd>
          <dt>Termin płatności</dt><dd>${r.payment_days} dni · ${LABELS.payment[r.payment_method]}${r.split_payment ? ' · MPP' : ''}</dd>
          <dt>Wystawiono</dt><dd>${r.generated_count}</dd>
          <dt>Uwagi</dt><dd>${r.notes || '—'}</dd>
        </dl>
        <p class="muted small">Serwer sprawdza co godzinę, czy nadszedł termin, i wystawia fakturę automatycznie (także zaległe, np. po przerwie w działaniu).</p>
      </div></div>
      <div class="card"><div class="card-head"><h2>Pozycje</h2></div>
        ${table([
          { label: 'Nazwa', render: (it) => it.name },
          { label: 'Ilość', cls: 'num', render: (it) => `${String(it.qty).replace('.', ',')} ${it.unit}` },
          { label: 'Cena netto', cls: 'num', render: (it) => money(it.price_net) },
        ], r.items)}
        <div class="card-body"><div class="totals">
          <div class="k">Netto</div><div class="v">${money(r.total_net)}</div>
          <div class="k big">Brutto</div><div class="v big">${money(r.total_gross)}</div>
        </div></div>
      </div>
    </div>
    <div class="card mt"><div class="card-head"><h2>Wystawione faktury</h2></div>
      ${table([
        { label: 'Numer', render: (i) => html`<a href="#/invoices/${i.id}" class="strong">${i.number}</a>` },
        { label: 'Data', render: (i) => fmtDate(i.issue_date) },
        { label: 'Status', render: (i) => invoiceBadge({ ...i, kind: 'normal' }) },
        { label: 'Brutto', cls: 'num', render: (i) => money(i.total_gross) },
      ], r.invoices, { empty: 'Jeszcze nie wystawiono żadnej faktury' })}
    </div>
    <div class="mt"><button class="btn btn-ghost" type="button" data-delete>${icon('trash')} Usuń szablon</button>
      <span class="muted small">Wystawione faktury pozostaną bez zmian.</span></div>`);

  $('[data-run]', el)?.addEventListener('click', async () => {
    try {
      const res = await api(`/api/recurring/${r.id}/run`, { method: 'POST' });
      toast(`Wystawiono faktur: ${res.created}`);
      renderRecurring(el, ctx);
    } catch (err) { showError(err); }
  });
  $('[data-delete]', el).addEventListener('click', async () => {
    if (!(await confirmDialog(`Usunąć szablon „${r.name}”? Kolejne faktury nie będą wystawiane.`, { danger: true, confirmLabel: 'Usuń' }))) return;
    try {
      await api(`/api/recurring/${r.id}`, { method: 'DELETE' });
      toast('Usunięto szablon');
      location.hash = '#/recurring';
    } catch (err) { showError(err); }
  });
}

/** Trzy kolejne terminy po najbliższym (podgląd harmonogramu). */
function upcoming(r) {
  const out = [];
  let [y, m] = r.next_date.split('-').map(Number);
  for (let i = 0; i < 3; i++) {
    m += r.interval_months;
    while (m > 12) { m -= 12; y++; }
    const last = new Date(y, m, 0).getDate();
    const d = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(r.anchor_day, last)).padStart(2, '0')}`;
    if (r.end_date && d > r.end_date) break;
    out.push(d);
  }
  return out.length ? out : ['—'];
}
