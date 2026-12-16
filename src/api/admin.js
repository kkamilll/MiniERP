import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { db, DEFAULT_SETTINGS, getSettings, q, today, tx } from '../db.js';
import { HttpError } from '../http.js';
import { listQuery, route } from '../router.js';
import { validate } from '../validate.js';
import { encryptBackup } from '../backupcrypt.js';
import { ATTACH_DIR } from './attachments.js';

/* --------------------------- Ustawienia --------------------------- */

const SETTINGS_SCHEMA = {
  company_name: { type: 'string', required: true, max: 200, label: 'Nazwa firmy' },
  company_nip: { type: 'nip', label: 'NIP' },
  company_address: { type: 'string', max: 200, label: 'Adres' },
  company_postal: { type: 'postal', label: 'Kod pocztowy' },
  company_city: { type: 'string', max: 100, label: 'Miasto' },
  company_email: { type: 'email', label: 'E-mail' },
  company_phone: { type: 'phone', label: 'Telefon' },
  company_bank: { type: 'string', max: 60, pattern: /^[A-Z0-9 ]+$/i, patternMsg: 'Numer konta może zawierać tylko litery, cyfry i spacje', label: 'Numer konta' },
  invoice_prefix: { type: 'string', required: true, max: 10, pattern: /^[A-Za-z0-9-]+$/, patternMsg: 'Prefiks: tylko litery, cyfry i -', label: 'Prefiks faktur' },
  order_prefix: { type: 'string', required: true, max: 10, pattern: /^[A-Za-z0-9-]+$/, patternMsg: 'Prefiks: tylko litery, cyfry i -', label: 'Prefiks zamówień' },
  payment_days: { type: 'int', min: 0, max: 365, default: 14, label: 'Termin płatności (dni)' },
  allow_negative_stock: { type: 'bool', default: 0, label: 'Ujemne stany' },
  correction_prefix: { type: 'string', required: true, max: 10, pattern: /^[A-Za-z0-9-]+$/, patternMsg: 'Prefiks: tylko litery, cyfry i -', label: 'Prefiks korekt' },
  invoice_footer: { type: 'text', max: 1000, label: 'Stopka faktury' },
  quote_prefix: { type: 'string', default: 'OF', max: 10, pattern: /^[A-Za-z0-9-]+$/, patternMsg: 'Prefiks: tylko litery, cyfry i -', label: 'Prefiks ofert' },
  quote_valid_days: { type: 'int', min: 1, max: 365, default: 30, label: 'Ważność oferty (dni)' },
  quote_terms: { type: 'text', max: 2000, label: 'Warunki oferty' },
};

route('GET', '/api/settings', () => getSettings());

route('PUT', '/api/settings', (ctx) => {
  const d = validate(ctx.body, SETTINGS_SCHEMA);
  tx(() => {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (!Object.hasOwn(d, key)) continue;
      q.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(d[key] ?? ''));
    }
  });
  ctx.audit('update', 'settings', null);
  return getSettings();
}, { min: 'admin' });

/* --------------------------- Dziennik zdarzeń --------------------------- */

route('GET', '/api/audit', (ctx) => listQuery(ctx, {
  from: 'audit_log',
  search: ['username', 'action', 'entity', 'details', 'ip'],
  defaultSort: 'id DESC',
  filters: {
    action: (v) => ['action = ?', v],
    entity: (v) => ['entity = ?', v],
  },
}), { min: 'admin' });

/* --------------------------- Kopia zapasowa --------------------------- */

route('GET', '/api/admin/backup', (ctx) => {
  const tmp = path.join(os.tmpdir(), `minierp-backup-${crypto.randomBytes(8).toString('hex')}.db`);
  const cleanup = () => fs.rm(tmp, { force: true }, () => {});
  let size;
  try {
    db.prepare('VACUUM INTO ?').run(tmp);
    size = fs.statSync(tmp).size;
  } catch (err) {
    cleanup();
    throw err;
  }
  ctx.audit('backup', 'system', null);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  ctx.res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': size,
    'Content-Disposition': `attachment; filename="minierp-backup-${stamp}.db"`,
  });
  const stream = fs.createReadStream(tmp);
  stream.on('close', cleanup);
  stream.on('error', () => { cleanup(); ctx.res.destroy(); });
  stream.pipe(ctx.res);
}, { min: 'admin', raw: true });

