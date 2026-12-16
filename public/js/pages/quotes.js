import {
  $, addDays, amountInWords, api, calcLine, can, clearFormErrors, confirmDialog, csvMoney, fields, fmtDate, html, icon, LABELS, lookup,
  money, mount, PERIOD_OPTIONS, qtyFmt, quoteBadge, readForm, showError, showFormError, state, todayStr, toast, vatLabel,
} from '../core.js';
import { listPage } from '../list.js';
import { itemsEditor } from '../items.js';
import { bindContractorPicker, contractorPicker } from './orders.js';
import { partyBlock } from './invoices.js';

export function renderQuotes(el) {
  listPage(el, {
    key: 'quotes',
    title: 'Oferty',
    subtitle: 'Oferty handlowe dla klientów – przyjętą ofertę zamienisz jednym kliknięciem w zamówienie',
    endpoint: '/api/quotes',
    searchPlaceholder: 'Szukaj po numerze, kliencie…',
    actions: html`<a class="btn btn-primary" href="#/quotes/new">${icon('plus')} Nowa oferta</a>`,
    filters: [
      { name: 'status', label: 'Status', options: [['', 'Wszystkie statusy'], ['open', 'Aktualne'], ['expired', 'Wygasłe'], ...Object.entries(LABELS.quoteStatus)] },
      { name: 'period', label: 'Okres', options: PERIOD_OPTIONS },
    ],
    columns: [
      { label: 'Numer', sort: 'number', render: (r) => html`<a href="#/quotes/${r.id}" class="strong">${r.number}</a>` },
      { label: 'Klient', sort: 'contractor_name', render: (r) => r.contractor_name },
      { label: 'Data', sort: 'quote_date', render: (r) => fmtDate(r.quote_date) },
      { label: 'Ważna do', sort: 'valid_until', render: (r) => fmtDate(r.valid_until) },
      { label: 'Status', render: (r) => quoteBadge(r) },
      { label: 'Zamówienie', render: (r) => (r.order_id ? html`<a href="#/orders/${r.order_id}" title="Zobacz zamówienie">${icon('cart')}</a>` : '—') },
      { label: 'Brutto', cls: 'num', sort: 'total_gross', render: (r) => html`<span class="strong">${money(r.total_gross)}</span>` },
    ],
    onRowClick: (r) => (location.hash = `#/quotes/${r.id}`),
    csv: {
      filename: 'oferty.csv',
      map: (r) => ({ Numer: r.number, Klient: r.contractor_name, Data: r.quote_date, 'Ważna do': r.valid_until, Status: r.expired ? 'Wygasła' : LABELS.quoteStatus[r.status], Netto: csvMoney(r.total_net), Brutto: csvMoney(r.total_gross) }),
    },
  });
}

