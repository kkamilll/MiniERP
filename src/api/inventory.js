import { nextCounter, q, tx } from '../db.js';
import { HttpError } from '../http.js';
import { listQuery, route } from '../router.js';
import { idParam, validate } from '../validate.js';
import { moveStock } from './products.js';

/**
 * Inwentaryzacja (spis z natury): wpisujesz policzone ilości, system wyrównuje stany
 * ruchami „Korekta” z numerem INW/nr/RRRR i liczy wartość różnic w cenach zakupu.
 */

route('GET', '/api/inventory/sheet', () => q.all(
  `SELECT id, sku, name, unit, stock, purchase_price FROM products
    WHERE active = 1 AND is_service = 0 ORDER BY name COLLATE NOCASE`));

route('GET', '/api/inventories', (ctx) => listQuery(ctx, {
  from: 'inventories v LEFT JOIN users u ON u.id = v.user_id',
  select: 'v.*, u.full_name AS user_name',
  search: ['v.number', 'v.note'],
  defaultSort: 'v.id DESC',
}));

route('GET', '/api/inventories/:id', (ctx) => {
  const v = q.get('SELECT v.*, u.full_name AS user_name FROM inventories v LEFT JOIN users u ON u.id = v.user_id WHERE v.id = ?', idParam(ctx));
  if (!v) throw new HttpError(404, 'Nie znaleziono inwentaryzacji');
  v.items = q.all(
    `SELECT m.product_id, p.sku, p.name, p.unit, p.purchase_price, m.qty AS diff, m.stock_after AS counted, m.stock_after - m.qty AS before
       FROM stock_movements m JOIN products p ON p.id = m.product_id WHERE m.ref = ? AND m.kind = 'adjust' ORDER BY p.name COLLATE NOCASE`, v.number);
  return v;
});

route('POST', '/api/inventories', (ctx) => {
  const d = validate(ctx.body, {
    inv_date: { type: 'date', required: true, label: 'Data spisu' },
    note: { type: 'string', max: 300, label: 'Uwagi' },
  });
  const raw = ctx.body.items;
  if (!Array.isArray(raw) || !raw.length) throw new HttpError(400, 'Wpisz policzoną ilość przynajmniej jednego produktu');
  if (raw.length > 10000) throw new HttpError(400, 'Za dużo pozycji');
  const items = raw.map((it, i) => {
    try {
      return validate(it, { product_id: { type: 'id', required: true, label: 'Produkt' }, counted: { type: 'qty', required: true, min: 0, label: 'Ilość policzona' } });
    } catch (e) {
      if (e instanceof HttpError) e.message = `Pozycja ${i + 1}: ${e.message}`;
      throw e;
    }
  });
  const seen = new Set();
  for (const it of items) {
    if (seen.has(it.product_id)) throw new HttpError(400, 'Produkt powtarza się na liście');
    seen.add(it.product_id);
  }
  return tx(() => {
    const year = d.inv_date.slice(0, 4);
    const number = `INW/${nextCounter(`inventory:${year}`)}/${year}`;
    let changed = 0;
    let diffValue = 0;
    for (const it of items) {
      const p = q.get('SELECT id, stock, purchase_price, is_service FROM products WHERE id = ?', it.product_id);
      if (!p) throw new HttpError(400, 'Wybrany produkt nie istnieje');
      if (p.is_service) continue;
      const diff = Math.round((it.counted - p.stock) * 1000) / 1000;
      if (diff === 0) continue;
      moveStock({ productId: p.id, kind: 'adjust', qty: it.counted, note: d.note ? `Inwentaryzacja – ${d.note}` : 'Inwentaryzacja', ref: number, userId: ctx.user.id, allowNegative: true });
      changed++;
      diffValue += Math.round(diff * p.purchase_price);
    }
    const r = q.run('INSERT INTO inventories (number, inv_date, note, counted, changed, diff_value, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      number, d.inv_date, d.note, items.length, changed, diffValue, ctx.user.id);
    const id = Number(r.lastInsertRowid);
    ctx.audit('inventory', 'stock', id, { number, counted: items.length, changed, diff_value: diffValue });
    return { id, number, counted: items.length, changed, diff_value: diffValue };
  });
}, { min: 'manager' });
