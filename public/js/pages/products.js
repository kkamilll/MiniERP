import {
  $, $$, api, badge, can, clearFormErrors, confirmDialog, csvBool, csvGet, csvMoney, csvVat, fields, fmtDate, fmtDateTime, formGrid, html, icon,
  importCsvDialog, invalidateLookup, LABELS, lookup, modal, money, moneyInput, mount, parseNum, qtyFmt, raw, readForm, showError, showFormError,
  table, todayStr, toast, VAT_OPTIONS, vatLabel,
} from '../core.js';
import { actionBtn, listPage } from '../list.js';

const UNITS = ['szt.', 'kg', 'g', 'l', 'm', 'm2', 'm3', 'kpl.', 'op.', 'godz.', 'usł.'];

function productFields(isNew) {
  return [
    { name: 'name', label: 'Nazwa', required: true, max: 200, full: true },
    { name: 'sku', label: 'Kod (SKU)', required: true, max: 50 },
    { name: 'unit', label: 'Jednostka', max: 20, list: 'units' },
    { name: 'price_net', label: 'Cena sprzedaży netto (zł)', type: 'money', required: true },
    { name: 'vat_rate', label: 'Stawka VAT', type: 'select', options: VAT_OPTIONS },
    { name: 'purchase_price', label: 'Cena zakupu netto (zł)', type: 'money' },
    { name: 'min_stock', label: 'Stan minimalny', type: 'qty', hint: 'Poniżej tej wartości pojawi się ostrzeżenie' },
    ...(isNew ? [{ name: 'stock', label: 'Stan początkowy', type: 'qty' }] : []),
    { name: 'is_service', label: 'To jest usługa (bez stanu magazynowego)', type: 'checkbox', full: true },
    { name: 'active', label: 'Aktywny (dostępny w zamówieniach i fakturach)', type: 'checkbox', full: true },
    { name: 'description', label: 'Opis', type: 'textarea', full: true, max: 2000 },
  ];
}

async function editProduct(existing = null) {
  const values = existing || { unit: 'szt.', vat_rate: 23, active: 1, price_net: 0, purchase_price: 0, min_stock: 0, stock: 0 };
  return modal({
    title: existing ? 'Edycja produktu' : 'Nowy produkt / usługa',
    body: html`${formGrid(productFields(!existing), values)}
      <datalist id="units">${UNITS.map((u) => html`<option value="${u}">`)}</datalist>`,
    onSubmit: async (form, data) => {
      const res = existing
        ? await api(`/api/products/${existing.id}`, { method: 'PUT', body: data })
        : await api('/api/products', { method: 'POST', body: data });
      invalidateLookup('products');
      toast(existing ? 'Zapisano zmiany' : 'Dodano produkt');
      return res;
    },
  });
}

async function stockMove(p) {
  return modal({
    title: `Ruch magazynowy: ${p.name}`,
    size: 'sm',
    body: html`<p class="muted">Aktualny stan: <strong>${qtyFmt(p.stock)} ${p.unit}</strong></p>
      ${formGrid([
        { name: 'kind', label: 'Rodzaj operacji', type: 'select', full: true, options: [['in', 'Przyjęcie (+)'], ['out', 'Wydanie (-)'], ['adjust', 'Inwentaryzacja - ustaw stan']] },
        { name: 'qty', label: 'Ilość', type: 'qty', required: true, full: true },
        { name: 'note', label: 'Uwagi (np. nr dokumentu PZ/WZ)', max: 200, full: true },
      ], {})}`,
    onSubmit: async (form, data) => {
      const r = await api(`/api/products/${p.id}/movements`, { method: 'POST', body: data });
      invalidateLookup('products');
      toast(`Nowy stan: ${qtyFmt(r.stock)} ${p.unit}`);
      return r;
    },
  });
}

