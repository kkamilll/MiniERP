import { $, $$, api, plural, compactMoney, fmtDate, html, icon, LABELS, money, mount, orderBadge, priorityBadge, qtyFmt, raw, state, todayStr } from '../core.js';

const MONTHS = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];
const monthLabel = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;

/** Słupek z zaokrągloną górą (4px) zakotwiczony przy osi. */
function barPath(x, y, w, h) {
  if (h <= 0) return '';
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function niceMax(v) {
  if (v <= 0) return 100000;
  const exp = 10 ** Math.floor(Math.log10(v));
  const n = v / exp;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * exp;
}

function salesChart(series) {
  const W = 640;
  const H = 240;
  const m = { t: 10, r: 8, b: 26, l: 56 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const max = niceMax(Math.max(...series.flatMap((s) => [s.sales, s.expenses])));
  const y = (v) => m.t + ih - (v / max) * ih;
  const group = iw / series.length;
  const bw = Math.min(26, (group * 0.6) / 2);
  const gap = 2;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);

  let svg = '';
  for (const t of ticks) {
    svg += `<line class="${t === 0 ? 'baseline' : 'gridline'}" x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}"/>`;
    svg += `<text class="tick" x="${m.l - 8}" y="${y(t) + 4}" text-anchor="end">${compactMoney(t)}</text>`;
  }
  series.forEach((s, i) => {
    const cx = m.l + group * i + group / 2;
    const x1 = cx - bw - gap / 2;
    const x2 = cx + gap / 2;
    svg += `<path class="bar-s1" d="${barPath(x1, y(s.sales), bw, m.t + ih - y(s.sales))}"/>`;
    svg += `<path class="bar-s2" d="${barPath(x2, y(s.expenses), bw, m.t + ih - y(s.expenses))}"/>`;
    svg += `<text class="tick" x="${cx}" y="${H - 6}" text-anchor="middle">${monthLabel(s.month)}</text>`;
    svg += `<rect class="hit" data-i="${i}" x="${m.l + group * i}" y="${m.t}" width="${group}" height="${ih}"/>`;
  });
  // SVG zbudowany wyłącznie z liczb i stałych etykiet – bez danych użytkownika
  return raw(`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sprzedaż i koszty netto w ostatnich 6 miesiącach">${svg}</svg>`);
}

function bindChart(container, series) {
  const tip = $('.chart-tip', container);
  const show = (rect) => {
    const i = Number(rect.dataset.i);
    const s = series[i];
    $$('.hit', container).forEach((r) => r.classList.toggle('on', r === rect));
    mount(tip, html`<div><strong>${monthLabel(s.month)}</strong></div>
      <div class="row"><span><i class="s1"></i>Sprzedaż netto</span><b>${money(s.sales)}</b></div>
      <div class="row"><span><i class="s2"></i>Koszty netto</span><b>${money(s.expenses)}</b></div>
      <div class="row"><span>Wynik</span><b>${money(s.sales - s.expenses)}</b></div>`);
    const box = container.getBoundingClientRect();
    const rb = rect.getBoundingClientRect();
    tip.style.left = `${Math.min(Math.max(rb.left - box.left + rb.width / 2, 90), box.width - 90)}px`;
    tip.style.top = `${rb.top - box.top + 20}px`;
    tip.classList.remove('hidden');
  };
  const hide = () => { tip.classList.add('hidden'); $$('.hit', container).forEach((r) => r.classList.remove('on')); };
  $$('.hit', container).forEach((r) => {
    r.addEventListener('mouseenter', () => show(r));
    r.addEventListener('click', () => show(r));
  });
  $('svg', container).addEventListener('mouseleave', hide);
}

export async function renderDashboard(el, ctx) {
  const d = await api('/api/dashboard');
  if (!ctx.isActive()) return;
  const f = d.finance;
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Dzień dobry' : hour < 18 ? 'Witaj' : 'Dobry wieczór';
  const today = todayStr();

  mount(el, html`
    <div class="page-head">
      <div><h1>${greet}, ${state.user.full_name.split(' ')[0]}</h1>
        <div class="sub">${new Date().toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div></div>
      <div class="actions">
        <a class="btn" href="#/tasks">${icon('check')} Zadania</a>
        <a class="btn btn-primary" href="#/orders/new">${icon('plus')} Nowe zamówienie</a>
      </div>
    </div>

    ${f ? html`
    <div class="kpis">
      <div class="card kpi"><div class="label">${icon('money')} Sprzedaż netto (ten miesiąc)</div>
        <div class="value">${money(f.month_sales.net)}</div><div class="hint">${f.month_sales.n} ${plural(f.month_sales.n, 'faktura', 'faktury', 'faktur')} · brutto ${money(f.month_sales.gross)}</div></div>
      <div class="card kpi"><div class="label">${icon('wallet')} Koszty netto (ten miesiąc)</div>
        <div class="value">${money(f.month_expenses.net)}</div><div class="hint">brutto ${money(f.month_expenses.gross)}</div></div>
      <div class="card kpi"><div class="label">${icon('chart')} Wynik netto (ten miesiąc)</div>
        <div class="value ${f.month_sales.net - f.month_expenses.net < 0 ? 'neg' : 'pos'}">${money(f.month_sales.net - f.month_expenses.net)}</div>
        <div class="hint">sprzedaż − koszty</div></div>
      <div class="card kpi"><div class="label">${icon('alert')} Należności</div>
        <a class="value" href="#/invoices">${money(f.unpaid.gross)}</a>
        <div class="hint">${f.unpaid.n} ${plural(f.unpaid.n, 'nieopłacona', 'nieopłacone', 'nieopłaconych')}${f.overdue.n ? html` · <span class="overdue-text">${f.overdue.n} po terminie (${money(f.overdue.gross)})</span>` : ''}</div></div>
      <div class="card kpi"><div class="label">${icon('wallet')} Zobowiązania (koszty)</div>
        <a class="value" href="#/expenses">${money(f.payables.gross)}</a>
        <div class="hint">${f.payables.n} do zapłaty${f.payables.overdue ? html` · <span class="overdue-text">${f.payables.overdue} po terminie</span>` : ''} · wpływy w mies.: ${money(f.month_received.gross)}</div></div>
      <div class="card kpi"><div class="label">${icon('cash')} Stan kasy</div>
        <a class="value" href="#/cash">${money(f.cash_balance)}</a>
        <div class="hint">${f.recurring_due ? html`<a href="#/recurring">${f.recurring_due} ${plural(f.recurring_due, 'faktura cykliczna', 'faktury cykliczne', 'faktur cyklicznych')} w ciągu 7 dni</a>` : html`<a href="#/calendar">Zobacz kalendarz terminów</a>`}</div></div>
    </div>` : html`
    <div class="kpis">
      <div class="card kpi"><div class="label">${icon('cart')} Otwarte zamówienia</div><div class="value">${d.open_orders.n}</div></div>
      <div class="card kpi"><div class="label">${icon('check')} Moje zadania</div><div class="value">${d.tasks.length}</div></div>
      <div class="card kpi"><div class="label">${icon('alert')} Niski stan</div><div class="value">${d.low_stock.length}</div></div>
      <div class="card kpi"><div class="label">${icon('building')} Kontrahenci</div><div class="value">${d.counts.contractors}</div></div>
    </div>`}

    <div class="grid grid-2">
      ${f ? html`
      <div class="card">
        <div class="card-head"><h2>Sprzedaż vs koszty (netto)</h2><span class="muted small">ostatnie 6 miesięcy</span></div>
        <div class="card-body">
          <div class="legend"><span><i class="s1"></i>Sprzedaż</span><span><i class="s2"></i>Koszty</span></div>
          <div class="chart" id="salesChart">${salesChart(f.series)}<div class="chart-tip hidden" role="status"></div></div>
          <details class="data-table"><summary>Pokaż dane w tabeli</summary>
            <div class="table-wrap"><table class="table">
              <thead><tr><th>Miesiąc</th><th class="right">Sprzedaż</th><th class="right">Koszty</th><th class="right">Wynik</th></tr></thead>
              <tbody>${f.series.map((s) => html`<tr><td>${monthLabel(s.month)}</td><td class="num">${money(s.sales)}</td><td class="num">${money(s.expenses)}</td><td class="num">${money(s.sales - s.expenses)}</td></tr>`)}</tbody>
            </table></div></details>
        </div>
      </div>` : ''}

      <div class="card">
        <div class="card-head"><h2>Moje zadania</h2><a href="#/tasks" class="small">Wszystkie →</a></div>
        ${d.tasks.length ? html`<ul class="list">${d.tasks.map((t) => html`
          <li><div><div class="primary">${t.title}</div>
            <div class="meta">${t.due_date ? html`<span class="${t.overdue ? 'overdue-text' : ''}">Termin: ${fmtDate(t.due_date)}</span>` : 'Bez terminu'} · ${LABELS.taskStatus[t.status]}</div></div>
            ${priorityBadge(t.priority)}</li>`)}</ul>`
        : html`<div class="empty-state">Brak otwartych zadań. 🎉</div>`}
      </div>

      ${f ? html`
      <div class="card">
        <div class="card-head"><h2>Faktury po terminie</h2><a href="#/invoices" class="small">Faktury →</a></div>
        ${f.overdue_list.length ? html`<ul class="list">${f.overdue_list.map((i) => html`
          <li><div><a class="primary" href="#/invoices/${i.id}">${i.number}</a><div class="meta"><a href="#/contractors/${i.contractor_id}">${i.contractor_name}</a></div></div>
            <div class="right"><div class="strong">${money(i.total_gross)}</div><div class="meta overdue-text">${i.days} dni po terminie</div></div></li>`)}</ul>`
        : html`<div class="empty-state">Brak przeterminowanych należności.</div>`}
      </div>
      <div class="card">
        <div class="card-head"><h2>Do zapłaty (koszty)</h2><a href="#/expenses" class="small">Koszty →</a></div>
        ${f.payables_list.length ? html`<ul class="list">${f.payables_list.map((e) => html`
          <li><div><div class="primary">${e.description}</div><div class="meta">${e.contractor_name || 'bez dostawcy'}</div></div>
            <div class="right"><div class="strong">${money(e.amount_gross)}</div><div class="meta ${e.overdue ? 'overdue-text' : ''}">${e.due_date ? `termin ${fmtDate(e.due_date)}` : 'bez terminu'}</div></div></li>`)}</ul>`
        : html`<div class="empty-state">Wszystkie koszty opłacone.</div>`}
      </div>` : ''}

      ${d.late_orders.length ? html`
      <div class="card">
        <div class="card-head"><h2>Zamówienia – zbliża się termin</h2><a href="#/orders" class="small">Zamówienia →</a></div>
        <ul class="list">${d.late_orders.map((o) => html`
          <li><div><a class="primary" href="#/orders/${o.id}">${o.number}</a><div class="meta">${o.contractor_name}</div></div>
            <div class="right"><div class="meta ${o.delivery_date < today ? 'overdue-text' : ''}">termin ${fmtDate(o.delivery_date)}</div></div></li>`)}</ul>
      </div>` : ''}

      <div class="card">
        <div class="card-head"><h2>Niski stan magazynowy</h2><a href="#/products" class="small">Magazyn →</a></div>
        ${d.low_stock.length ? html`<ul class="list">${d.low_stock.map((p) => html`
          <li><div><a class="primary" href="#/products/${p.id}">${p.name}</a><div class="meta">${p.sku}</div></div>
            <div class="right"><div class="strong overdue-text">${qtyFmt(p.stock)} ${p.unit}</div><div class="meta">min. ${qtyFmt(p.min_stock)}</div></div></li>`)}</ul>`
        : html`<div class="empty-state">Wszystkie stany powyżej minimum.</div>`}
      </div>

      <div class="card">
        <div class="card-head"><h2>Ostatnie zamówienia</h2><a href="#/orders" class="small">Zamówienia →</a></div>
        ${d.recent_orders.length ? html`<ul class="list">${d.recent_orders.map((o) => html`
          <li><div><a class="primary" href="#/orders/${o.id}">${o.number}</a><div class="meta">${o.contractor_name} · ${fmtDate(o.order_date)}</div></div>
            <div class="right">${orderBadge(o.status)}<div class="meta">${money(o.total_gross)}</div></div></li>`)}</ul>`
        : html`<div class="empty-state">Brak zamówień. <a href="#/orders/new">Dodaj pierwsze</a>.</div>`}
      </div>
    </div>`);

  if (f) bindChart($('#salesChart', el), f.series);
}
