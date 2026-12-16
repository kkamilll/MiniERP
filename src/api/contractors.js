import { config } from '../config.js';
import { q, today, tx } from '../db.js';
import { HttpError } from '../http.js';
import { listQuery, route } from '../router.js';
import { hit } from '../security.js';
import { idParam, isValidNip, validate } from '../validate.js';
import { deleteAttachmentsFor } from './attachments.js';

const SCHEMA = {
  kind: { type: 'enum', values: ['client', 'supplier', 'both'], default: 'client', label: 'Typ' },
  name: { type: 'string', required: true, max: 200, label: 'Nazwa' },
  nip: { type: 'nip', label: 'NIP' },
  email: { type: 'email', label: 'E-mail' },
  phone: { type: 'phone', label: 'Telefon' },
  address: { type: 'string', max: 200, label: 'Adres' },
  postal_code: { type: 'postal', label: 'Kod pocztowy' },
  city: { type: 'string', max: 100, label: 'Miasto' },
  country: { type: 'string', max: 100, default: 'Polska', label: 'Kraj' },
  notes: { type: 'text', max: 2000, label: 'Notatki' },
};
const FIELDS = Object.keys(SCHEMA);

route('GET', '/api/contractors', (ctx) => listQuery(ctx, {
  from: 'contractors c',
  select: `c.*,
    (SELECT COALESCE(SUM(total_gross - paid_amount),0) FROM invoices i WHERE i.contractor_id = c.id AND i.status = 'unpaid') AS unpaid_gross`,
  search: ['c.name', 'c.nip', 'c.city', 'c.email', 'c.phone'],
  sort: { name: 'c.name COLLATE NOCASE', city: 'c.city', created_at: 'c.created_at', unpaid_gross: 'unpaid_gross' },
  defaultSort: 'c.name COLLATE NOCASE ASC',
  filters: {
    kind: (v) => (v === 'client' ? ["c.kind IN ('client','both')"] : v === 'supplier' ? ["c.kind IN ('supplier','both')"] : null),
  },
}));

route('GET', '/api/contractors/:id', (ctx) => {
  const id = idParam(ctx);
  const c = q.get('SELECT * FROM contractors WHERE id = ?', id);
  if (!c) throw new HttpError(404, 'Nie znaleziono kontrahenta');
  const stats = q.get(
    `SELECT COUNT(CASE WHEN kind = 'normal' THEN 1 END) AS invoices,
            COALESCE(SUM(CASE WHEN status <> 'cancelled' THEN total_gross END),0) AS total_gross,
            COALESCE(SUM(CASE WHEN status = 'unpaid' THEN total_gross - paid_amount END),0) AS unpaid_gross,
            COALESCE(SUM(CASE WHEN status = 'unpaid' AND total_gross > paid_amount AND due_date < date('now','localtime') THEN total_gross - paid_amount END),0) AS overdue_gross
       FROM invoices WHERE contractor_id = ?`, id);
  const invoices = q.all(
    `SELECT id, number, kind, issue_date, due_date, status, total_gross, paid_amount,
            (status = 'unpaid' AND total_gross > paid_amount AND due_date < date('now','localtime')) AS overdue
       FROM invoices WHERE contractor_id = ? ORDER BY issue_date DESC, id DESC LIMIT 20`, id);
  const orders = q.all(
    'SELECT id, number, order_date, status, total_gross FROM orders WHERE contractor_id = ? ORDER BY order_date DESC, id DESC LIMIT 20', id);
  return { ...c, stats, invoices, orders };
});

route('POST', '/api/contractors', (ctx) => {
  const d = validate(ctx.body, SCHEMA);
  const r = q.run(
    `INSERT INTO contractors (${FIELDS.join(',')}) VALUES (${FIELDS.map(() => '?').join(',')})`,
    ...FIELDS.map((f) => d[f]),
  );
  const id = Number(r.lastInsertRowid);
  ctx.audit('create', 'contractor', id, { name: d.name });
  return { id };
});

route('PUT', '/api/contractors/:id', (ctx) => {
  const id = idParam(ctx);
  const d = validate(ctx.body, SCHEMA);
  const r = q.run(
    `UPDATE contractors SET ${FIELDS.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`,
    ...FIELDS.map((f) => d[f]), id,
  );
  if (!r.changes) throw new HttpError(404, 'Nie znaleziono kontrahenta');
  ctx.audit('update', 'contractor', id, { name: d.name });
  return { id };
});

