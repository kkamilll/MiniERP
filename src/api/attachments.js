import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { q } from '../db.js';
import { HttpError } from '../http.js';
import { route } from '../router.js';
import { idParam } from '../validate.js';

/**
 * Załączniki (skany faktur kosztowych, umowy). Pliki leżą poza katalogiem publicznym pod losowymi nazwami,
 * typ jest rozpoznawany po zawartości (nie po nazwie ani nagłówku), pobieranie tylko po zalogowaniu.
 */
export const ATTACH_DIR = config.attachDir || path.join(path.dirname(config.dbFile), 'attachments');
const MAX_SIZE = 10 * 1024 * 1024;
const MAX_PER_ENTITY = 30;
const ENTITIES = {
  expense: 'SELECT 1 FROM expenses WHERE id = ?',
  contractor: 'SELECT 1 FROM contractors WHERE id = ?',
};

/** Rozpoznanie typu po sygnaturze pliku. */
function sniff(buf) {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

function safeName(raw, ext) {
  let name = '';
  try { name = decodeURIComponent(String(raw || '')); } catch { name = ''; }
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_').replace(/^\.+/, '').trim().slice(0, 150).toWellFormed();
  if (!name) name = `plik.${ext}`;
  if (!name.toLowerCase().endsWith(`.${ext}`) && !(ext === 'jpg' && /\.jpe?g$/i.test(name))) name += `.${ext}`;
  return name;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    if (parseInt(req.headers['content-length'] || '0', 10) > limit) {
      req.resume();
      return reject(new HttpError(413, `Plik jest za duży (maks. ${limit / 1024 / 1024} MB)`));
    }
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', (c) => {
      if (aborted) return;
      size += c.length;
      if (size > limit) { aborted = true; req.resume(); reject(new HttpError(413, `Plik jest za duży (maks. ${limit / 1024 / 1024} MB)`)); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!aborted) resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

function target(ctx) {
  const entity = ctx.query.get('entity');
  const id = Number(ctx.query.get('id'));
  if (!Object.hasOwn(ENTITIES, entity) || !Number.isInteger(id) || id < 1) throw new HttpError(400, 'Nieprawidłowy obiekt załącznika');
  if (!q.get(ENTITIES[entity], id)) throw new HttpError(404, 'Nie znaleziono obiektu');
  return { entity, id };
}

const filePath = (stored) => {
  if (!/^[0-9a-f]{32}\.(pdf|png|jpg|webp)$/.test(stored)) throw new HttpError(500, 'Nieprawidłowy plik');
  return path.join(ATTACH_DIR, stored);
};

/** Usuwa załączniki obiektu (wywoływane przy usuwaniu kosztu/kontrahenta). */
export function deleteAttachmentsFor(entity, id) {
  for (const a of q.all('SELECT id, stored FROM attachments WHERE entity = ? AND entity_id = ?', entity, id)) {
    fs.rm(filePath(a.stored), { force: true }, () => {});
    q.run('DELETE FROM attachments WHERE id = ?', a.id);
  }
}

route('GET', '/api/attachments', (ctx) => {
  const t = target(ctx);
  return q.all(
    `SELECT a.id, a.name, a.mime, a.size, a.created_at, u.full_name AS user_name
       FROM attachments a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity = ? AND a.entity_id = ? ORDER BY a.id`, t.entity, t.id);
}, { min: 'manager' });

route('POST', '/api/attachments', async (ctx) => {
  const t = target(ctx);
  if (q.get('SELECT COUNT(*) AS n FROM attachments WHERE entity = ? AND entity_id = ?', t.entity, t.id).n >= MAX_PER_ENTITY) {
    throw new HttpError(409, `Maksymalnie ${MAX_PER_ENTITY} załączników do jednego obiektu`);
  }
  const data = await readBody(ctx.req, MAX_SIZE);
  if (!data.length) throw new HttpError(400, 'Plik jest pusty');
  const type = sniff(data);
  if (!type) throw new HttpError(415, 'Dozwolone są tylko pliki PDF, JPG, PNG i WEBP');
  fs.mkdirSync(ATTACH_DIR, { recursive: true });
  const stored = `${crypto.randomBytes(16).toString('hex')}.${type.ext}`;
  fs.writeFileSync(filePath(stored), data, { flag: 'wx' });
  const name = safeName(ctx.req.headers['x-file-name'], type.ext);
  const r = q.run('INSERT INTO attachments (entity, entity_id, name, mime, size, stored, sha256, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    t.entity, t.id, name, type.mime, data.length, stored, crypto.createHash('sha256').update(data).digest('hex'), ctx.user.id);
  const id = Number(r.lastInsertRowid);
  ctx.audit('attach', t.entity, t.id, { file: name, size: data.length });
  return { id, name, mime: type.mime, size: data.length };
}, { min: 'manager', rawBody: true });

route('GET', '/api/attachments/:id', (ctx) => {
  const a = q.get('SELECT * FROM attachments WHERE id = ?', idParam(ctx));
  if (!a) throw new HttpError(404, 'Nie znaleziono załącznika');
  const file = filePath(a.stored);
  if (!fs.existsSync(file)) throw new HttpError(404, 'Plik załącznika nie istnieje na dysku');
  // Obrazy można podejrzeć w przeglądarce; PDF zawsze jako pobranie. Piaskownica CSP blokuje wszelkie skrypty.
  const inline = ctx.query.get('inline') === '1' && a.mime.startsWith('image/');
  ctx.res.writeHead(200, {
    'Content-Type': a.mime,
    'Content-Length': fs.statSync(file).size,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${a.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\;]/g, '')}"; filename*=UTF-8''${encodeURIComponent(a.name)}`,
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    'Cache-Control': 'private, no-store',
  });
  fs.createReadStream(file).on('error', () => ctx.res.destroy()).pipe(ctx.res);
}, { min: 'manager', raw: true });

route('DELETE', '/api/attachments/:id', (ctx) => {
  const id = idParam(ctx);
  const a = q.get('SELECT * FROM attachments WHERE id = ?', id);
  if (!a) throw new HttpError(404, 'Nie znaleziono załącznika');
  q.run('DELETE FROM attachments WHERE id = ?', id);
  fs.rm(filePath(a.stored), { force: true }, () => {});
  ctx.audit('detach', a.entity, a.entity_id, { file: a.name });
  return { ok: true };
}, { min: 'manager' });
