import crypto from 'node:crypto';
import { q, tx } from '../db.js';
import { HttpError } from '../http.js';
import { route } from '../router.js';
import { recordBankPayment } from './invoices.js';

/**
 * Import wyciągu bankowego: dopasowanie wpływów do nieopłaconych faktur (po numerze w tytule,
 * a gdy go brak – po kwocie i kontrahencie) oraz wydatków do nieopłaconych kosztów.
 * Najpierw podgląd (match), potem zatwierdzenie wybranych pozycji (apply). Ponowny import tego samego
 * wyciągu nie zaksięguje wpłat drugi raz (odcisk każdej operacji jest zapisywany przy wpłacie).
 */

function parseDate(v) {
  const s = String(v ?? '').trim();
  let m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/.exec(s);
  if (m) return fmt(m[1], m[2], m[3]);
  m = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})/.exec(s);
  if (m) return fmt(m[3], m[2], m[1]);
  return null;
}
function fmt(y, mo, d) {
  const out = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = new Date(out + 'T12:00:00');
  return Number.isNaN(t.getTime()) || t.getDate() !== Number(d) ? null : out;
}

/** „1 234,56”, „-1234.56 PLN”, „1.234,56” → grosze. */
function parseAmount(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) : null;
  let s = String(v ?? '').replace(/[^\d,.\-+]/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && Math.abs(n) < 1e10 ? Math.round(n * 100) : null;
}

const norm = (s) => String(s || '').toUpperCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/Ł/g, 'L');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Regex numeru dokumentu odporny na spacje/myślniki zamiast ukośników, ale bez sklejania cyfr (FV/1/11 ≠ FV/11/1). */
function numberRegex(number) {
  const parts = norm(number).split(/[^A-Z0-9]+/).filter(Boolean);
  if (!parts.length) return null;
  const SEP = '[\\s/\\-_.\\\\]';
  let src = '';
  parts.forEach((p, i) => {
    if (i > 0) {
      const prevAlpha = /[A-Z]$/.test(parts[i - 1]);
      src += /^\d/.test(p) && prevAlpha ? `${SEP}*` : `${SEP}+`;
    }
    src += escapeRe(p);
  });
  return new RegExp(`(^|[^A-Z0-9])${src}($|[^0-9])`);
}

/** Znaczące słowa nazwy (bez form prawnych), do rozpoznania kontrahenta w tytule przelewu. */
const STOP = new Set(['SP', 'ZOO', 'Z', 'O', 'OO', 'SA', 'SPJ', 'SPK', 'SKA', 'JAWNA', 'SPOLKA', 'FIRMA', 'USLUGI', 'PPHU', 'PHU', 'FHU']);
const nameWords = (name) => norm(name).split(/[^A-Z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w));

