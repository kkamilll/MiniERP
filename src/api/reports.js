import { q, today } from '../db.js';
import { HttpError } from '../http.js';
import { hasRole, route } from '../router.js';
import { OVERDUE_SQL } from './invoices.js';

function monthsBack(n) {
  const out = [];
  const d = new Date();
  d.setDate(1);
  for (let i = n - 1; i >= 0; i--) {
    const x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

function monthsBetween(from, to) {
  const out = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  const end = to.slice(0, 7);
  for (let guard = 0; guard < 240; guard++) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    out.push(key);
    if (key >= end) break;
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

function monthlySeries(months, from = `${months[0]}-01`, to = '9999-12-31') {
  const sales = Object.fromEntries(q.all(
    `SELECT substr(issue_date,1,7) AS m, SUM(total_net) AS v FROM invoices
      WHERE status <> 'cancelled' AND issue_date BETWEEN ? AND ? GROUP BY m`, from, to).map((r) => [r.m, r.v]));
  const costs = Object.fromEntries(q.all(
    'SELECT substr(expense_date,1,7) AS m, SUM(amount_net) AS v FROM expenses WHERE expense_date BETWEEN ? AND ? GROUP BY m', from, to).map((r) => [r.m, r.v]));
  return months.map((m) => ({ month: m, sales: sales[m] || 0, expenses: costs[m] || 0 }));
}

const UNPAID_SUM = 'COALESCE(SUM(i.total_gross - i.paid_amount),0)';

route('GET', '/api/dashboard', (ctx) => {
  const t = today();
  const monthStart = t.slice(0, 8) + '01';
  const out = {
    tasks: q.all(
      `SELECT id, title, priority, due_date, status,
              (due_date IS NOT NULL AND due_date < date('now','localtime')) AS overdue
         FROM tasks WHERE assigned_to = ? AND status <> 'done'
        ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, COALESCE(due_date,'9999-12-31') LIMIT 8`,
      ctx.user.id),
    low_stock: q.all(
      `SELECT id, sku, name, stock, min_stock, unit FROM products
        WHERE active = 1 AND is_service = 0 AND stock <= min_stock ORDER BY (stock - min_stock) LIMIT 10`),
    open_orders: q.get("SELECT COUNT(*) AS n, COALESCE(SUM(total_gross),0) AS gross FROM orders WHERE status IN ('new','in_progress')"),
    late_orders: q.all(
      `SELECT o.id, o.number, o.delivery_date, c.name AS contractor_name FROM orders o JOIN contractors c ON c.id = o.contractor_id
        WHERE o.status IN ('new','in_progress') AND o.delivery_date IS NOT NULL AND o.delivery_date <= date('now','localtime','+3 days')
        ORDER BY o.delivery_date LIMIT 6`),
    recent_orders: q.all(
      `SELECT o.id, o.number, o.status, o.order_date, o.total_gross, c.name AS contractor_name
         FROM orders o JOIN contractors c ON c.id = o.contractor_id ORDER BY o.id DESC LIMIT 6`),
    counts: q.get(`SELECT (SELECT COUNT(*) FROM contractors) AS contractors,
                          (SELECT COUNT(*) FROM products WHERE active = 1) AS products`),
  };
  if (hasRole(ctx.user, 'manager')) {
    out.finance = {
      month_sales: q.get(
        "SELECT COALESCE(SUM(total_net),0) AS net, COALESCE(SUM(total_gross),0) AS gross, COUNT(CASE WHEN kind = 'normal' THEN 1 END) AS n FROM invoices WHERE status <> 'cancelled' AND issue_date >= ?",
        monthStart),
      month_expenses: q.get('SELECT COALESCE(SUM(amount_net),0) AS net, COALESCE(SUM(amount_gross),0) AS gross FROM expenses WHERE expense_date >= ?', monthStart),
      month_received: q.get('SELECT COALESCE(SUM(amount),0) AS gross FROM invoice_payments WHERE paid_at >= ?', monthStart),
      unpaid: q.get(`SELECT COUNT(*) AS n, ${UNPAID_SUM} AS gross FROM invoices i WHERE i.status = 'unpaid'`),
      overdue: q.get(`SELECT COUNT(*) AS n, ${UNPAID_SUM} AS gross FROM invoices i WHERE ${OVERDUE_SQL}`),
      payables: q.get(
        `SELECT COUNT(*) AS n, COALESCE(SUM(amount_gross),0) AS gross,
                COUNT(CASE WHEN due_date < date('now','localtime') THEN 1 END) AS overdue
           FROM expenses WHERE paid = 0`),
      payables_list: q.all(
        `SELECT e.id, e.description, e.due_date, e.amount_gross, c.name AS contractor_name,
                (e.due_date < date('now','localtime')) AS overdue
           FROM expenses e LEFT JOIN contractors c ON c.id = e.contractor_id
          WHERE e.paid = 0 ORDER BY COALESCE(e.due_date, '9999-12-31'), e.id LIMIT 6`),
      series: monthlySeries(monthsBack(6)),
      cash_balance: q.get("SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN amount ELSE -amount END),0) AS v FROM cash_entries").v,
      recurring_due: q.get("SELECT COUNT(*) AS n FROM recurring_invoices WHERE active = 1 AND next_date <= date('now','localtime','+7 days')").n,
      overdue_list: q.all(
        `SELECT i.id, i.number, i.due_date, i.total_gross - i.paid_amount AS total_gross, c.name AS contractor_name, i.contractor_id,
                CAST(julianday('now','localtime') - julianday(i.due_date) AS INTEGER) AS days
           FROM invoices i JOIN contractors c ON c.id = i.contractor_id
          WHERE ${OVERDUE_SQL} ORDER BY i.due_date LIMIT 6`),
    };
  }
  return out;
});

/** Liczniki do menu bocznego. */
route('GET', '/api/badges', (ctx) => {
  const out = {
    tasks: q.get("SELECT COUNT(*) AS n FROM tasks WHERE assigned_to = ? AND status <> 'done'", ctx.user.id).n,
    orders: q.get("SELECT COUNT(*) AS n FROM orders WHERE status IN ('new','in_progress')").n,
    quotes: q.get("SELECT COUNT(*) AS n FROM quotes WHERE status IN ('draft','sent') AND (valid_until IS NULL OR valid_until >= date('now','localtime'))").n,
    low_stock: q.get('SELECT COUNT(*) AS n FROM products WHERE active = 1 AND is_service = 0 AND stock <= min_stock').n,
  };
  if (hasRole(ctx.user, 'manager')) {
    out.invoices = q.get(`SELECT COUNT(*) AS n FROM invoices i WHERE ${OVERDUE_SQL}`).n;
    out.expenses = q.get("SELECT COUNT(*) AS n FROM expenses WHERE paid = 0 AND due_date < date('now','localtime')").n;
  }
  return out;
});

/** Wyszukiwanie globalne (pasek u góry, Ctrl+K). */
route('GET', '/api/search', (ctx) => {
  const text = (ctx.query.get('q') || '').trim().slice(0, 100);
  if (text.length < 2) return { results: [] };
  const like = `%${text.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
  const L = "LIKE ? ESCAPE '\\'";
  const results = [
    ...q.all(`SELECT id, name AS title, COALESCE(nip, city, '') AS sub FROM contractors WHERE name ${L} OR nip ${L} OR city ${L} ORDER BY name LIMIT 5`, like, like, like)
      .map((r) => ({ ...r, type: 'contractor' })),
    ...q.all(`SELECT id, name AS title, sku AS sub FROM products WHERE name ${L} OR sku ${L} ORDER BY active DESC, name LIMIT 5`, like, like)
      .map((r) => ({ ...r, type: 'product' })),
    ...q.all(`SELECT o.id, o.number AS title, c.name AS sub FROM orders o JOIN contractors c ON c.id = o.contractor_id
               WHERE o.number ${L} OR c.name ${L} ORDER BY o.id DESC LIMIT 5`, like, like)
      .map((r) => ({ ...r, type: 'order' })),
    ...q.all(`SELECT i.id, i.number AS title, c.name AS sub FROM invoices i JOIN contractors c ON c.id = i.contractor_id
               WHERE i.number ${L} OR c.name ${L} OR c.nip ${L} ORDER BY i.id DESC LIMIT 5`, like, like, like)
      .map((r) => ({ ...r, type: 'invoice' })),
    ...q.all(`SELECT qt.id, qt.number AS title, c.name AS sub FROM quotes qt JOIN contractors c ON c.id = qt.contractor_id
               WHERE qt.number ${L} OR c.name ${L} ORDER BY qt.id DESC LIMIT 5`, like, like)
      .map((r) => ({ ...r, type: 'quote' })),
  ];
  return { results };
});

const isDate = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

route('GET', '/api/reports', (ctx) => {
  const from = ctx.query.get('from') || today().slice(0, 8) + '01';
  const to = ctx.query.get('to') || today();
  if (!isDate(from) || !isDate(to) || from > to) throw new HttpError(400, 'Nieprawidłowy zakres dat');

  const sales = q.get(
    `SELECT COUNT(CASE WHEN kind = 'normal' THEN 1 END) AS n, COUNT(CASE WHEN kind = 'correction' THEN 1 END) AS corrections,
            COALESCE(SUM(total_net),0) AS net, COALESCE(SUM(total_vat),0) AS vat, COALESCE(SUM(total_gross),0) AS gross,
            COALESCE(SUM(paid_amount),0) AS paid,
            COALESCE(SUM(CASE WHEN status = 'unpaid' THEN total_gross - paid_amount END),0) AS unpaid
       FROM invoices WHERE status <> 'cancelled' AND issue_date BETWEEN ? AND ?`, from, to);
  const expenses = q.get(
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount_net),0) AS net, COALESCE(SUM(amount_vat),0) AS vat, COALESCE(SUM(amount_gross),0) AS gross,
            COALESCE(SUM(CASE WHEN paid = 0 THEN amount_gross END),0) AS unpaid
       FROM expenses WHERE expense_date BETWEEN ? AND ?`, from, to);
  const received = q.get('SELECT COALESCE(SUM(amount),0) AS gross FROM invoice_payments WHERE paid_at BETWEEN ? AND ?', from, to).gross;
  const vat_sales = q.all(
    `SELECT it.vat_rate, SUM(it.net) AS net, SUM(it.vat) AS vat, SUM(it.gross) AS gross
       FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id
      WHERE i.status <> 'cancelled' AND i.issue_date BETWEEN ? AND ? GROUP BY it.vat_rate HAVING SUM(it.gross) <> 0 ORDER BY it.vat_rate DESC`, from, to);
  const vat_expenses = q.all(
    `SELECT vat_rate, SUM(amount_net) AS net, SUM(amount_vat) AS vat, SUM(amount_gross) AS gross
       FROM expenses WHERE expense_date BETWEEN ? AND ? GROUP BY vat_rate ORDER BY vat_rate DESC`, from, to);
  const top_clients = q.all(
    `SELECT c.id, c.name, COUNT(CASE WHEN i.kind = 'normal' THEN 1 END) AS n, SUM(i.total_net) AS net, SUM(i.total_gross) AS gross
       FROM invoices i JOIN contractors c ON c.id = i.contractor_id
      WHERE i.status <> 'cancelled' AND i.issue_date BETWEEN ? AND ?
      GROUP BY c.id ORDER BY net DESC LIMIT 10`, from, to);
  const top_products = q.all(
    `SELECT it.name, MAX(it.unit) AS unit, SUM(it.qty) AS qty, SUM(it.net) AS net,
            SUM(CASE WHEN p.id IS NOT NULL AND p.is_service = 0 THEN it.qty * p.purchase_price ELSE 0 END) AS cost
       FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id LEFT JOIN products p ON p.id = it.product_id
      WHERE i.status <> 'cancelled' AND i.issue_date BETWEEN ? AND ?
      GROUP BY COALESCE(it.product_id, it.name) HAVING SUM(it.net) <> 0 ORDER BY net DESC LIMIT 10`, from, to);
  const margin = q.get(
    `SELECT COALESCE(SUM(it.net),0) AS net, COALESCE(SUM(it.qty * p.purchase_price),0) AS cost
       FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id JOIN products p ON p.id = it.product_id
      WHERE i.status <> 'cancelled' AND i.issue_date BETWEEN ? AND ? AND p.is_service = 0`, from, to);
  const expense_categories = q.all(
    `SELECT category, COUNT(*) AS n, SUM(amount_net) AS net, SUM(amount_gross) AS gross
       FROM expenses WHERE expense_date BETWEEN ? AND ? GROUP BY category ORDER BY net DESC`, from, to);
  const monthly = monthlySeries(monthsBetween(from, to), from, to);

  // Wiekowanie należności – stan na dziś, niezależnie od wybranego okresu
  const aging = q.get(
    `SELECT
       COALESCE(SUM(CASE WHEN i.due_date >= date('now','localtime') THEN i.total_gross - i.paid_amount END),0) AS current,
       COALESCE(SUM(CASE WHEN d BETWEEN 1 AND 30 THEN rem END),0) AS d30,
       COALESCE(SUM(CASE WHEN d BETWEEN 31 AND 60 THEN rem END),0) AS d60,
       COALESCE(SUM(CASE WHEN d BETWEEN 61 AND 90 THEN rem END),0) AS d90,
       COALESCE(SUM(CASE WHEN d > 90 THEN rem END),0) AS d90plus
     FROM (SELECT i.*, i.total_gross - i.paid_amount AS rem,
                  CAST(julianday('now','localtime') - julianday(i.due_date) AS INTEGER) AS d
             FROM invoices i WHERE i.status = 'unpaid' AND i.total_gross > i.paid_amount) i`);
  const debtors = q.all(
    `SELECT c.id, c.name, COUNT(*) AS n, ${UNPAID_SUM} AS gross,
            MAX(CAST(julianday('now','localtime') - julianday(i.due_date) AS INTEGER)) AS max_days
       FROM invoices i JOIN contractors c ON c.id = i.contractor_id
      WHERE ${OVERDUE_SQL} GROUP BY c.id ORDER BY gross DESC LIMIT 10`);

  return {
    from, to, sales, expenses, received,
    profit_net: sales.net - expenses.net,
    vat_due: sales.vat - expenses.vat,
    margin: { ...margin, value: margin.net - Math.round(margin.cost) },
    vat_sales, vat_expenses, top_clients, top_products, expense_categories, monthly, aging, debtors,
  };
}, { min: 'manager' });

/* ------------------------------ Kalendarz ------------------------------ */

/** Terminy z całego systemu w zakresie dat (maks. ok. 6 tygodni). Dane finansowe tylko dla kierownika. */
route('GET', '/api/calendar', (ctx) => {
  const from = ctx.query.get('from');
  const to = ctx.query.get('to');
  if (!isDate(from) || !isDate(to) || from > to) throw new HttpError(400, 'Nieprawidłowy zakres dat');
  if ((new Date(to) - new Date(from)) / 864e5 > 62) throw new HttpError(400, 'Zakres może obejmować najwyżej 62 dni');
  const ev = [];
  const push = (type, rows) => rows.forEach((r) => ev.push({ type, ...r }));
  push('task', q.all(
    `SELECT t.id, t.due_date AS date, t.title, t.priority, u.full_name AS sub,
            (t.due_date < date('now','localtime')) AS late
       FROM tasks t LEFT JOIN users u ON u.id = t.assigned_to
      WHERE t.status <> 'done' AND t.due_date BETWEEN ? AND ?`, from, to));
  push('order', q.all(
    `SELECT o.id, o.delivery_date AS date, o.number AS title, c.name AS sub, o.total_gross AS amount,
            (o.delivery_date < date('now','localtime')) AS late
       FROM orders o JOIN contractors c ON c.id = o.contractor_id
      WHERE o.status IN ('new','in_progress') AND o.delivery_date BETWEEN ? AND ?`, from, to));
  push('quote', q.all(
    `SELECT qt.id, qt.valid_until AS date, qt.number AS title, c.name AS sub, qt.total_gross AS amount, 0 AS late
       FROM quotes qt JOIN contractors c ON c.id = qt.contractor_id
      WHERE qt.status IN ('draft','sent') AND qt.valid_until BETWEEN ? AND ?`, from, to));
  if (hasRole(ctx.user, 'manager')) {
    push('invoice', q.all(
      `SELECT i.id, i.due_date AS date, i.number AS title, c.name AS sub, i.total_gross - i.paid_amount AS amount, ${OVERDUE_SQL} AS late
         FROM invoices i JOIN contractors c ON c.id = i.contractor_id
        WHERE i.status = 'unpaid' AND i.total_gross <> i.paid_amount AND i.due_date BETWEEN ? AND ?`, from, to));
    push('expense', q.all(
      `SELECT e.id, e.due_date AS date, e.description AS title, COALESCE(c.name, e.category) AS sub, e.amount_gross AS amount,
              (e.due_date < date('now','localtime')) AS late
         FROM expenses e LEFT JOIN contractors c ON c.id = e.contractor_id
        WHERE e.paid = 0 AND e.due_date BETWEEN ? AND ?`, from, to));
    push('recurring', q.all(
      `SELECT r.id, r.next_date AS date, r.name AS title, c.name AS sub, 0 AS late
         FROM recurring_invoices r JOIN contractors c ON c.id = r.contractor_id
        WHERE r.active = 1 AND r.next_date BETWEEN ? AND ?`, from, to));
  }
  ev.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { from, to, events: ev };
});

/* --------------------------- Rejestry VAT --------------------------- */

const RATES = [23, 8, 5, 0, -1];

/** Rejestr sprzedaży (faktury i korekty) lub zakupów (koszty) – do przekazania księgowości. */
route('GET', '/api/reports/vat-register', (ctx) => {
  const from = ctx.query.get('from');
  const to = ctx.query.get('to');
  if (!isDate(from) || !isDate(to) || from > to) throw new HttpError(400, 'Nieprawidłowy zakres dat');
  const type = ctx.query.get('type') === 'purchases' ? 'purchases' : 'sales';
  const blank = () => Object.fromEntries(RATES.map((r) => [r, { net: 0, vat: 0 }]));
  const totals = { net: 0, vat: 0, gross: 0, rates: blank() };
  let rows;
  if (type === 'sales') {
    const invoices = q.all(
      `SELECT i.id, i.number, i.kind, i.issue_date, i.sale_date, i.buyer_snapshot, i.total_net, i.total_vat, i.total_gross, oi.number AS corrected_number
         FROM invoices i LEFT JOIN invoices oi ON oi.id = i.corrected_id
        WHERE i.status <> 'cancelled' AND i.issue_date BETWEEN ? AND ? ORDER BY i.issue_date, i.id`, from, to);
    const lines = q.all(
      `SELECT it.invoice_id, it.vat_rate, SUM(it.net) AS net, SUM(it.vat) AS vat FROM invoice_items it
         JOIN invoices i ON i.id = it.invoice_id
        WHERE i.status <> 'cancelled' AND i.issue_date BETWEEN ? AND ? GROUP BY it.invoice_id, it.vat_rate`, from, to);
    const byInv = new Map();
    for (const l of lines) {
      if (!byInv.has(l.invoice_id)) byInv.set(l.invoice_id, blank());
      const r = byInv.get(l.invoice_id)[RATES.includes(l.vat_rate) ? l.vat_rate : 23];
      r.net += l.net;
      r.vat += l.vat;
    }
    rows = invoices.map((i, n) => {
      const b = JSON.parse(i.buyer_snapshot);
      return {
        lp: n + 1, number: i.number, kind: i.kind, corrected_number: i.corrected_number, issue_date: i.issue_date, sale_date: i.sale_date,
        name: b.name, nip: b.nip || '', net: i.total_net, vat: i.total_vat, gross: i.total_gross, rates: byInv.get(i.id) || blank(),
      };
    });
  } else {
    rows = q.all(
      `SELECT e.expense_date, e.document_no, e.description, e.category, e.vat_rate, e.amount_net, e.amount_vat, e.amount_gross,
              c.name, c.nip FROM expenses e LEFT JOIN contractors c ON c.id = e.contractor_id
        WHERE e.expense_date BETWEEN ? AND ? ORDER BY e.expense_date, e.id`, from, to)
      .map((e, n) => {
        const rates = blank();
        rates[RATES.includes(e.vat_rate) ? e.vat_rate : 23] = { net: e.amount_net, vat: e.amount_vat };
        return {
          lp: n + 1, number: e.document_no || '', issue_date: e.expense_date, name: e.name || '', nip: e.nip || '',
          description: e.description, category: e.category, net: e.amount_net, vat: e.amount_vat, gross: e.amount_gross, rates,
        };
      });
  }
  for (const r of rows) {
    totals.net += r.net;
    totals.vat += r.vat;
    totals.gross += r.gross;
    for (const k of RATES) { totals.rates[k].net += r.rates[k].net; totals.rates[k].vat += r.rates[k].vat; }
  }
  return { type, from, to, rates: RATES, rows, totals };
}, { min: 'manager' });