/** Kopia zaszyfrowana hasłem (baza + załączniki) – bezpieczna do trzymania na pendrivie lub w chmurze. */
route('POST', '/api/admin/backup/encrypted', (ctx) => {
  const password = typeof ctx.body.password === 'string' ? ctx.body.password : '';
  if (password.length < 12) throw new HttpError(400, 'Hasło do kopii musi mieć co najmniej 12 znaków', { field: 'password' });
  if (password.length > 200) throw new HttpError(400, 'Hasło jest za długie', { field: 'password' });
  const tmp = path.join(os.tmpdir(), `minierp-enc-${crypto.randomBytes(8).toString('hex')}.db`);
  let out;
  try {
    db.prepare('VACUUM INTO ?').run(tmp);
    const files = [{ name: 'minierp.db', data: fs.readFileSync(tmp) }];
    if (fs.existsSync(ATTACH_DIR)) {
      for (const f of fs.readdirSync(ATTACH_DIR)) {
        if (/^[0-9a-f]{32}\.(pdf|png|jpg|webp)$/.test(f)) files.push({ name: `attachments/${f}`, data: fs.readFileSync(path.join(ATTACH_DIR, f)) });
      }
    }
    out = encryptBackup(files, password);
  } finally {
    fs.rm(tmp, { force: true }, () => {});
  }
  ctx.audit('backup_encrypted', 'system', null, { size: out.length });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  ctx.res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': out.length,
    'Content-Disposition': `attachment; filename="minierp-${stamp}.erpbak"`,
  });
  ctx.res.end(out);
}, { min: 'admin', raw: true });

route('GET', '/api/admin/sessions', () =>
  q.all(`SELECT s.user_id, u.username, u.full_name, s.ip, s.user_agent, s.created_at, s.last_seen
           FROM sessions s JOIN users u ON u.id = s.user_id ORDER BY s.last_seen DESC LIMIT 200`),
{ min: 'admin' });

/* --------------------- Automatyczne kopie zapasowe --------------------- */

export const BACKUP_DIR = config.backupDir || path.join(path.dirname(config.dbFile), 'backups');
const BACKUP_RE = /^minierp-\d{4}-\d{2}-\d{2}\.db$/;

/** Tworzy dzienną kopię bazy (raz na dobę) i usuwa najstarsze ponad limit. */
export function runAutoBackup() {
  if (!config.backupKeep) return null;
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const file = path.join(BACKUP_DIR, `minierp-${today()}.db`);
    if (!fs.existsSync(file)) db.prepare('VACUUM INTO ?').run(file);
    const all = fs.readdirSync(BACKUP_DIR).filter((f) => BACKUP_RE.test(f)).sort();
    for (const old of all.slice(0, Math.max(0, all.length - config.backupKeep))) fs.rmSync(path.join(BACKUP_DIR, old), { force: true });
    return file;
  } catch (err) {
    console.error(new Date().toISOString(), 'Błąd automatycznej kopii zapasowej:', err.message);
    return null;
  }
}

route('GET', '/api/admin/backups', () => {
  if (!fs.existsSync(BACKUP_DIR)) return { dir: BACKUP_DIR, keep: config.backupKeep, items: [] };
  const items = fs.readdirSync(BACKUP_DIR).filter((f) => BACKUP_RE.test(f)).sort().reverse()
    .map((name) => ({ name, size: fs.statSync(path.join(BACKUP_DIR, name)).size }));
  return { dir: BACKUP_DIR, keep: config.backupKeep, items };
}, { min: 'admin' });

route('POST', '/api/admin/backups', (ctx) => {
  const file = runAutoBackup();
  if (!file) throw new HttpError(500, 'Nie udało się utworzyć kopii (sprawdź BACKUP_KEEP i uprawnienia do katalogu)');
  ctx.audit('backup', 'system', null, { file: path.basename(file) });
  return { name: path.basename(file) };
}, { min: 'admin' });

route('GET', '/api/admin/backups/file', (ctx) => {
  const name = ctx.query.get('name') || '';
  if (!BACKUP_RE.test(name)) throw new HttpError(400, 'Nieprawidłowa nazwa pliku');
  const file = path.join(BACKUP_DIR, name);
  if (!fs.existsSync(file)) throw new HttpError(404, 'Nie znaleziono kopii');
  ctx.audit('backup_download', 'system', null, { file: name });
  ctx.res.writeHead(200, {
    'Content-Type': 'application/octet-stream',
    'Content-Length': fs.statSync(file).size,
    'Content-Disposition': `attachment; filename="${name}"`,
  });
  fs.createReadStream(file).on('error', () => ctx.res.destroy()).pipe(ctx.res);
}, { min: 'admin', raw: true });
