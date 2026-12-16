import {
  $, addDays, amountInWords, api, badge, calcLine, can, clearFormErrors, confirmDialog, csvMoney, fields, fmtDate, html, icon, invoiceBadge,
  LABELS, lookup, modal, money, moneyInput, mount, parseNum, PERIOD_OPTIONS, qtyFmt, readForm, showError, showFormError, state, table,
  todayStr, toast, vatLabel,
} from '../core.js';
import { listPage } from '../list.js';
import { itemsEditor, itemsTable } from '../items.js';
import { bindContractorPicker, contractorPicker } from './orders.js';

const remaining = (inv) => inv.total_gross - (inv.paid_amount || 0);

export function renderInvoices(el) {
  const manager = can('manager');
  listPage(el, {
    key: 'invoices',
    title: 'Faktury sprzedaży',
    subtitle: 'Wystawianie faktur VAT, korekt i kontrola płatności',
    endpoint: '/api/invoices',
    searchPlaceholder: 'Szukaj po numerze, nabywcy, NIP…',
    actions: manager ? html`<a class="btn btn-primary" href="#/invoices/new">${icon('plus')} Nowa faktura</a>` : '',
    filters: [
      { name: 'status', label: 'Status', options: [['', 'Wszystkie statusy'], ['unpaid', 'Nieopłacone'], ['partial', 'Częściowo opłacone'], ['overdue', 'Po terminie'], ['paid', 'Opłacone'], ['cancelled', 'Anulowane']] },
      { name: 'kind', label: 'Rodzaj', options: [['', 'Faktury i korekty'], ['normal', 'Tylko faktury'], ['correction', 'Tylko korekty']] },
      { name: 'period', label: 'Okres', options: PERIOD_OPTIONS },
    ],
    columns: [
      { label: 'Numer', sort: 'number', render: (r) => html`<a href="#/invoices/${r.id}" class="strong">${r.number}</a>${r.kind === 'correction' ? html` ${badge('korekta', 'info')}` : ''}` },
      { label: 'Nabywca', sort: 'contractor_name', render: (r) => r.contractor_name },
      { label: 'Wystawiona', sort: 'issue_date', render: (r) => fmtDate(r.issue_date) },
      { label: 'Termin płatności', sort: 'due_date', render: (r) => html`<span class="${r.overdue ? 'overdue-text' : ''}">${fmtDate(r.due_date)}</span>` },
      { label: 'Status', render: (r) => invoiceBadge(r) },
      { label: 'Brutto', cls: 'num', sort: 'total_gross', render: (r) => html`<span class="strong">${money(r.total_gross)}</span>` },
      { label: 'Pozostało', cls: 'num', render: (r) => (r.status === 'unpaid' && remaining(r) ? html`<span class="${r.overdue ? 'overdue-text' : ''}">${money(remaining(r))}</span>` : '—') },
    ],
    onRowClick: (r) => (location.hash = `#/invoices/${r.id}`),
    csv: {
      filename: 'faktury.csv',
      map: (r) => ({
        Numer: r.number, Rodzaj: LABELS.invoiceKind[r.kind], Nabywca: r.contractor_name, NIP: r.contractor_nip,
        'Data wystawienia': r.issue_date, 'Termin płatności': r.due_date,
        Status: r.overdue ? 'Po terminie' : LABELS.invoiceStatus[r.status], 'Data zapłaty': r.paid_at,
        Netto: csvMoney(r.total_net), VAT: csvMoney(r.total_vat), Brutto: csvMoney(r.total_gross),
        Zapłacono: csvMoney(r.paid_amount), Pozostało: csvMoney(r.status === 'unpaid' ? remaining(r) : 0),
      }),
    },
  });
}

/* ------------------------------ Formularz faktury ------------------------------ */

