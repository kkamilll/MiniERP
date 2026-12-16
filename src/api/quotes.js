import { addDays, getSettings, nextCounter, periodRange, q, tx } from '../db.js';
import { calcTotals, requireContractor, validateItems } from '../documents.js';
import { HttpError } from '../http.js';
import { listQuery, route } from '../router.js';
import { idParam, validate } from '../validate.js';

const STATUSES = ['draft', 'sent', 'accepted', 'rejected'];
const SCHEMA = {
  contractor_id: { type: 'id', required: true, label: 'Klient' },
  quote_date: { type: 'date', required: true, label: 'Data oferty' },
  valid_until: { type: 'date', label: 'Ważna do' },
  notes: { type: 'text', max: 4000, label: 'Warunki i uwagi' },
};

/** Oferta wygasła: nie została przyjęta ani odrzucona, a termin ważności minął. */
const EXPIRED_SQL = "(qt.status IN ('draft','sent') AND qt.valid_until IS NOT NULL AND qt.valid_until < date('now','localtime'))";

function getQuote(id) {
  const o = q.get(
    `SELECT qt.*, c.name AS contractor_name, u.full_name AS created_by_name, o.number AS order_number, ${EXPIRED_SQL} AS expired
       FROM quotes qt JOIN contractors c ON c.id = qt.contractor_id
       LEFT JOIN users u ON u.id = qt.created_by
       LEFT JOIN orders o ON o.id = qt.order_id
      WHERE qt.id = ?`, id);
  if (!o) throw new HttpError(404, 'Nie znaleziono oferty');
  return o;
}

