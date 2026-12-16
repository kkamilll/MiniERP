import { HttpError } from './http.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/;
const PHONE_RE = /^\+?[\d\s()-]{6,24}$/;
const POSTAL_RE = /^[A-Za-z0-9\s-]{3,10}$/;
export const VAT_RATES = [23, 8, 5, 0, -1]; // -1 = zwolniony (zw)

function fail(field, rule, msg) {
  throw new HttpError(400, msg.replace('{f}', rule.label || field), { field });
}

/** Sprawdza polski NIP (suma kontrolna) albo europejski numer VAT (np. DE123456789). */
export function isValidNip(raw) {
  const v = String(raw).replace(/[\s-]/g, '').toUpperCase();
  if (/^PL\d{10}$/.test(v)) return isValidNip(v.slice(2));
  if (/^\d{10}$/.test(v)) {
    const w = [6, 5, 7, 2, 3, 4, 5, 6, 7];
    const sum = w.reduce((s, weight, i) => s + weight * Number(v[i]), 0);
    return sum % 11 === Number(v[9]);
  }
  return /^[A-Z]{2}[A-Z0-9]{2,13}$/.test(v);
}

function parseDecimal(v, decimals) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v !== 'string') return NaN;
  const s = v.replace(/[\s ]/g, '').replace(',', '.');
  const re = new RegExp(`^-?\\d{1,13}(\\.\\d{1,${decimals}})?$`);
  return re.test(s) ? Number(s) : NaN;
}

function coerce(field, v, rule) {
  switch (rule.type) {
    case 'string':
    case 'text': {
      if (typeof v !== 'string' && typeof v !== 'number') fail(field, rule, 'Pole "{f}" ma nieprawidłowy format');
      const s = String(v);
      const max = rule.max ?? (rule.type === 'text' ? 5000 : 200);
      if (s.length > max) fail(field, rule, `Pole "{f}" może mieć maksymalnie ${max} znaków`);
      if (rule.min && s.length < rule.min) fail(field, rule, `Pole "{f}" musi mieć co najmniej ${rule.min} znaków`);
      if (rule.pattern && !rule.pattern.test(s)) fail(field, rule, rule.patternMsg || 'Pole "{f}" ma nieprawidłowy format');
      // usuwamy znaki sterujące (poza nową linią i tabulacją w polach tekstowych)
      return rule.type === 'text' ? s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '') : s.replace(/[\u0000-\u001F\u007F]/g, '');
    }
    case 'email': {
      const s = String(v).toLowerCase();
      if (s.length > 254 || !EMAIL_RE.test(s)) fail(field, rule, 'Nieprawidłowy adres e-mail');
      return s;
    }
    case 'phone': {
      const s = String(v);
      if (!PHONE_RE.test(s)) fail(field, rule, 'Nieprawidłowy numer telefonu');
      return s;
    }
    case 'postal': {
      const s = String(v);
      if (!POSTAL_RE.test(s)) fail(field, rule, 'Nieprawidłowy kod pocztowy');
      return s;
    }
    case 'nip': {
      const s = String(v).replace(/[\s-]/g, '').toUpperCase();
      if (!isValidNip(s)) fail(field, rule, 'Nieprawidłowy NIP (sprawdź sumę kontrolną)');
      return s;
    }
    case 'int':
    case 'id': {
      const n = typeof v === 'number' ? v : /^-?\d+$/.test(String(v)) ? Number(v) : NaN;
      const min = rule.type === 'id' ? 1 : rule.min ?? -1e12;
      const max = rule.max ?? 1e12;
      if (!Number.isSafeInteger(n) || n < min || n > max) fail(field, rule, 'Pole "{f}" ma nieprawidłową wartość');
      return n;
    }
    case 'money': {
      const n = parseDecimal(v, 2);
      if (!Number.isFinite(n)) fail(field, rule, 'Pole "{f}" musi być kwotą (np. 123,45)');
      const cents = Math.round(n * 100);
      const min = rule.min ?? 0;
      if (cents < min * 100 || cents > 1e13) fail(field, rule, 'Pole "{f}" ma nieprawidłową kwotę');
      return cents;
    }
    case 'qty': {
      const n = parseDecimal(v, 3);
      if (!Number.isFinite(n)) fail(field, rule, 'Pole "{f}" musi być liczbą (maks. 3 miejsca po przecinku)');
      const min = rule.min ?? 0;
      if (n < min || n > 1e9) fail(field, rule, `Pole "{f}" musi być ≥ ${min}`);
      return Math.round(n * 1000) / 1000;
    }
    case 'vat': {
      const n = Number(v);
      if (!VAT_RATES.includes(n)) fail(field, rule, 'Nieprawidłowa stawka VAT');
      return n;
    }
    case 'enum': {
      const s = String(v);
      if (!rule.values.includes(s)) fail(field, rule, 'Pole "{f}" ma niedozwoloną wartość');
      return s;
    }
    case 'date': {
      const s = String(v);
      const d = new Date(s + 'T00:00:00Z');
      if (!DATE_RE.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) {
        fail(field, rule, 'Pole "{f}" musi być poprawną datą');
      }
      return s;
    }
    case 'bool': {
      if (v === true || v === 1 || v === '1' || v === 'true' || v === 'on') return 1;
      if (v === false || v === 0 || v === '0' || v === 'false') return 0;
      return fail(field, rule, 'Pole "{f}" ma nieprawidłową wartość');
    }
    default:
      throw new Error(`Nieznany typ walidacji: ${rule.type}`);
  }
}

/**
 * Waliduje i normalizuje dane wejściowe wg schematu.
 * Zwraca nowy obiekt zawierający WYŁĄCZNIE pola ze schematu (brak mass-assignment).
 */
export function validate(input, schema, { partial = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'Nieprawidłowe dane');
  }
  const out = {};
  for (const [key, rule] of Object.entries(schema)) {
    const has = Object.hasOwn(input, key);
    if (partial && !has) continue;
    let v = has ? input[key] : undefined;
    if (typeof v === 'string' && rule.trim !== false) v = v.trim();
    if (v === undefined || v === null || v === '') {
      if (rule.required) fail(key, rule, 'Pole "{f}" jest wymagane');
      out[key] = rule.default !== undefined ? rule.default : null;
      continue;
    }
    out[key] = coerce(key, v, rule);
  }
  return out;
}

export function idParam(ctx, name = 'id') {
  const n = Number(ctx.params[name]);
  if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(400, 'Nieprawidłowy identyfikator');
  return n;
}