export async function renderInvoiceForm(el, ctx) {
  const id = ctx.params.id;
  const copyId = !id && /^\d+$/.test(ctx.query.get('copy') || '') ? ctx.query.get('copy') : null;
  const [contractors, products, inv, src] = await Promise.all([
    lookup('contractors'), lookup('products'),
    id ? api(`/api/invoices/${id}`) : null,
    copyId ? api(`/api/invoices/${copyId}`) : null,
  ]);
  if (!ctx.isActive()) return;
  if (inv && (inv.status !== 'unpaid' || inv.kind !== 'normal' || inv.paid_amount || inv.corrections?.length)) {
    const why = inv.kind !== 'normal' ? 'jest korektą' : inv.paid_amount ? 'ma zarejestrowane wpłaty' : inv.corrections?.length ? 'ma wystawione korekty' : `ma status „${LABELS.invoiceStatus[inv.status]}”`;
    mount(el, html`<div class="card"><div class="empty-state">Faktura ${inv.number} ${why} i nie może być edytowana.
      ${inv.status !== 'cancelled' && inv.kind === 'normal' ? html`<p><a class="btn" href="#/invoices/${inv.id}/correction">Wystaw korektę</a></p>` : ''}
      <p><a href="#/invoices/${inv.id}">Wróć do faktury</a></p></div></div>`);
    return;
  }
  if (inv) ctx.setTitle(`Edycja ${inv.number}`);
  const days = parseInt(state.settings.payment_days, 10) || 14;
  const t = todayStr();
  const fresh = { issue_date: t, sale_date: t, due_date: addDays(t, days), payment_method: 'transfer' };
  const v = inv || (src
    ? { ...fresh, contractor_id: src.contractor_id, payment_method: src.payment_method, split_payment: src.split_payment, notes: src.notes }
    : { ...fresh, contractor_id: ctx.query.get('contractor') });
  const startItems = inv?.items || (src ? src.items.map(({ product_id, name, unit, qty, price_net, vat_rate }) => ({ product_id, name, unit, qty, price_net, vat_rate })) : []);
  const pickerOpts = { label: 'Nabywca', filter: (c) => c.kind !== 'supplier' };

  mount(el, html`
    <form id="invoiceForm" novalidate>
      <div class="page-head">
        <div><h1>${inv ? `Edycja faktury ${inv.number}` : 'Nowa faktura VAT'}</h1>
          ${inv ? '' : html`<div class="sub">${src ? `Na podstawie faktury ${src.number} · ` : ''}Numer zostanie nadany automatycznie przy zapisie</div>`}</div>
        <div class="actions"><a class="btn" href="${inv ? `#/invoices/${inv.id}` : '#/invoices'}">Anuluj</a>
          <button class="btn btn-primary" type="submit">${inv ? 'Zapisz zmiany' : 'Wystaw fakturę'}</button></div>
      </div>
      ${!state.settings.company_nip ? html`<div class="notice warn" role="note">Uzupełnij dane firmy (NIP, adres, konto) w ${can('admin') ? html`<a href="#/settings">Ustawieniach</a>` : 'ustawieniach (administrator)'}, aby pojawiły się na fakturze.</div>` : ''}
      <div class="stack mt">
        <div class="card"><div class="card-body">
          <div class="form-grid cols-4">
            ${contractorPicker(contractors, v.contractor_id, pickerOpts)}
            ${fields([
              { name: 'issue_date', label: 'Data wystawienia', type: 'date', required: true },
              { name: 'sale_date', label: 'Data sprzedaży', type: 'date', required: true },
              { name: 'due_date', label: 'Termin płatności', type: 'date', required: true },
              { name: 'payment_method', label: 'Forma płatności', type: 'select', options: Object.entries(LABELS.payment) },
              { name: 'split_payment', label: 'Mechanizm podzielonej płatności (MPP)', type: 'checkbox', full: true, hint: 'Obowiązkowy m.in. dla towarów z załącznika 15 ustawy o VAT przy fakturze powyżej 15 000 zł brutto' },
              { name: 'notes', label: 'Uwagi na fakturze', type: 'textarea', full: true, max: 2000, rows: 2 },
            ], v)}
          </div>
        </div></div>
        <div class="card"><div class="card-head"><h2>Pozycje</h2></div><div class="card-body" id="items"></div></div>
      </div>
    </form>`);

  const form = $('#invoiceForm', el);
  bindContractorPicker(form, pickerOpts);
  const editor = itemsEditor($('#items', el), startItems, products);

  // Automatyczny termin płatności po zmianie daty wystawienia
  form.elements.issue_date.addEventListener('change', (e) => {
    if (e.target.value) form.elements.due_date.value = addDays(e.target.value, days);
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    clearFormErrors(form);
    try {
      const d = readForm(form);
      const body = {
        contractor_id: d.contractor_id, issue_date: d.issue_date, sale_date: d.sale_date, due_date: d.due_date,
        payment_method: d.payment_method, split_payment: d.split_payment, notes: d.notes, items: editor.getItems(),
      };
      const res = inv
        ? await api(`/api/invoices/${inv.id}`, { method: 'PUT', body })
        : await api('/api/invoices', { method: 'POST', body });
      toast(inv ? 'Zapisano fakturę' : 'Wystawiono fakturę');
      location.hash = `#/invoices/${res.id}`;
    } catch (err) {
      showFormError(form, err);
    } finally {
      btn.disabled = false;
    }
  });
}

