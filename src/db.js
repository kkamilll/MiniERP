import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

// Baza, kopie i załączniki czytelne tylko dla użytkownika, który uruchomił aplikację (Linux, macOS)
process.umask(0o077);
fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });

export const db = new DatabaseSync(config.dbFile);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA secure_delete = ON;
`);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL,
  email TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','manager','employee')),
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS counters (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS contractors (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'client' CHECK (kind IN ('client','supplier','both')),
  name TEXT NOT NULL,
  nip TEXT,
  email TEXT,
  phone TEXT,
  address TEXT,
  postal_code TEXT,
  city TEXT,
  country TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_contractors_name ON contractors(name);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'szt.',
  price_net INTEGER NOT NULL DEFAULT 0,
  purchase_price INTEGER NOT NULL DEFAULT 0,
  vat_rate INTEGER NOT NULL DEFAULT 23,
  stock REAL NOT NULL DEFAULT 0,
  min_stock REAL NOT NULL DEFAULT 0,
  is_service INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('in','out','adjust')),
  qty REAL NOT NULL,
  stock_after REAL NOT NULL,
  note TEXT,
  ref TEXT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_movements_product ON stock_movements(product_id);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  contractor_id INTEGER NOT NULL REFERENCES contractors(id),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','completed','cancelled')),
  order_date TEXT NOT NULL,
  delivery_date TEXT,
  notes TEXT,
  total_net INTEGER NOT NULL DEFAULT 0,
  total_vat INTEGER NOT NULL DEFAULT 0,
  total_gross INTEGER NOT NULL DEFAULT 0,
  stock_applied INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_orders_contractor ON orders(contractor_id);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'szt.',
  qty REAL NOT NULL,
  price_net INTEGER NOT NULL,
  vat_rate INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  contractor_id INTEGER NOT NULL REFERENCES contractors(id),
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  issue_date TEXT NOT NULL,
  sale_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'transfer' CHECK (payment_method IN ('transfer','cash','card')),
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','paid','cancelled')),
  paid_at TEXT,
  notes TEXT,
  buyer_snapshot TEXT NOT NULL,
  seller_snapshot TEXT NOT NULL,
  total_net INTEGER NOT NULL DEFAULT 0,
  total_vat INTEGER NOT NULL DEFAULT 0,
  total_gross INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_invoices_contractor ON invoices(contractor_id);
CREATE INDEX IF NOT EXISTS idx_invoices_issue ON invoices(issue_date);

CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'szt.',
  qty REAL NOT NULL,
  price_net INTEGER NOT NULL,
  vat_rate INTEGER NOT NULL,
  net INTEGER NOT NULL,
  vat INTEGER NOT NULL,
  gross INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY,
  expense_date TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  contractor_id INTEGER REFERENCES contractors(id) ON DELETE SET NULL,
  document_no TEXT,
  amount_net INTEGER NOT NULL,
  vat_rate INTEGER NOT NULL DEFAULT 23,
  amount_vat INTEGER NOT NULL,
  amount_gross INTEGER NOT NULL,
  paid INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','done')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  due_date TEXT,
  assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  username TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id INTEGER,
  details TEXT,
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);

CREATE TABLE IF NOT EXISTS invoice_payments (
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  paid_at TEXT NOT NULL,
  method TEXT,
  note TEXT,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON invoice_payments(invoice_id);

CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  contractor_id INTEGER NOT NULL REFERENCES contractors(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','rejected')),
  quote_date TEXT NOT NULL,
  valid_until TEXT,
  notes TEXT,
  total_net INTEGER NOT NULL DEFAULT 0,
  total_vat INTEGER NOT NULL DEFAULT 0,
  total_gross INTEGER NOT NULL DEFAULT 0,
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_quotes_contractor ON quotes(contractor_id);

CREATE TABLE IF NOT EXISTS quote_items (
  id INTEGER PRIMARY KEY,
  quote_id INTEGER NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'szt.',
  qty REAL NOT NULL,
  price_net INTEGER NOT NULL,
  vat_rate INTEGER NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_quote_items_quote ON quote_items(quote_id);

CREATE TABLE IF NOT EXISTS recurring_invoices (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  contractor_id INTEGER NOT NULL REFERENCES contractors(id),
  interval_months INTEGER NOT NULL DEFAULT 1 CHECK (interval_months IN (1,2,3,6,12)),
  next_date TEXT NOT NULL,
  anchor_day INTEGER NOT NULL DEFAULT 1,
  end_date TEXT,
  payment_days INTEGER NOT NULL DEFAULT 14,
  payment_method TEXT NOT NULL DEFAULT 'transfer',
  split_payment INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  items TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  last_invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  generated_count INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS cash_entries (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('in','out')),
  entry_date TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  description TEXT NOT NULL,
  contractor_id INTEGER REFERENCES contractors(id) ON DELETE SET NULL,
  payment_id INTEGER REFERENCES invoice_payments(id) ON DELETE CASCADE,
  expense_id INTEGER REFERENCES expenses(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_cash_date ON cash_entries(entry_date);
CREATE INDEX IF NOT EXISTS idx_cash_payment ON cash_entries(payment_id);
CREATE INDEX IF NOT EXISTS idx_cash_expense ON cash_entries(expense_id);

CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY,
  entity TEXT NOT NULL CHECK (entity IN ('expense','contractor')),
  entity_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  stored TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_attachments_entity ON attachments(entity, entity_id);

CREATE TABLE IF NOT EXISTS inventories (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  inv_date TEXT NOT NULL,
  note TEXT,
  counted INTEGER NOT NULL DEFAULT 0,
  changed INTEGER NOT NULL DEFAULT 0,
  diff_value INTEGER NOT NULL DEFAULT 0,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
`;

