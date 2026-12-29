import { $, api, can, confirmDialog, fmtDate, fmtDateTime, html, icon, money, mount, parseNum, qtyFmt, showError, table, todayStr, toast } from '../core.js';
import { listPage } from '../list.js';

export function renderInventories(el) {
  listPage(el, {
    key: 'inventories',
    title: 'Inwentaryzacje',
    subtitle: 'Spisy z natury i wyrównania stanów magazynowych',
    endpoint: '/api/inventories',
    searchPlaceholder: 'Szukaj po numerze lub uwagach…',
    actions: can('manager') ? html`<a class="btn btn-primary" href="#/stock/inventory/new">${icon('clipboard')} Nowa inwentaryzacja</a>` : '',
    columns: [
      { label: 'Numer', render: (r) => html`<a href="#/stock/inventory/${r.id}" class="strong">${r.number}</a>` },
      { label: 'Data spisu', render: (r) => fmtDate(r.inv_date) },
      { label: 'Uwagi', render: (r) => r.note || '-' },
      { label: 'Policzono', cls: 'num', render: (r) => r.counted },
      { label: 'Różnice', cls: 'num', render: (r) => r.changed },
      { label: 'Wartość różnic', cls: 'num', render: (r) => html`<strong class="${r.diff_value < 0 ? 'neg-text' : ''}">${money(r.diff_value)}</strong>` },
      { label: 'Wykonał(a)', render: (r) => r.user_name || '-' },
    ],
    onRowClick: (r) => (location.hash = `#/stock/inventory/${r.id}`),
    empty: 'Nie przeprowadzono jeszcze inwentaryzacji',
  });
}

export async function renderInventoryForm(el, ctx) {
  const sheet = await api('/api/inventory/sheet');
  if (!ctx.isActive()) return;
  const counted = new Map(); // product_id -> wpisana ilość (tekst)

  mount(el, html`
    <div class="page-head no-print">
      <div><h1>Nowa inwentaryzacja</h1>
        <div class="sub">Wpisz policzone ilości. Puste pola = produkt nie był liczony (stan bez zmian).</div></div>
      <div class="actions">
        <a class="btn" href="#/stock/inventory">Anuluj</a>
        <button class="btn" type="button" data-print>${icon('print')} Drukuj arkusz spisu</button>
        <button class="btn btn-primary" type="button" data-save>${icon('check')} Zatwierdź inwentaryzację</button>
      </div>
    </div>
    <h1 class="print-only">Arkusz spisu z natury - ${fmtDate(todayStr())}</h1>
    <div class="card">
      <div class="toolbar no-print">
        <div class="search">${icon('search')}<input type="search" data-filter placeholder="Szukaj produktu…" aria-label="Szukaj produktu" maxlength="100"></div>
        <label class="field-inline">Data spisu <input type="date" data-date value="${todayStr()}"></label>
        <input data-note placeholder="Uwagi (np. spis roczny)" maxlength="300" aria-label="Uwagi">
        <span class="spacer"></span>
        <button class="btn btn-sm" type="button" data-fill title="Wpisz wszędzie ilość z systemu - potem popraw tylko różnice">Wpisz stany z systemu</button>
      </div>
      <div class="table-wrap"><table class="table inv-table">
        <thead><tr><th>Kod</th><th>Produkt</th><th class="num">Stan w systemie</th><th class="num">Policzono</th><th class="num">Różnica</th><th class="num no-print">Wartość różnicy</th></tr></thead>
        <tbody>${sheet.map((p) => html`<tr data-id="${p.id}">
          <td class="mono">${p.sku}</td><td>${p.name}</td>
          <td class="num">${qtyFmt(p.stock)} ${p.unit}</td>
          <td class="num"><input class="qty-input" inputmode="decimal" data-count="${p.id}" aria-label="Policzono: ${p.name}"></td>
          <td class="num" data-diff></td><td class="num no-print" data-val></td>
        </tr>`)}</tbody>
      </table></div>
      <div class="card-body"><div class="totals" data-sum></div></div>
    </div>`);

  const byId = new Map(sheet.map((p) => [String(p.id), p]));
  const sumBox = $('[data-sum]', el);
  const update = (input) => {
    const p = byId.get(input.dataset.count);
    const tr = input.closest('tr');
    const v = input.value.trim();
    if (v === '') {
      counted.delete(p.id);
      $('[data-diff]', tr).textContent = '';
      $('[data-val]', tr).textContent = '';
      tr.classList.remove('row-diff');
    } else {
      const n = parseNum(v);
      if (!Number.isFinite(n) || n < 0) { input.classList.add('invalid'); return; }
      input.classList.remove('invalid');
      counted.set(p.id, n);
      const diff = Math.round((n - p.stock) * 1000) / 1000;
      $('[data-diff]', tr).textContent = diff ? `${diff > 0 ? '+' : ''}${qtyFmt(diff)}` : '0';
      $('[data-val]', tr).textContent = diff ? money(Math.round(diff * p.purchase_price)) : '';
      tr.classList.toggle('row-diff', diff !== 0);
    }
    refreshSum();
  };
  const refreshSum = () => {
    let changed = 0;
    let value = 0;
    for (const [id, n] of counted) {
      const pp = byId.get(String(id));
      const diff = n - pp.stock;
      if (Math.abs(diff) > 0.0005) { changed++; value += Math.round(diff * pp.purchase_price); }
    }
    mount(sumBox, html`<div class="k">Policzono pozycji</div><div class="v">${counted.size} z ${sheet.length}</div>
      <div class="k">Pozycje z różnicą</div><div class="v">${changed}</div>
      <div class="k big">Wartość różnic (ceny zakupu)</div><div class="v big ${value < 0 ? 'neg-text' : ''}">${money(value)}</div>`);
  };

  el.addEventListener('input', (e) => { if (e.target.matches('[data-count]')) update(e.target); });
  el.addEventListener('keydown', (e) => {
    // Enter przechodzi do następnego pola - szybkie wpisywanie z arkusza
    if (e.key === 'Enter' && e.target.matches('[data-count]')) {
      e.preventDefault();
      const all = [...el.querySelectorAll('tr:not(.hidden) [data-count]')];
      all[all.indexOf(e.target) + 1]?.focus();
    }
  });
  $('[data-filter]', el).addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    el.querySelectorAll('tbody tr').forEach((tr) => {
      const p = byId.get(tr.dataset.id);
      tr.classList.toggle('hidden', !!q && !`${p.sku} ${p.name}`.toLowerCase().includes(q));
    });
  });
  $('[data-fill]', el).addEventListener('click', () => {
    el.querySelectorAll('[data-count]').forEach((i) => {
      if (i.value.trim() === '') { i.value = String(byId.get(i.dataset.count).stock).replace('.', ','); update(i); }
    });
  });
  $('[data-print]', el).addEventListener('click', () => window.print());
  refreshSum();

  $('[data-save]', el).addEventListener('click', async (e) => {
    const btn = e.currentTarget; // po await zdarzenie nie ma już currentTarget
    if (el.querySelector('[data-count].invalid')) return toast('Popraw błędne ilości (zaznaczone na czerwono)', 'error');
    if (!counted.size) return toast('Wpisz policzoną ilość przynajmniej jednego produktu', 'info');
    const changed = [...counted].filter(([id, n]) => Math.abs(n - byId.get(String(id)).stock) > 0.0005).length;
    if (!(await confirmDialog(`Zatwierdzić inwentaryzację? Stany ${changed} produktów zostaną wyrównane do policzonych ilości.`, { confirmLabel: 'Zatwierdź' }))) return;
    btn.disabled = true;
    try {
      const res = await api('/api/inventories', {
        method: 'POST',
        body: { inv_date: $('[data-date]', el).value, note: $('[data-note]', el).value, items: [...counted].map(([product_id, n]) => ({ product_id, counted: n })) },
      });
      toast(`Zatwierdzono ${res.number}: ${res.changed} korekt stanów`);
      location.hash = `#/stock/inventory/${res.id}`;
    } catch (err) { showError(err); btn.disabled = false; }
  });
}

