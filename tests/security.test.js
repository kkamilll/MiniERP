// Testy zabezpieczeń na osobnym serwerze z tymczasową bazą (za "proxy", żeby sprawdzić X-Forwarded-For).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const PW = 'Poczatkowe123';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minierp-sec-'));
let base;
let server;
let log = '';

before(async () => {
  const port = await new Promise((res) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DB_FILE: path.join(dir, 'test.db'), ADMIN_PASSWORD: PW, TRUST_PROXY: 'true', BACKUP_KEEP: '0' },
  });
  server.stderr.on('data', (d) => { log += d; });
  await new Promise((resolve, reject) => {
    server.once('exit', () => reject(new Error(`Serwer nie wystartował\n${log}`)));
    server.stdout.on('data', (d) => { log += d; if (log.includes('Mini ERP działa')) resolve(); });
  });
});

after(async () => {
  const exited = new Promise((r) => { server.once('exit', r); });
  server.kill();
  await exited;
  fs.rmSync(dir, { recursive: true, force: true });
});

const login = (username, password, forwarded) => fetch(`${base}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': forwarded }, body: JSON.stringify({ username, password }),
});

test('hasło z ADMIN_PASSWORD nie trafia do logów', () => {
  assert.match(log, /Login: admin/);
  assert.ok(!log.includes(PW));
});

test('zmyślony początek X-Forwarded-For nie omija limitu logowań', async () => {
  let last;
  for (let i = 0; i < 21; i++) last = await login('nieistnieje', 'zle', `10.0.0.${i}, 198.51.100.7`);
  assert.equal(last.status, 429);
  assert.equal((await login('nieistnieje', 'zle', '198.51.100.8')).status, 401, 'inny adres nie jest blokowany');
});

test('udane logowania nie zużywają limitu', async () => {
  for (let i = 0; i < 22; i++) assert.equal((await login('admin', PW, '198.51.100.9')).status, 200);
});

test('równoległe próby nie omijają blokady konta', async () => {
  const tries = await Promise.all(Array.from({ length: 12 }, (_, i) => login('admin', `zle-haslo-${i}`, '203.0.113.5')));
  assert.ok(tries.every((r) => r.status === 401));
  assert.equal((await login('admin', PW, '203.0.113.6')).status, 401, 'konto zablokowane mimo dobrego hasła');
});

test('nieprawidłowy adres żądania to błąd 400, a nie awaria', async () => {
  const status = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: new URL(base).port, path: '//' }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject);
  });
  assert.equal(status, 400);
  assert.ok(!log.includes('ERR_INVALID_URL'));
});
