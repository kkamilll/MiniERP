import { periodRange, q, today, tx } from '../db.js';
import { calcLine } from '../documents.js';
import { HttpError } from '../http.js';
import { listQuery, route } from '../router.js';
import { idParam, validate } from '../validate.js';
import { createCashEntry } from './cash.js';
import { deleteAttachmentsFor } from './attachments.js';

const SCHEMA = {
  expense_date: { type: 'date', required: true, label: 'Data' },
  category: { type: 'string', required: true, max: 60, label: 'Kategoria' },
  description: { type: 'string', required: true, max: 300, label: 'Opis' },
  contractor_id: { type: 'id', label: 'Dostawca' },
  document_no: { type: 'string', max: 60, label: 'Nr dokumentu' },
  amount_net: { type: 'money', required: true, label: 'Kwota netto' },
  vat_rate: { type: 'vat', default: 23, label: 'VAT' },
  paid: { type: 'bool', default: 1, label: 'Opłacone' },
  due_date: { type: 'date', label: 'Termin płatności' },
};

function prepare(body) {
  const d = validate(body, SCHEMA);
  if (d.contractor_id && !q.get('SELECT 1 FROM contractors WHERE id = ?', d.contractor_id)) {
    throw new HttpError(400, 'Wybrany dostawca nie istnieje', { field: 'contractor_id' });
  }
  const l = calcLine(1, d.amount_net, d.vat_rate);
  if (d.due_date && d.due_date < d.expense_date) throw new HttpError(400, 'Termin płatności nie może być wcześniejszy niż data kosztu', { field: 'due_date' });
  return { ...d, amount_vat: l.vat, amount_gross: l.gross };
}

const COLS = ['expense_date', 'category', 'description', 'contractor_id', 'document_no', 'amount_net', 'vat_rate', 'amount_vat', 'amount_gross', 'paid', 'due_date'];

route('GET', '/api/expenses', (ctx) => listQuery(ctx, {
  from: 'expenses e LEFT JOIN contractors c ON c.id = e.contractor_id',
  select: `e.*, c.name AS contractor_name, (SELECT number FROM cash_entries ce WHERE ce.expense_id = e.id) AS cash_number,
           (SELECT COUNT(*) FROM attachments a WHERE a.entity = 'expense' AND a.entity_id = e.id) AS files, (e.paid = 0 AND e.due_date IS NOT NULL AND e.due_date < date('now','localtime')) AS overdue`,
  search: ['e.description', 'e.category', 'e.document_no', 'c.name'],
  sort: { expense_date: 'e.expense_date', amount_gross: 'e.amount_gross', category: 'e.category', due_date: 'e.due_date' },
  defaultSort: 'e.expense_date DESC, e.id DESC',
  filters: {
    category: (v) => ['e.category = ?', v],
    paid: (v) => (v === '1' || v === '0' ? ['e.paid = ?', Number(v)] : v === 'overdue' ? ["e.paid = 0 AND e.due_date < date('now','localtime')"] : null),
    period: (v) => { const r = periodRange(v); return r ? ['e.expense_date BETWEEN ? AND ?', ...r] : null; },
    from: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? ['e.expense_date >= ?', v] : null),
    to: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? ['e.expense_date <= ?', v] : null),
  },
}), { min: 'manager' });

route('GET', '/api/expenses/categories', () => {
  const defaults = ['Biuro', 'Media', 'Marketing', 'Paliwo i transport', 'Towary', 'Usługi obce', 'Wynagrodzenia', 'Podatki i ZUS', 'Czynsz', 'Oprogramowanie', 'Inne'];
  const used = q.all('SELECT DISTINCT category FROM expenses ORDER BY category').map((r) => r.category);
  return [...new Set([...defaults, ...used])];
}, { min: 'manager' });

route('POST', '/api/expenses', (ctx) => {
  const d = prepare(ctx.body);
  const r = q.run(
    `INSERT INTO expenses (${COLS.join(',')}, created_by) VALUES (${COLS.map(() => '?').join(',')}, ?)`,
    ...COLS.map((c) => d[c]), ctx.user.id,
  );
  const id = Number(r.lastInsertRowid);
  ctx.audit('create', 'expense', id, { description: d.description, gross: d.amount_gross });
  return { id };
}, { min: 'manager' });

route('PUT', '/api/expenses/:id', (ctx) => {
  const id = idParam(ctx);
  const d = prepare(ctx.body);
  const r = q.run(`UPDATE expenses SET ${COLS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...COLS.map((c) => d[c]), id);
  if (!r.changes) throw new HttpError(404, 'Nie znaleziono kosztu');
  if (!d.paid) q.run('DELETE FROM cash_entries WHERE expense_id = ?', id);
  ctx.audit('update', 'expense', id, { description: d.description, gross: d.amount_gross });
  return { id };
}, { min: 'manager' });

route('DELETE', '/api/expenses/:id', (ctx) => {
  const id = idParam(ctx);
  const e = q.get('SELECT description, amount_gross FROM expenses WHERE id = ?', id);
  if (!e) throw new HttpError(404, 'Nie znaleziono kosztu');
  tx(() => {
    deleteAttachmentsFor('expense', id);
    q.run('DELETE FROM expenses WHERE id = ?', id);
  });
  ctx.audit('delete', 'expense', id, e);
  return { ok: true };
}, { min: 'manager' });

route('POST', '/api/expenses/:id/pay', (ctx) => {
  const id = idParam(ctx);
  const paid = ctx.body.paid === false ? 0 : 1;
  const cash = ctx.body.cash === true;
  return tx(() => {
    const e = q.get('SELECT * FROM expenses WHERE id = ?', id);
    if (!e) throw new HttpError(404, 'Nie znaleziono kosztu');
    q.run('UPDATE expenses SET paid = ? WHERE id = ?', paid, id);
    let number = null;
    if (!paid) q.run('DELETE FROM cash_entries WHERE expense_id = ?', id);
    else if (cash && !e.paid) {
      number = createCashEntry({
        kind: 'out', date: today(), amount: e.amount_gross, description: `${e.document_no ? e.document_no + ' – ' : ''}${e.description}`.slice(0, 200),
        contractorId: e.contractor_id, expenseId: id, userId: ctx.user.id,
      }).number;
    }
    ctx.audit(paid ? 'paid' : 'unpaid', 'expense', id, { description: e.description, cash: number });
    return { ok: true, paid, cash: number };
  });
}, { min: 'manager' });

route('GET', '/api/expenses/summary', (ctx) => {
  const r = periodRange(ctx.query.get('period') || '') || ['0000-01-01', '9999-12-31'];
  return q.get(
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount_net),0) AS net, COALESCE(SUM(amount_gross),0) AS gross,
            COALESCE(SUM(CASE WHEN paid = 0 THEN amount_gross END),0) AS unpaid
       FROM expenses WHERE expense_date BETWEEN ? AND ?`, ...r);
}, { min: 'manager' });
