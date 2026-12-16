import { addDays, addMonths, q, today, tx } from '../db.js';
import { calcTotals, requireContractor, validateItems } from '../documents.js';
import { HttpError } from '../http.js';
import { listQuery, route } from '../router.js';
import { audit } from '../security.js';
import { idParam, validate } from '../validate.js';
import { createInvoice } from './invoices.js';

const SCHEMA = {
  name: { type: 'string', required: true, max: 120, label: 'Nazwa' },
  contractor_id: { type: 'id', required: true, label: 'Nabywca' },
  interval_months: { type: 'enum', values: ['1', '2', '3', '6', '12'], default: '1', label: 'Częstotliwość' },
  next_date: { type: 'date', required: true, label: 'Data następnej faktury' },
  end_date: { type: 'date', label: 'Wystawiaj do' },
  payment_days: { type: 'int', min: 0, max: 365, default: 14, label: 'Termin płatności (dni)' },
  payment_method: { type: 'enum', values: ['transfer', 'cash', 'card'], default: 'transfer', label: 'Forma płatności' },
  split_payment: { type: 'bool', default: 0, label: 'MPP' },
  notes: { type: 'text', max: 2000, label: 'Uwagi' },
  active: { type: 'bool', default: 1, label: 'Aktywny' },
};

const MONTHS = ['styczeń', 'luty', 'marzec', 'kwiecień', 'maj', 'czerwiec', 'lipiec', 'sierpień', 'wrzesień', 'październik', 'listopad', 'grudzień'];

/** Podstawia znaczniki okresu w nazwach pozycji i uwagach: {miesiac}, {nazwa_miesiaca}, {rok}. */
export function fillPlaceholders(text, date) {
  if (!text) return text;
  const [y, m] = date.split('-');
  return String(text)
    .replaceAll('{miesiac}', `${m}/${y}`)
    .replaceAll('{nazwa_miesiaca}', MONTHS[Number(m) - 1])
    .replaceAll('{rok}', y);
}

function getTemplate(id) {
  const r = q.get(
    `SELECT r.*, c.name AS contractor_name, i.number AS last_invoice_number
       FROM recurring_invoices r JOIN contractors c ON c.id = r.contractor_id
       LEFT JOIN invoices i ON i.id = r.last_invoice_id WHERE r.id = ?`, id);
  if (!r) throw new HttpError(404, 'Nie znaleziono faktury cyklicznej');
  r.items = JSON.parse(r.items);
  return r;
}

function prepare(body) {
  const d = validate(body, SCHEMA);
  const items = validateItems(body.items);
  requireContractor(d.contractor_id);
  if (d.end_date && d.end_date < d.next_date) throw new HttpError(400, 'Data końcowa nie może być wcześniejsza niż data następnej faktury', { field: 'end_date' });
  d.interval_months = Number(d.interval_months);
  return { d, items };
}

/**
 * Wystawia zaległe faktury z szablonów cyklicznych (do dziś włącznie).
 * Wywoływane co godzinę przez serwer oraz ręcznie przyciskiem „Wystaw teraz”.
 */
export function runRecurring({ onlyId = null, user = null } = {}) {
  const t = today();
  const templates = q.all(
    `SELECT id FROM recurring_invoices WHERE active = 1 AND next_date <= ? ${onlyId ? 'AND id = ?' : ''}`,
    ...(onlyId ? [t, onlyId] : [t]));
  const created = [];
  for (const { id } of templates) {
    tx(() => {
      const r = getTemplate(id);
      const owner = user || q.get('SELECT id, username FROM users WHERE id = ?', r.created_by)
        || q.get("SELECT id, username FROM users WHERE role = 'admin' AND active = 1 ORDER BY id LIMIT 1");
      const ctx = { user: owner, ip: null, audit: (a, e, eid, det) => audit({ user: owner }, a, e, eid, { ...det, auto: 'cykliczna' }) };
      // Najwyżej 24 zaległe okresy na raz – zabezpieczenie przed błędną datą startu
      for (let n = 0; n < 24 && r.active && r.next_date <= t; n++) {
        if (r.end_date && r.next_date > r.end_date) { r.active = 0; break; }
        const issue = r.next_date;
        // Produkt mógł zostać usunięty z kartoteki – pozycja zostaje jako ręczna
        const items = r.items.map((it) => ({
          ...it, name: fillPlaceholders(it.name, issue),
          product_id: it.product_id && q.get('SELECT 1 FROM products WHERE id = ?', it.product_id) ? it.product_id : null,
        }));
        const invId = createInvoice(ctx, {
          contractor_id: r.contractor_id,
          issue_date: issue,
          sale_date: issue,
          due_date: addDays(issue, r.payment_days),
          payment_method: r.payment_method,
          split_payment: r.split_payment,
          notes: fillPlaceholders(r.notes, issue),
        }, items);
        q.run('UPDATE invoices SET recurring_id = ? WHERE id = ?', r.id, invId);
        created.push(invId);
        r.last_invoice_id = invId;
        r.generated_count++;
        r.next_date = addMonths(r.next_date, r.interval_months, r.anchor_day);
        if (r.end_date && r.next_date > r.end_date) r.active = 0;
      }
      q.run('UPDATE recurring_invoices SET next_date = ?, active = ?, last_invoice_id = ?, generated_count = ? WHERE id = ?',
        r.next_date, r.active, r.last_invoice_id, r.generated_count, r.id);
    });
  }
  return created;
}

