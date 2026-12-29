// Testy funkcji, które nie potrzebują serwera ani bazy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amountInWords, html, parseCsv, raw } from '../public/js/core.js';
import { decryptBackup, encryptBackup } from '../src/backupcrypt.js';
import { base32Encode, totpAt, verifyTotp } from '../src/totp.js';
import { isValidNip, validate } from '../src/validate.js';

test('TOTP zgodne z przykładami z RFC 6238', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  for (const [time, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']]) {
    assert.equal(totpAt(secret, Math.floor(time / 30)), code);
  }
  assert.equal(verifyTotp(secret, '287082', 0, 59_000), 1);
  assert.equal(verifyTotp(secret, '287082', 1, 59_000), null, 'ten sam kod drugi raz');
});

test('NIP i numery VAT', () => {
  assert.ok(isValidNip('526-025-02-74'));
  assert.ok(isValidNip('PL5260250274'));
  assert.ok(isValidNip('DE123456789'));
  assert.ok(!isValidNip('5260250275'));
});

test('walidacja: kwoty w groszach i tylko pola ze schematu', () => {
  const schema = { price: { type: 'money', required: true } };
  assert.deepEqual(validate({ price: '1 234,56', role: 'admin' }, schema), { price: 123456 });
  assert.throws(() => validate({ price: '1,234' }, schema));
  assert.throws(() => validate({ price: '-1' }, schema));
  assert.throws(() => validate({}, schema), /wymagane/);
});

test('szablony html escapują dane', () => {
  assert.equal(String(html`<b title="${'"x'}">${'<script>'}</b>${raw('<i></i>')}`), '<b title="&quot;x">&lt;script&gt;</b><i></i>');
});

test('kwota słownie', () => {
  assert.equal(amountInWords(0), 'zero złotych 00/100');
  assert.equal(amountInWords(100), 'jeden złoty 00/100');
  assert.equal(amountInWords(123_456), 'tysiąc dwieście trzydzieści cztery złote 56/100');
  assert.equal(amountInWords(1_200), 'dwanaście złotych 00/100');
});

test('odczyt CSV z cudzysłowami i średnikiem w polu', () => {
  assert.deepEqual(parseCsv('\uFEFFNazwa;Kwota\r\n"A; ""B""";1,5\r\n'), [{ nazwa: 'A; "B"', kwota: '1,5' }]);
});

test('zaszyfrowana kopia: odczyt tylko z dobrym hasłem i bez zmian w pliku', () => {
  const buf = encryptBackup([{ name: 'a.txt', data: Buffer.from('treść') }], 'dlugie-haslo-kopii');
  assert.equal(decryptBackup(buf, 'dlugie-haslo-kopii')[0].data.toString(), 'treść');
  assert.throws(() => decryptBackup(buf, 'inne-haslo-kopii'));
  buf[40] ^= 1;
  assert.throws(() => decryptBackup(buf, 'dlugie-haslo-kopii'));
});