export async function renderQuoteForm(el, ctx) {
  const id = ctx.params.id;
  const copyId = ctx.query.get('copy');
  const [contractors, products, quote, copy] = await Promise.all([
    lookup('contractors'), lookup('products'), id ? api(`/api/quotes/${id}`) : null, copyId && /^\d+$/.test(copyId) ? api(`/api/quotes/${copyId}`) : null,
  ]);
  if (!ctx.isActive()) return;
  if (quote?.status === 'accepted') {
    mount(el, html`<div class="card"><div class="empty-state">Oferta ${quote.number} została przyjęta i nie może być edytowana.
      <p><a href="#/quotes/${quote.id}">Wróć do oferty</a></p></div></div>`);
    return;
  }
  if (quote) ctx.setTitle(`Edycja ${quote.number}`);
  const validDays = parseInt(state.settings.quote_valid_days, 10) || 30;
  const v = quote || {
    quote_date: todayStr(), valid_until: addDays(todayStr(), validDays),
    contractor_id: copy?.contractor_id || ctx.query.get('contractor'), notes: copy?.notes || state.settings.quote_terms || '',
  };
  const pickerOpts = { label: 'Klient', filter: (c) => c.kind !== 'supplier' };

  mount(el, html`
    <form id="quoteForm" novalidate>
      <div class="page-head">
        <div><h1>${quote ? `Edycja oferty ${quote.number}` : 'Nowa oferta'}</h1></div>
        <div class="actions"><a class="btn" href="${quote ? `#/quotes/${quote.id}` : '#/quotes'}">Anuluj</a>
          <button class="btn btn-primary" type="submit">Zapisz ofertę</button></div>
      </div>
      <div class="stack">
        <div class="card"><div class="card-body"><div class="form-grid cols-3">
          ${contractorPicker(contractors, v.contractor_id, pickerOpts)}
          ${fields([
            { name: 'quote_date', label: 'Data oferty', type: 'date', required: true },
            { name: 'valid_until', label: 'Ważna do', type: 'date', hint: `Domyślnie ${validDays} dni` },
            { name: 'notes', label: 'Warunki i uwagi (widoczne na ofercie)', type: 'textarea', full: true, max: 4000, rows: 4 },
          ], v)}
        </div></div></div>
        <div class="card"><div class="card-head"><h2>Pozycje</h2></div><div class="card-body" id="items"></div></div>
      </div>
    </form>`);

  const form = $('#quoteForm', el);
  bindContractorPicker(form, pickerOpts);
  const editor = itemsEditor($('#items', el), quote?.items || copy?.items || [], products);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    clearFormErrors(form);
    try {
      const d = readForm(form);
      const body = { contractor_id: d.contractor_id, quote_date: d.quote_date, valid_until: d.valid_until, notes: d.notes, items: editor.getItems() };
      const res = quote
        ? await api(`/api/quotes/${quote.id}`, { method: 'PUT', body })
        : await api('/api/quotes', { method: 'POST', body });
      toast(quote ? 'Zapisano ofertę' : 'Utworzono ofertę');
      location.hash = `#/quotes/${res.id}`;
    } catch (err) {
      showFormError(form, err);
    } finally {
      btn.disabled = false;
    }
  });
}