export function renderProducts(el) {
  const manager = can('manager');
  const list = listPage(el, {
    key: 'products',
    title: 'Produkty i magazyn',
    subtitle: 'Kartoteka towarów i usług ze stanami magazynowymi',
    endpoint: '/api/products',
    searchPlaceholder: 'Szukaj po nazwie lub kodzie…',
    defaultFilters: { active: '1' },
    actions: html`<a class="btn" href="#/stock/receipt">${icon('truck')} Przyjęcie dostawy</a>
      ${manager ? html`<button class="btn" data-import type="button">${icon('upload')} Import CSV</button>
        <button class="btn btn-primary" data-new type="button">${icon('plus')} Dodaj produkt</button>` : ''}`,
    filters: [
      { name: 'active', label: 'Aktywność', options: [['1', 'Aktywne'], ['0', 'Nieaktywne'], ['', 'Wszystkie']] },
      { name: 'low', label: 'Stan', options: [['', 'Każdy stan'], ['1', 'Poniżej minimum']] },
    ],
    columns: [
      { label: 'Kod', sort: 'sku', render: (r) => html`<span class="mono">${r.sku}</span>` },
      { label: 'Nazwa', sort: 'name', render: (r) => html`<a href="#/products/${r.id}" class="strong">${r.name}</a>${r.is_service ? html` ${badge('usługa')}` : ''}${!r.active ? html` ${badge('nieaktywny')}` : ''}` },
      { label: 'Cena netto', cls: 'num', sort: 'price_net', render: (r) => money(r.price_net) },
      { label: 'VAT', cls: 'num', render: (r) => vatLabel(r.vat_rate) },
      { label: 'Stan', cls: 'num', sort: 'stock', render: (r) => (r.is_service ? '-' : html`<span class="${r.low_stock ? 'overdue-text' : 'strong'}">${qtyFmt(r.stock)} ${r.unit}</span>`) },
      { label: 'Wartość (zakup)', cls: 'num', render: (r) => (r.is_service ? '-' : money(Math.round(r.stock * r.purchase_price))) },
      { label: '', cls: 'actions', render: (r) => html`${!r.is_service ? actionBtn('move', 'layers', 'Ruch magazynowy') : ''}${manager ? html`${actionBtn('edit', 'edit', 'Edytuj')}${actionBtn('delete', 'trash', 'Usuń', 'danger')}` : ''}` },
    ],
    onRowClick: (r) => (location.hash = `#/products/${r.id}`),
    onAction: async (action, row) => {
      if (action === 'move') { if (await stockMove(row)) list.reload(); }
      else if (action === 'edit') { if (await editProduct(row)) list.reload(); }
      else if (action === 'delete') {
        if (!(await confirmDialog(`Usunąć produkt „${row.name}”?`, { danger: true, confirmLabel: 'Usuń' }))) return;
        try {
          await api(`/api/products/${row.id}`, { method: 'DELETE' });
          invalidateLookup('products');
          toast('Usunięto produkt');
          list.reload();
        } catch (err) { showError(err); }
      }
    },
    csv: {
      filename: 'produkty.csv',
      map: (r) => ({
        Kod: r.sku, Nazwa: r.name, Jednostka: r.unit, 'Cena netto': csvMoney(r.price_net), VAT: vatLabel(r.vat_rate),
        'Cena zakupu': csvMoney(r.purchase_price), Stan: String(r.stock).replace('.', ','), 'Stan min.': String(r.min_stock).replace('.', ','),
        Usługa: r.is_service ? 'tak' : 'nie', Aktywny: r.active ? 'tak' : 'nie',
      }),
    },
  });
  $('[data-new]', el)?.addEventListener('click', async () => { if (await editProduct()) list.reload(); });
  $('[data-import]', el)?.addEventListener('click', async () => {
    try {
      const ok = await importCsvDialog({
        title: 'Import produktów',
        endpoint: '/api/products/import',
        columnsHint: 'Kod, Nazwa, Jednostka, Cena netto, VAT, Cena zakupu, Stan (tylko nowe), Stan min., Usługa, Aktywny (taki sam układ jak w eksporcie CSV)',
        mapRow: (r) => ({
          sku: csvGet(r, 'kod', 'sku', 'indeks'), name: csvGet(r, 'nazwa', 'name'), unit: csvGet(r, 'jednostka', 'j.m.', 'unit') || 'szt.',
          price_net: csvGet(r, 'cena netto', 'cena', 'price_net') || '0', vat_rate: csvVat(csvGet(r, 'vat', 'stawka vat')),
          purchase_price: csvGet(r, 'cena zakupu', 'purchase_price') || '0', stock: csvGet(r, 'stan', 'stock') || '0',
          min_stock: csvGet(r, 'stan min.', 'stan minimalny', 'min_stock') || '0',
          is_service: csvBool(csvGet(r, 'usługa', 'usluga', 'is_service'), false), active: csvBool(csvGet(r, 'aktywny', 'active'), true),
          description: csvGet(r, 'opis', 'description'),
        }),
      });
      if (ok) { invalidateLookup('products'); list.reload(); }
    } catch (err) { showError(err); }
  });
}