export async function renderInventory(el, ctx) {
  const v = await api(`/api/inventories/${ctx.params.id}`);
  if (!ctx.isActive()) return;
  ctx.setTitle(v.number);
  mount(el, html`
    <div class="page-head">
      <div><h1>Inwentaryzacja ${v.number}</h1>
        <div class="sub">Spis z ${fmtDate(v.inv_date)} · zatwierdził(a) ${v.user_name || '-'} ${fmtDateTime(v.created_at)}${v.note ? ` · ${v.note}` : ''}</div></div>
      <div class="actions"><a class="btn" href="#/stock/inventory">← Lista</a>
        <button class="btn" type="button" data-print>${icon('print')} Drukuj protokół</button></div>
    </div>
    <div class="kpis">
      <div class="card kpi"><div class="label">Policzono pozycji</div><div class="value">${v.counted}</div></div>
      <div class="card kpi"><div class="label">Pozycje z różnicą</div><div class="value">${v.changed}</div></div>
      <div class="card kpi"><div class="label">Wartość różnic</div><div class="value ${v.diff_value < 0 ? 'neg' : 'pos'}">${money(v.diff_value)}</div><div class="hint">w cenach zakupu</div></div>
    </div>
    <div class="card"><div class="card-head"><h2>Różnice inwentaryzacyjne</h2></div>
      ${table([
        { label: 'Kod', render: (i) => html`<span class="mono">${i.sku}</span>` },
        { label: 'Produkt', render: (i) => html`<a href="#/products/${i.product_id}">${i.name}</a>` },
        { label: 'Stan przed', cls: 'num', render: (i) => `${qtyFmt(i.before)} ${i.unit}` },
        { label: 'Policzono', cls: 'num', render: (i) => `${qtyFmt(i.counted)} ${i.unit}` },
        { label: 'Różnica', cls: 'num', render: (i) => html`<strong class="${i.diff < 0 ? 'neg-text' : ''}">${i.diff > 0 ? '+' : ''}${qtyFmt(i.diff)}</strong>` },
        { label: 'Wartość', cls: 'num', render: (i) => money(Math.round(i.diff * i.purchase_price)) },
      ], v.items, { empty: 'Brak różnic - stany zgodne z systemem' })}
    </div>
    <div class="signs print-only"><div>Spisujący</div><div>Zatwierdzający</div></div>`);
  $('[data-print]', el).addEventListener('click', () => window.print());
}