/* ------------------------------ Korekta ------------------------------ */

const REASONS = ['Zwrot towaru', 'Udzielenie rabatu', 'Błędna cena', 'Błędna ilość', 'Błędna stawka VAT', 'Pomyłka w nazwie towaru lub usługi', 'Reklamacja'];

const sumOf = (items) => items.reduce((t, it) => {
  const l = calcLine(parseNum(it.qty), typeof it.price_net === 'number' ? it.price_net : Math.round(parseNum(it.price_net) * 100), Number(it.vat_rate));
  t.net += l.net; t.vat += l.vat; t.gross += l.gross;
  return t;
}, { net: 0, vat: 0, gross: 0 });

export async function renderCorrectionForm(el, ctx) {
  const [inv, cur, products] = await Promise.all([
    api(`/api/invoices/${ctx.params.id}`), api(`/api/invoices/${ctx.params.id}/current-items`), lookup('products'),
  ]);
  if (!ctx.isActive()) return;
  if (inv.kind !== 'normal' || inv.status === 'cancelled') {
    mount(el, html`<div class="card"><div class="empty-state">Do tego dokumentu nie można wystawić korekty.<p><a href="#/invoices/${inv.id}">Wróć</a></p></div></div>`);
    return;
  }
  ctx.setTitle(`Korekta do ${inv.number}`);
  const before = sumOf(cur.items);

  mount(el, html`
    <form id="corrForm" novalidate>
      <div class="page-head">
        <div><h1>Faktura korygująca do ${inv.number}</h1>
          <div class="sub">${inv.contractor_name} · wystawiona ${fmtDate(inv.issue_date)}${inv.corrections?.length ? ` · to będzie ${inv.corrections.length + 1}. korekta` : ''}</div></div>
        <div class="actions"><a class="btn" href="#/invoices/${inv.id}">Anuluj</a>
          <button class="btn btn-primary" type="submit">Wystaw korektę</button></div>
      </div>
      <div class="stack">
        <div class="card"><div class="card-body"><div class="form-grid cols-3">
          ${fields([
            { name: 'issue_date', label: 'Data wystawienia korekty', type: 'date', required: true },
            { name: 'reason', label: 'Przyczyna korekty', required: true, max: 300, list: 'corr-reasons' },
            { name: 'notes', label: 'Uwagi', max: 2000 },
            { name: 'restock', label: 'Zwrócony towar przyjmij na magazyn (zmniejszone ilości produktów z kartoteki)', type: 'checkbox', full: true },
          ], { issue_date: todayStr() })}
          <datalist id="corr-reasons">${REASONS.map((r) => html`<option value="${r}">`)}</datalist>
        </div></div></div>
        <div class="card"><div class="card-head"><h2>Przed korektą</h2><span class="muted small">stan aktualny faktury</span></div>
          ${itemsTable(cur.items)}</div>
        <div class="card"><div class="card-head"><h2>Po korekcie</h2>
            <div class="row-gap"><button type="button" class="btn btn-sm" data-reset>${icon('undo')} Przywróć pozycje</button>
              <button type="button" class="btn btn-sm" data-zero>Korekta do zera (zwrot całości)</button></div></div>
          <div class="card-body" id="items"></div></div>
        <div class="card"><div class="card-body"><div class="totals" id="diff"></div></div></div>
      </div>
    </form>`);

  const form = $('#corrForm', el);
  const diffBox = $('#diff', el);
  const showDiff = (after) => {
    const d = { net: after.net - before.net, vat: after.vat - before.vat, gross: after.gross - before.gross };
    mount(diffBox, html`
      <div class="k">Różnica netto</div><div class="v">${money(d.net)}</div>
      <div class="k">Różnica VAT</div><div class="v">${money(d.vat)}</div>
      <div class="k big">${d.gross < 0 ? 'Do zwrotu nabywcy' : 'Do dopłaty przez nabywcę'}</div><div class="v big ${d.gross < 0 ? 'neg-text' : ''}">${money(Math.abs(d.gross))}</div>`);
  };
  const editor = itemsEditor($('#items', el), cur.items, products, { onChange: showDiff });
  $('[data-reset]', el).addEventListener('click', () => editor.setItems(cur.items));
  $('[data-zero]', el).addEventListener('click', () => {
    editor.setItems([]);
    if (!form.elements.reason.value) form.elements.reason.value = 'Zwrot towaru';
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    clearFormErrors(form);
    try {
      const d = readForm(form);
      const res = await api(`/api/invoices/${inv.id}/correction`, {
        method: 'POST', body: { issue_date: d.issue_date, reason: d.reason, notes: d.notes, restock: d.restock, items: editor.getItems() },
      });
      toast('Wystawiono fakturę korygującą');
      location.hash = `#/invoices/${res.id}`;
    } catch (err) {
      showFormError(form, err);
    } finally {
      btn.disabled = false;
    }
  });
}