export function renderMovements(el, ctx) {
  listPage(el, {
    key: 'movements',
    title: 'Ruchy magazynowe',
    subtitle: 'Historia przyjęć, wydań i korekt',
    endpoint: '/api/stock-movements',
    searchPlaceholder: 'Szukaj po produkcie, uwagach, dokumencie…',
    defaultFilters: ctx.query.get('product') ? { product_id: ctx.query.get('product') } : {},
    actions: html`<a class="btn" href="#/stock/inventory">${icon('clipboard')} Inwentaryzacja</a> <a class="btn btn-primary" href="#/stock/receipt">${icon('truck')} Przyjęcie dostawy</a>`,
    filters: [{ name: 'kind', label: 'Rodzaj', options: [['', 'Wszystkie'], ['in', 'Przyjęcia'], ['out', 'Wydania'], ['adjust', 'Korekty']] }],
    columns: [
      { label: 'Data', render: (r) => fmtDateTime(r.created_at) },
      { label: 'Produkt', render: (r) => html`<a href="#/products/${r.product_id}" class="strong">${r.product_name}</a> <span class="muted small mono">${r.sku}</span>` },
      { label: 'Rodzaj', render: (r) => badge(LABELS.movement[r.kind], { in: 'success', out: 'warning', adjust: 'info' }[r.kind]) },
      { label: 'Ilość', cls: 'num', render: (r) => html`<span class="strong">${r.qty > 0 && r.kind !== 'out' ? '+' : r.kind === 'out' ? '-' : ''}${qtyFmt(Math.abs(r.qty))} ${r.unit}</span>` },
      { label: 'Stan po', cls: 'num', render: (r) => `${qtyFmt(r.stock_after)} ${r.unit}` },
      { label: 'Dokument / uwagi', render: (r) => [r.ref, r.note].filter(Boolean).join(' · ') || '-' },
      { label: 'Użytkownik', render: (r) => r.user_name || '-' },
    ],
    csv: {
      filename: 'ruchy-magazynowe.csv',
      map: (r) => ({ Data: r.created_at, Kod: r.sku, Produkt: r.product_name, Rodzaj: LABELS.movement[r.kind], Ilość: String(r.qty).replace('.', ','), 'Stan po': String(r.stock_after).replace('.', ','), Dokument: r.ref, Uwagi: r.note, Użytkownik: r.user_name }),
    },
  });
}

/* ------------------------------ Karta produktu ------------------------------ */

const MONTHS = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];

