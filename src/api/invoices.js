import { addDays, getSettings, nextCounter, periodRange, q, today, tx } from '../db.js';
import { calcLine, requireContractor, validateItems } from '../documents.js';
import { HttpError } from '../http.js';
import { listQuery, route } from '../router.js';
import { idParam, validate } from '../validate.js';
import { createCashEntry } from './cash.js';
import { moveStock } from './products.js';

const SCHEMA = {
  contractor_id: { type: 'id', required: true, label: 'Nabywca' },
  issue_date: { type: 'date', required: true, label: 'Data wystawienia' },
  sale_date: { type: 'date', required: true, label: 'Data sprzedaży' },
  due_date: { type: 'date', required: true, label: 'Termin płatności' },
  payment_method: { type: 'enum', values: ['transfer', 'cash', 'card'], default: 'transfer', label: 'Forma płatności' },
  split_payment: { type: 'bool', default: 0, label: 'Mechanizm podzielonej płatności' },
  notes: { type: 'text', max: 2000, label: 'Uwagi' },
};

/** Faktura nieopłacona, z dodatnim saldem i po terminie. */
export const OVERDUE_SQL = "(i.status = 'unpaid' AND i.total_gross > i.paid_amount AND i.due_date < date('now','localtime'))";

const buyerSnapshot = (c) => JSON.stringify({
  name: c.name, nip: c.nip, address: c.address, postal_code: c.postal_code, city: c.city, country: c.country, email: c.email,
});

const sellerSnapshot = () => {
  const s = getSettings();
  return JSON.stringify({
    name: s.company_name, nip: s.company_nip, address: s.company_address, postal_code: s.company_postal,
    city: s.company_city, bank: s.company_bank, email: s.company_email, phone: s.company_phone, footer: s.invoice_footer,
  });
};

/**
 * Zapisuje pozycje faktury. Dla korekty: pozycje „przed” z ujemną ilością i pozycje „po” –
 * suma wszystkich linii daje różnicę, dzięki czemu raporty i zestawienia VAT liczą się same.
 */
function saveItems(invoiceId, items, before = null) {
  q.run('DELETE FROM invoice_items WHERE invoice_id = ?', invoiceId);
  const t = { net: 0, vat: 0, gross: 0 };
  let pos = 0;
  const insert = (it, sign, side) => {
    const l = calcLine(it.qty, it.price_net, it.vat_rate);
    q.run(
      'INSERT INTO invoice_items (invoice_id, product_id, name, unit, qty, price_net, vat_rate, net, vat, gross, position, corr_side) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      invoiceId, it.product_id ?? null, it.name, it.unit, sign * it.qty, it.price_net, it.vat_rate, sign * l.net, sign * l.vat, sign * l.gross, pos++, side,
    );
    t.net += sign * l.net;
    t.vat += sign * l.vat;
    t.gross += sign * l.gross;
  };
  if (before) before.forEach((it) => insert(it, -1, 'before'));
  items.forEach((it) => insert(it, 1, before ? 'after' : null));
  q.run('UPDATE invoices SET total_net = ?, total_vat = ?, total_gross = ? WHERE id = ?', t.net, t.vat, t.gross, invoiceId);
  return t;
}

function checkDates(d) {
  if (d.due_date < d.issue_date) throw new HttpError(400, 'Termin płatności nie może być wcześniejszy niż data wystawienia', { field: 'due_date' });
}

function newNumber(kind, issueDate) {
  const [y, m] = issueDate.split('-');
  const s = getSettings();
  const prefix = kind === 'correction' ? s.correction_prefix || 'KOR' : s.invoice_prefix || 'FV';
  return `${prefix}/${nextCounter(`${kind === 'correction' ? 'correction' : 'invoice'}:${y}-${m}`)}/${m}/${y}`;
}

