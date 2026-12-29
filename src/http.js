export class HttpError extends Error {
  constructor(status, message, extra = undefined) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Zamienia wyjątek na odpowiedź API. Szczegóły nieoczekiwanych błędów trafiają tylko do logu serwera. */
export function errorResponse(err) {
  if (err instanceof HttpError) return { status: err.status, body: { error: err.message, ...(err.extra || {}) } };
  if (err?.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint failed/.test(err.message)) {
    return { status: 409, body: { error: 'Rekord o takiej wartości już istnieje (np. powtórzony kod lub login)' } };
  }
  if (err?.code === 'ERR_SQLITE_ERROR' && /FOREIGN KEY constraint failed/.test(err.message)) {
    return { status: 409, body: { error: 'Operacja niemożliwa - rekord jest powiązany z innymi danymi (np. fakturami lub zamówieniami)' } };
  }
  console.error(new Date().toISOString(), err);
  return { status: 500, body: { error: 'Wystąpił błąd serwera' } };
}

export function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

export function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = parseInt(req.headers['content-length'] || '0', 10);
    if (declared > limit) {
      reject(new HttpError(413, 'Zbyt duże żądanie'));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', (chunk) => {
      if (aborted) return;
      size += chunk.length;
      if (size > limit) {
        aborted = true;
        req.resume();
        reject(new HttpError(413, 'Zbyt duże żądanie'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      if (size === 0) return resolve({});
      const type = String(req.headers['content-type'] || '').toLowerCase();
      if (!type.startsWith('application/json')) {
        return reject(new HttpError(415, 'Wymagany Content-Type: application/json'));
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new HttpError(400, 'Nieprawidłowy format danych'));
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'Nieprawidłowy JSON'));
      }
    });
    req.on('error', reject);
  });
}
