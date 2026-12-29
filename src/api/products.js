import { getSettings, nextCounter, q, tx } from '../db.js';
import { calcLine } from '../documents.js';
import { HttpError } from '../http.js';
import { hasRole, listQuery, route } from '../router.js';
import { idParam, validate } from '../validate.js';

const SCHEMA = {
  sku: { type: 'string', required: true, max: 50, pattern: /^[\w./-]+$/, patternMsg: 'Kod (SKU) może zawierać litery, cyfry oraz . / - _', label: 'Kod (SKU)' },
  name: { type: 'string', required: true, max: 200, label: 'Nazwa' },
  unit: { type: 'string', max: 20, default: 'szt.', label: 'Jednostka' },
  price_net: { type: 'money', default: 0, label: 'Cena netto' },
  purchase_price: { type: 'money', default: 0, label: 'Cena zakupu' },
  vat_rate: { type: 'vat', default: 23, label: 'VAT' },
  min_stock: { type: 'qty', default: 0, label: 'Stan minimalny' },
  is_service: { type: 'bool', default: 0, label: 'Usługa' },
  active: { type: 'bool', default: 1, label: 'Aktywny' },
  description: { type: 'text', max: 2000, label: 'Opis' },
};
const FIELDS = Object.keys(SCHEMA);

route('GET', '/api/products', (ctx) => listQuery(ctx, {
  from: 'products p',
  select: 'p.*, (p.is_service = 0 AND p.stock <= p.min_stock) AS low_stock',
  search: ['p.name', 'p.sku', 'p.description'],
  sort: { name: 'p.name COLLATE NOCASE', sku: 'p.sku', stock: 'p.stock', price_net: 'p.price_net' },
  defaultSort: 'p.name COLLATE NOCASE ASC',
  filters: {
    active: (v) => (v === '1' ? ['p.active = 1'] : v === '0' ? ['p.active = 0'] : null),
    low: (v) => (v === '1' ? ['p.is_service = 0 AND p.stock <= p.min_stock AND p.active = 1'] : null),
  },
}));

route('GET', '/api/products/:id', (ctx) => {
  const p = q.get('SELECT * FROM products WHERE id = ?', idParam(ctx));
  if (!p) throw new HttpError(404, 'Nie znaleziono produktu');
  if (ctx.query.get('details') !== '1') return p;
  p.movements = q.all(
    `SELECT m.*, u.full_name AS user_name FROM stock_movements m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.product_id = ? ORDER BY m.id DESC LIMIT 30`, p.id);
  p.sales = q.get(
    `SELECT COALESCE(SUM(it.qty),0) AS qty, COALESCE(SUM(it.net),0) AS net, COUNT(DISTINCT i.contractor_id) AS clients
       FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id
      WHERE it.product_id = ? AND i.status <> 'cancelled' AND i.issue_date >= date('now','localtime','-12 months')`, p.id);
  p.reserved = q.get(
    `SELECT COALESCE(SUM(oi.qty),0) AS qty, COUNT(DISTINCT o.id) AS orders FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE oi.product_id = ? AND o.status IN ('new','in_progress')`, p.id);
  p.monthly = q.all(
    `SELECT substr(i.issue_date,1,7) AS month, SUM(it.qty) AS qty, SUM(it.net) AS net
       FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id
      WHERE it.product_id = ? AND i.status <> 'cancelled' AND i.issue_date >= date('now','localtime','start of month','-11 months')
      GROUP BY month ORDER BY month`, p.id);
  return p;
});

route('POST', '/api/products', (ctx) => {
  const d = validate(ctx.body, SCHEMA);
  const initial = validate(ctx.body, { stock: { type: 'qty', default: 0, label: 'Stan początkowy' } }).stock;
  const id = tx(() => {
    const r = q.run(
      `INSERT INTO products (${FIELDS.join(',')}, stock) VALUES (${FIELDS.map(() => '?').join(',')}, ?)`,
      ...FIELDS.map((f) => d[f]), d.is_service ? 0 : initial,
    );
    const pid = Number(r.lastInsertRowid);
    if (!d.is_service && initial > 0) {
      q.run('INSERT INTO stock_movements (product_id, kind, qty, stock_after, note, user_id) VALUES (?, ?, ?, ?, ?, ?)',
        pid, 'in', initial, initial, 'Stan początkowy', ctx.user.id);
    }
    return pid;
  });
  ctx.audit('create', 'product', id, { sku: d.sku, name: d.name });
  return { id };
}, { min: 'manager' });

route('PUT', '/api/products/:id', (ctx) => {
  const id = idParam(ctx);
  const d = validate(ctx.body, SCHEMA);
  const r = q.run(
    `UPDATE products SET ${FIELDS.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`,
    ...FIELDS.map((f) => d[f]), id,
  );
  if (!r.changes) throw new HttpError(404, 'Nie znaleziono produktu');
  ctx.audit('update', 'product', id, { sku: d.sku, name: d.name });
  return { id };
}, { min: 'manager' });

