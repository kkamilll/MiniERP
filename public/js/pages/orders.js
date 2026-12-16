import {
  $, api, can, clearFormErrors, confirmDialog, csvMoney, fields, fmtDate, fmtDateTime, html, icon, LABELS, lookup, invalidateLookup,
  money, mount, orderBadge, raw, readForm, showError, showFormError, todayStr, toast,
} from '../core.js';
import { listPage } from '../list.js';
import { itemsEditor, itemsTable } from '../items.js';
import { editContractor } from './contractors.js';

export function renderOrders(el) {
  listPage(el, {
    key: 'orders',
    title: 'Zamówienia',
    subtitle: 'Zamówienia klientów i ich realizacja',
    endpoint: '/api/orders',
    searchPlaceholder: 'Szukaj po numerze, kliencie…',
    actions: html`<a class="btn btn-primary" href="#/orders/new">${icon('plus')} Nowe zamówienie</a>`,
    filters: [{ name: 'status', label: 'Status', options: [['', 'Wszystkie statusy'], ['open', 'Otwarte'], ...Object.entries(LABELS.orderStatus)] }],
    columns: [
      { label: 'Numer', sort: 'number', render: (r) => html`<a href="#/orders/${r.id}" class="strong">${r.number}</a>` },
      { label: 'Klient', sort: 'contractor_name', render: (r) => r.contractor_name },
      { label: 'Data', sort: 'order_date', render: (r) => fmtDate(r.order_date) },
      { label: 'Termin', render: (r) => fmtDate(r.delivery_date) },
      { label: 'Status', sort: 'status', render: (r) => orderBadge(r.status) },
      { label: 'Faktura', render: (r) => (r.invoice_id ? html`<a href="#/invoices/${r.invoice_id}" title="Zobacz fakturę">${icon('file')}</a>` : '—') },
      { label: 'Brutto', cls: 'num', sort: 'total_gross', render: (r) => html`<span class="strong">${money(r.total_gross)}</span>` },
    ],
    onRowClick: (r) => (location.hash = `#/orders/${r.id}`),
    csv: {
      filename: 'zamowienia.csv',
      map: (r) => ({ Numer: r.number, Klient: r.contractor_name, Data: r.order_date, Termin: r.delivery_date, Status: LABELS.orderStatus[r.status], Netto: csvMoney(r.total_net), Brutto: csvMoney(r.total_gross) }),
    },
  });
}

/* ------------------------- Wybór kontrahenta ------------------------- */

export function contractorPicker(contractors, selected, { label = 'Kontrahent', filter = () => true } = {}) {
  return html`<div class="field full"><label for="contractor_id">${label}<span class="req">*</span></label>
    <div class="row-gap picker">
      <select id="contractor_id" name="contractor_id" required>
        <option value="">— wybierz —</option>
        ${contractors.filter((c) => filter(c) || String(c.id) === String(selected)).map((c) =>
          html`<option value="${c.id}" ${String(c.id) === String(selected ?? '') ? raw('selected') : ''}>${c.name}${c.nip ? ` (NIP ${c.nip})` : ''}</option>`)}
      </select>
      <button type="button" class="btn" data-new-contractor title="Dodaj nowego kontrahenta">${icon('plus')} Nowy</button>
    </div>
    ${contractors.length ? '' : html`<div class="hint">Brak kontrahentów – dodaj pierwszego przyciskiem „Nowy”.</div>`}</div>`;
}

export function bindContractorPicker(form, opts) {
  $('[data-new-contractor]', form).addEventListener('click', async () => {
    const res = await editContractor();
    if (!res) return;
    const list = await lookup('contractors', { fresh: true });
    const holder = $('#contractor_id', form).closest('.field');
    holder.insertAdjacentHTML('afterend', contractorPicker(list, res.id, opts).toString());
    holder.remove();
    bindContractorPicker(form, opts);
  });
}

/* ------------------------------ Formularz ------------------------------ */

