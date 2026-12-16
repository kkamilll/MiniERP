import { $, $$, calcLine, html, icon, money, moneyInput, mount, parseNum, raw, VAT_OPTIONS, vatLabel, qtyFmt } from './core.js';

/** Edytor pozycji zamówienia/faktury z podglądem sum na żywo. */
export function itemsEditor(container, items, products, { onChange } = {}) {
  const pmap = new Map(products.map((p) => [String(p.id), p]));

  const productOptions = (it) => {
    const opts = products.map((p) => html`<option value="${p.id}" ${String(p.id) === String(it.product_id ?? '') ? raw('selected') : ''}>${p.name} (${p.sku})</option>`);
    // Produkt mógł zostać dezaktywowany – zachowujemy powiązanie
    if (it.product_id && !pmap.has(String(it.product_id))) {
      opts.unshift(html`<option value="${it.product_id}" selected>${it.name} (archiwalny)</option>`);
    }
    return opts;
  };

  const rowHtml = (it = {}) => html`<tr>
    <td class="c-product" data-label="Produkt z kartoteki"><select data-f="product_id" aria-label="Produkt">
      <option value="">— pozycja ręczna —</option>${productOptions(it)}</select></td>
    <td class="c-name" data-label="Nazwa"><input data-f="name" value="${it.name ?? ''}" maxlength="200" aria-label="Nazwa pozycji" placeholder="Nazwa towaru lub usługi"></td>
    <td class="c-qty" data-label="Ilość"><input data-f="qty" inputmode="decimal" value="${it.qty != null ? String(it.qty).replace('.', ',') : '1'}" aria-label="Ilość"></td>
    <td class="c-unit" data-label="J.m."><input data-f="unit" value="${it.unit ?? 'szt.'}" maxlength="20" aria-label="Jednostka"></td>
    <td class="c-price" data-label="Cena netto"><input data-f="price_net" inputmode="decimal" value="${it.price_net != null ? moneyInput(it.price_net) : ''}" aria-label="Cena netto" placeholder="0,00"></td>
    <td class="c-vat" data-label="VAT"><select data-f="vat_rate" aria-label="Stawka VAT">${VAT_OPTIONS.map(([v, l]) =>
      html`<option value="${v}" ${Number(it.vat_rate ?? 23) === v ? raw('selected') : ''}>${l}</option>`)}</select></td>
    <td class="c-total" data-label="Wartość brutto" data-total>—</td>
    <td class="c-del"><button type="button" class="icon-btn danger" data-remove aria-label="Usuń pozycję" title="Usuń pozycję">${icon('trash')}</button></td>
  </tr>`;

  mount(container, html`
    <div class="table-wrap"><table class="table items-table">
      <thead><tr><th class="c-product">Produkt</th><th class="c-name">Nazwa</th><th class="c-qty">Ilość</th><th class="c-unit">J.m.</th>
        <th class="c-price">Cena netto</th><th class="c-vat">VAT</th><th class="c-total right">Brutto</th><th class="c-del"></th></tr></thead>
      <tbody>${(items.length ? items : [{}]).map(rowHtml)}</tbody>
    </table></div>
    <button type="button" class="btn btn-sm" data-add>${icon('plus')} Dodaj pozycję</button>
    <div class="totals" data-totals></div>`);

  const tbody = $('tbody', container);

  const readRow = (tr) => {
    const get = (f) => $(`[data-f="${f}"]`, tr).value;
    return {
      product_id: get('product_id') || null,
      name: get('name').trim(),
      qty: get('qty').trim(),
      unit: get('unit').trim() || 'szt.',
      price_net: get('price_net').trim(),
      vat_rate: Number(get('vat_rate')),
    };
  };

  const recalc = () => {
    const sums = { net: 0, vat: 0, gross: 0 };
    const byRate = new Map();
    $$('tr', tbody).forEach((tr) => {
      const it = readRow(tr);
      const l = calcLine(parseNum(it.qty), Math.round(parseNum(it.price_net) * 100), it.vat_rate);
      $('[data-total]', tr).textContent = money(l.gross);
      sums.net += l.net; sums.vat += l.vat; sums.gross += l.gross;
      const r = byRate.get(it.vat_rate) || { net: 0, vat: 0 };
      r.net += l.net; r.vat += l.vat;
      byRate.set(it.vat_rate, r);
    });
    mount($('[data-totals]', container), html`
      ${[...byRate.entries()].filter(([, r]) => r.net).map(([rate, r]) => html`<div class="k small">VAT ${vatLabel(rate)} (od ${money(r.net)})</div><div class="v small">${money(r.vat)}</div>`)}
      <div class="k">Razem netto</div><div class="v">${money(sums.net)}</div>
      <div class="k">VAT</div><div class="v">${money(sums.vat)}</div>
      <div class="k big">Razem brutto</div><div class="v big">${money(sums.gross)}</div>`);
    onChange?.(sums);
  };

  container.addEventListener('input', recalc);
  container.addEventListener('change', (e) => {
    if (e.target.matches('[data-f="product_id"]')) {
      const p = pmap.get(e.target.value);
      const tr = e.target.closest('tr');
      if (p) {
        $('[data-f="name"]', tr).value = p.name;
        $('[data-f="unit"]', tr).value = p.unit;
        $('[data-f="price_net"]', tr).value = moneyInput(p.price_net);
        $('[data-f="vat_rate"]', tr).value = String(p.vat_rate);
        if (!p.is_service) $('[data-f="qty"]', tr).title = `Na stanie: ${qtyFmt(p.stock)} ${p.unit}`;
      }
    }
    recalc();
  });
  container.addEventListener('click', (e) => {
    if (e.target.closest('[data-add]')) {
      tbody.insertAdjacentHTML('beforeend', rowHtml({}).toString());
      $('tr:last-child [data-f="product_id"]', tbody).focus();
      recalc();
    }
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      if ($$('tr', tbody).length > 1) rm.closest('tr').remove();
      else $$('input', rm.closest('tr')).forEach((i) => (i.value = i.dataset.f === 'qty' ? '1' : i.dataset.f === 'unit' ? 'szt.' : ''));
      recalc();
    }
  });
  recalc();

  return {
    getItems: () => $$('tr', tbody).map(readRow).filter((it) => it.name || it.price_net || it.product_id),
    /** Zastępuje wszystkie pozycje (pusta lista = jeden pusty wiersz). */
    setItems: (list) => {
      mount(tbody, html`${(list.length ? list : [{}]).map(rowHtml)}`);
      recalc();
    },
  };
}

/** Tabela pozycji tylko do odczytu. */
export function itemsTable(items, { empty = 'Brak pozycji' } = {}) {
  if (!items.length) return html`<div class="empty-state small">${empty}</div>`;
  return html`<div class="table-wrap"><table class="table cards">
    <thead><tr><th>Lp.</th><th>Nazwa</th><th class="right">Ilość</th><th class="right">Cena netto</th><th class="right">VAT</th><th class="right">Netto</th><th class="right">Brutto</th></tr></thead>
    <tbody>${items.map((it, i) => {
      const l = calcLine(it.qty, it.price_net, it.vat_rate);
      return html`<tr><td data-label="Lp.">${i + 1}</td><td data-label="Nazwa" class="strong">${it.name}</td>
        <td data-label="Ilość" class="num">${qtyFmt(it.qty)} ${it.unit}</td><td data-label="Cena netto" class="num">${money(it.price_net)}</td>
        <td data-label="VAT" class="num">${vatLabel(it.vat_rate)}</td><td data-label="Netto" class="num">${money(l.net)}</td><td data-label="Brutto" class="num">${money(l.gross)}</td></tr>`;
    })}</tbody></table></div>`;
}