export function runRecurringSafe() {
  try {
    const n = runRecurring().length;
    if (n) console.log(`Wystawiono ${n} faktur(y) cyklicznych`);
  } catch (err) {
    console.error('Błąd faktur cyklicznych:', err.message);
  }
}

route('GET', '/api/recurring', (ctx) => {
  const res = listQuery(ctx, {
    from: 'recurring_invoices r JOIN contractors c ON c.id = r.contractor_id LEFT JOIN invoices i ON i.id = r.last_invoice_id',
    select: 'r.id, r.name, r.interval_months, r.next_date, r.end_date, r.active, r.items, r.generated_count, r.last_invoice_id, i.number AS last_invoice_number, c.name AS contractor_name',
    search: ['r.name', 'c.name'],
    sort: { name: 'r.name COLLATE NOCASE', next_date: 'r.next_date', contractor_name: 'c.name COLLATE NOCASE' },
    defaultSort: 'r.active DESC, r.next_date',
    filters: { active: (v) => (v === '1' || v === '0' ? ['r.active = ?', Number(v)] : null) },
  });
  for (const it of res.items) {
    it.total_gross = calcTotals(JSON.parse(it.items)).total_gross;
    delete it.items;
  }
  return res;
}, { min: 'manager' });

route('GET', '/api/recurring/:id', (ctx) => {
  const r = getTemplate(idParam(ctx));
  Object.assign(r, calcTotals(r.items));
  r.invoices = q.all(
    `SELECT id, number, issue_date, total_gross, status, paid_amount FROM invoices
      WHERE recurring_id = ? ORDER BY id DESC LIMIT 24`, r.id);
  return r;
}, { min: 'manager' });

function save(ctx, id) {
  const { d, items } = prepare(ctx.body);
  const json = JSON.stringify(items);
  if (!id) {
    const r = q.run(
      `INSERT INTO recurring_invoices (name, contractor_id, interval_months, next_date, anchor_day, end_date, payment_days, payment_method, split_payment, notes, items, active, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      d.name, d.contractor_id, d.interval_months, d.next_date, Number(d.next_date.slice(8, 10)), d.end_date, d.payment_days,
      d.payment_method, d.split_payment, d.notes, json, d.active, ctx.user.id);
    const nid = Number(r.lastInsertRowid);
    ctx.audit('create', 'recurring', nid, { name: d.name });
    return nid;
  }
  getTemplate(id);
  q.run(
    `UPDATE recurring_invoices SET name = ?, contractor_id = ?, interval_months = ?, next_date = ?, anchor_day = ?, end_date = ?, payment_days = ?,
            payment_method = ?, split_payment = ?, notes = ?, items = ?, active = ? WHERE id = ?`,
    d.name, d.contractor_id, d.interval_months, d.next_date, Number(d.next_date.slice(8, 10)), d.end_date, d.payment_days,
    d.payment_method, d.split_payment, d.notes, json, d.active, id);
  ctx.audit('update', 'recurring', id, { name: d.name });
  return id;
}

route('POST', '/api/recurring', (ctx) => ({ id: save(ctx, null) }), { min: 'manager' });
route('PUT', '/api/recurring/:id', (ctx) => ({ id: save(ctx, idParam(ctx)) }), { min: 'manager' });

route('DELETE', '/api/recurring/:id', (ctx) => {
  const id = idParam(ctx);
  const r = getTemplate(id);
  q.run('DELETE FROM recurring_invoices WHERE id = ?', id);
  ctx.audit('delete', 'recurring', id, { name: r.name });
  return { ok: true };
}, { min: 'manager' });

/** Wystawia teraz zaległe faktury (wszystkie lub z jednego szablonu). */
route('POST', '/api/recurring/run', (ctx) => {
  const created = runRecurring({ user: ctx.user });
  return { created: created.length, ids: created };
}, { min: 'manager' });

route('POST', '/api/recurring/:id/run', (ctx) => {
  const id = idParam(ctx);
  const r = getTemplate(id);
  if (!r.active) throw new HttpError(409, 'Szablon jest wyłączony');
  if (r.next_date > today()) throw new HttpError(409, `Następna faktura jest zaplanowana na ${r.next_date.split('-').reverse().join('.')}`);
  const created = runRecurring({ onlyId: id, user: ctx.user });
  return { created: created.length, ids: created };
}, { min: 'manager' });