route('POST', '/api/bank/match', (ctx) => {
  const rows = ctx.body.rows;
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(400, 'Brak operacji w pliku');
  if (rows.length > 3000) throw new HttpError(400, 'Maksymalnie 3000 operacji w jednym imporcie');

  const invoices = q.all(
    `SELECT i.id, i.number, i.total_gross - i.paid_amount AS remaining, i.issue_date, c.name AS contractor_name, c.nip
       FROM invoices i JOIN contractors c ON c.id = i.contractor_id
      WHERE i.status = 'unpaid' AND i.total_gross > i.paid_amount`).map((i) => ({ ...i, re: numberRegex(i.number), words: nameWords(i.contractor_name) }));
  const expenses = q.all(
    `SELECT e.id, e.description, e.document_no, e.amount_gross, c.name AS contractor_name, c.nip
       FROM expenses e LEFT JOIN contractors c ON c.id = e.contractor_id WHERE e.paid = 0`)
    .map((e) => ({ ...e, re: e.document_no ? numberRegex(e.document_no) : null, words: nameWords(e.contractor_name) }));
  const knownRefs = new Set(q.all('SELECT bank_ref FROM invoice_payments WHERE bank_ref IS NOT NULL').map((r) => r.bank_ref));

  const mentions = (item, text, digits) => (item.nip && digits.includes(item.nip)) || (item.words.length && item.words.some((w) => text.includes(w)));

  const out = rows.slice(0, 3000).map((raw, idx) => {
    const date = parseDate(raw?.date);
    const amount = parseAmount(raw?.amount);
    const title = String(raw?.title ?? '').slice(0, 300);
    const party = String(raw?.counterparty ?? '').slice(0, 200);
    const base = { row: idx + 1, date, amount, title, counterparty: party };
    if (!date || amount === null || amount === 0) return { ...base, status: 'invalid' };
    const ref = crypto.createHash('sha256').update(`${date}|${amount}|${title}|${party}`).digest('hex').slice(0, 32);
    base.ref = ref;
    if (knownRefs.has(ref)) return { ...base, status: 'done' };
    const text = norm(`${title} ${party}`);
    const digits = text.replace(/[^0-9]/g, '');

    if (amount > 0) {
      const byNumber = invoices.filter((i) => i.re && i.re.test(text));
      if (byNumber.length) {
        const best = byNumber.find((i) => i.remaining === amount) || byNumber[0];
        return { ...base, status: 'match', kind: 'invoice', confidence: 'number', target: pickInv(best), amount_diff: amount - best.remaining };
      }
      const sameAmount = invoices.filter((i) => i.remaining === amount);
      const byParty = sameAmount.filter((i) => mentions(i, text, digits));
      if (byParty.length === 1) return { ...base, status: 'match', kind: 'invoice', confidence: 'amount_party', target: pickInv(byParty[0]), amount_diff: 0 };
      if (sameAmount.length === 1) return { ...base, status: 'match', kind: 'invoice', confidence: 'amount', target: pickInv(sameAmount[0]), amount_diff: 0 };
      return { ...base, status: 'none' };
    }
    const value = -amount;
    const exp = expenses.filter((e) => e.amount_gross === value && ((e.re && e.re.test(text)) || mentions(e, text, digits)));
    const one = exp.length === 1 ? exp[0] : null;
    if (one) return { ...base, status: 'match', kind: 'expense', confidence: one.re && one.re.test(text) ? 'number' : 'amount_party', target: { id: one.id, label: one.description, contractor_name: one.contractor_name, document_no: one.document_no, remaining: one.amount_gross } };
    return { ...base, status: 'none' };
  });
  return { rows: out };
}, { min: 'manager' });

const pickInv = (i) => ({ id: i.id, label: i.number, contractor_name: i.contractor_name, remaining: i.remaining });

route('POST', '/api/bank/apply', (ctx) => {
  const items = ctx.body.items;
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'Nie wybrano żadnej operacji');
  if (items.length > 3000) throw new HttpError(400, 'Za dużo operacji');
  const res = { invoices: 0, expenses: 0, amount: 0, skipped: 0 };
  tx(() => {
    for (const it of items) {
      const id = Number(it?.id);
      const date = parseDate(it?.date);
      const amount = parseAmount(it?.amount);
      const ref = /^[0-9a-f]{32}$/.test(String(it?.ref)) ? String(it.ref) : null;
      if (!Number.isInteger(id) || id < 1 || !date || amount === null || !ref) { res.skipped++; continue; }
      if (it.kind === 'invoice' && amount > 0) {
        const v = recordBankPayment(ctx, id, { amount, date, ref, note: `Wyciąg: ${String(it.title || '').slice(0, 150)}` });
        if (v > 0) { res.invoices++; res.amount += v; } else res.skipped++;
      } else if (it.kind === 'expense' && amount < 0) {
        const r = q.run('UPDATE expenses SET paid = 1 WHERE id = ? AND paid = 0 AND amount_gross = ?', id, -amount);
        if (r.changes) { res.expenses++; ctx.audit('paid', 'expense', id, { source: 'wyciąg' }); } else res.skipped++;
      } else res.skipped++;
    }
  });
  ctx.audit('bank_import', 'system', null, res);
  return res;
}, { min: 'manager' });

export const _test = { parseDate, parseAmount, numberRegex };