/** Tworzy fakturę (wywoływać w transakcji). Zwraca id. */
export function createInvoice(ctx, d, items) {
  const c = requireContractor(d.contractor_id);
  checkDates(d);
  const number = newNumber('normal', d.issue_date);
  const r = q.run(
    `INSERT INTO invoices (number, contractor_id, order_id, issue_date, sale_date, due_date, payment_method, split_payment, notes, buyer_snapshot, seller_snapshot, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    number, d.contractor_id, d.order_id ?? null, d.issue_date, d.sale_date, d.due_date, d.payment_method, d.split_payment ? 1 : 0, d.notes,
    buyerSnapshot(c), sellerSnapshot(), ctx.user.id,
  );
  const id = Number(r.lastInsertRowid);
  saveItems(id, items);
  ctx.audit('create', 'invoice', id, { number });
  return id;
}

function getInvoice(id) {
  const inv = q.get(
    `SELECT i.*, c.name AS contractor_name, o.number AS order_number, ${OVERDUE_SQL} AS overdue,
            oi.number AS corrected_number
       FROM invoices i JOIN contractors c ON c.id = i.contractor_id
       LEFT JOIN orders o ON o.id = i.order_id
       LEFT JOIN invoices oi ON oi.id = i.corrected_id
      WHERE i.id = ?`, id);
  if (!inv) throw new HttpError(404, 'Nie znaleziono faktury');
  return inv;
}

const activeCorrections = (id) =>
  q.all("SELECT id, number, issue_date, total_net, total_gross, status FROM invoices WHERE corrected_id = ? AND status <> 'cancelled' ORDER BY id", id);

/** Aktualny stan pozycji faktury (po ostatniej korekcie). */
function currentItems(originalId) {
  const last = q.get("SELECT id FROM invoices WHERE corrected_id = ? AND status <> 'cancelled' ORDER BY id DESC LIMIT 1", originalId);
  const sql = 'SELECT product_id, name, unit, qty, price_net, vat_rate FROM invoice_items WHERE invoice_id = ? ';
  return last
    ? q.all(sql + "AND corr_side = 'after' ORDER BY position, id", last.id)
    : q.all(sql + 'ORDER BY position, id', originalId);
}

route('GET', '/api/invoices', (ctx) => listQuery(ctx, {
  from: 'invoices i JOIN contractors c ON c.id = i.contractor_id',
  select: `i.id, i.number, i.kind, i.issue_date, i.due_date, i.status, i.paid_at, i.paid_amount, i.total_net, i.total_vat, i.total_gross,
           i.contractor_id, i.payment_method, c.name AS contractor_name, c.nip AS contractor_nip, ${OVERDUE_SQL} AS overdue`,
  search: ['i.number', 'c.name', 'c.nip'],
  sort: { number: 'i.id', issue_date: 'i.issue_date', due_date: 'i.due_date', total_gross: 'i.total_gross', contractor_name: 'c.name COLLATE NOCASE' },
  defaultSort: 'i.issue_date DESC, i.id DESC',
  filters: {
    status: (v) => (v === 'overdue' ? [OVERDUE_SQL]
      : v === 'partial' ? ["i.status = 'unpaid' AND i.paid_amount <> 0"]
        : ['unpaid', 'paid', 'cancelled'].includes(v) ? ['i.status = ?', v] : null),
    kind: (v) => (['normal', 'correction'].includes(v) ? ['i.kind = ?', v] : null),
    period: (v) => { const r = periodRange(v); return r ? ['i.issue_date BETWEEN ? AND ?', ...r] : null; },
    contractor_id: (v) => (/^\d+$/.test(v) ? ['i.contractor_id = ?', Number(v)] : null),
    from: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? ['i.issue_date >= ?', v] : null),
    to: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? ['i.issue_date <= ?', v] : null),
  },
}));

route('GET', '/api/invoices/:id', (ctx) => {
  const inv = getInvoice(idParam(ctx));
  const items = q.all('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY position, id', inv.id);
  if (inv.kind === 'correction') {
    inv.items_before = items.filter((it) => it.corr_side === 'before').map((it) => ({ ...it, qty: -it.qty, net: -it.net, vat: -it.vat, gross: -it.gross }));
    inv.items = items.filter((it) => it.corr_side === 'after');
  } else {
    inv.items = items;
    inv.corrections = activeCorrections(inv.id);
  }
  inv.buyer = JSON.parse(inv.buyer_snapshot);
  inv.seller = JSON.parse(inv.seller_snapshot);
  delete inv.buyer_snapshot;
  delete inv.seller_snapshot;
  inv.vat_summary = q.all(
    'SELECT vat_rate, SUM(net) AS net, SUM(vat) AS vat, SUM(gross) AS gross FROM invoice_items WHERE invoice_id = ? GROUP BY vat_rate ORDER BY vat_rate DESC',
    inv.id);
  inv.payments = q.all(
    `SELECT p.id, p.amount, p.paid_at, p.method, p.note, u.full_name AS user_name,
            (SELECT ce.id FROM cash_entries ce WHERE ce.payment_id = p.id) AS cash_id,
            (SELECT ce.number FROM cash_entries ce WHERE ce.payment_id = p.id) AS cash_number
       FROM invoice_payments p LEFT JOIN users u ON u.id = p.user_id WHERE p.invoice_id = ? ORDER BY p.paid_at, p.id`, inv.id);
  if (inv.recurring_id) inv.recurring_name = q.get('SELECT name FROM recurring_invoices WHERE id = ?', inv.recurring_id)?.name || null;
  return inv;
});

/** Dane do wystawienia korekty: aktualne pozycje faktury. */
route('GET', '/api/invoices/:id/current-items', (ctx) => {
  const inv = getInvoice(idParam(ctx));
  return { number: inv.number, items: currentItems(inv.id) };
}, { min: 'manager' });

route('POST', '/api/invoices', (ctx) => {
  const d = validate(ctx.body, SCHEMA);
  const items = validateItems(ctx.body.items);
  const id = tx(() => createInvoice(ctx, d, items));
  return { id };
}, { min: 'manager' });

route('PUT', '/api/invoices/:id', (ctx) => {
  const id = idParam(ctx);
  const d = validate(ctx.body, SCHEMA);
  const items = validateItems(ctx.body.items);
  tx(() => {
    const inv = getInvoice(id);
    if (inv.status !== 'unpaid') throw new HttpError(409, 'Można edytować tylko nieopłacone faktury');
    if (inv.kind === 'correction') throw new HttpError(409, 'Korekty nie można edytować – anuluj ją i wystaw nową');
    if (inv.paid_amount) throw new HttpError(409, 'Do faktury zarejestrowano wpłaty – usuń je przed edycją lub wystaw korektę');
    if (activeCorrections(id).length) throw new HttpError(409, 'Do faktury wystawiono korektę – zmiany wprowadzaj kolejną korektą');
    const c = requireContractor(d.contractor_id);
    checkDates(d);
    q.run(
      'UPDATE invoices SET contractor_id = ?, issue_date = ?, sale_date = ?, due_date = ?, payment_method = ?, split_payment = ?, notes = ?, buyer_snapshot = ? WHERE id = ?',
      d.contractor_id, d.issue_date, d.sale_date, d.due_date, d.payment_method, d.split_payment, d.notes, buyerSnapshot(c), id,
    );
    saveItems(id, items);
    ctx.audit('update', 'invoice', id, { number: inv.number });
  });
  return { id };
}, { min: 'manager' });

/* ------------------------------ Korekty ------------------------------ */

const sameItems = (a, b) => {
  const norm = (list) => JSON.stringify(list.map((it) => [it.product_id ?? null, it.name, it.unit, Number(it.qty), it.price_net, it.vat_rate]));
  return norm(a) === norm(b);
};

route('POST', '/api/invoices/:id/correction', (ctx) => {
  const id = idParam(ctx);
  const d = validate(ctx.body, {
    issue_date: { type: 'date', required: true, label: 'Data wystawienia korekty' },
    reason: { type: 'string', required: true, max: 300, label: 'Przyczyna korekty' },
    notes: { type: 'text', max: 2000, label: 'Uwagi' },
    restock: { type: 'bool', default: 0, label: 'Zwrot na magazyn' },
  });
  const items = validateItems(ctx.body.items, { allowEmpty: true });
  const newId = tx(() => {
    const orig = getInvoice(id);
    if (orig.kind !== 'normal') throw new HttpError(409, 'Korektę wystawia się do faktury pierwotnej, nie do innej korekty');
    if (orig.status === 'cancelled') throw new HttpError(409, 'Nie można korygować anulowanej faktury');
    if (d.issue_date < orig.issue_date) throw new HttpError(400, 'Data korekty nie może być wcześniejsza niż data faktury', { field: 'issue_date' });
    const before = currentItems(id);
    if (sameItems(before, items)) throw new HttpError(400, 'Korekta nie zmienia żadnej pozycji');
    const settings = getSettings();
    const number = newNumber('correction', d.issue_date);
    const due = addDays(d.issue_date, parseInt(settings.payment_days, 10) || 14);
    const r = q.run(
      `INSERT INTO invoices (number, kind, corrected_id, correction_reason, contractor_id, order_id, issue_date, sale_date, due_date,
                             payment_method, split_payment, notes, buyer_snapshot, seller_snapshot, created_by)
       SELECT ?, 'correction', id, ?, contractor_id, order_id, ?, sale_date, ?, payment_method, split_payment, ?, buyer_snapshot, ?, ?
         FROM invoices WHERE id = ?`,
      number, d.reason, d.issue_date, due, d.notes, sellerSnapshot(), ctx.user.id, id,
    );
    const cid = Number(r.lastInsertRowid);
    const t = saveItems(cid, items, before);
    // Korekta „do zera” w wartościach (np. tylko zmiana nazwy) jest od razu rozliczona
    if (t.gross === 0) q.run("UPDATE invoices SET status = 'paid', paid_at = ? WHERE id = ?", d.issue_date, cid);
    // Opcjonalnie: zmniejszone ilości towarów wracają na magazyn (zwrot od klienta)
    if (d.restock) {
      const diff = new Map();
      for (const it of before) if (it.product_id) diff.set(it.product_id, (diff.get(it.product_id) || 0) + Number(it.qty));
      for (const it of items) if (it.product_id) diff.set(it.product_id, (diff.get(it.product_id) || 0) - Number(it.qty));
      for (const [pid, qty] of diff) {
        const back = Math.round(qty * 1000) / 1000;
        if (back > 0) moveStock({ productId: pid, kind: 'in', qty: back, note: `Zwrot – korekta do ${orig.number}`, ref: number, userId: ctx.user.id });
      }
    }
    ctx.audit('create', 'invoice', cid, { number, correction_of: orig.number });
    return cid;
  });
  return { id: newId };
}, { min: 'manager' });

/* ------------------------------ Płatności ------------------------------ */

function refreshPaymentStatus(id) {
  const inv = q.get('SELECT total_gross FROM invoices WHERE id = ?', id);
  const s = q.get('SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS paid, MAX(paid_at) AS last FROM invoice_payments WHERE invoice_id = ?', id);
  const g = inv.total_gross;
  const settled = s.n > 0 && (g > 0 ? s.paid >= g : g < 0 ? s.paid <= g : true);
  q.run('UPDATE invoices SET paid_amount = ?, status = ?, paid_at = ? WHERE id = ?',
    s.paid, settled ? 'paid' : 'unpaid', settled ? s.last : null, id);
}

/** Wpłata z wyciągu bankowego (wywoływać w transakcji). Zwraca zaksięgowaną kwotę (0, gdy już zaksięgowana lub brak należności). */
export function recordBankPayment(ctx, invoiceId, { amount, date, note, ref }) {
  const inv = q.get('SELECT id, number, status, total_gross, paid_amount FROM invoices WHERE id = ?', invoiceId);
  if (!inv || inv.status !== 'unpaid') return 0;
  if (ref && q.get('SELECT 1 FROM invoice_payments WHERE bank_ref = ?', ref)) return 0;
  const remaining = inv.total_gross - inv.paid_amount;
  if (remaining <= 0) return 0;
  const value = Math.min(amount, remaining);
  q.run('INSERT INTO invoice_payments (invoice_id, amount, paid_at, method, note, user_id, bank_ref) VALUES (?, ?, ?, ?, ?, ?, ?)',
    inv.id, value, date, 'transfer', note, ctx.user.id, ref || null);
  refreshPaymentStatus(inv.id);
  ctx.audit('paid', 'invoice', inv.id, { number: inv.number, amount: value, source: 'wyciąg' });
  return value;
}

route('POST', '/api/invoices/:id/pay', (ctx) => {
  const id = idParam(ctx);
  const d = validate(ctx.body, {
    paid_at: { type: 'date', label: 'Data płatności' },
    amount: { type: 'money', label: 'Kwota' },
    method: { type: 'enum', values: ['transfer', 'cash', 'card'], label: 'Forma płatności' },
    note: { type: 'string', max: 200, label: 'Uwagi' },
  });
  const res = tx(() => {
    const inv = getInvoice(id);
    if (inv.status !== 'unpaid') throw new HttpError(409, 'Faktura nie oczekuje na płatność');
    const remaining = inv.total_gross - inv.paid_amount;
    let amount = remaining;
    // Kwotę częściową można podać tylko dla zwykłych należności (dla korekt „do zwrotu” rozliczamy całość)
    if (remaining > 0 && d.amount !== null) {
      if (d.amount <= 0) throw new HttpError(400, 'Kwota musi być większa od zera', { field: 'amount' });
      if (d.amount > remaining) throw new HttpError(400, `Kwota przekracza pozostałą należność (${(remaining / 100).toFixed(2).replace('.', ',')} zł)`, { field: 'amount' });
      amount = d.amount;
    }
    const paidAt = d.paid_at || today();
    const method = d.method || inv.payment_method;
    const pr = q.run('INSERT INTO invoice_payments (invoice_id, amount, paid_at, method, note, user_id) VALUES (?, ?, ?, ?, ?, ?)',
      id, amount, paidAt, method, d.note, ctx.user.id);
    // Wpłata gotówką = dokument KP w kasie (zwrot gotówką dla korekty = KW)
    let cash = null;
    if (method === 'cash' && amount !== 0) {
      cash = createCashEntry({
        kind: amount > 0 ? 'in' : 'out', date: paidAt, amount: Math.abs(amount),
        description: amount > 0 ? `Zapłata za fakturę ${inv.number}` : `Zwrot do korekty ${inv.number}`,
        contractorId: inv.contractor_id, paymentId: Number(pr.lastInsertRowid), userId: ctx.user.id,
      }).number;
    }
    refreshPaymentStatus(id);
    ctx.audit('paid', 'invoice', id, { number: inv.number, amount, cash });
    return { ...q.get('SELECT status, paid_amount FROM invoices WHERE id = ?', id), cash };
  });
  return { ok: true, ...res };
}, { min: 'manager' });

route('DELETE', '/api/invoices/:id/payments/:pid', (ctx) => {
  const id = idParam(ctx);
  const pid = idParam(ctx, 'pid');
  tx(() => {
    const inv = getInvoice(id);
    if (inv.status === 'cancelled') throw new HttpError(409, 'Faktura jest anulowana');
    const p = q.get('SELECT amount FROM invoice_payments WHERE id = ? AND invoice_id = ?', pid, id);
    if (!p) throw new HttpError(404, 'Nie znaleziono płatności');
    q.run('DELETE FROM invoice_payments WHERE id = ?', pid);
    refreshPaymentStatus(id);
    ctx.audit('unpaid', 'invoice', id, { number: inv.number, amount: p.amount });
  });
  return { ok: true };
}, { min: 'manager' });

route('POST', '/api/invoices/:id/unpay', (ctx) => {
  const id = idParam(ctx);
  tx(() => {
    const inv = getInvoice(id);
    if (inv.status === 'cancelled' || (inv.status !== 'paid' && !inv.paid_amount)) throw new HttpError(409, 'Faktura nie ma zarejestrowanych płatności');
    q.run('DELETE FROM invoice_payments WHERE invoice_id = ?', id);
    q.run("UPDATE invoices SET status = 'unpaid', paid_amount = 0, paid_at = NULL WHERE id = ?", id);
    ctx.audit('unpaid', 'invoice', id, { number: inv.number });
  });
  return { ok: true };
}, { min: 'manager' });

route('POST', '/api/invoices/:id/cancel', (ctx) => {
  const id = idParam(ctx);
  tx(() => {
    const inv = getInvoice(id);
    if (inv.status !== 'unpaid') throw new HttpError(409, 'Można anulować tylko nieopłaconą fakturę');
    if (inv.paid_amount) throw new HttpError(409, 'Do faktury zarejestrowano wpłaty – najpierw je usuń');
    if (inv.kind === 'normal' && activeCorrections(id).length) throw new HttpError(409, 'Do faktury wystawiono korekty – najpierw je anuluj');
    if (inv.kind === 'correction') {
      const last = q.get("SELECT id FROM invoices WHERE corrected_id = ? AND status <> 'cancelled' ORDER BY id DESC LIMIT 1", inv.corrected_id);
      if (last && last.id !== id) throw new HttpError(409, 'Można anulować tylko ostatnią korektę danej faktury');
    }
    q.run("UPDATE invoices SET status = 'cancelled' WHERE id = ?", id);
    ctx.audit('cancel', 'invoice', id, { number: inv.number });
  });
  return { ok: true };
}, { min: 'manager' });

/* ------------------------- Wezwanie do zapłaty ------------------------- */

route('GET', '/api/contractors/:id/reminder', (ctx) => {
  const id = idParam(ctx);
  const c = requireContractor(id);
  const invoices = q.all(
    `SELECT i.id, i.number, i.issue_date, i.due_date, i.total_gross, i.paid_amount, i.total_gross - i.paid_amount AS remaining,
            CAST(julianday('now','localtime') - julianday(i.due_date) AS INTEGER) AS days
       FROM invoices i WHERE i.contractor_id = ? AND ${OVERDUE_SQL} ORDER BY i.due_date`, id);
  const s = getSettings();
  return {
    contractor: c,
    seller: { name: s.company_name, nip: s.company_nip, address: s.company_address, postal_code: s.company_postal, city: s.company_city, bank: s.company_bank, email: s.company_email, phone: s.company_phone },
    invoices,
    total: invoices.reduce((a, i) => a + i.remaining, 0),
    date: today(),
  };
}, { min: 'manager' });