export async function renderOrderForm(el, ctx) {
  const id = ctx.params.id;
  const [contractors, products, order] = await Promise.all([
    lookup('contractors'), lookup('products'), id ? api(`/api/orders/${id}`) : null,
  ]);
  if (!ctx.isActive()) return;
  if (order && !['new', 'in_progress'].includes(order.status)) {
    mount(el, html`<div class="card"><div class="empty-state">Zamówienie ${order.number} ma status „${LABELS.orderStatus[order.status]}” i nie może być edytowane.
      <p><a href="#/orders/${order.id}">Wróć do zamówienia</a></p></div></div>`);
    return;
  }
  if (order) ctx.setTitle(`Edycja ${order.number}`);
  const v = order || { order_date: todayStr(), status: 'new', contractor_id: ctx.query.get('contractor') };
  const pickerOpts = { label: 'Klient', filter: (c) => c.kind !== 'supplier' };

  mount(el, html`
    <form id="orderForm" novalidate>
      <div class="page-head">
        <div><h1>${order ? `Edycja zamówienia ${order.number}` : 'Nowe zamówienie'}</h1></div>
        <div class="actions"><a class="btn" href="${order ? `#/orders/${order.id}` : '#/orders'}">Anuluj</a>
          <button class="btn btn-primary" type="submit">Zapisz zamówienie</button></div>
      </div>
      <div class="stack">
        <div class="card"><div class="card-body">
          <div class="form-grid cols-3">
            ${contractorPicker(contractors, v.contractor_id, pickerOpts)}
            ${fields([
              { name: 'order_date', label: 'Data zamówienia', type: 'date', required: true },
              { name: 'delivery_date', label: 'Termin realizacji', type: 'date' },
              { name: 'status', label: 'Status', type: 'select', options: Object.entries(LABELS.orderStatus).filter(([k]) => k !== 'cancelled') },
              { name: 'notes', label: 'Uwagi', type: 'textarea', full: true, max: 2000 },
            ], v)}
          </div>
        </div></div>
        <div class="card"><div class="card-head"><h2>Pozycje</h2></div><div class="card-body" id="items"></div></div>
      </div>
    </form>`);

  const form = $('#orderForm', el);
  bindContractorPicker(form, pickerOpts);
  const editor = itemsEditor($('#items', el), order?.items || [], products);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    clearFormErrors(form);
    try {
      const d = readForm(form);
      const body = {
        contractor_id: d.contractor_id, order_date: d.order_date, delivery_date: d.delivery_date,
        status: d.status, notes: d.notes, items: editor.getItems(),
      };
      const res = order
        ? await api(`/api/orders/${order.id}`, { method: 'PUT', body })
        : await api('/api/orders', { method: 'POST', body });
      invalidateLookup('products');
      toast(order ? 'Zapisano zamówienie' : 'Utworzono zamówienie');
      location.hash = `#/orders/${res.id}`;
    } catch (err) {
      showFormError(form, err);
    } finally {
      btn.disabled = false;
    }
  });
}

/* ------------------------------ Podgląd ------------------------------ */