route('DELETE', '/api/products/:id', (ctx) => {
  const id = idParam(ctx);
  const p = q.get('SELECT sku, name FROM products WHERE id = ?', id);
  if (!p) throw new HttpError(404, 'Nie znaleziono produktu');
  const used = q.get(
    'SELECT (SELECT COUNT(*) FROM order_items WHERE product_id = ?) + (SELECT COUNT(*) FROM invoice_items WHERE product_id = ?) AS n', id, id).n;
  if (used > 0) throw new HttpError(409, 'Produkt występuje w zamówieniach lub fakturach. Zamiast usuwać, oznacz go jako nieaktywny.');
  q.run('DELETE FROM products WHERE id = ?', id);
  ctx.audit('delete', 'product', id, p);
  return { ok: true };
}, { min: 'manager' });

/* ---------------------- Ruchy magazynowe ---------------------- */

/** Zmienia stan magazynowy produktu i zapisuje ruch. Wywoływać wewnątrz transakcji. */
export function moveStock({ productId, kind, qty, note, ref, userId, allowNegative }) {
  const p = q.get('SELECT id, name, stock, is_service FROM products WHERE id = ?', productId);
  if (!p) throw new HttpError(404, 'Nie znaleziono produktu');
  if (p.is_service) return null;
  let after;
  if (kind === 'in') after = p.stock + qty;
  else if (kind === 'out') after = p.stock - qty;
  else after = qty; // adjust = ustawienie stanu (inwentaryzacja)
  after = Math.round(after * 1000) / 1000;
  if (after < 0 && !allowNegative) {
    throw new HttpError(409, `Niewystarczający stan magazynowy: ${p.name} (dostępne: ${p.stock})`);
  }
  const delta = Math.round((after - p.stock) * 1000) / 1000;
  q.run('UPDATE products SET stock = ? WHERE id = ?', after, p.id);
  q.run('INSERT INTO stock_movements (product_id, kind, qty, stock_after, note, ref, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    p.id, kind, kind === 'adjust' ? delta : qty, after, note ?? null, ref ?? null, userId ?? null);
  return after;
}

route('POST', '/api/products/:id/movements', (ctx) => {
  const id = idParam(ctx);
  const d = validate(ctx.body, {
    kind: { type: 'enum', values: ['in', 'out', 'adjust'], required: true, label: 'Rodzaj' },
    qty: { type: 'qty', required: true, label: 'Ilość' },
    note: { type: 'string', max: 200, label: 'Uwagi' },
  });
  if (d.kind !== 'adjust' && d.qty <= 0) throw new HttpError(400, 'Ilość musi być większa od zera', { field: 'qty' });
  const allowNegative = getSettings().allow_negative_stock === '1';
  const after = tx(() => moveStock({ productId: id, kind: d.kind, qty: d.qty, note: d.note, userId: ctx.user.id, allowNegative }));
  if (after === null) throw new HttpError(400, 'Usługi nie mają stanu magazynowego');
  ctx.audit('stock_' + d.kind, 'product', id, { qty: d.qty, stock_after: after });
  return { stock: after };
});

route('GET', '/api/stock-movements', (ctx) => listQuery(ctx, {
  from: 'stock_movements m JOIN products p ON p.id = m.product_id LEFT JOIN users u ON u.id = m.user_id',
  select: 'm.*, p.name AS product_name, p.sku, p.unit, u.full_name AS user_name',
  search: ['p.name', 'p.sku', 'm.note', 'm.ref'],
  defaultSort: 'm.id DESC',
  filters: {
    product_id: (v) => (/^\d+$/.test(v) ? ['m.product_id = ?', Number(v)] : null),
    kind: (v) => (['in', 'out', 'adjust'].includes(v) ? ['m.kind = ?', v] : null),
  },
}));

/* ---------------------- Przyjęcie dostawy (PZ) ---------------------- */

route('POST', '/api/stock/receipt', (ctx) => {
  const d = validate(ctx.body, {
    receipt_date: { type: 'date', required: true, label: 'Data przyjęcia' },
    contractor_id: { type: 'id', label: 'Dostawca' },
    document_no: { type: 'string', max: 60, label: 'Nr dokumentu dostawcy' },
    note: { type: 'string', max: 200, label: 'Uwagi' },
    update_prices: { type: 'bool', default: 0, label: 'Aktualizuj ceny zakupu' },
    create_expense: { type: 'bool', default: 0, label: 'Zarejestruj koszt' },
    expense_paid: { type: 'bool', default: 0, label: 'Koszt opłacony' },
  });
  const raw = ctx.body.items;
  if (!Array.isArray(raw) || !raw.length) throw new HttpError(400, 'Dodaj co najmniej jedną pozycję');
  if (raw.length > 200) throw new HttpError(400, 'Maksymalnie 200 pozycji');
  const items = raw.map((it, i) => {
    try {
      return validate(it, {
        product_id: { type: 'id', required: true, label: 'Produkt' },
        qty: { type: 'qty', required: true, min: 0.001, label: 'Ilość' },
        purchase_price: { type: 'money', label: 'Cena zakupu' },
      });
    } catch (e) {
      if (e instanceof HttpError) e.message = `Pozycja ${i + 1}: ${e.message}`;
      throw e;
    }
  });
  if (d.create_expense && !hasRole(ctx.user, 'manager')) throw new HttpError(403, 'Rejestrowanie kosztów wymaga uprawnień kierownika');
  if (d.update_prices && !hasRole(ctx.user, 'manager')) throw new HttpError(403, 'Zmiana cen zakupu wymaga uprawnień kierownika');
  if (d.create_expense && !d.contractor_id) throw new HttpError(400, 'Aby zarejestrować koszt, wybierz dostawcę', { field: 'contractor_id' });

  const result = tx(() => {
    if (d.contractor_id && !q.get('SELECT 1 FROM contractors WHERE id = ?', d.contractor_id)) {
      throw new HttpError(400, 'Wybrany dostawca nie istnieje', { field: 'contractor_id' });
    }
    const year = d.receipt_date.slice(0, 4);
    const number = `PZ/${nextCounter(`receipt:${year}`)}/${year}`;
    const ref = d.document_no ? `${number} (${d.document_no})` : number;
    const byRate = new Map();
    for (const it of items) {
      const p = q.get('SELECT id, name, is_service, vat_rate, purchase_price FROM products WHERE id = ?', it.product_id);
      if (!p) throw new HttpError(400, 'Wybrany produkt nie istnieje');
      if (p.is_service) throw new HttpError(400, `„${p.name}” to usługa - nie ma stanu magazynowego`);
      moveStock({ productId: p.id, kind: 'in', qty: it.qty, note: d.note || 'Przyjęcie dostawy', ref, userId: ctx.user.id, allowNegative: true });
      const price = it.purchase_price ?? p.purchase_price;
      if (d.update_prices && it.purchase_price !== null) q.run('UPDATE products SET purchase_price = ? WHERE id = ?', it.purchase_price, p.id);
      const net = Math.round(it.qty * price);
      byRate.set(p.vat_rate, (byRate.get(p.vat_rate) || 0) + net);
    }
    let total = 0;
    for (const v of byRate.values()) total += v;
    if (d.create_expense && total > 0) {
      for (const [rate, net] of byRate) {
        const l = calcLine(1, net, rate);
        q.run(`INSERT INTO expenses (expense_date, category, description, contractor_id, document_no, amount_net, vat_rate, amount_vat, amount_gross, paid, created_by)
                VALUES (?, 'Towary', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          d.receipt_date, `Zakup towarów - ${number}`, d.contractor_id, d.document_no, net, rate, l.vat, l.gross, d.expense_paid, ctx.user.id);
      }
    }
    ctx.audit('stock_receipt', 'product', null, { number, items: items.length, value_net: total });
    return { number, value_net: total };
  });
  return result;
});

/* ------------------------------ Import CSV ------------------------------ */

route('POST', '/api/products/import', (ctx) => {
  const rows = ctx.body.rows;
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(400, 'Brak wierszy do importu');
  if (rows.length > 2000) throw new HttpError(400, 'Jednorazowo można zaimportować maksymalnie 2000 wierszy');
  const result = { created: 0, updated: 0, skipped: 0, errors: [] };
  tx(() => {
    rows.forEach((row, i) => {
      try {
        const d = validate(row, SCHEMA);
        const stock = validate(row, { stock: { type: 'qty', default: 0, label: 'Stan' } }).stock;
        const existing = q.get('SELECT id FROM products WHERE sku = ?', d.sku);
        if (existing) {
          if (!ctx.body.update) { result.skipped++; return; }
          q.run(`UPDATE products SET ${FIELDS.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`, ...FIELDS.map((f) => d[f]), existing.id);
          result.updated++;
        } else {
          const r = q.run(`INSERT INTO products (${FIELDS.join(',')}, stock) VALUES (${FIELDS.map(() => '?').join(',')}, ?)`,
            ...FIELDS.map((f) => d[f]), d.is_service ? 0 : stock);
          if (!d.is_service && stock > 0) {
            q.run('INSERT INTO stock_movements (product_id, kind, qty, stock_after, note, user_id) VALUES (?, ?, ?, ?, ?, ?)',
              Number(r.lastInsertRowid), 'in', stock, stock, 'Stan początkowy (import)', ctx.user.id);
          }
          result.created++;
        }
      } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        if (result.errors.length < 50) result.errors.push({ row: i + 2, error: err.message });
      }
    });
  });
  ctx.audit('import', 'product', null, { created: result.created, updated: result.updated, errors: result.errors.length });
  return result;
}, { min: 'manager' });