export async function renderProduct(el, ctx) {
  const p = await api(`/api/products/${ctx.params.id}`, { query: { details: 1 } });
  if (!ctx.isActive()) return;
  ctx.setTitle(p.name);
  const manager = can('manager');
  const margin = p.price_net && p.purchase_price ? ((p.price_net - p.purchase_price) / p.price_net) * 100 : null;
  const available = p.stock - p.reserved.qty;
  const maxNet = Math.max(1, ...p.monthly.map((m) => m.net));

  mount(el, html`
    <div class="page-head">
      <div><h1>${p.name} ${!p.active ? badge('nieaktywny') : ''} ${p.is_service ? badge('usługa', 'info') : ''}</h1>
        <div class="sub mono">${p.sku} · ${p.unit} · VAT ${vatLabel(p.vat_rate)}</div></div>
      <div class="actions">
        <a class="btn" href="#/products">← Lista</a>
        ${!p.is_service ? html`<button class="btn" type="button" data-move>${icon('layers')} Ruch magazynowy</button>` : ''}
        ${manager ? html`<button class="btn btn-primary" type="button" data-edit>${icon('edit')} Edytuj</button>` : ''}
      </div>
    </div>
    <div class="kpis">
      ${!p.is_service ? html`
      <div class="card kpi"><div class="label">Stan magazynowy</div><div class="value ${p.stock <= p.min_stock ? 'neg' : ''}">${qtyFmt(p.stock)} ${p.unit}</div>
        <div class="hint">minimum: ${qtyFmt(p.min_stock)} ${p.unit}</div></div>
      <div class="card kpi"><div class="label">Zarezerwowane w zamówieniach</div><div class="value">${qtyFmt(p.reserved.qty)} ${p.unit}</div>
        <div class="hint">dostępne: <span class="${available < 0 ? 'overdue-text' : ''}">${qtyFmt(available)} ${p.unit}</span> · ${p.reserved.orders} zam.</div></div>
      <div class="card kpi"><div class="label">Wartość zapasu (zakup)</div><div class="value">${money(Math.round(p.stock * p.purchase_price))}</div></div>` : ''}
      <div class="card kpi"><div class="label">Cena sprzedaży netto</div><div class="value">${money(p.price_net)}</div>
        <div class="hint">${margin !== null ? `marża ${margin.toFixed(1).replace('.', ',')}% (zakup ${money(p.purchase_price)})` : 'brak ceny zakupu'}</div></div>
      <div class="card kpi"><div class="label">Sprzedaż - 12 miesięcy</div><div class="value">${money(p.sales.net)}</div>
        <div class="hint">${qtyFmt(p.sales.qty)} ${p.unit} · ${p.sales.clients} klient(ów)</div></div>
    </div>
    <div class="grid grid-2">
      <div class="card"><div class="card-head"><h2>Sprzedaż miesięczna (netto)</h2></div><div class="card-body">
        ${p.monthly.length ? html`<div class="hbars">${p.monthly.map((m) => html`<div class="hbar">
            <span class="hbar-label">${MONTHS[Number(m.month.slice(5)) - 1]} ${m.month.slice(2, 4)}</span>
            <span class="hbar-track"><span class="hbar-fill" data-w="${Math.max(1, Math.round((Math.max(0, m.net) / maxNet) * 100))}"></span></span>
            <span class="hbar-value">${money(m.net)}</span></div>`)}</div>`
          : html`<div class="empty-state small">Brak sprzedaży w ostatnich 12 miesiącach</div>`}
      </div></div>
      <div class="card"><div class="card-head"><h2>Dane</h2></div><div class="card-body">
        <dl class="props">
          <dt>Kod (SKU)</dt><dd class="mono">${p.sku}</dd>
          <dt>Jednostka</dt><dd>${p.unit}</dd>
          <dt>Cena netto / brutto</dt><dd>${money(p.price_net)} / ${money(p.price_net + (p.vat_rate > 0 ? Math.round((p.price_net * p.vat_rate) / 100) : 0))}</dd>
          <dt>Cena zakupu</dt><dd>${money(p.purchase_price)}</dd>
          <dt>Dodano</dt><dd>${fmtDate(p.created_at)}</dd>
          <dt>Opis</dt><dd>${p.description || '-'}</dd>
        </dl></div></div>
    </div>
    ${!p.is_service ? html`<div class="card mt"><div class="card-head"><h2>Ostatnie ruchy magazynowe</h2><a class="small" href="#/stock?product=${p.id}">Wszystkie →</a></div>
      ${table([
        { label: 'Data', render: (m) => fmtDateTime(m.created_at) },
        { label: 'Rodzaj', render: (m) => badge(LABELS.movement[m.kind], { in: 'success', out: 'warning', adjust: 'info' }[m.kind]) },
        { label: 'Ilość', cls: 'num', render: (m) => html`<strong>${m.kind === 'out' ? '-' : m.qty > 0 ? '+' : ''}${qtyFmt(Math.abs(m.qty))}</strong>` },
        { label: 'Stan po', cls: 'num', render: (m) => qtyFmt(m.stock_after) },
        { label: 'Dokument / uwagi', render: (m) => [m.ref, m.note].filter(Boolean).join(' · ') || '-' },
        { label: 'Użytkownik', render: (m) => m.user_name || '-' },
      ], p.movements, { empty: 'Brak ruchów' })}</div>` : ''}`);

  // Szerokości słupków przez CSSOM (CSP nie pozwala na atrybuty style)
  $$('[data-w]', el).forEach((x) => { x.style.width = `${x.dataset.w}%`; });
  const reload = () => renderProduct(el, ctx);
  $('[data-move]', el)?.addEventListener('click', async () => { if (await stockMove(p)) reload(); });
  $('[data-edit]', el)?.addEventListener('click', async () => { if (await editProduct(p)) reload(); });
}

