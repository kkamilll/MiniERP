// Szyfrowane kopie zapasowe: AES-256-GCM, klucz z hasła przez scrypt.
// Format pliku: "MERPENC1" | log2(N) (1 B) | sól (16 B) | IV (12 B) | szyfrogram | tag (16 B)
// Treść (po odszyfrowaniu, skompresowana gzip): lista plików [dł. nazwy 2 B][nazwa][rozmiar 8 B][dane]
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const MAGIC = Buffer.from('MERPENC1');
const LOG_N = 16;

const deriveKey = (password, salt, logN) => crypto.scryptSync(String(password).normalize('NFKC'), salt, 32, { N: 2 ** logN, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });

export function packFiles(files) {
  const parts = [];
  for (const { name, data } of files) {
    const n = Buffer.from(name, 'utf8');
    const h = Buffer.alloc(2 + n.length + 8);
    h.writeUInt16BE(n.length, 0);
    n.copy(h, 2);
    h.writeBigUInt64BE(BigInt(data.length), 2 + n.length);
    parts.push(h, data);
  }
  return Buffer.concat(parts);
}

export function unpackFiles(buf) {
  const out = [];
  let o = 0;
  while (o < buf.length) {
    if (o + 2 > buf.length) throw new Error('Uszkodzone archiwum kopii');
    const len = buf.readUInt16BE(o);
    if (o + 2 + len + 8 > buf.length) throw new Error('Uszkodzone archiwum kopii');
    const name = buf.subarray(o + 2, o + 2 + len).toString('utf8');
    const size = Number(buf.readBigUInt64BE(o + 2 + len));
    const start = o + 2 + len + 8;
    if (!Number.isSafeInteger(size) || size < 0 || start + size > buf.length) throw new Error('Uszkodzone archiwum kopii');
    out.push({ name, data: buf.subarray(start, start + size) });
    o = start + size;
  }
  return out;
}

export function encryptBackup(files, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveKey(password, salt, LOG_N);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(zlib.gzipSync(packFiles(files))), cipher.final()]);
  return Buffer.concat([MAGIC, Buffer.from([LOG_N]), salt, iv, body, cipher.getAuthTag()]);
}

export function decryptBackup(buf, password) {
  if (buf.length < 53 || !buf.subarray(0, 8).equals(MAGIC)) throw new Error('To nie jest szyfrowana kopia Mini ERP');
  const logN = buf[8];
  if (logN < 14 || logN > 20) throw new Error('Nieobsługiwany format kopii');
  const salt = buf.subarray(9, 25);
  const iv = buf.subarray(25, 37);
  const tag = buf.subarray(buf.length - 16);
  const body = buf.subarray(37, buf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(password, salt, logN), iv);
  decipher.setAuthTag(tag);
  let plain;
  try {
    plain = Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    throw new Error('Nieprawidłowe hasło albo uszkodzony plik');
  }
  return unpackFiles(zlib.gunzipSync(plain));
}
