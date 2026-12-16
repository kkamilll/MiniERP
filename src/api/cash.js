import { getSettings, nextCounter, periodRange, q, tx } from '../db.js';
import { HttpError } from '../http.js';
import { listQuery, route } from '../router.js';
import { idParam, validate } from '../validate.js';

/**
 * Kasa gotówkowa: dokumenty KP (przyjęcie) i KW (wypłata).
 * Wpłaty gotówkowe do faktur i zapłacone gotówką koszty tworzą dokumenty automatycznie;
 * usunięcie wpłaty lub kosztu usuwa powiązany dokument (klucz obcy ON DELETE CASCADE).
 */
export function createCashEntry({ kind, date, amount, description, contractorId = null, paymentId = null, expenseId = null, userId = null }) {
  if (!(amount > 0)) throw new HttpError(400, 'Kwota dokumentu kasowego musi być większa od zera');
  const year = date.slice(0, 4);
  const number = `${kind === 'in' ? 'KP' : 'KW'}/${nextCounter(`cash-${kind}:${year}`)}/${year}`;
  const r = q.run(
    'INSERT INTO cash_entries (number, kind, entry_date, amount, description, contractor_id, payment_id, expense_id, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    number, kind, date, amount, description, contractorId, paymentId, expenseId, userId);
  return { id: Number(r.lastInsertRowid), number };
}

export const cashBalance = (until = '9999-12-31') => q.get(
  "SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN amount ELSE -amount END),0) AS v FROM cash_entries WHERE entry_date <= ?", until).v;

function range(ctx) {
  const r = periodRange(ctx.query.get('period') || '');
  const ok = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  return r || [ok(ctx.query.get('from')) || '0000-01-01', ok(ctx.query.get('to')) || '9999-12-31'];
}

route('GET', '/api/cash', (ctx) => listQuery(ctx, {
  from: 'cash_entries e LEFT JOIN contractors c ON c.id = e.contractor_id LEFT JOIN users u ON u.id = e.user_id LEFT JOIN invoice_payments p ON p.id = e.payment_id',
  select: `e.*, c.name AS contractor_name, u.full_name AS user_name, p.invoice_id`,
  search: ['e.number', 'e.description', 'c.name'],
  sort: { entry_date: 'e.entry_date', amount: 'e.amount', number: 'e.id' },
  defaultSort: 'e.entry_date DESC, e.id DESC',
  filters: {
    kind: (v) => (v === 'in' || v === 'out' ? ['e.kind = ?', v] : null),
    period: (v) => { const r = periodRange(v); return r ? ['e.entry_date BETWEEN ? AND ?', ...r] : null; },
    from: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? ['e.entry_date >= ?', v] : null),
    to: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? ['e.entry_date <= ?', v] : null),
  },
}), { min: 'manager' });

/** Raport kasowy: stan na początek okresu, przychody, rozchody i stan końcowy. */
route('GET', '/api/cash/summary', (ctx) => {
  const [from, to] = range(ctx);
  const s = q.get(
    `SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN amount END),0) AS income,
            COALESCE(SUM(CASE WHEN kind = 'out' THEN amount END),0) AS outcome, COUNT(*) AS n
       FROM cash_entries WHERE entry_date BETWEEN ? AND ?`, from, to);
  const opening = q.get(
    "SELECT COALESCE(SUM(CASE WHEN kind = 'in' THEN amount ELSE -amount END),0) AS v FROM cash_entries WHERE entry_date < ?", from).v;
  return { from, to, opening, ...s, closing: opening + s.income - s.outcome, balance: cashBalance() };
}, { min: 'manager' });

route('GET', '/api/cash/:id', (ctx) => {
  const e = q.get(
    `SELECT e.*, c.name AS contractor_name, c.nip AS contractor_nip, c.address AS contractor_address, c.postal_code AS contractor_postal,
            c.city AS contractor_city, u.full_name AS user_name, p.invoice_id
       FROM cash_entries e LEFT JOIN contractors c ON c.id = e.contractor_id LEFT JOIN users u ON u.id = e.user_id
       LEFT JOIN invoice_payments p ON p.id = e.payment_id WHERE e.id = ?`, idParam(ctx));
  if (!e) throw new HttpError(404, 'Nie znaleziono dokumentu kasowego');
  const s = getSettings();
  e.seller = { name: s.company_name, nip: s.company_nip, address: s.company_address, postal_code: s.company_postal, city: s.company_city };
  return e;
}, { min: 'manager' });

route('POST', '/api/cash', (ctx) => {
  const d = validate(ctx.body, {
    kind: { type: 'enum', values: ['in', 'out'], required: true, label: 'Rodzaj' },
    entry_date: { type: 'date', required: true, label: 'Data' },
    amount: { type: 'money', required: true, label: 'Kwota' },
    description: { type: 'string', required: true, max: 200, label: 'Tytuł' },
    contractor_id: { type: 'id', label: 'Kontrahent' },
  });
  if (d.amount <= 0) throw new HttpError(400, 'Kwota musi być większa od zera', { field: 'amount' });
  if (d.contractor_id && !q.get('SELECT 1 FROM contractors WHERE id = ?', d.contractor_id)) {
    throw new HttpError(400, 'Wybrany kontrahent nie istnieje', { field: 'contractor_id' });
  }
  const res = tx(() => {
    if (d.kind === 'out') {
      // Stan na dzień dokumentu i stan bieżący – kasa nigdy nie może zejść poniżej zera
      const available = Math.min(cashBalance(d.entry_date), cashBalance());
      if (available - d.amount < 0) {
        throw new HttpError(409, `W kasie brakuje środków – stan na ${d.entry_date.split('-').reverse().join('.')}: ${(available / 100).toFixed(2).replace('.', ',')} zł`, { field: 'amount' });
      }
    }
    const r = createCashEntry({ kind: d.kind, date: d.entry_date, amount: d.amount, description: d.description, contractorId: d.contractor_id, userId: ctx.user.id });
    ctx.audit('create', 'cash', r.id, { number: r.number, amount: d.amount });
    return r;
  });
  return res;
}, { min: 'manager' });

route('DELETE', '/api/cash/:id', (ctx) => {
  const id = idParam(ctx);
  tx(() => {
    const e = q.get('SELECT * FROM cash_entries WHERE id = ?', id);
    if (!e) throw new HttpError(404, 'Nie znaleziono dokumentu kasowego');
    if (e.payment_id) throw new HttpError(409, 'Dokument powstał z wpłaty do faktury – usuń wpłatę na fakturze');
    if (e.expense_id) throw new HttpError(409, 'Dokument powstał z zapłaty kosztu – oznacz koszt jako nieopłacony');
    if (e.kind === 'in' && cashBalance() - e.amount < 0) throw new HttpError(409, 'Usunięcie tego KP spowodowałoby ujemny stan kasy');
    q.run('DELETE FROM cash_entries WHERE id = ?', id);
    ctx.audit('delete', 'cash', id, { number: e.number, amount: e.amount });
  });
  return { ok: true };
}, { min: 'admin' });
