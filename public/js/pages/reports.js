import { $, $$, api, plural, dateStr, downloadCsv, csvMoney, html, icon, money, mount, qtyFmt, showError, table, vatLabel, todayStr } from '../core.js';

const MONTHS = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];
const monthLabel = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1).replace('.', ',')}%` : '—');

function presets() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const q = Math.floor(m / 3);
  return [
    ['month', 'Ten miesiąc', dateStr(new Date(y, m, 1)), todayStr()],
    ['prev', 'Poprzedni miesiąc', dateStr(new Date(y, m - 1, 1)), dateStr(new Date(y, m, 0))],
    ['quarter', 'Ten kwartał', dateStr(new Date(y, q * 3, 1)), todayStr()],
    ['year', 'Ten rok', dateStr(new Date(y, 0, 1)), todayStr()],
    ['lastyear', 'Poprzedni rok', dateStr(new Date(y - 1, 0, 1)), dateStr(new Date(y - 1, 11, 31))],
  ];
}

let range = null;

export async function renderReports(el, ctx) {
  const ps = presets();
  if (!range) range = { from: ps[0][2], to: ps[0][3] };

  mount(el, html`
    <div class="page-head">
      <div><h1>Raporty</h1><div class="sub">Sprzedaż, koszty, marża, VAT, należności i najlepsi klienci</div></div>
      <div class="actions"><button class="btn" data-print type="button">${icon('print')} Drukuj</button>
        <button class="btn" data-csv type="button">${icon('download')} CSV</button>
        <button class="btn" data-register="sales" type="button" title="Rejestr sprzedaży VAT za wybrany okres – dla księgowości">${icon('download')} Rejestr sprzedaży</button>
        <button class="btn" data-register="purchases" type="button" title="Rejestr zakupów (koszty) za wybrany okres – dla księgowości">${icon('download')} Rejestr zakupów</button></div>
    </div>
    <div class="card no-print"><div class="toolbar">
      ${ps.map(([k, label]) => html`<button class="btn btn-sm" type="button" data-preset="${k}">${label}</button>`)}
      <span class="spacer"></span>
      <label class="sr-only" for="rf">Od</label><input type="date" id="rf" value="${range.from}">
      <span>–</span>
      <label class="sr-only" for="rt">Do</label><input type="date" id="rt" value="${range.to}">
      <button class="btn btn-primary btn-sm" type="button" data-apply>Pokaż</button>
    </div></div>
    <div id="report" class="mt"></div>`);

  const out = $('#report', el);
  let last = null;

  async function load() {
    try {
      const r = await api('/api/reports', { query: range });
      if (!ctx.isActive()) return;
      last = r;
      const agingTotal = r.aging.current + r.aging.d30 + r.aging.d60 + r.aging.d90 + r.aging.d90plus;
      const maxMonth = Math.max(1, ...r.monthly.flatMap((m) => [m.sales, m.expenses]));
      mount(out, html`
        <p class="muted small print-only">Okres: ${r.from} – ${r.to}</p>
        <div class="kpis">
          <div class="card kpi"><div class="label">Sprzedaż netto</div><div class="value">${money(r.sales.net)}</div>
            <div class="hint">${r.sales.n} ${plural(r.sales.n, 'faktura', 'faktury', 'faktur')}${r.sales.corrections ? ` + ${r.sales.corrections} kor.` : ''} · brutto ${money(r.sales.gross)}</div></div>
          <div class="card kpi"><div class="label">Koszty netto</div><div class="value">${money(r.expenses.net)}</div><div class="hint">${r.expenses.n} ${plural(r.expenses.n, 'pozycja', 'pozycje', 'pozycji')} · brutto ${money(r.expenses.gross)}</div></div>
          <div class="card kpi"><div class="label">Wynik netto</div><div class="value ${r.profit_net < 0 ? 'neg' : 'pos'}">${money(r.profit_net)}</div><div class="hint">sprzedaż − koszty · rentowność ${pct(r.profit_net, r.sales.net)}</div></div>
          <div class="card kpi"><div class="label">Marża na towarach</div><div class="value">${money(r.margin.value)}</div><div class="hint">${pct(r.margin.value, r.margin.net)} od sprzedaży towarów ${money(r.margin.net)} (wg aktualnych cen zakupu)</div></div>
          <div class="card kpi"><div class="label">VAT należny − naliczony</div><div class="value">${money(r.vat_due)}</div><div class="hint">${money(r.sales.vat)} − ${money(r.expenses.vat)} (szacunek)</div></div>
          <div class="card kpi"><div class="label">Wpływy w okresie</div><div class="value">${money(r.received)}</div><div class="hint">z faktur okresu nieopłacone: ${money(r.sales.unpaid)}</div></div>
        </div>

        <div class="card mb"><div class="card-head"><h2>Zestawienie miesięczne (netto)</h2>
          <div class="legend"><span><i class="s1"></i>Sprzedaż</span><span><i class="s2"></i>Koszty</span></div></div>
          ${table([
            { label: 'Miesiąc', render: (m) => monthLabel(m.month) },
            { label: 'Sprzedaż / koszty', render: (m) => html`<div class="dbar"><span class="s1" data-w="${Math.round((Math.max(0, m.sales) / maxMonth) * 100)}"></span><span class="s2" data-w="${Math.round((m.expenses / maxMonth) * 100)}"></span></div>` },
            { label: 'Sprzedaż', cls: 'num', render: (m) => money(m.sales) },
            { label: 'Koszty', cls: 'num', render: (m) => money(m.expenses) },
            { label: 'Wynik', cls: 'num', render: (m) => html`<span class="${m.sales - m.expenses < 0 ? 'neg-text' : ''}">${money(m.sales - m.expenses)}</span>` },
          ], r.monthly)}</div>

        <div class="grid grid-2">
          <div class="card"><div class="card-head"><h2>Wiekowanie należności</h2><span class="muted small">stan na dziś</span></div>
            ${table([
              { label: 'Przedział', render: (x) => x[0] },
              { label: 'Kwota', cls: 'num', render: (x) => html`<span class="${x[2] && x[1] ? 'overdue-text' : ''}">${money(x[1])}</span>` },
              { label: 'Udział', cls: 'num', render: (x) => pct(x[1], agingTotal) },
            ], [['W terminie', r.aging.current, false], ['1–30 dni po terminie', r.aging.d30, true], ['31–60 dni', r.aging.d60, true],
              ['61–90 dni', r.aging.d90, true], ['Powyżej 90 dni', r.aging.d90plus, true]], { cards: false })}
            <div class="card-body"><div class="totals"><div class="k big">Razem należności</div><div class="v big">${money(agingTotal)}</div></div></div></div>
          <div class="card"><div class="card-head"><h2>Najwięksi dłużnicy</h2><span class="muted small">po terminie, stan na dziś</span></div>
            ${table([
              { label: 'Kontrahent', render: (x) => html`<a href="#/contractors/${x.id}">${x.name}</a>` },
              { label: 'Faktur', cls: 'num', render: (x) => x.n },
              { label: 'Maks. opóźnienie', cls: 'num', render: (x) => `${x.max_days} dni` },
              { label: 'Kwota', cls: 'num', render: (x) => html`<a class="overdue-text" href="#/contractors/${x.id}/reminder" title="Wezwanie do zapłaty">${money(x.gross)}</a>` },
            ], r.debtors, { empty: 'Brak przeterminowanych należności 🎉' })}</div>
          <div class="card"><div class="card-head"><h2>Najlepsi klienci</h2></div>
            ${table([
              { label: 'Klient', render: (x) => html`<a href="#/contractors/${x.id}">${x.name}</a>` },
              { label: 'Faktur', cls: 'num', render: (x) => x.n },
              { label: 'Netto', cls: 'num', render: (x) => money(x.net) },
              { label: 'Udział', cls: 'num', render: (x) => pct(x.net, r.sales.net) },
            ], r.top_clients, { empty: 'Brak sprzedaży w tym okresie' })}</div>
          <div class="card"><div class="card-head"><h2>Najlepiej sprzedające się pozycje</h2></div>
            ${table([
              { label: 'Pozycja', render: (x) => x.name },
              { label: 'Ilość', cls: 'num', render: (x) => `${qtyFmt(x.qty)} ${x.unit}` },
              { label: 'Netto', cls: 'num', render: (x) => money(x.net) },
              { label: 'Marża', cls: 'num', render: (x) => (x.cost ? `${money(x.net - Math.round(x.cost))}` : '—') },
            ], r.top_products, { empty: 'Brak sprzedaży w tym okresie' })}</div>
          <div class="card"><div class="card-head"><h2>VAT należny (sprzedaż)</h2></div>
            ${table([
              { label: 'Stawka', render: (x) => vatLabel(x.vat_rate) },
              { label: 'Netto', cls: 'num', render: (x) => money(x.net) },
              { label: 'VAT', cls: 'num', render: (x) => money(x.vat) },
              { label: 'Brutto', cls: 'num', render: (x) => money(x.gross) },
            ], r.vat_sales, { empty: 'Brak danych' })}</div>
          <div class="card"><div class="card-head"><h2>VAT naliczony (koszty)</h2></div>
            ${table([
              { label: 'Stawka', render: (x) => vatLabel(x.vat_rate) },
              { label: 'Netto', cls: 'num', render: (x) => money(x.net) },
              { label: 'VAT', cls: 'num', render: (x) => money(x.vat) },
              { label: 'Brutto', cls: 'num', render: (x) => money(x.gross) },
            ], r.vat_expenses, { empty: 'Brak kosztów' })}</div>
          <div class="card"><div class="card-head"><h2>Koszty wg kategorii</h2></div>
            ${table([
              { label: 'Kategoria', render: (x) => x.category },
              { label: 'Pozycji', cls: 'num', render: (x) => x.n },
              { label: 'Netto', cls: 'num', render: (x) => money(x.net) },
              { label: 'Udział', cls: 'num', render: (x) => pct(x.net, r.expenses.net) },
            ], r.expense_categories, { empty: 'Brak kosztów' })}</div>
        </div>`);
      $$('[data-w]', out).forEach((x) => { x.style.width = `${x.dataset.w}%`; });
    } catch (err) { showError(err); }
  }

  el.addEventListener('click', (e) => {
    const p = e.target.closest('[data-preset]');
    if (p) {
      const [, , from, to] = ps.find(([k]) => k === p.dataset.preset);
      range = { from, to };
      $('#rf', el).value = from;
      $('#rt', el).value = to;
      load();
    }
    if (e.target.closest('[data-apply]')) {
      range = { from: $('#rf', el).value, to: $('#rt', el).value };
      load();
    }
    if (e.target.closest('[data-print]')) window.print();
    const regBtn = e.target.closest('[data-register]');
    if (regBtn) exportRegister(regBtn.dataset.register, { from: $('#rf', el).value, to: $('#rt', el).value });
    if (e.target.closest('[data-csv]') && last) {
      downloadCsv(`raport-${last.from}-${last.to}.csv`, [
        { Pozycja: 'Okres', Wartość: `${last.from} – ${last.to}` },
        { Pozycja: 'Sprzedaż netto', Wartość: csvMoney(last.sales.net) },
        { Pozycja: 'Sprzedaż VAT', Wartość: csvMoney(last.sales.vat) },
        { Pozycja: 'Sprzedaż brutto', Wartość: csvMoney(last.sales.gross) },
        { Pozycja: 'Koszty netto', Wartość: csvMoney(last.expenses.net) },
        { Pozycja: 'Koszty VAT', Wartość: csvMoney(last.expenses.vat) },
        { Pozycja: 'Koszty brutto', Wartość: csvMoney(last.expenses.gross) },
        { Pozycja: 'Wynik netto', Wartość: csvMoney(last.profit_net) },
        { Pozycja: 'Marża na towarach', Wartość: csvMoney(last.margin.value) },
        { Pozycja: 'VAT do zapłaty (szac.)', Wartość: csvMoney(last.vat_due) },
        { Pozycja: 'Wpływy w okresie', Wartość: csvMoney(last.received) },
        ...last.monthly.map((m) => ({ Pozycja: `Miesiąc ${m.month}: sprzedaż / koszty`, Wartość: `${csvMoney(m.sales)} / ${csvMoney(m.expenses)}` })),
        ...last.top_clients.map((c) => ({ Pozycja: `Klient: ${c.name}`, Wartość: csvMoney(c.net) })),
        ...last.expense_categories.map((c) => ({ Pozycja: `Koszty: ${c.category}`, Wartość: csvMoney(c.net) })),
      ]);
    }
  });
  load();
}

/** Rejestr VAT do pliku CSV (otwiera się w Excelu) – kolumny netto/VAT dla każdej stawki. */
async function exportRegister(type, { from, to }) {
  try {
    const r = await api('/api/reports/vat-register', { query: { type, from, to } });
    const rl = (k) => (Number(k) < 0 ? 'zw' : `${k}%`);
    const row = (x) => {
      const o = type === 'sales'
        ? { Lp: x.lp, 'Numer dokumentu': x.number, Rodzaj: x.kind === 'correction' ? `Korekta do ${x.corrected_number || ''}` : 'Faktura', 'Data wystawienia': x.issue_date, 'Data sprzedaży': x.sale_date, Nabywca: x.name, NIP: x.nip }
        : { Lp: x.lp, 'Data': x.issue_date, 'Numer dokumentu': x.number, Dostawca: x.name, NIP: x.nip, Opis: x.description, Kategoria: x.category };
      for (const k of r.rates) {
        o[`Netto ${rl(k)}`] = csvMoney(x.rates[k].net);
        if (k > 0) o[`VAT ${rl(k)}`] = csvMoney(x.rates[k].vat);
      }
      Object.assign(o, { 'Razem netto': csvMoney(x.net), 'Razem VAT': csvMoney(x.vat), 'Razem brutto': csvMoney(x.gross) });
      return o;
    };
    if (!r.rows.length) return downloadCsv('x', []);
    const rows = r.rows.map(row);
    const sum = row({ lp: '', number: 'RAZEM', name: '', nip: '', issue_date: '', sale_date: '', description: '', category: '', kind: 'normal', ...r.totals });
    if (type === 'sales') sum.Rodzaj = '';
    downloadCsv(`rejestr-${type === 'sales' ? 'sprzedazy' : 'zakupow'}-${from}-${to}.csv`, [...rows, sum]);
  } catch (err) { showError(err); }
}
