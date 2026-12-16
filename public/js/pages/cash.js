import {
  $, amountInWords, api, can, confirmDialog, csvMoney, fields, fmtDate, html, icon, LABELS, lookup, modal, money, mount,
  PERIOD_OPTIONS, showError, todayStr, toast,
} from '../core.js';
import { actionBtn, listPage } from '../list.js';

export async function renderCash(el) {
  mount(el, html`<div data-summary></div><div data-list></div>`);
  const summaryBox = $('[data-summary]', el);
  let period = 'month';

  const loadSummary = async () => {
    try {
      const s = await api('/api/cash/summary', { query: { period } });
      mount(summaryBox, html`<div class="kpis">
        <div class="card kpi"><div class="label">${icon('cash')} Stan kasy (teraz)</div><div class="value ${s.balance < 0 ? 'neg' : ''}">${money(s.balance)}</div></div>
        <div class="card kpi"><div class="label">Stan na początek okresu</div><div class="value">${money(s.opening)}</div><div class="hint">${s.from > '0000-01-01' ? `od ${fmtDate(s.from)}` : 'cały okres'}</div></div>
        <div class="card kpi"><div class="label">Przychody (KP)</div><div class="value pos">${money(s.income)}</div></div>
        <div class="card kpi"><div class="label">Rozchody (KW)</div><div class="value neg">${money(s.outcome)}</div><div class="hint">Stan na koniec okresu: ${money(s.closing)}</div></div>
      </div>`);
    } catch (err) { showError(err); }
  };

  const list = $('[data-list]', el);
  listPage(list, {
    key: 'cash',
    title: 'Kasa',
    subtitle: 'Dokumenty KP i KW. Wpłaty gotówką do faktur i koszty zapłacone gotówką trafiają tu automatycznie.',
    endpoint: '/api/cash',
    defaultFilters: { period: 'month' },
    searchPlaceholder: 'Szukaj po numerze, tytule, kontrahencie…',
    actions: html`<button class="btn" type="button" data-new="out">${icon('wallet')} Wypłata (KW)</button>
      <button class="btn btn-primary" type="button" data-new="in">${icon('plus')} Wpłata (KP)</button>`,
    filters: [
      { name: 'period', label: 'Okres', options: PERIOD_OPTIONS },
      { name: 'kind', label: 'Rodzaj', options: [['', 'KP i KW'], ['in', 'Tylko KP'], ['out', 'Tylko KW']] },
    ],
    columns: [
      { label: 'Numer', sort: 'number', render: (r) => html`<a href="#/cash/${r.id}" class="strong">${r.number}</a>` },
      { label: 'Data', sort: 'entry_date', render: (r) => fmtDate(r.entry_date) },
      { label: 'Tytuł', render: (r) => html`${r.description}${r.invoice_id ? html` <a href="#/invoices/${r.invoice_id}" title="Faktura">${icon('file')}</a>` : ''}` },
      { label: 'Kontrahent', render: (r) => r.contractor_name || '—' },
      { label: 'Przychód', cls: 'num', sort: 'amount', render: (r) => (r.kind === 'in' ? html`<span class="strong">${money(r.amount)}</span>` : '') },
      { label: 'Rozchód', cls: 'num', render: (r) => (r.kind === 'out' ? html`<span class="strong neg-text">${money(r.amount)}</span>` : '') },
      ...(can('admin') ? [{ label: '', cls: 'actions', render: (r) => (!r.payment_id && !r.expense_id
        ? actionBtn('delete', 'trash', 'Usuń dokument', 'danger') : '') }] : []),
    ],
    onRowClick: (r) => (location.hash = `#/cash/${r.id}`),
    onAction: async (action, r) => {
      if (action !== 'delete') return;
      if (!(await confirmDialog(`Usunąć dokument ${r.number}?`, { danger: true, confirmLabel: 'Usuń' }))) return;
      try { await api(`/api/cash/${r.id}`, { method: 'DELETE' }); toast('Usunięto dokument'); renderCash(el); } catch (err) { showError(err); }
    },
    csv: {
      filename: 'kasa.csv',
      map: (r) => ({ Numer: r.number, Data: r.entry_date, Rodzaj: r.kind === 'in' ? 'KP' : 'KW', Tytuł: r.description, Kontrahent: r.contractor_name || '', Przychód: r.kind === 'in' ? csvMoney(r.amount) : '', Rozchód: r.kind === 'out' ? csvMoney(r.amount) : '' }),
    },
  });

  // Okres w podsumowaniu podąża za filtrem listy
  $('.page-head', list).after(summaryBox);
  const periodSel = $('select[name="period"]', list);
  period = periodSel.value;
  periodSel.addEventListener('change', () => { period = periodSel.value; loadSummary(); });
  loadSummary();

  list.addEventListener('click', async (e) => {
    const nb = e.target.closest('[data-new]');
    if (!nb) return;
    const kind = nb.dataset.new;
    const contractors = await lookup('contractors');
    const res = await modal({
      title: kind === 'in' ? 'Wpłata do kasy (KP)' : 'Wypłata z kasy (KW)', size: 'sm',
      body: html`<div class="form-grid">${fields([
        { name: 'entry_date', label: 'Data', type: 'date', required: true },
        { name: 'amount', label: 'Kwota (zł)', type: 'money', required: true },
        { name: 'description', label: 'Tytuł', required: true, max: 200, full: true, placeholder: kind === 'in' ? 'np. Wpłata z banku do kasy' : 'np. Zakup materiałów biurowych' },
        { name: 'contractor_id', label: 'Kontrahent (opcjonalnie)', type: 'select', full: true, options: [['', '—'], ...contractors.map((c) => [c.id, c.name])] },
      ], { entry_date: todayStr() })}</div>`,
      submitLabel: 'Zapisz dokument',
      onSubmit: (form, d) => api('/api/cash', { method: 'POST', body: { ...d, kind } }),
    });
    if (res) { toast(`Zapisano ${res.number}`); renderCash(el); }
  });
}

