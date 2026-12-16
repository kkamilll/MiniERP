import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { HttpError } from './http.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const ROOT = path.resolve(config.publicDir);

export async function serveStatic(req, res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, 'Nieprawidłowy adres');
  }
  if (rel.includes('\0')) throw new HttpError(400, 'Nieprawidłowy adres');
  if (rel === '/') rel = '/index.html';

  const file = path.resolve(ROOT, '.' + rel);
  // Ochrona przed path traversal
  if (!file.startsWith(ROOT + path.sep)) throw new HttpError(404, 'Nie znaleziono');
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) throw new HttpError(404, 'Nie znaleziono');

  let stat;
  try {
    stat = await fs.promises.stat(file);
  } catch {
    throw new HttpError(404, 'Nie znaleziono');
  }
  if (!stat.isFile()) throw new HttpError(404, 'Nie znaleziono');

  const etag = `W/"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
  const headers = {
    'Content-Type': type,
    'Cache-Control': 'no-cache',
    ETag: etag,
  };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}
