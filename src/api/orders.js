import { addDays, getSettings, nextCounter, q, today, tx } from '../db.js';
import { calcTotals, requireContractor, validateItems } from '../documents.js';
import { HttpError } from '../http.js';
import { hasRole, listQuery, route } from '../router.js';
import { idParam, validate } from '../validate.js';
import { moveStock } from './products.js';
import { createInvoice } from './invoices.js';

const STATUSES = ['new', 'in_progress', 'completed', 'cancelled'];
const SCHEMA = {
  contractor_id: { type: 'id', required: true, label: 'Kontrahent' },
  status: { type: 'enum', values: STATUSES, default: 'new', label: 'Status' },
  order_date: { type: 'date', required: true, label: 'Data zamówienia' },
  delivery_date: { type: 'date', label: 'Termin realizacji' },
  notes: { type: 'text', max: 2000, label: 'Uwagi' },
};

function getOrder(id) {
  const o = q.get(
    `SELECT o.*, c.name AS contractor_name, u.full_name AS created_by_name,
            (SELECT id FROM invoices i WHERE i.order_id = o.id AND i.kind = 'normal' AND i.status <> 'cancelled' LIMIT 1) AS invoice_id
       FROM orders o JOIN contractors c ON c.id = o.contractor_id LEFT JOIN users u ON u.id = o.created_by
      WHERE o.id = ?`, id);
  if (!o) throw new HttpError(404, 'Nie znaleziono zamówienia');
  return o;
}