/* ------------------------------ Przyjęcie dostawy (PZ) ------------------------------ */

export async function renderReceipt(el, ctx) {
  const [contractors, products] = await Promise.all([lookup('contractors'), lookup('products', { fresh: true })]);
  if (!ctx.isActive()) return;
  const goods = products.filter((p) => !p.is_service);
  const suppliers = contractors.filter((c) => c.kind !== 'client');
  const manager = can('manager');

  const rowHtml = (it = {}) => html`<tr>
    <td class="c-product" data-label="Produkt"><select data-f="product_id" aria-label="Produkt" required>
      <option value="">- wybierz towar -</option>
      ${goods.map((p) => html`<option value="${p.id}" ${String(p.id) === String(it.product_id ?? '') ? raw('selected') : ''}>${p.name} (${p.sku})</option>`)}</select></td>
    <td class="c-qty" data-label="Ilość"><input data-f="qty" inputmode="decimal" aria-label="Ilość" value="${it.qty ?? ''}" placeholder="0"></td>
    <td class="c-unit" data-label="J.m." data-unit>-</td>
    <td class="c-price" data-label="Cena zakupu netto"><input data-f="purchase_price" inputmode="decimal" aria-label="Cena zakupu netto" placeholder="0,00"></td>
    <td class="c-total" data-label="Wartość netto" data-total>-</td>
    <td class="c-del"><button type="button" class="icon-btn danger" data-remove aria-label="Usuń pozycję">${icon('trash')}</button></td>
  </tr>`;

  mount(el, html`
    <form id="receiptForm" novalidate>
      <div class="page-head">
        <div><h1>Przyjęcie dostawy (PZ)</h1><div class="sub">Przyjęcie wielu towarów na magazyn jednym dokumentem</div></div>
        <div class="actions"><a class="btn" href="#/stock">Historia ruchów</a><button class="btn btn-primary" type="submit">Przyjmij na magazyn</button></div>
      </div>
      ${goods.length ? '' : html`<div class="notice warn">Brak towarów w kartotece. ${manager ? html`<a href="#/products">Dodaj produkty</a>` : 'Poproś kierownika o dodanie produktów.'}</div>`}
      <div class="stack mt">
        <div class="card"><div class="card-body"><div class="form-grid cols-3">
          ${fields([
            { name: 'receipt_date', label: 'Data przyjęcia', type: 'date', required: true },
            { name: 'contractor_id', label: 'Dostawca', type: 'select', options: [['', '- brak -'], ...suppliers.map((c) => [c.id, c.name])] },
            { name: 'document_no', label: 'Nr dokumentu dostawcy (WZ / faktura)', max: 60 },
            { name: 'note', label: 'Uwagi', max: 200, full: true },
            ...(manager ? [
              { name: 'update_prices', label: 'Zaktualizuj ceny zakupu w kartotece', type: 'checkbox', full: true },
              { name: 'create_expense', label: 'Zarejestruj zakup w kosztach (kategoria „Towary”)', type: 'checkbox' },
              { name: 'expense_paid', label: 'Koszt już opłacony', type: 'checkbox' },
            ] : []),
          ], { receipt_date: todayStr(), update_prices: 1 })}
        </div></div></div>
        <div class="card"><div class="card-head"><h2>Pozycje</h2></div><div class="card-body">
          <div class="table-wrap"><table class="table items-table receipt-table">
            <thead><tr><th class="c-product">Towar</th><th class="c-qty">Ilość</th><th class="c-unit">J.m.</th><th class="c-price">Cena zakupu netto</th><th class="c-total right">Wartość</th><th class="c-del"></th></tr></thead>
            <tbody>${rowHtml()}</tbody></table></div>
          <button type="button" class="btn btn-sm" data-add>${icon('plus')} Dodaj pozycję</button>
          <div class="totals"><div class="k big">Wartość dostawy netto</div><div class="v big" data-sum>0,00 zł</div></div>
        </div></div>
      </div>
    </form>`);

  const form = $('#receiptForm', el);
  const tbody = $('tbody', form);
  const pmap = new Map(goods.map((p) => [String(p.id), p]));
  const recalc = () => {
    let sum = 0;
    $$('tr', tbody).forEach((tr) => {
      const p = pmap.get($('[data-f="product_id"]', tr).value);
      const qty = parseNum($('[data-f="qty"]', tr).value);
      const price = Math.round(parseNum($('[data-f="purchase_price"]', tr).value) * 100);
      const v = Math.round(qty * price);
      $('[data-unit]', tr).textContent = p ? p.unit : '-';
      $('[data-total]', tr).textContent = money(v);
      sum += v;
    });
    $('[data-sum]', form).textContent = money(sum);
  };
  form.addEventListener('input', recalc);
  form.addEventListener('change', (e) => {
    if (e.target.matches('[data-f="product_id"]')) {
      const p = pmap.get(e.target.value);
      const tr = e.target.closest('tr');
      if (p) {
        $('[data-f="purchase_price"]', tr).value = moneyInput(p.purchase_price);
        $('[data-f="qty"]', tr).focus();
      }
    }
    recalc();
  });
  form.addEventListener('click', (e) => {
    if (e.target.closest('[data-add]')) {
      tbody.insertAdjacentHTML('beforeend', rowHtml().toString());
      $('tr:last-child [data-f="product_id"]', tbody).focus();
    }
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      if ($$('tr', tbody).length > 1) rm.closest('tr').remove();
      else $$('input, select', rm.closest('tr')).forEach((i) => (i.value = ''));
      recalc();
    }
  });
  recalc();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    clearFormErrors(form);
    try {
      const d = readForm(form);
      const items = $$('tr', tbody).map((tr) => ({
        product_id: $('[data-f="product_id"]', tr).value,
        qty: $('[data-f="qty"]', tr).value.trim(),
        purchase_price: $('[data-f="purchase_price"]', tr).value.trim(),
      })).filter((it) => it.product_id || it.qty);
      const r = await api('/api/stock/receipt', {
        method: 'POST',
        body: {
          receipt_date: d.receipt_date, contractor_id: d.contractor_id, document_no: d.document_no, note: d.note,
          update_prices: d.update_prices || false, create_expense: d.create_expense || false, expense_paid: d.expense_paid || false, items,
        },
      });
      invalidateLookup('products');
      toast(`Przyjęto dostawę ${r.number} (${money(r.value_net)} netto)`);
      location.hash = '#/stock';
    } catch (err) {
      showFormError(form, err);
    } finally {
      btn.disabled = false;
    }
  });
}