/** Kolumny dodawane do istniejących baz (migracje przyrostowe). */
const COLUMNS = [
  ['invoices', 'kind', "TEXT NOT NULL DEFAULT 'normal'"],
  ['invoices', 'corrected_id', 'INTEGER'],
  ['invoices', 'correction_reason', 'TEXT'],
  ['invoices', 'paid_amount', 'INTEGER NOT NULL DEFAULT 0'],
  ['invoices', 'split_payment', 'INTEGER NOT NULL DEFAULT 0'],
  ['invoices', 'recurring_id', 'INTEGER'],
  ['invoice_items', 'corr_side', 'TEXT'],
  ['expenses', 'due_date', 'TEXT'],
  ['users', 'totp_secret', 'TEXT'],
  ['users', 'totp_pending', 'TEXT'],
  ['users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'totp_last_step', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'recovery_codes', 'TEXT'],
  ['invoice_payments', 'bank_ref', 'TEXT'],
];

function hasColumn(table, col) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
}

export const DEFAULT_SETTINGS = {
  company_name: 'Moja Firma Sp. z o.o.',
  company_nip: '',
  company_address: '',
  company_postal: '',
  company_city: '',
  company_email: '',
  company_phone: '',
  company_bank: '',
  invoice_prefix: 'FV',
  order_prefix: 'ZAM',
  payment_days: '14',
  allow_negative_stock: '0',
  correction_prefix: 'KOR',
  invoice_footer: '',
  quote_prefix: 'OF',
  quote_valid_days: '30',
  quote_terms: '',
};

const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    if (cache.size > 500) cache.clear();
    cache.set(sql, s);
  }
  return s;
}

/** Wszystkie zapytania przechodzą przez prepared statements z parametrami. */
export const q = {
  get: (sql, ...params) => stmt(sql).get(...params),
  all: (sql, ...params) => stmt(sql).all(...params),
  run: (sql, ...params) => stmt(sql).run(...params),
};

let txDepth = 0;
export function tx(fn) {
  if (txDepth > 0) return fn();
  txDepth++;
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    txDepth--;
  }
}

export function migrate() {
  db.exec(SCHEMA);
  for (const [table, col, def] of COLUMNS) {
    if (hasColumn(table, col)) continue;
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
    if (table === 'invoices' && col === 'paid_amount') {
      // Faktury opłacone przed wprowadzeniem płatności częściowych: jedna płatność na całą kwotę
      db.exec(`UPDATE invoices SET paid_amount = total_gross WHERE status = 'paid';
        INSERT INTO invoice_payments (invoice_id, amount, paid_at, note)
          SELECT id, total_gross, COALESCE(paid_at, issue_date), 'Płatność sprzed aktualizacji' FROM invoices WHERE status = 'paid';`);
    }
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_invoices_corrected ON invoices(corrected_id);
    CREATE INDEX IF NOT EXISTS idx_expenses_paid ON expenses(paid, due_date);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_bank ON invoice_payments(bank_ref) WHERE bank_ref IS NOT NULL;`);
  const ins = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
}

export function getSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const row of q.all('SELECT key, value FROM settings')) {
    if (Object.hasOwn(DEFAULT_SETTINGS, row.key)) out[row.key] = row.value;
  }
  return out;
}

export function nextCounter(key) {
  return q.get(
    'INSERT INTO counters (key, value) VALUES (?, 1) ON CONFLICT(key) DO UPDATE SET value = value + 1 RETURNING value',
    key,
  ).value;
}

export function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + days);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Dodaje miesiące, zachowując dzień (przycięty do końca miesiąca), np. 31.01 + 1 → 28/29.02. */
export function addMonths(dateStr, months, day = Number(dateStr.slice(8, 10))) {
  const [y, m] = dateStr.split('-').map(Number);
  const t = new Date(y, m - 1 + months, 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(Math.min(day, last))}`;
}

/** Zakres dat dla nazwanych okresów używanych w filtrach list. Zwraca [od, do] lub null. */
export function periodRange(name) {
  const d = new Date();
  const y = d.getFullYear();
  const m = d.getMonth();
  const p = (n) => String(n).padStart(2, '0');
  const ds = (x) => `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
  switch (name) {
    case 'month': return [ds(new Date(y, m, 1)), ds(new Date(y, m + 1, 0))];
    case 'prev': return [ds(new Date(y, m - 1, 1)), ds(new Date(y, m, 0))];
    case 'quarter': { const q = Math.floor(m / 3) * 3; return [ds(new Date(y, q, 1)), ds(new Date(y, q + 3, 0))]; }
    case 'year': return [`${y}-01-01`, `${y}-12-31`];
    case 'lastyear': return [`${y - 1}-01-01`, `${y - 1}-12-31`];
    default: return null;
  }
}
