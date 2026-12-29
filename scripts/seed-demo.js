// Wypełnia bazę przykładowymi danymi demonstracyjnymi (tylko gdy baza nie zawiera kontrahentów).
// Użycie: npm run demo
import { migrate, q, tx, addDays, today, nextCounter, getSettings } from '../src/db.js';
import { calcLine, calcTotals } from '../src/documents.js';
import { generatePassword, hashPassword } from '../src/security.js';

migrate();

if (q.get('SELECT COUNT(*) AS n FROM contractors').n > 0) {
  console.log('Baza zawiera już dane - pomijam wypełnianie danymi demo.');
  process.exit(0);
}

/** NIP z poprawną sumą kontrolną, ale zaczynający się od 000 - takich numerów nie ma żadna prawdziwa firma. */
function nip(seed) {
  const w = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  for (let s = seed; ; s++) {
    const d = `000${100000 + ((s * 7919) % 899999)}`.split('').map(Number);
    const c = w.reduce((a, x, i) => a + x * d[i], 0) % 11;
    if (c !== 10) return d.join('') + c;
  }
}

const rnd = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const pick = (a) => a[rnd(0, a.length - 1)];

const contractors = [
  ['client', 'Przykład Serwis Sp. z o.o.', 'ul. Marszałkowska 12', '00-001', 'Warszawa'],
  ['client', 'Piekarnia Złoty Kłos', 'ul. Długa 5', '31-147', 'Kraków'],
  ['client', 'Fikcja Tech S.A.', 'al. Grunwaldzka 103', '80-244', 'Gdańsk'],
  ['client', 'Hotel Pod Lipami', 'ul. Lipowa 8', '60-101', 'Poznań'],
  ['client', 'Jan Kowalski Usługi Remontowe', 'ul. Polna 21', '50-001', 'Wrocław'],
  ['both', 'Hurtownia Biurowa ABC', 'ul. Przemysłowa 44', '90-001', 'Łódź'],
  ['supplier', 'Dostawy Testowe Sp. j.', 'ul. Logistyczna 2', '40-001', 'Katowice'],
  ['supplier', 'Telekom Przykładowy', 'ul. Światłowodowa 1', '20-001', 'Lublin'],
];

const products = [
  ['PAP-A4', 'Papier ksero A4 (ryza 500 ark.)', 'op.', 1899, 1250, 23, 120, 30, 0],
  ['TON-HP85', 'Toner HP 85A zamiennik', 'szt.', 8900, 4500, 23, 18, 5, 0],
  ['KRZ-ERG', 'Krzesło biurowe ergonomiczne', 'szt.', 54900, 32000, 23, 6, 3, 0],
  ['BIU-140', 'Biurko 140x70 białe', 'szt.', 69900, 41000, 23, 2, 3, 0],
  ['DLG-50', 'Długopis żelowy (50 szt.)', 'op.', 4500, 2200, 23, 40, 10, 0],
  ['SEG-A4', 'Segregator A4 75 mm', 'szt.', 899, 420, 23, 4, 20, 0],
  ['KAW-1KG', 'Kawa ziarnista 1 kg', 'szt.', 8900, 5200, 5, 25, 8, 0],
  ['USL-SERW', 'Serwis i konfiguracja sprzętu', 'godz.', 15000, 0, 23, 0, 0, 1],
  ['USL-TRANS', 'Transport i wniesienie', 'usł.', 9900, 0, 23, 0, 0, 1],
];

