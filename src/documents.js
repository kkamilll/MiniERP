import { q } from './db.js';
import { HttpError } from './http.js';
import { validate } from './validate.js';

export const ITEM_SCHEMA = {
  product_id: { type: 'id', label: 'Produkt' },
  name: { type: 'string', required: true, max: 200, label: 'Nazwa pozycji' },
  unit: { type: 'string', max: 20, default: 'szt.', label: 'Jednostka' },
  qty: { type: 'qty', required: true, min: 0.001, label: 'Ilość' },
  price_net: { type: 'money', required: true, label: 'Cena netto' },
  vat_rate: { type: 'vat', required: true, label: 'Stawka VAT' },
};

export function calcLine(qty, priceNet, vatRate) {
  const net = Math.round(qty * priceNet);
  const vat = vatRate > 0 ? Math.round((net * vatRate) / 100) : 0;
  return { net, vat, gross: net + vat };
}

export function calcTotals(items) {
  return items.reduce(
    (t, it) => {
      const l = calcLine(it.qty, it.price_net, it.vat_rate);
      t.total_net += l.net;
      t.total_vat += l.vat;
      t.total_gross += l.gross;
      return t;
    },
    { total_net: 0, total_vat: 0, total_gross: 0 },
  );
}

export function validateItems(raw, { allowEmpty = false } = {}) {
  if (!Array.isArray(raw) || (raw.length === 0 && !allowEmpty)) throw new HttpError(400, 'Dodaj co najmniej jedną pozycję');
  if (raw.length > 200) throw new HttpError(400, 'Maksymalnie 200 pozycji');
  return raw.map((it, i) => {
    try {
      const v = validate(it, ITEM_SCHEMA);
      if (v.product_id && !q.get('SELECT 1 FROM products WHERE id = ?', v.product_id)) {
        throw new HttpError(400, 'Wybrany produkt nie istnieje');
      }
      return v;
    } catch (e) {
      if (e instanceof HttpError) e.message = `Pozycja ${i + 1}: ${e.message}`;
      throw e;
    }
  });
}

export function requireContractor(id) {
  const c = q.get('SELECT * FROM contractors WHERE id = ?', id);
  if (!c) throw new HttpError(400, 'Wybrany kontrahent nie istnieje', { field: 'contractor_id' });
  return c;
}