/* ------------------------------ Podgląd ------------------------------ */

export const partyBlock = (p) => html`
  <div><strong>${p.name || '—'}</strong></div>
  ${p.address ? html`<div>${p.address}</div>` : ''}
  ${p.postal_code || p.city ? html`<div>${[p.postal_code, p.city].filter(Boolean).join(' ')}</div>` : ''}
  ${p.country && p.country !== 'Polska' ? html`<div>${p.country}</div>` : ''}
  ${p.nip ? html`<div>NIP: ${p.nip}</div>` : ''}
  ${p.email ? html`<div>${p.email}</div>` : ''}
  ${p.phone ? html`<div>tel. ${p.phone}</div>` : ''}`;

const docItems = (items) => html`<table>
  <thead><tr><th>Lp.</th><th>Nazwa towaru / usługi</th><th class="num">Ilość</th><th>J.m.</th><th class="num">Cena netto</th>
    <th class="num">Wartość netto</th><th class="num">VAT</th><th class="num">Kwota VAT</th><th class="num">Wartość brutto</th></tr></thead>
  <tbody>${items.length ? items.map((it, i) => html`<tr><td>${i + 1}</td><td>${it.name}</td><td class="num">${qtyFmt(it.qty)}</td><td>${it.unit}</td>
    <td class="num">${money(it.price_net)}</td><td class="num">${money(it.net)}</td><td class="num">${vatLabel(it.vat_rate)}</td>
    <td class="num">${money(it.vat)}</td><td class="num">${money(it.gross)}</td></tr>`)
    : html`<tr><td colspan="9" class="center">— brak pozycji (korekta do zera) —</td></tr>`}</tbody>
</table>`;