function saveItems(quoteId, items) {
  q.run('DELETE FROM quote_items WHERE quote_id = ?', quoteId);
  items.forEach((it, i) => {
    q.run('INSERT INTO quote_items (quote_id, product_id, name, unit, qty, price_net, vat_rate, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      quoteId, it.product_id, it.name, it.unit, it.qty, it.price_net, it.vat_rate, i);
  });
  const t = calcTotals(items);
  q.run("UPDATE quotes SET total_net = ?, total_vat = ?, total_gross = ?, updated_at = datetime('now','localtime') WHERE id = ?",
    t.total_net, t.total_vat, t.total_gross, quoteId);
}

function prepare(body) {
  const d = validate(body, SCHEMA);
  const items = validateItems(body.items);
  requireContractor(d.contractor_id);
  if (!d.valid_until) d.valid_until = addDays(d.quote_date, parseInt(getSettings().quote_valid_days, 10) || 30);
  if (d.valid_until < d.quote_date) throw new HttpError(400, 'Termin ważności nie może być wcześniejszy niż data oferty', { field: 'valid_until' });
  return { d, items };
}

route('GET', '/api/quotes', (ctx) => listQuery(ctx, {
  from: 'quotes qt JOIN contractors c ON c.id = qt.contractor_id',
  select: `qt.id, qt.number, qt.status, qt.quote_date, qt.valid_until, qt.total_net, qt.total_gross, qt.order_id, qt.contractor_id,
           c.name AS contractor_name, ${EXPIRED_SQL} AS expired`,
  search: ['qt.number', 'c.name', 'qt.notes'],
  sort: { number: 'qt.id', quote_date: 'qt.quote_date', valid_until: 'qt.valid_until', total_gross: 'qt.total_gross', contractor_name: 'c.name COLLATE NOCASE' },
  defaultSort: 'qt.quote_date DESC, qt.id DESC',
  filters: {
    status: (v) => (STATUSES.includes(v) ? ['qt.status = ?', v]
      : v === 'open' ? [`qt.status IN ('draft','sent') AND NOT ${EXPIRED_SQL}`]
        : v === 'expired' ? [EXPIRED_SQL] : null),
    period: (v) => { const r = periodRange(v); return r ? ['qt.quote_date BETWEEN ? AND ?', ...r] : null; },
    contractor_id: (v) => (/^\d+$/.test(v) ? ['qt.contractor_id = ?', Number(v)] : null),
  },
}));

route('GET', '/api/quotes/:id', (ctx) => {
  const o = getQuote(idParam(ctx));
  o.items = q.all('SELECT * FROM quote_items WHERE quote_id = ? ORDER BY position, id', o.id);
  o.contractor = q.get('SELECT name, nip, address, postal_code, city, country, email, phone FROM contractors WHERE id = ?', o.contractor_id);
  const s = getSettings();
  o.seller = { name: s.company_name, nip: s.company_nip, address: s.company_address, postal_code: s.company_postal, city: s.company_city, email: s.company_email, phone: s.company_phone };
  o.terms = s.quote_terms;
  return o;
});

route('POST', '/api/quotes', (ctx) => {
  const { d, items } = prepare(ctx.body);
  const id = tx(() => {
    const year = d.quote_date.slice(0, 4);
    const number = `${getSettings().quote_prefix || 'OF'}/${nextCounter(`quote:${year}`)}/${year}`;
    const r = q.run('INSERT INTO quotes (number, contractor_id, quote_date, valid_until, notes, created_by) VALUES (?, ?, ?, ?, ?, ?)',
      number, d.contractor_id, d.quote_date, d.valid_until, d.notes, ctx.user.id);
    const qid = Number(r.lastInsertRowid);
    saveItems(qid, items);
    ctx.audit('create', 'quote', qid, { number });
    return qid;
  });
  return { id };
});

route('PUT', '/api/quotes/:id', (ctx) => {
  const id = idParam(ctx);
  const { d, items } = prepare(ctx.body);
  tx(() => {
    const o = getQuote(id);
    if (o.status === 'accepted') throw new HttpError(409, 'Przyjętej oferty nie można edytować');
    q.run('UPDATE quotes SET contractor_id = ?, quote_date = ?, valid_until = ?, notes = ? WHERE id = ?',
      d.contractor_id, d.quote_date, d.valid_until, d.notes, id);
    saveItems(id, items);
    ctx.audit('update', 'quote', id, { number: o.number });
  });
  return { id };
});

route('POST', '/api/quotes/:id/status', (ctx) => {
  const id = idParam(ctx);
  const d = validate(ctx.body, { status: { type: 'enum', values: ['draft', 'sent', 'rejected'], required: true, label: 'Status' } });
  tx(() => {
    const o = getQuote(id);
    if (o.status === 'accepted') throw new HttpError(409, 'Oferta została już przyjęta i zamieniona na zamówienie');
    q.run("UPDATE quotes SET status = ?, updated_at = datetime('now','localtime') WHERE id = ?", d.status, id);
    ctx.audit('status', 'quote', id, { from: o.status, to: d.status });
  });
  return { id, status: d.status };
});

/** Przyjęcie oferty: tworzy zamówienie z tymi samymi pozycjami. */
route('POST', '/api/quotes/:id/order', (ctx) => {
  const id = idParam(ctx);
  const orderId = tx(() => {
    const o = getQuote(id);
    if (o.order_id) throw new HttpError(409, 'Z tej oferty utworzono już zamówienie');
    if (o.status === 'rejected') throw new HttpError(409, 'Oferta została odrzucona – przywróć ją, aby utworzyć zamówienie');
    const items = q.all('SELECT * FROM quote_items WHERE quote_id = ? ORDER BY position, id', id);
    const s = getSettings();
    const date = new Date();
    const p = (n) => String(n).padStart(2, '0');
    const orderDate = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
    const year = orderDate.slice(0, 4);
    const number = `${s.order_prefix || 'ZAM'}/${nextCounter(`order:${year}`)}/${year}`;
    const r = q.run('INSERT INTO orders (number, contractor_id, status, order_date, notes, total_net, total_vat, total_gross, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      number, o.contractor_id, 'new', orderDate, `Na podstawie oferty ${o.number}`, o.total_net, o.total_vat, o.total_gross, ctx.user.id);
    const oid = Number(r.lastInsertRowid);
    items.forEach((it, i) => q.run(
      'INSERT INTO order_items (order_id, product_id, name, unit, qty, price_net, vat_rate, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      oid, it.product_id, it.name, it.unit, it.qty, it.price_net, it.vat_rate, i));
    q.run("UPDATE quotes SET status = 'accepted', order_id = ?, updated_at = datetime('now','localtime') WHERE id = ?", oid, id);
    ctx.audit('create', 'order', oid, { number, from_quote: o.number });
    return oid;
  });
  return { id: orderId };
});

route('DELETE', '/api/quotes/:id', (ctx) => {
  const id = idParam(ctx);
  tx(() => {
    const o = getQuote(id);
    if (o.order_id) throw new HttpError(409, 'Z oferty utworzono zamówienie – nie można jej usunąć');
    q.run('DELETE FROM quotes WHERE id = ?', id);
    ctx.audit('delete', 'quote', id, { number: o.number });
  });
  return { ok: true };
}, { min: 'manager' });