export async function renderOrder(el, ctx) {
  const o = await api(`/api/orders/${ctx.params.id}`);
  if (!ctx.isActive()) return;
  ctx.setTitle(`Zamówienie ${o.number}`);
  const editable = o.status === 'new' || o.status === 'in_progress';
  const manager = can('manager');

  const statusButtons = [];
  if (o.status === 'new') statusButtons.push(['in_progress', 'Rozpocznij realizację', 'btn']);
  if (editable) statusButtons.push(['completed', 'Oznacz jako zrealizowane', 'btn btn-success']);
  if (editable) statusButtons.push(['cancelled', 'Anuluj zamówienie', 'btn']);
  if (o.status === 'completed' && manager) statusButtons.push(['cancelled', 'Anuluj (zwrot na magazyn)', 'btn']);
  if (o.status === 'cancelled') statusButtons.push(['new', 'Przywróć jako nowe', 'btn']);

  mount(el, html`
    <div class="page-head">
      <div><h1>Zamówienie ${o.number} ${orderBadge(o.status)}</h1>
        <div class="sub">${o.contractor_name} · ${fmtDate(o.order_date)}${o.created_by_name ? ` · utworzył(a): ${o.created_by_name}` : ''}</div></div>
      <div class="actions">
        <a class="btn" href="#/orders">← Lista</a>
        ${editable ? html`<a class="btn" href="#/orders/${o.id}/edit">${icon('edit')} Edytuj</a>` : ''}
        <button class="btn" type="button" data-print>${icon('print')} Drukuj</button>
        ${o.invoice_id
          ? html`<a class="btn btn-primary" href="#/invoices/${o.invoice_id}">${icon('file')} Zobacz fakturę</a>`
          : manager && o.status !== 'cancelled' ? html`<button class="btn btn-primary" type="button" data-invoice>${icon('file')} Wystaw fakturę</button>` : ''}
      </div>
    </div>
    <div class="grid grid-2">
      <div class="card"><div class="card-head"><h2>Szczegóły</h2></div><div class="card-body">
        <dl class="props">
          <dt>Klient</dt><dd><a href="#/contractors/${o.contractor_id}">${o.contractor_name}</a></dd>
          <dt>Data zamówienia</dt><dd>${fmtDate(o.order_date)}</dd>
          <dt>Termin realizacji</dt><dd>${fmtDate(o.delivery_date)}</dd>
          <dt>Magazyn</dt><dd>${o.stock_applied ? 'Towar wydany z magazynu' : 'Towar nie został jeszcze wydany'}</dd>
          <dt>Ostatnia zmiana</dt><dd>${fmtDateTime(o.updated_at)}</dd>
          <dt>Uwagi</dt><dd>${o.notes || '—'}</dd>
        </dl></div></div>
      <div class="card no-print"><div class="card-head"><h2>Status</h2></div><div class="card-body">
        <p class="muted small">Oznaczenie jako zrealizowane automatycznie zdejmuje towary ze stanu magazynowego. Anulowanie zrealizowanego zamówienia przywraca stany.</p>
        <div class="row-gap">${statusButtons.map(([s, label, cls]) => html`<button type="button" class="${cls}" data-status="${s}">${label}</button>`)}</div>
        ${manager && !o.invoice_id && o.status !== 'completed' ? html`<hr><button type="button" class="btn btn-ghost" data-delete>${icon('trash')} Usuń zamówienie</button>` : ''}
      </div></div>
    </div>
    <div class="card mt"><div class="card-head"><h2>Pozycje</h2></div>
      ${itemsTable(o.items)}
      <div class="card-body"><div class="totals">
        <div class="k">Razem netto</div><div class="v">${money(o.total_net)}</div>
        <div class="k">VAT</div><div class="v">${money(o.total_vat)}</div>
        <div class="k big">Razem brutto</div><div class="v big">${money(o.total_gross)}</div>
      </div></div>
    </div>`);

  const reload = () => renderOrder(el, ctx);
  $('[data-print]', el).addEventListener('click', () => window.print());
  el.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', async () => {
    const to = b.dataset.status;
    const msg = to === 'completed' ? 'Oznaczyć zamówienie jako zrealizowane? Towary zostaną zdjęte ze stanu magazynowego.'
      : to === 'cancelled' ? 'Czy na pewno anulować to zamówienie?' : `Zmienić status na „${LABELS.orderStatus[to]}”?`;
    if (!(await confirmDialog(msg, { danger: to === 'cancelled' }))) return;
    try {
      await api(`/api/orders/${o.id}/status`, { method: 'POST', body: { status: to } });
      invalidateLookup('products');
      toast('Zmieniono status');
      reload();
    } catch (err) { showError(err); }
  }));
  $('[data-invoice]', el)?.addEventListener('click', async () => {
    if (!(await confirmDialog('Wystawić fakturę na podstawie tego zamówienia?'))) return;
    try {
      const r = await api(`/api/orders/${o.id}/invoice`, { method: 'POST' });
      toast('Wystawiono fakturę');
      location.hash = `#/invoices/${r.id}`;
    } catch (err) { showError(err); }
  });
  $('[data-delete]', el)?.addEventListener('click', async () => {
    if (!(await confirmDialog(`Usunąć zamówienie ${o.number}? Tej operacji nie można cofnąć.`, { danger: true, confirmLabel: 'Usuń' }))) return;
    try {
      await api(`/api/orders/${o.id}`, { method: 'DELETE' });
      toast('Usunięto zamówienie');
      location.hash = '#/orders';
    } catch (err) { showError(err); }
  });
}