async function registerPayment(inv) {
  const rest = remaining(inv);
  const refund = rest < 0;
  return modal({
    title: refund ? 'Rozliczenie korekty' : 'Rejestracja wpłaty', size: 'sm',
    body: html`<p>${inv.number} · ${refund ? 'kwota do zwrotu' : 'pozostało do zapłaty'}: <strong>${money(Math.abs(rest))}</strong></p>
      <div class="form-grid">${fields([
        ...(refund ? [] : [{ name: 'amount', label: 'Kwota wpłaty (zł)', type: 'money', required: true, full: true, hint: 'Możesz zarejestrować wpłatę częściową' }]),
        { name: 'paid_at', label: refund ? 'Data zwrotu' : 'Data wpłaty', type: 'date', required: true },
        { name: 'method', label: 'Forma', type: 'select', options: Object.entries(LABELS.payment), hint: 'Gotówka: dokument KP/KW powstanie w kasie automatycznie' },
        { name: 'note', label: 'Uwagi', max: 200, full: true },
      ], { amount: moneyInput(rest), paid_at: todayStr(), method: inv.payment_method })}</div>`,
    submitLabel: 'Zapisz', submitClass: 'btn-success',
    onSubmit: (form, d) => api(`/api/invoices/${inv.id}/pay`, { method: 'POST', body: d }),
  });
}