route('DELETE', '/api/contractors/:id', (ctx) => {
  const id = idParam(ctx);
  const c = q.get('SELECT name FROM contractors WHERE id = ?', id);
  if (!c) throw new HttpError(404, 'Nie znaleziono kontrahenta');
  tx(() => {
    q.run('DELETE FROM contractors WHERE id = ?', id);
    deleteAttachmentsFor('contractor', id);
  });
  ctx.audit('delete', 'contractor', id, { name: c.name });
  return { ok: true };
}, { min: 'manager' });

/* --------------------- Biała lista VAT (Ministerstwo Finansów) --------------------- */

/** Rozbija adres z białej listy („UL. DŁUGA 5, 00-001 WARSZAWA”) na części. */
function splitAddress(a) {
  if (!a) return {};
  const m = /^(.*?),?\s*(\d{2}-\d{3})\s+(.+)$/.exec(a.trim());
  if (!m) return { address: a };
  return { address: m[1].replace(/,\s*$/, ''), postal_code: m[2], city: m[3] };
}

const titleCase = (s) => (s && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s.,/-])(\p{L})/gu, (_, p, c) => p + c.toUpperCase()) : s);

route('GET', '/api/nip/:nip', async (ctx) => {
  const nip = String(ctx.params.nip);
  if (!/^\d{10}$/.test(nip) || !isValidNip(nip)) throw new HttpError(400, 'Nieprawidłowy NIP');
  const rl = hit(`nip:${ctx.user.id}`, 30, 60 * 60_000);
  if (!rl.ok) throw new HttpError(429, 'Zbyt wiele zapytań do białej listy. Spróbuj za jakiś czas.');
  let data;
  try {
    const res = await fetch(`${config.vatWhitelistUrl}/api/search/nip/${nip}?date=${today()}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    data = await res.json();
    if (!res.ok) throw new HttpError(502, data?.message ? `Biała lista VAT: ${data.message}` : 'Biała lista VAT jest chwilowo niedostępna');
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, 'Nie udało się połączyć z białą listą VAT (sprawdź połączenie z internetem)');
  }
  const s = data?.result?.subject;
  if (!s) throw new HttpError(404, 'Nie znaleziono podmiotu o tym NIP w wykazie podatników VAT');
  const addr = splitAddress(s.workingAddress || s.residenceAddress);
  return {
    name: s.name,
    nip: s.nip,
    regon: s.regon,
    status_vat: s.statusVat,
    accounts: s.accountNumbers || [],
    address: titleCase(addr.address || ''),
    postal_code: addr.postal_code || '',
    city: titleCase(addr.city || ''),
    country: 'Polska',
  };
});

/* ------------------------------ Import CSV ------------------------------ */

route('POST', '/api/contractors/import', (ctx) => {
  const rows = ctx.body.rows;
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(400, 'Brak wierszy do importu');
  if (rows.length > 2000) throw new HttpError(400, 'Jednorazowo można zaimportować maksymalnie 2000 wierszy');
  const result = { created: 0, updated: 0, skipped: 0, errors: [] };
  tx(() => {
    rows.forEach((row, i) => {
      try {
        const d = validate(row, SCHEMA);
        const existing = d.nip ? q.get('SELECT id FROM contractors WHERE nip = ?', d.nip) : q.get('SELECT id FROM contractors WHERE name = ? COLLATE NOCASE', d.name);
        if (existing) {
          if (!ctx.body.update) { result.skipped++; return; }
          q.run(`UPDATE contractors SET ${FIELDS.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`, ...FIELDS.map((f) => d[f]), existing.id);
          result.updated++;
        } else {
          q.run(`INSERT INTO contractors (${FIELDS.join(',')}) VALUES (${FIELDS.map(() => '?').join(',')})`, ...FIELDS.map((f) => d[f]));
          result.created++;
        }
      } catch (err) {
        if (!(err instanceof HttpError)) throw err;
        if (result.errors.length < 50) result.errors.push({ row: i + 2, error: err.message });
      }
    });
  });
  ctx.audit('import', 'contractor', null, { created: result.created, updated: result.updated, errors: result.errors.length });
  return result;
}, { min: 'manager' });