export async function renderQuote(el, ctx) {
  const qt = await api(`/api/quotes/${ctx.params.id}`);
  if (!ctx.isActive()) return;
  ctx.setTitle(`Oferta ${qt.number}`);
  const accepted = qt.status === 'accepted';
  const lines = qt.items.map((it) => ({ ...it, ...calcLine(it.qty, it.price_net, it.vat_rate) }));
  const byRate = new Map();
  for (const l of lines) {
    const r = byRate.get(l.vat_rate) || { net: 0, vat: 0, gross: 0 };
    r.net += l.net; r.vat += l.vat; r.gross += l.gross;
    byRate.set(l.vat_rate, r);
  }

  mount(el, html`
    <div class="page-head no-print">
      <div><h1>Oferta ${qt.number} ${quoteBadge(qt)}</h1>
        <div class="sub"><a href="#/contractors/${qt.contractor_id}">${qt.contractor_name}</a>${qt.created_by_name ? ` · przygotował(a): ${qt.created_by_name}` : ''}
          ${qt.order_id ? html` · zamówienie <a href="#/orders/${qt.order_id}">${qt.order_number}</a>` : ''}</div></div>
      <div class="actions">
        <a class="btn" href="#/quotes">← Lista</a>
        <button class="btn" type="button" data-print>${icon('print')} Drukuj / PDF</button>
        <a class="btn" href="#/quotes/new?copy=${qt.id}">${icon('copy')} Kopiuj</a>
        ${!accepted ? html`<a class="btn" href="#/quotes/${qt.id}/edit">${icon('edit')} Edytuj</a>` : ''}
        ${qt.status === 'draft' ? html`<button class="btn" type="button" data-status="sent">${icon('mail')} Oznacz jako wysłaną</button>` : ''}
        ${!accepted && qt.status !== 'rejected' ? html`<button class="btn" type="button" data-status="rejected">Odrzucona</button>` : ''}
        ${qt.status === 'rejected' ? html`<button class="btn" type="button" data-status="sent">Przywróć</button>` : ''}
        ${!accepted && qt.status !== 'rejected' ? html`<button class="btn btn-success" type="button" data-order>${icon('cart')} Przyjęta – utwórz zamówienie</button>` : ''}
      </div>
    </div>
    ${qt.expired ? html`<div class="alert alert-warning no-print">Termin ważności oferty minął ${fmtDate(qt.valid_until)}. Możesz ją edytować i przedłużyć ważność.</div>` : ''}

    <div class="doc-scroll"><article class="doc">
      <div class="doc-head">
        <div><h1>Oferta handlowa</h1><div class="strong">nr ${qt.number}</div></div>
        <div class="doc-meta">
          <div>Data: <strong>${fmtDate(qt.quote_date)}</strong></div>
          <div>Ważna do: <strong>${fmtDate(qt.valid_until)}</strong></div>
          ${qt.seller.city ? html`<div>${qt.seller.city}</div>` : ''}
        </div>
      </div>
      <div class="parties">
        <div class="party"><h4>Oferent</h4>${partyBlock(qt.seller)}</div>
        <div class="party"><h4>Dla</h4>${partyBlock(qt.contractor)}</div>
      </div>
      <table>
        <thead><tr><th>Lp.</th><th>Nazwa towaru / usługi</th><th class="num">Ilość</th><th>J.m.</th><th class="num">Cena netto</th>
          <th class="num">Wartość netto</th><th class="num">VAT</th><th class="num">Wartość brutto</th></tr></thead>
        <tbody>${lines.map((it, i) => html`<tr><td>${i + 1}</td><td>${it.name}</td><td class="num">${qtyFmt(it.qty)}</td><td>${it.unit}</td>
          <td class="num">${money(it.price_net)}</td><td class="num">${money(it.net)}</td><td class="num">${vatLabel(it.vat_rate)}</td><td class="num">${money(it.gross)}</td></tr>`)}</tbody>
      </table>
      <div class="summary">
        <div>
          <div class="to-pay">Razem: ${money(qt.total_gross)}</div>
          <div class="small">Słownie: ${amountInWords(qt.total_gross)}</div>
          ${qt.notes ? html`<div class="doc-notes mt">${qt.notes}</div>` : ''}
        </div>
        <table>
          <thead><tr><th>Stawka</th><th class="num">Netto</th><th class="num">VAT</th><th class="num">Brutto</th></tr></thead>
          <tbody>${[...byRate].map(([rate, r]) => html`<tr><td>${vatLabel(rate)}</td><td class="num">${money(r.net)}</td><td class="num">${money(r.vat)}</td><td class="num">${money(r.gross)}</td></tr>`)}
            <tr><td><strong>Razem</strong></td><td class="num"><strong>${money(qt.total_net)}</strong></td><td class="num"><strong>${money(qt.total_vat)}</strong></td><td class="num"><strong>${money(qt.total_gross)}</strong></td></tr></tbody>
        </table>
      </div>
      <div class="signs"><div></div><div>Przygotował(a)${qt.created_by_name ? html`<br><strong>${qt.created_by_name}</strong>` : ''}</div></div>
    </article></div>
    ${can('manager') && !qt.order_id ? html`<div class="mt no-print"><button class="btn btn-ghost" type="button" data-delete>${icon('trash')} Usuń ofertę</button></div>` : ''}`);

  const reload = () => renderQuote(el, ctx);
  $('[data-print]', el).addEventListener('click', () => window.print());
  el.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api(`/api/quotes/${qt.id}/status`, { method: 'POST', body: { status: b.dataset.status } });
      toast('Zmieniono status oferty');
      reload();
    } catch (err) { showError(err); }
  }));
  $('[data-order]', el)?.addEventListener('click', async () => {
    if (!(await confirmDialog(`Klient przyjął ofertę ${qt.number}? Zostanie utworzone zamówienie z tymi samymi pozycjami.`, { confirmLabel: 'Utwórz zamówienie' }))) return;
    try {
      const r = await api(`/api/quotes/${qt.id}/order`, { method: 'POST' });
      toast('Utworzono zamówienie');
      location.hash = `#/orders/${r.id}`;
    } catch (err) { showError(err); }
  });
  $('[data-delete]', el)?.addEventListener('click', async () => {
    if (!(await confirmDialog(`Usunąć ofertę ${qt.number}?`, { danger: true, confirmLabel: 'Usuń' }))) return;
    try {
      await api(`/api/quotes/${qt.id}`, { method: 'DELETE' });
      toast('Usunięto ofertę');
      location.hash = '#/quotes';
    } catch (err) { showError(err); }
  });
}
