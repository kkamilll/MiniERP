// Zamienniki modułów Node.js, dzięki którym kod z src/ działa w przeglądarce (tylko demo).
// Import map w index.html kieruje tu wszystkie importy "node:...".
// Skróty haseł są tu celowo uproszczone: w demo nie ma prawdziwych kont ani danych.

/* ------------------------------ Buffer ------------------------------ */
const utf8 = new TextEncoder();
const fromBinary = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export class Buffer extends Uint8Array {
  static from(v, enc) {
    if (typeof v !== 'string') return new Buffer(v);
    if (enc === 'base64') return new Buffer(fromBinary(atob(v)));
    return new Buffer(utf8.encode(v));
  }
  static alloc(n) { return new Buffer(n); }
  static byteLength(s) { return utf8.encode(s).length; }
  static concat(list) {
    const out = new Buffer(list.reduce((n, b) => n + b.length, 0));
    let o = 0;
    for (const b of list) { out.set(b, o); o += b.length; }
    return out;
  }
  equals(b) { return this.length === b.length && this.every((x, i) => x === b[i]); }
  toString(enc = 'utf8') {
    if (enc === 'hex') return Array.from(this, (b) => b.toString(16).padStart(2, '0')).join('');
    if (enc === 'utf8') return new TextDecoder().decode(this);
    const bin = Array.from(this, (b) => String.fromCharCode(b)).join('');
    if (enc === 'latin1') return bin;
    const b64 = btoa(bin);
    return enc === 'base64url' ? b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : b64;
  }
}

/* ------------------------------ crypto ------------------------------ */
const frac = (x) => ((x - Math.floor(x)) * 2 ** 32) >>> 0;
const primes = [];
for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n);
const K = primes.map((p) => frac(Math.cbrt(p)));

function sha256(data) {
  const msg = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64);
  msg.set(data);
  msg[data.length] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setBigUint64(msg.length - 8, BigInt(data.length) * 8n);
  const h = primes.slice(0, 8).map((p) => frac(Math.sqrt(p)));
  const rot = (x, n) => (x >>> n) | (x << (32 - n));
  const w = new Uint32Array(64);
  for (let o = 0; o < msg.length; o += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) { w[i] = dv.getUint32(o + i * 4); continue; }
      const a = w[i - 15];
      const b = w[i - 2];
      w[i] = w[i - 16] + (rot(a, 7) ^ rot(a, 18) ^ (a >>> 3)) + w[i - 7] + (rot(b, 17) ^ rot(b, 19) ^ (b >>> 10));
    }
    const s = [...h];
    for (let i = 0; i < 64; i++) {
      const [a, b, c, , e, f, g] = s;
      const t1 = (s[7] + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      s.pop();
      s.unshift((t1 + t2) >>> 0);
      s[4] = (s[4] + t1) >>> 0;
    }
    s.forEach((v, i) => { h[i] = (h[i] + v) >>> 0; });
  }
  const out = new Buffer(32);
  const ov = new DataView(out.buffer);
  h.forEach((v, i) => ov.setUint32(i * 4, v));
  return out;
}

const randomBytes = (n) => crypto.getRandomValues(new Buffer(n));
const cryptoShim = {
  randomBytes,
  randomInt: (max) => crypto.getRandomValues(new Uint32Array(1))[0] % max,
  createHash() {
    const parts = [];
    return {
      update(d) { parts.push(typeof d === 'string' ? Buffer.from(d) : d); return this; },
      digest(enc) { const h = sha256(Buffer.concat(parts)); return enc ? h.toString(enc) : h; },
    };
  },
  timingSafeEqual: (a, b) => Buffer.from(a).equals(b),
  scrypt: (password, salt, len) => Buffer.concat([sha256(Buffer.concat([salt, Buffer.from(password)])), new Buffer(len)]).subarray(0, len),
};
export const promisify = (fn) => async (...args) => fn(...args);

/* ---------------------------- path, url, os ---------------------------- */
const normalize = (p) => {
  const out = [];
  for (const s of p.split('/')) if (s === '..') out.pop(); else if (s && s !== '.') out.push(s);
  return `/${out.join('/')}`;
};
const pathShim = {
  sep: '/',
  resolve: (...p) => normalize(p.reduce((a, b) => (b.startsWith('/') ? b : `${a}/${b}`), '')),
  join: (...p) => normalize(p.join('/')),
  dirname: (p) => p.slice(0, p.lastIndexOf('/')) || '/',
  basename: (p) => p.slice(p.lastIndexOf('/') + 1),
};
export const fileURLToPath = (u) => new URL(u).pathname;

/* ----------------------- fs: pliki w pamięci karty ----------------------- */
const files = new Map();
const fsShim = {
  mkdirSync() {},
  existsSync: (p) => files.has(p),
  writeFileSync: (p, data) => files.set(p, data),
  statSync: (p) => ({ size: files.get(p).length }),
  readdirSync: () => [],
  rm(p, _opts, cb) { files.delete(p); cb?.(); },
  createReadStream: (p) => ({ on() { return this; }, pipe(res) { res.end(files.get(p)); } }),
};

/* ------------------------------ SQLite ------------------------------ */
const SQL = await globalThis.initSqlJs({ locateFile: (f) => new URL(`./${f}`, import.meta.url).href });
const wrap = (fn) => {
  try { return fn(); } catch (err) { throw Object.assign(new Error(err.message), { code: 'ERR_SQLITE_ERROR' }); }
};

export class DatabaseSync {
  #db = new SQL.Database();
  exec(sql) { wrap(() => this.#db.exec(sql)); }
  prepare(sql) {
    const db = this.#db;
    const st = wrap(() => db.prepare(sql));
    const rows = (params, limit) => wrap(() => {
      try {
        const out = [];
        st.bind(params);
        while (out.length < limit && st.step()) out.push(st.getAsObject());
        return out;
      } finally { st.reset(); }
    });
    return {
      get: (...p) => rows(p, 1)[0],
      all: (...p) => rows(p, Infinity),
      run(...p) {
        rows(p, Infinity);
        return { changes: db.getRowsModified(), lastInsertRowid: db.exec('SELECT last_insert_rowid()')[0].values[0][0] };
      },
    };
  }
}

export default { ...cryptoShim, ...pathShim, ...fsShim };
