import { $, api, dateStr, html, icon, money, mount, showError, todayStr } from '../core.js';

const TYPES = {
  invoice: { label: 'Płatność od klienta', icon: 'file', href: (e) => `#/invoices/${e.id}` },
  expense: { label: 'Płatność dla dostawcy', icon: 'wallet', href: () => '#/expenses' },
  order: { label: 'Termin zamówienia', icon: 'cart', href: (e) => `#/orders/${e.id}` },
  task: { label: 'Zadanie', icon: 'check', href: () => '#/tasks' },
  quote: { label: 'Ważność oferty', icon: 'quote', href: (e) => `#/quotes/${e.id}` },
  recurring: { label: 'Faktura cykliczna', icon: 'repeat', href: (e) => `#/recurring/${e.id}` },
};
const MONTHS = ['Styczeń', 'Luty', 'Marzec', 'Kwiecień', 'Maj', 'Czerwiec', 'Lipiec', 'Sierpień', 'Wrzesień', 'Październik', 'Listopad', 'Grudzień'];
const DAYS = ['Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'So', 'Nd'];

let current = null; // zapamiętany miesiąc { y, m }
const hidden = new Set();

export async function renderCalendar(el, ctx) {
  if (!current) { const d = new Date(); current = { y: d.getFullYear(), m: d.getMonth() }; }
  const { y, m } = current;
  const first = new Date(y, m, 1);
  const start = new Date(y, m, 1 - ((first.getDay() + 6) % 7));
  const last = new Date(y, m + 1, 0);
  const end = new Date(y, m, last.getDate() + 6 - ((last.getDay() + 6) % 7));
  const from = dateStr(start);
  const to = dateStr(end);

  let data;
  try { data = await api('/api/calendar', { query: { from, to } }); } catch (err) { showError(err); return; }
  if (!ctx.isActive()) return;

  const byDay = new Map();
  for (const e of data.events) {
    if (hidden.has(e.type)) continue;
    if (!byDay.has(e.date)) byDay.set(e.date, []);
    byDay.get(e.date).push(e);
  }
  const days = [];
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) days.push(new Date(d));
  const today = todayStr();
  const present = new Set(data.events.map((e) => e.type));

  mount(el, html`
    <div class="page-head">
      <div><h1>Kalendarz</h1><div class="sub">Terminy płatności, zamówień, zadań i ofert w jednym miejscu</div></div>
      <div class="actions">
        <button class="btn" type="button" data-month="-1" aria-label="Poprzedni miesiąc">${icon('left')}</button>
        <button class="btn" type="button" data-month="0">Dziś</button>
        <button class="btn" type="button" data-month="1" aria-label="Następny miesiąc">${icon('right')}</button>
      </div>
    </div>
    <div class="card">
      <div class="toolbar">
        <h2 class="cal-title">${MONTHS[m]} ${y}</h2><span class="spacer"></span>
        ${Object.entries(TYPES).filter(([k]) => present.has(k) || hidden.has(k)).map(([k, t]) => html`
          <label class="check cal-legend cal-${k}"><input type="checkbox" data-type="${k}" ${hidden.has(k) ? '' : 'checked'}> ${t.label}</label>`)}
      </div>
      <div class="cal">
        ${DAYS.map((d) => html`<div class="cal-dow">${d}</div>`)}
        ${days.map((d) => {
          const ds = dateStr(d);
          const evs = byDay.get(ds) || [];
          return html`<div class="cal-day ${d.getMonth() !== m ? 'other' : ''} ${ds === today ? 'today' : ''} ${evs.length ? '' : 'empty'}">
            <div class="cal-num">${d.getDate()}<span class="cal-dow-m">${DAYS[(d.getDay() + 6) % 7]}</span></div>
            ${evs.map((e) => html`<a class="cal-ev cal-${e.type} ${e.late ? 'late' : ''}" href="${TYPES[e.type].href(e)}" title="${TYPES[e.type].label}: ${e.title}${e.sub ? ` – ${e.sub}` : ''}${e.amount ? ` – ${money(e.amount)}` : ''}">
              ${icon(TYPES[e.type].icon)}<span>${e.title}${e.amount ? html` <b>${money(e.amount)}</b>` : ''}</span></a>`)}
          </div>`;
        })}
      </div>
      ${data.events.length ? '' : html`<div class="empty-state small">Brak terminów w tym miesiącu.</div>`}
    </div>`);

  el.querySelectorAll('[data-month]').forEach((b) => b.addEventListener('click', () => {
    const n = Number(b.dataset.month);
    if (n === 0) { const d = new Date(); current = { y: d.getFullYear(), m: d.getMonth() }; }
    else { const d = new Date(y, m + n, 1); current = { y: d.getFullYear(), m: d.getMonth() }; }
    renderCalendar(el, ctx);
  }));
  el.querySelectorAll('[data-type]').forEach((c) => c.addEventListener('change', () => {
    if (c.checked) hidden.delete(c.dataset.type); else hidden.add(c.dataset.type);
    renderCalendar(el, ctx);
  }));
  $('.cal-day.today', el)?.scrollIntoView?.({ block: 'nearest' });
}