export async function renderCashDoc(el, ctx) {
  const e = await api(`/api/cash/${ctx.params.id}`);
  if (!ctx.isActive()) return;
  const isIn = e.kind === 'in';
  ctx.setTitle(e.number);
  mount(el, html`
    <div class="page-head no-print">
      <div><h1>${isIn ? 'KP' : 'KW'} ${e.number}</h1>
        <div class="sub">${LABELS.cashKind[e.kind]}${e.invoice_id ? html` · <a href="#/invoices/${e.invoice_id}">faktura</a>` : ''}</div></div>
      <div class="actions"><a class="btn" href="#/cash">← Kasa</a>
        <button class="btn btn-primary" type="button" data-print>${icon('print')} Drukuj / PDF</button></div>
    </div>
    <div class="doc-scroll"><article class="doc doc-narrow">
      <div class="doc-head">
        <div><h1>${isIn ? 'KP – Kasa przyjmie' : 'KW – Kasa wypłaci'}</h1><div class="strong">nr ${e.number}</div></div>
        <div class="doc-meta"><div>Data: <strong>${fmtDate(e.entry_date)}</strong></div></div>
      </div>
      <div class="parties">
        <div class="party"><h4>Firma</h4><div><strong>${e.seller.name}</strong></div>
          ${e.seller.address ? html`<div>${e.seller.address}</div>` : ''}
          ${e.seller.postal_code || e.seller.city ? html`<div>${[e.seller.postal_code, e.seller.city].filter(Boolean).join(' ')}</div>` : ''}
          ${e.seller.nip ? html`<div>NIP: ${e.seller.nip}</div>` : ''}</div>
        <div class="party"><h4>${isIn ? 'Od kogo' : 'Dla kogo'}</h4>
          ${e.contractor_name ? html`<div><strong>${e.contractor_name}</strong></div>
            ${e.contractor_address ? html`<div>${e.contractor_address}</div>` : ''}
            ${e.contractor_postal || e.contractor_city ? html`<div>${[e.contractor_postal, e.contractor_city].filter(Boolean).join(' ')}</div>` : ''}
            ${e.contractor_nip ? html`<div>NIP: ${e.contractor_nip}</div>` : ''}` : html`<div class="muted">………………………………</div>`}</div>
      </div>
      <table>
        <thead><tr><th>Tytułem</th><th class="num">Kwota</th></tr></thead>
        <tbody><tr><td>${e.description}</td><td class="num"><strong>${money(e.amount)}</strong></td></tr></tbody>
      </table>
      <p>Słownie: <strong>${amountInWords(e.amount)}</strong></p>
      <div class="signs"><div>${isIn ? 'Wpłacił' : 'Otrzymał'}</div><div>${isIn ? 'Przyjął' : 'Wypłacił'}${e.user_name ? html`<br><strong>${e.user_name}</strong>` : ''}</div></div>
    </article></div>`);
  $('[data-print]', el).addEventListener('click', () => window.print());
}