const demoUsers = [];
tx(() => {
  // Użytkownicy demo
  for (const [username, full_name, role] of [['kierownik', 'Anna Nowak', 'manager'], ['pracownik', 'Piotr Wiśniewski', 'employee']]) {
    if (q.get('SELECT 1 FROM users WHERE username = ?', username)) continue;
    const pw = generatePassword();
    demoUsers.push([username, pw, role, full_name]);
  }

  const cIds = contractors.map(([kind, name, address, postal, city], i) => Number(q.run(
    'INSERT INTO contractors (kind, name, nip, email, phone, address, postal_code, city, country) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    kind, name, nip(1000 + i * 37), `kontakt${i + 1}@example.com`, `+48 600 100 ${String(100 + i).padStart(3, '0')}`, address, postal, city, 'Polska',
  ).lastInsertRowid));

  const pIds = products.map(([sku, name, unit, price, purchase, vat, stock, min, service]) => {
    const id = Number(q.run(
      'INSERT INTO products (sku, name, unit, price_net, purchase_price, vat_rate, stock, min_stock, is_service) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      sku, name, unit, price, purchase, vat, stock, min, service,
    ).lastInsertRowid);
    if (!service && stock > 0) {
      q.run('INSERT INTO stock_movements (product_id, kind, qty, stock_after, note) VALUES (?, ?, ?, ?, ?)', id, 'in', stock, stock, 'Stan początkowy (demo)');
    }
    return id;
  });

  const clientIds = cIds.slice(0, 6);
  const settings = getSettings();
  const seller = JSON.stringify({ name: settings.company_name, nip: settings.company_nip, address: settings.company_address, postal_code: settings.company_postal, city: settings.company_city, bank: settings.company_bank });

  // Faktury z ostatnich 6 miesięcy
  const t = today();
  for (let i = 0; i < 60; i++) {
    const issue = addDays(t, -rnd(0, 170));
    const cId = pick(clientIds);
    const c = q.get('SELECT * FROM contractors WHERE id = ?', cId);
    const items = Array.from({ length: rnd(1, 3) }, () => {
      const pi = rnd(0, products.length - 1);
      const p = products[pi];
      return { product_id: pIds[pi], name: p[1], unit: p[2], qty: rnd(1, p[8] ? 6 : 10), price_net: p[3], vat_rate: p[5] };
    });
    const tot = calcTotals(items);
    const [y, m] = issue.split('-');
    const number = `${settings.invoice_prefix}/${nextCounter(`invoice:${y}-${m}`)}/${m}/${y}`;
    const due = addDays(issue, 14);
    const paid = due < t ? Math.random() < 0.8 : Math.random() < 0.3;
    // Część nieopłaconych faktur ma wpłatę częściową
    const partial = !paid && Math.random() < 0.35 ? Math.round(tot.total_gross * 0.4) : 0;
    const paidAt = paid ? addDays(issue, rnd(1, 14)) : null;
    const invId = Number(q.run(
      `INSERT INTO invoices (number, contractor_id, issue_date, sale_date, due_date, payment_method, status, paid_at, paid_amount, buyer_snapshot, seller_snapshot, total_net, total_vat, total_gross)
       VALUES (?, ?, ?, ?, ?, 'transfer', ?, ?, ?, ?, ?, ?, ?, ?)`,
      number, cId, issue, issue, due, paid ? 'paid' : 'unpaid', paidAt, paid ? tot.total_gross : partial,
      JSON.stringify({ name: c.name, nip: c.nip, address: c.address, postal_code: c.postal_code, city: c.city, country: c.country }),
      seller, tot.total_net, tot.total_vat, tot.total_gross,
    ).lastInsertRowid);
    if (paid) q.run('INSERT INTO invoice_payments (invoice_id, amount, paid_at, method) VALUES (?, ?, ?, ?)', invId, tot.total_gross, paidAt, 'transfer');
    else if (partial) q.run('INSERT INTO invoice_payments (invoice_id, amount, paid_at, method, note) VALUES (?, ?, ?, ?, ?)', invId, partial, addDays(issue, 3), 'transfer', 'Zaliczka');
    items.forEach((it, pos) => {
      const l = calcLine(it.qty, it.price_net, it.vat_rate);
      q.run('INSERT INTO invoice_items (invoice_id, product_id, name, unit, qty, price_net, vat_rate, net, vat, gross, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        invId, it.product_id, it.name, it.unit, it.qty, it.price_net, it.vat_rate, l.net, l.vat, l.gross, pos);
    });
  }

  // Otwarte zamówienia
  for (let i = 0; i < 5; i++) {
    const date = addDays(t, -rnd(0, 10));
    const y = date.slice(0, 4);
    const items = Array.from({ length: rnd(1, 3) }, () => {
      const pi = rnd(0, products.length - 1);
      const p = products[pi];
      return { product_id: pIds[pi], name: p[1], unit: p[2], qty: rnd(1, 4), price_net: p[3], vat_rate: p[5] };
    });
    const tot = calcTotals(items);
    const oid = Number(q.run(
      'INSERT INTO orders (number, contractor_id, status, order_date, delivery_date, total_net, total_vat, total_gross) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      `${settings.order_prefix}/${nextCounter(`order:${y}`)}/${y}`, pick(clientIds), pick(['new', 'in_progress']), date, addDays(date, rnd(3, 14)),
      tot.total_net, tot.total_vat, tot.total_gross,
    ).lastInsertRowid);
    items.forEach((it, pos) => q.run('INSERT INTO order_items (order_id, product_id, name, unit, qty, price_net, vat_rate, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      oid, it.product_id, it.name, it.unit, it.qty, it.price_net, it.vat_rate, pos));
  }

  // Koszty
  const costs = [['Czynsz', 'Najem biura', 350000, 23], ['Media', 'Energia elektryczna', 42000, 23], ['Oprogramowanie', 'Licencje oprogramowania', 19900, 23],
    ['Paliwo i transport', 'Paliwo', 38000, 23], ['Marketing', 'Kampania reklamowa online', 120000, 23], ['Towary', 'Zakup towarów handlowych', 480000, 23]];
  for (let mBack = 0; mBack < 6; mBack++) {
    for (const [cat, desc, amount, vat] of costs) {
      if (cat === 'Marketing' && Math.random() < 0.5) continue;
      const d = addDays(t, -(mBack * 30 + rnd(0, 25)));
      const net = Math.round(amount * (0.8 + Math.random() * 0.4));
      const l = calcLine(1, net, vat);
      const unpaid = mBack === 0 && Math.random() < 0.5;
      q.run('INSERT INTO expenses (expense_date, category, description, contractor_id, amount_net, vat_rate, amount_vat, amount_gross, paid, due_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        d, cat, desc, cat === 'Media' ? cIds[7] : cat === 'Towary' ? cIds[5] : null, net, vat, l.vat, l.gross, unpaid ? 0 : 1, unpaid ? addDays(d, 14) : null);
    }
  }

  // Oferty
  const qStatuses = ['draft', 'sent', 'sent', 'rejected'];
  for (let i = 0; i < 4; i++) {
    const date = addDays(t, -rnd(0, 40));
    const y = date.slice(0, 4);
    const items = Array.from({ length: rnd(1, 3) }, () => {
      const pi = rnd(0, products.length - 1);
      const p = products[pi];
      return { product_id: pIds[pi], name: p[1], unit: p[2], qty: rnd(1, 8), price_net: p[3], vat_rate: p[5] };
    });
    const tot = calcTotals(items);
    const qid = Number(q.run(
      'INSERT INTO quotes (number, contractor_id, status, quote_date, valid_until, notes, total_net, total_vat, total_gross) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      `OF/${nextCounter(`quote:${y}`)}/${y}`, pick(clientIds), qStatuses[i], date, addDays(date, 30),
      'Czas realizacji: do 7 dni roboczych od zamówienia.\nGwarancja: 24 miesiące.', tot.total_net, tot.total_vat, tot.total_gross,
    ).lastInsertRowid);
    items.forEach((it, pos) => q.run('INSERT INTO quote_items (quote_id, product_id, name, unit, qty, price_net, vat_rate, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      qid, it.product_id, it.name, it.unit, it.qty, it.price_net, it.vat_rate, pos));
  }

  // Faktura cykliczna (abonament serwisowy) - pierwsza wystawi się automatycznie
  q.run(
    `INSERT INTO recurring_invoices (name, contractor_id, interval_months, next_date, anchor_day, payment_days, notes, items)
     VALUES (?, ?, 1, ?, ?, 14, ?, ?)`,
    'Abonament serwisowy - Hotel Pod Lipami', cIds[3], addDays(t, 5), Number(addDays(t, 5).slice(8, 10)), 'Okres rozliczeniowy: {nazwa_miesiaca} {rok}',
    JSON.stringify([{ product_id: pIds[7], name: 'Abonament serwisowy {miesiac}', unit: 'mies.', qty: 1, price_net: 60000, vat_rate: 23 }]),
  );

  // Kasa: raport otwarcia i kilka operacji gotówkowych
  const year = t.slice(0, 4);
  const cash = (kind, date, amount, desc) => q.run('INSERT INTO cash_entries (number, kind, entry_date, amount, description) VALUES (?, ?, ?, ?, ?)',
    `${kind === 'in' ? 'KP' : 'KW'}/${nextCounter(`cash-${kind}:${year}`)}/${year}`, kind, date, amount, desc);
  cash('in', addDays(t, -20), 200000, 'Wpłata z banku do kasy');
  cash('out', addDays(t, -12), 8650, 'Zakup artykułów spożywczych do biura');
  cash('in', addDays(t, -6), 45000, 'Sprzedaż detaliczna - gotówka');
  cash('out', addDays(t, -2), 12000, 'Opłata pocztowa i kurier');

  // Zadania
  const admin = q.get("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1");
  const tasks = [['Uzupełnić dane firmy w ustawieniach', 'high', 'todo', 0], ['Zamówić papier i tonery', 'normal', 'todo', 3],
    ['Przygotować ofertę dla Hotelu Pod Lipami', 'high', 'in_progress', 2], ['Inwentaryzacja magazynu', 'normal', 'todo', 14],
    ['Wysłać przypomnienia o płatnościach', 'normal', 'todo', -1], ['Aktualizacja cennika', 'low', 'done', -5]];
  for (const [title, priority, status, days] of tasks) {
    q.run('INSERT INTO tasks (title, priority, status, due_date, assigned_to, created_by) VALUES (?, ?, ?, ?, ?, ?)',
      title, priority, status, addDays(t, days), admin?.id ?? null, admin?.id ?? null);
  }
});

for (const [username, pw, role, full_name] of demoUsers) {
  q.run('INSERT INTO users (username, full_name, password_hash, role, must_change_password) VALUES (?, ?, ?, ?, 1)', username, full_name, await hashPassword(pw), role);
  console.log(`Utworzono użytkownika demo: ${username} (${role}), hasło tymczasowe: ${pw}`);
}
console.log('Dodano dane demonstracyjne.');