function saveItems(orderId, items) {
  q.run('DELETE FROM order_items WHERE order_id = ?', orderId);
  items.forEach((it, i) => {
    q.run('INSERT INTO order_items (order_id, product_id, name, unit, qty, price_net, vat_rate, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      orderId, it.product_id, it.name, it.unit, it.qty, it.price_net, it.vat_rate, i);
  });
  const t = calcTotals(items);
  q.run("UPDATE orders SET total_net = ?, total_vat = ?, total_gross = ?, updated_at = datetime('now','localtime') WHERE id = ?",
    t.total_net, t.total_vat, t.total_gross, orderId);
}

/** Zmiana statusu z obsługą magazynu: realizacja zdejmuje towar, cofnięcie realizacji go przywraca. */
function changeStatus(ctx, order, to) {
  if (order.status === to) return;
  if (order.status === 'completed' && !hasRole(ctx.user, 'manager')) {
    throw new HttpError(403, 'Tylko kierownik może zmienić status zrealizowanego zamówienia');
  }
  const allowNegative = getSettings().allow_negative_stock === '1';
  const items = q.all('SELECT * FROM order_items WHERE order_id = ? AND product_id IS NOT NULL', order.id);
  if (to === 'completed' && !order.stock_applied) {
    for (const it of items) {
      moveStock({ productId: it.product_id, kind: 'out', qty: it.qty, note: 'Realizacja zamówienia', ref: order.number, userId: ctx.user.id, allowNegative });
    }
    q.run('UPDATE orders SET stock_applied = 1 WHERE id = ?', order.id);
  } else if (to !== 'completed' && order.stock_applied) {
    for (const it of items) {
      moveStock({ productId: it.product_id, kind: 'in', qty: it.qty, note: 'Cofnięcie realizacji zamówienia', ref: order.number, userId: ctx.user.id, allowNegative: true });
    }
    q.run('UPDATE orders SET stock_applied = 0 WHERE id = ?', order.id);
  }
  q.run("UPDATE orders SET status = ?, updated_at = datetime('now','localtime') WHERE id = ?", to, order.id);
  ctx.audit('status', 'order', order.id, { from: order.status, to });
}

route('GET', '/api/orders', (ctx) => listQuery(ctx, {
  from: 'orders o JOIN contractors c ON c.id = o.contractor_id',
  select: `o.id, o.number, o.status, o.order_date, o.delivery_date, o.total_net, o.total_gross, c.name AS contractor_name, o.contractor_id,
           (SELECT id FROM invoices i WHERE i.order_id = o.id AND i.kind = 'normal' AND i.status <> 'cancelled' LIMIT 1) AS invoice_id`,
  search: ['o.number', 'c.name', 'o.notes'],
  sort: { number: 'o.id', order_date: 'o.order_date', total_gross: 'o.total_gross', contractor_name: 'c.name COLLATE NOCASE', status: 'o.status' },
  defaultSort: 'o.order_date DESC, o.id DESC',
  filters: {
    status: (v) => (STATUSES.includes(v) ? ['o.status = ?', v] : v === 'open' ? ["o.status IN ('new','in_progress')"] : null),
    contractor_id: (v) => (/^\d+$/.test(v) ? ['o.contractor_id = ?', Number(v)] : null),
  },
}));

route('GET', '/api/orders/:id', (ctx) => {
  const o = getOrder(idParam(ctx));
  o.items = q.all('SELECT * FROM order_items WHERE order_id = ? ORDER BY position, id', o.id);
  return o;
});

route('POST', '/api/orders', (ctx) => {
  const d = validate(ctx.body, SCHEMA);
  const items = validateItems(ctx.body.items);
  requireContractor(d.contractor_id);
  if (d.delivery_date && d.delivery_date < d.order_date) throw new HttpError(400, 'Termin realizacji nie może być wcześniejszy niż data zamówienia');
  const id = tx(() => {
    const year = d.order_date.slice(0, 4);
    const number = `${getSettings().order_prefix || 'ZAM'}/${nextCounter(`order:${year}`)}/${year}`;
    const r = q.run(
      'INSERT INTO orders (number, contractor_id, status, order_date, delivery_date, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      number, d.contractor_id, 'new', d.order_date, d.delivery_date, d.notes, ctx.user.id,
    );
    const oid = Number(r.lastInsertRowid);
    saveItems(oid, items);
    ctx.audit('create', 'order', oid, { number });
    if (d.status !== 'new') changeStatus(ctx, getOrder(oid), d.status);
    return oid;
  });
  return { id };
});

route('PUT', '/api/orders/:id', (ctx) => {
  const id = idParam(ctx);
  const d = validate(ctx.body, SCHEMA);
  tx(() => {
    const o = getOrder(id);
    const editable = o.status === 'new' || o.status === 'in_progress';
    if (editable) {
      const items = validateItems(ctx.body.items);
      requireContractor(d.contractor_id);
      if (d.delivery_date && d.delivery_date < d.order_date) throw new HttpError(400, 'Termin realizacji nie może być wcześniejszy niż data zamówienia');
      q.run('UPDATE orders SET contractor_id = ?, order_date = ?, delivery_date = ?, notes = ? WHERE id = ?',
        d.contractor_id, d.order_date, d.delivery_date, d.notes, id);
      saveItems(id, items);
      ctx.audit('update', 'order', id, { number: o.number });
    } else {
      // Zamówienie zamknięte – można zmienić tylko uwagi i status
      q.run('UPDATE orders SET notes = ? WHERE id = ?', d.notes, id);
    }
    changeStatus(ctx, getOrder(id), d.status);
  });
  return { id };
});

route('POST', '/api/orders/:id/status', (ctx) => {
  const id = idParam(ctx);
  const d = validate(ctx.body, { status: { type: 'enum', values: STATUSES, required: true, label: 'Status' } });
  tx(() => changeStatus(ctx, getOrder(id), d.status));
  return { id, status: d.status };
});

route('POST', '/api/orders/:id/invoice', (ctx) => {
  const id = idParam(ctx);
  const invoiceId = tx(() => {
    const o = getOrder(id);
    if (o.invoice_id) throw new HttpError(409, 'Do tego zamówienia wystawiono już fakturę');
    if (o.status === 'cancelled') throw new HttpError(409, 'Nie można zafakturować anulowanego zamówienia');
    const items = q.all('SELECT product_id, name, unit, qty, price_net, vat_rate FROM order_items WHERE order_id = ? ORDER BY position, id', id);
    const issue = today();
    return createInvoice(ctx, {
      contractor_id: o.contractor_id,
      order_id: o.id,
      issue_date: issue,
      sale_date: issue,
      due_date: addDays(issue, parseInt(getSettings().payment_days, 10) || 14),
      payment_method: 'transfer',
      notes: `Dotyczy zamówienia ${o.number}`,
    }, items);
  });
  return { id: invoiceId };
}, { min: 'manager' });

route('DELETE', '/api/orders/:id', (ctx) => {
  const id = idParam(ctx);
  tx(() => {
    const o = getOrder(id);
    if (o.stock_applied || o.status === 'completed') throw new HttpError(409, 'Nie można usunąć zrealizowanego zamówienia. Najpierw je anuluj.');
    if (o.invoice_id) throw new HttpError(409, 'Do zamówienia wystawiono fakturę – nie można go usunąć');
    q.run('DELETE FROM orders WHERE id = ?', id);
    ctx.audit('delete', 'order', id, { number: o.number });
  });
  return { ok: true };
}, { min: 'manager' });