export async function renderInvoice(el, ctx) {
  const inv = await api(`/api/invoices/${ctx.params.id}`);
  if (!ctx.isActive()) return;
  const isCorr = inv.kind === 'correction';
  ctx.setTitle(`${isCorr ? 'Korekta' : 'Faktura'} ${inv.number}`);
  const manager = can('manager');
  const rest = remaining(inv);
  const hasCorr = !isCorr && inv.corrections?.length > 0;
  const editable = manager && !isCorr && inv.status === 'unpaid' && !inv.paid_amount && !hasCorr;

  mount(el, html`
    <div class="page-head no-print">
      <div><h1>${isCorr ? 'Korekta' : 'Faktura'} ${inv.number} ${invoiceBadge(inv)}</h1>
        <div class="sub"><a href="#/contractors/${inv.contractor_id}">${inv.contractor_name}</a>${inv.order_number ? html` · zamówienie <a href="#/orders/${inv.order_id}">${inv.order_number}</a>` : ''}
          ${isCorr ? html` · koryguje <a href="#/invoices/${inv.corrected_id}">${inv.corrected_number}</a>` : ''}
          ${inv.recurring_id && inv.recurring_name ? html` · cykliczna <a href="#/recurring/${inv.recurring_id}">${inv.recurring_name}</a>` : ''}</div></div>
      <div class="actions">
        <a class="btn" href="#/invoices">← Lista</a>
        <button class="btn" type="button" data-print>${icon('print')} Drukuj / PDF</button>
        ${manager && !isCorr ? html`<a class="btn" href="#/invoices/new?copy=${inv.id}" title="Nowa faktura z tymi samymi pozycjami">${icon('copy')} Wystaw podobną</a>` : ''}
        ${manager && !isCorr && !inv.recurring_id ? html`<a class="btn" href="#/recurring/new?from=${inv.id}" title="Wystawiaj taką fakturę automatycznie co miesiąc">${icon('repeat')} Cykliczna</a>` : ''}
        ${editable ? html`<a class="btn" href="#/invoices/${inv.id}/edit">${icon('edit')} Edytuj</a>` : ''}
        ${manager && !isCorr && inv.status !== 'cancelled' ? html`<a class="btn" href="#/invoices/${inv.id}/correction">${icon('undo')} Korekta</a>` : ''}
        ${manager && inv.overdue ? html`<a class="btn" href="#/contractors/${inv.contractor_id}/reminder">${icon('mail')} Wezwanie do zapłaty</a>` : ''}
        ${manager && inv.status === 'unpaid' ? html`<button class="btn btn-success" type="button" data-pay>${icon('money')} ${rest < 0 ? 'Rozlicz zwrot' : rest === 0 ? 'Oznacz jako rozliczoną' : 'Zarejestruj wpłatę'}</button>` : ''}
      </div>
    </div>

    <div class="doc-scroll"><article class="doc">
      <div class="doc-head">
        <div><h1>${isCorr ? 'Faktura korygująca' : 'Faktura VAT'}</h1><div class="strong">nr ${inv.number}</div>
          ${isCorr ? html`<div class="small mt-xs">do faktury nr <strong>${inv.corrected_number}</strong></div>` : ''}
          ${inv.status === 'paid' ? html`<div class="stamp paid mt">${isCorr && inv.total_gross <= 0 ? 'Rozliczono' : 'Zapłacono'} ${fmtDate(inv.paid_at)}</div>` : ''}
          ${inv.status === 'cancelled' ? html`<div class="stamp cancelled mt">Anulowana</div>` : ''}</div>
        <div class="doc-meta">
          <div>Data wystawienia: <strong>${fmtDate(inv.issue_date)}</strong></div>
          <div>Data sprzedaży: <strong>${fmtDate(inv.sale_date)}</strong></div>
          ${inv.seller.city ? html`<div>Miejsce wystawienia: ${inv.seller.city}</div>` : ''}
        </div>
      </div>
      <div class="parties">
        <div class="party"><h4>Sprzedawca</h4>${partyBlock(inv.seller)}</div>
        <div class="party"><h4>Nabywca</h4>${partyBlock(inv.buyer)}</div>
      </div>
      ${isCorr ? html`
        <p class="small"><strong>Przyczyna korekty:</strong> ${inv.correction_reason}</p>
        <h4 class="doc-sub">Przed korektą</h4>${docItems(inv.items_before)}
        <h4 class="doc-sub">Po korekcie</h4>${docItems(inv.items)}` : docItems(inv.items)}
      <div class="summary">
        <div>
          <div>Forma płatności: <strong>${LABELS.payment[inv.payment_method]}</strong></div>
          <div>Termin płatności: <strong>${fmtDate(inv.due_date)}</strong></div>
          ${inv.payment_method === 'transfer' && inv.seller.bank ? html`<div>Numer konta: <strong>${inv.seller.bank}</strong></div>` : ''}
          ${inv.split_payment ? html`<div class="strong mt-xs">mechanizm podzielonej płatności</div>` : ''}
          ${inv.paid_amount && inv.status !== 'paid' ? html`<div>Zapłacono: <strong>${money(inv.paid_amount)}</strong></div>` : ''}
          <div class="to-pay">${rest < 0 ? 'Do zwrotu' : 'Do zapłaty'}: ${money(inv.status === 'paid' || inv.status === 'cancelled' ? 0 : Math.abs(rest))}</div>
          <div class="small">Słownie: ${amountInWords(Math.abs(inv.status === 'paid' || inv.status === 'cancelled' ? 0 : rest))}</div>
          ${inv.notes ? html`<p class="small"><strong>Uwagi:</strong> ${inv.notes}</p>` : ''}
        </div>
        <table>
          <thead><tr><th>${isCorr ? 'Różnica' : 'Stawka'}</th><th class="num">Netto</th><th class="num">VAT</th><th class="num">Brutto</th></tr></thead>
          <tbody>${inv.vat_summary.map((r) => html`<tr><td>${vatLabel(r.vat_rate)}</td><td class="num">${money(r.net)}</td><td class="num">${money(r.vat)}</td><td class="num">${money(r.gross)}</td></tr>`)}
            <tr><td><strong>Razem</strong></td><td class="num"><strong>${money(inv.total_net)}</strong></td><td class="num"><strong>${money(inv.total_vat)}</strong></td><td class="num"><strong>${money(inv.total_gross)}</strong></td></tr></tbody>
        </table>
      </div>
      <div class="signs"><div>Osoba upoważniona do odbioru</div><div>Osoba upoważniona do wystawienia</div></div>
      ${inv.seller.footer ? html`<div class="doc-footer">${inv.seller.footer}</div>` : ''}
    </article></div>

    <div class="grid grid-2 mt no-print">
      <div class="card"><div class="card-head"><h2>Płatności</h2>
          ${manager && (inv.paid_amount || inv.status === 'paid') && inv.status !== 'cancelled' ? html`<button class="btn btn-sm btn-ghost" type="button" data-unpay>Usuń wszystkie</button>` : ''}</div>
        ${table([
          { label: 'Data', render: (p) => fmtDate(p.paid_at) },
          { label: 'Forma', render: (p) => html`${LABELS.payment[p.method] || '—'}${p.cash_id ? html`<div class="small"><a href="#/cash/${p.cash_id}">${p.cash_number}</a></div>` : ''}` },
          { label: 'Uwagi', render: (p) => html`${p.note || ''}${p.user_name ? html`<div class="muted small">${p.user_name}</div>` : ''}` },
          { label: 'Kwota', cls: 'num', render: (p) => html`<strong>${money(p.amount)}</strong>` },
          ...(manager && inv.status !== 'cancelled' ? [{ label: '', cls: 'actions', render: (p) => html`<button type="button" class="icon-btn danger" data-del-payment="${p.id}" title="Usuń wpłatę" aria-label="Usuń wpłatę">${icon('trash')}</button>` }] : []),
        ], inv.payments, { empty: 'Brak zarejestrowanych płatności' })}
        <div class="card-body"><div class="totals">
          <div class="k">Wartość dokumentu</div><div class="v">${money(inv.total_gross)}</div>
          <div class="k">Zapłacono</div><div class="v">${money(inv.paid_amount)}</div>
          <div class="k big">Pozostało</div><div class="v big">${money(inv.status === 'unpaid' ? rest : 0)}</div>
        </div></div>
      </div>
      ${!isCorr ? html`<div class="card"><div class="card-head"><h2>Korekty</h2></div>
        ${table([
          { label: 'Numer', render: (c) => html`<a href="#/invoices/${c.id}">${c.number}</a>` },
          { label: 'Data', render: (c) => fmtDate(c.issue_date) },
          { label: 'Status', render: (c) => invoiceBadge({ ...c, kind: 'correction' }) },
          { label: 'Różnica brutto', cls: 'num', render: (c) => money(c.total_gross) },
        ], inv.corrections || [], { empty: 'Brak korekt do tej faktury' })}
        ${manager && inv.status === 'unpaid' && !hasCorr && !inv.paid_amount ? html`<div class="card-body"><hr class="no-margin">
          <button class="btn btn-ghost" type="button" data-cancel>${icon('trash')} Anuluj fakturę</button>
          <p class="muted small">Anulowana faktura pozostaje w rejestrze. Do opłaconych faktur wystaw korektę.</p></div>` : ''}
      </div>` : manager && inv.status === 'unpaid' && !inv.paid_amount ? html`<div class="card"><div class="card-head"><h2>Operacje</h2></div><div class="card-body">
          <button class="btn btn-ghost" type="button" data-cancel>${icon('trash')} Anuluj korektę</button>
          <p class="muted small">Można anulować tylko ostatnią korektę danej faktury.</p></div></div>` : ''}
    </div>`);

  const reload = () => renderInvoice(el, ctx);
  $('[data-print]', el).addEventListener('click', () => window.print());
  $('[data-pay]', el)?.addEventListener('click', async () => {
    const r = await registerPayment(inv);
    if (r) { toast(`${r.status === 'paid' ? 'Faktura rozliczona' : 'Zarejestrowano wpłatę częściową'}${r.cash ? ` – dokument kasowy ${r.cash}` : ''}`); reload(); }
  });
  $('[data-unpay]', el)?.addEventListener('click', async () => {
    if (!(await confirmDialog('Usunąć wszystkie zarejestrowane płatności tej faktury?', { danger: true, confirmLabel: 'Usuń płatności' }))) return;
    try { await api(`/api/invoices/${inv.id}/unpay`, { method: 'POST' }); toast('Usunięto płatności'); reload(); } catch (err) { showError(err); }
  });
  el.querySelectorAll('[data-del-payment]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmDialog('Usunąć tę wpłatę?', { danger: true, confirmLabel: 'Usuń' }))) return;
    try { await api(`/api/invoices/${inv.id}/payments/${b.dataset.delPayment}`, { method: 'DELETE' }); toast('Usunięto wpłatę'); reload(); } catch (err) { showError(err); }
  }));
  $('[data-cancel]', el)?.addEventListener('click', async () => {
    if (!(await confirmDialog(`Anulować dokument ${inv.number}? Pozostanie w rejestrze ze statusem „Anulowana”.`, { danger: true, confirmLabel: 'Anuluj dokument' }))) return;
    try { await api(`/api/invoices/${inv.id}/cancel`, { method: 'POST' }); toast('Anulowano'); reload(); } catch (err) { showError(err); }
  });
}
