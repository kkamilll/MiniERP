import {
  amountInWords, api, can, confirmDialog, csvGet, fmtDate, formGrid, html, icon, importCsvDialog, invalidateLookup, invoiceBadge, LABELS, modal, money,
  mount, orderBadge, showError, table, toast, $,
} from '../core.js';
import { attachmentsPanel } from '../attachments.js';
import { actionBtn, listPage } from '../list.js';

const FIELDS = [
  { name: 'name', label: 'Nazwa / imię i nazwisko', required: true, max: 200, full: true },
  { name: 'kind', label: 'Typ', type: 'select', options: Object.entries(LABELS.kind) },
  { name: 'nip', label: 'NIP', max: 20, placeholder: 'np. 5260250274', hint: 'Wpisz NIP i kliknij „Pobierz dane”, aby uzupełnić formularz z białej listy VAT' },
  { name: 'email', label: 'E-mail', type: 'email', max: 254 },
  { name: 'phone', label: 'Telefon', type: 'tel', max: 24 },
  { name: 'address', label: 'Ulica i numer', max: 200, full: true },
  { name: 'postal_code', label: 'Kod pocztowy', max: 10, placeholder: '00-000' },
  { name: 'city', label: 'Miasto', max: 100 },
  { name: 'country', label: 'Kraj', max: 100, default: 'Polska' },
  { name: 'notes', label: 'Notatki', type: 'textarea', full: true, max: 2000 },
];

export async function editContractor(existing = null) {
  return modal({
    title: existing ? 'Edycja kontrahenta' : 'Nowy kontrahent',
    body: html`${formGrid(FIELDS, existing || { kind: 'client' })}
      <div class="row-gap mt"><button type="button" class="btn btn-sm" data-gus>${icon('download')} Pobierz dane z białej listy VAT</button>
        <span class="muted small" data-gus-info></span></div>`,
    onOpen: (form) => bindNipLookup(form),
    onSubmit: async (form, data) => {
      const res = existing
        ? await api(`/api/contractors/${existing.id}`, { method: 'PUT', body: data })
        : await api('/api/contractors', { method: 'POST', body: data });
      invalidateLookup('contractors');
      toast(existing ? 'Zapisano zmiany' : 'Dodano kontrahenta');
      return res;
    },
  });
}

/** Uzupełnia pola formularza danymi z białej listy podatników VAT (Ministerstwo Finansów). */
export function bindNipLookup(form, map = { name: 'name', address: 'address', postal_code: 'postal_code', city: 'city', nip: 'nip' }) {
  const btn = $('[data-gus]', form);
  const info = $('[data-gus-info]', form);
  btn?.addEventListener('click', async () => {
    const nip = String(form.elements[map.nip].value).replace(/[\s-]/g, '').replace(/^PL/i, '');
    if (!/^\d{10}$/.test(nip)) {
      form.elements[map.nip].setAttribute('aria-invalid', 'true');
      form.elements[map.nip].focus();
      return toast('Wpisz poprawny 10-cyfrowy NIP', 'error');
    }
    btn.disabled = true;
    info.textContent = 'Pobieranie…';
    try {
      const d = await api(`/api/nip/${nip}`);
      for (const [src, target] of Object.entries(map)) {
        if (d[src] && form.elements[target]) form.elements[target].value = d[src];
      }
      if (form.elements.company_bank && d.accounts?.length && !form.elements.company_bank.value) {
        form.elements.company_bank.value = d.accounts[0].replace(/(.{2})(.{4})(.{4})(.{4})(.{4})(.{4})(.{4})/, '$1 $2 $3 $4 $5 $6 $7');
      }
      info.textContent = `Status VAT: ${d.status_vat || 'brak danych'}${d.accounts?.length ? ` · rachunków na białej liście: ${d.accounts.length}` : ''}`;
      toast('Uzupełniono dane z białej listy VAT');
    } catch (err) {
      info.textContent = '';
      showError(err);
    } finally {
      btn.disabled = false;
    }
  });
}

async function remove(c, after) {
  if (!(await confirmDialog(`Czy na pewno usunąć kontrahenta „${c.name}”?`, { danger: true, confirmLabel: 'Usuń' }))) return;
  try {
    await api(`/api/contractors/${c.id}`, { method: 'DELETE' });
    invalidateLookup('contractors');
    toast('Usunięto kontrahenta');
    after();
  } catch (err) { showError(err); }
}

export function renderContractors(el) {
  const list = listPage(el, {
    key: 'contractors',
    title: 'Kontrahenci',
    subtitle: 'Klienci i dostawcy',
    endpoint: '/api/contractors',
    searchPlaceholder: 'Szukaj po nazwie, NIP, mieście…',
    actions: html`${can('manager') ? html`<button class="btn" data-import type="button">${icon('upload')} Import CSV</button>` : ''}
      <button class="btn btn-primary" data-new type="button">${icon('plus')} Dodaj kontrahenta</button>`,
    filters: [{ name: 'kind', label: 'Typ', options: [['', 'Wszyscy'], ['client', 'Klienci'], ['supplier', 'Dostawcy']] }],
    columns: [
      { label: 'Nazwa', sort: 'name', render: (r) => html`<a href="#/contractors/${r.id}" class="strong">${r.name}</a>` },
      { label: 'Typ', render: (r) => LABELS.kind[r.kind] },
      { label: 'NIP', render: (r) => r.nip || '-' },
      { label: 'Miasto', sort: 'city', render: (r) => r.city || '-' },
      { label: 'Kontakt', render: (r) => html`${r.email ? html`<a href="mailto:${r.email}">${r.email}</a>` : ''}${r.email && r.phone ? ' · ' : ''}${r.phone || ''}${!r.email && !r.phone ? '-' : ''}` },
      { label: 'Należności', cls: 'num', sort: 'unpaid_gross', render: (r) => (r.unpaid_gross ? html`<span class="overdue-text">${money(r.unpaid_gross)}</span>` : '-') },
      { label: '', cls: 'actions', render: () => html`${actionBtn('edit', 'edit', 'Edytuj')}${can('manager') ? actionBtn('delete', 'trash', 'Usuń', 'danger') : ''}` },
    ],
    onRowClick: (r) => (location.hash = `#/contractors/${r.id}`),
    onAction: async (action, row) => {
      if (action === 'edit') {
        const full = await api(`/api/contractors/${row.id}`);
        if (await editContractor(full)) list.reload();
      } else if (action === 'delete') remove(row, () => list.reload());
    },
    csv: {
      filename: 'kontrahenci.csv',
      map: (r) => ({ Nazwa: r.name, Typ: LABELS.kind[r.kind], NIP: r.nip, Email: r.email, Telefon: r.phone, Adres: r.address, Kod: r.postal_code, Miasto: r.city, Kraj: r.country, Notatki: r.notes }),
    },
  });
  $('[data-new]', el).addEventListener('click', async () => { if (await editContractor()) list.reload(); });
  $('[data-import]', el)?.addEventListener('click', async () => {
    const kinds = { klient: 'client', dostawca: 'supplier', 'klient i dostawca': 'both', client: 'client', supplier: 'supplier', both: 'both' };
    try {
      const ok = await importCsvDialog({
        title: 'Import kontrahentów',
        endpoint: '/api/contractors/import',
        columnsHint: 'Nazwa, Typ, NIP, Email, Telefon, Adres, Kod, Miasto, Kraj, Notatki (taki sam układ jak w eksporcie CSV)',
        mapRow: (r) => ({
          name: csvGet(r, 'nazwa', 'name'), kind: kinds[csvGet(r, 'typ', 'kind').toLowerCase()] || 'client',
          nip: csvGet(r, 'nip'), email: csvGet(r, 'email', 'e-mail'), phone: csvGet(r, 'telefon', 'phone'),
          address: csvGet(r, 'adres', 'ulica', 'address'), postal_code: csvGet(r, 'kod', 'kod pocztowy', 'postal_code'),
          city: csvGet(r, 'miasto', 'city'), country: csvGet(r, 'kraj', 'country'), notes: csvGet(r, 'notatki', 'uwagi', 'notes'),
        }),
      });
      if (ok) { invalidateLookup('contractors'); list.reload(); }
    } catch (err) { showError(err); }
  });
}

export async function renderContractor(el, ctx) {
  const c = await api(`/api/contractors/${ctx.params.id}`);
  if (!ctx.isActive()) return;
  ctx.setTitle(c.name);
  const addr = [c.address, [c.postal_code, c.city].filter(Boolean).join(' '), c.country].filter(Boolean).join(', ');
  mount(el, html`
    <div class="page-head">
      <div><h1>${c.name}</h1><div class="sub">${LABELS.kind[c.kind]}${c.nip ? ` · NIP ${c.nip}` : ''}</div></div>
      <div class="actions">
        <a class="btn" href="#/contractors">← Lista</a>
        <button class="btn" data-edit type="button">${icon('edit')} Edytuj</button>
        <a class="btn" href="#/orders/new?contractor=${c.id}">${icon('cart')} Zamówienie</a>
        ${can('manager') && c.stats.overdue_gross > 0 ? html`<a class="btn" href="#/contractors/${c.id}/reminder">${icon('mail')} Wezwanie do zapłaty</a>` : ''}
        ${can('manager') ? html`<a class="btn btn-primary" href="#/invoices/new?contractor=${c.id}">${icon('file')} Faktura</a>` : ''}
      </div>
    </div>
    <div class="kpis">
      <div class="card kpi"><div class="label">Faktur</div><div class="value">${c.stats.invoices}</div></div>
      <div class="card kpi"><div class="label">Obrót brutto</div><div class="value">${money(c.stats.total_gross)}</div></div>
      <div class="card kpi"><div class="label">Do zapłaty</div><div class="value ${c.stats.unpaid_gross > 0 ? 'neg' : ''}">${money(c.stats.unpaid_gross)}</div></div>
      <div class="card kpi"><div class="label">W tym po terminie</div><div class="value ${c.stats.overdue_gross > 0 ? 'neg' : ''}">${money(c.stats.overdue_gross)}</div></div>
    </div>
    <div class="grid grid-2">
      <div class="card"><div class="card-head"><h2>Dane</h2></div><div class="card-body">
        <dl class="props">
          <dt>Adres</dt><dd>${addr || '-'}</dd>
          <dt>E-mail</dt><dd>${c.email ? html`<a href="mailto:${c.email}">${c.email}</a>` : '-'}</dd>
          <dt>Telefon</dt><dd>${c.phone ? html`<a href="tel:${c.phone.replace(/[^\d+]/g, '')}">${c.phone}</a>` : '-'}</dd>
          <dt>Dodano</dt><dd>${fmtDate(c.created_at)}</dd>
          <dt>Notatki</dt><dd>${c.notes || '-'}</dd>
        </dl></div></div>
      <div class="card"><div class="card-head"><h2>Ostatnie zamówienia</h2></div>
        ${table([
          { label: 'Numer', render: (r) => html`<a href="#/orders/${r.id}">${r.number}</a>` },
          { label: 'Data', render: (r) => fmtDate(r.order_date) },
          { label: 'Status', render: (r) => orderBadge(r.status) },
          { label: 'Brutto', cls: 'num', render: (r) => money(r.total_gross) },
        ], c.orders, { empty: 'Brak zamówień' })}</div>
      <div class="card"><div class="card-head"><h2>Ostatnie faktury</h2></div>
        ${table([
          { label: 'Numer', render: (r) => html`<a href="#/invoices/${r.id}">${r.number}</a>` },
          { label: 'Wystawiona', render: (r) => fmtDate(r.issue_date) },
          { label: 'Termin', render: (r) => fmtDate(r.due_date) },
          { label: 'Status', render: (r) => invoiceBadge(r) },
          { label: 'Brutto', cls: 'num', render: (r) => money(r.total_gross) },
        ], c.invoices, { empty: 'Brak faktur' })}</div>
      ${can('manager') ? html`<div class="card"><div class="card-head"><h2>Załączniki</h2></div><div class="card-body" data-files></div></div>` : ''}
    </div>`);
  if (can('manager')) attachmentsPanel($('[data-files]', el), 'contractor', c.id);
  $('[data-edit]', el).addEventListener('click', async () => { if (await editContractor(c)) renderContractor(el, ctx); });
}

/* ------------------------- Wezwanie do zapłaty ------------------------- */

export async function renderReminder(el, ctx) {
  const r = await api(`/api/contractors/${ctx.params.id}/reminder`);
  if (!ctx.isActive()) return;
  ctx.setTitle(`Wezwanie do zapłaty - ${r.contractor.name}`);
  const c = r.contractor;
  const s = r.seller;
  mount(el, html`
    <div class="page-head no-print">
      <div><h1>Wezwanie do zapłaty</h1><div class="sub">${c.name}</div></div>
      <div class="actions"><a class="btn" href="#/contractors/${c.id}">← Kontrahent</a>
        ${c.email ? html`<a class="btn" href="mailto:${c.email}?subject=${encodeURIComponent(`Wezwanie do zapłaty - ${s.name}`)}">${icon('mail')} E-mail</a>` : ''}
        ${r.invoices.length ? html`<button class="btn btn-primary" type="button" data-print>${icon('print')} Drukuj / PDF</button>` : ''}</div>
    </div>
    ${r.invoices.length ? html`
    <div class="doc-scroll"><article class="doc">
      <div class="doc-head">
        <div><strong>${s.name}</strong>${s.address ? html`<div>${s.address}</div>` : ''}<div>${[s.postal_code, s.city].filter(Boolean).join(' ')}</div>${s.nip ? html`<div>NIP: ${s.nip}</div>` : ''}</div>
        <div class="doc-meta">${s.city ? `${s.city}, ` : ''}${fmtDate(r.date)}</div>
      </div>
      <div class="parties"><div></div><div class="party"><h4>Adresat</h4>
        <div><strong>${c.name}</strong></div>${c.address ? html`<div>${c.address}</div>` : ''}<div>${[c.postal_code, c.city].filter(Boolean).join(' ')}</div>${c.nip ? html`<div>NIP: ${c.nip}</div>` : ''}</div></div>
      <h1 class="center mb">Wezwanie do zapłaty</h1>
      <p>Uprzejmie informujemy, że według naszej ewidencji na dzień ${fmtDate(r.date)} nie zostały uregulowane poniższe należności:</p>
      <table>
        <thead><tr><th>Nr faktury</th><th>Data wystawienia</th><th>Termin płatności</th><th class="num">Dni po terminie</th><th class="num">Wartość</th><th class="num">Pozostało</th></tr></thead>
        <tbody>${r.invoices.map((i) => html`<tr><td>${i.number}</td><td>${fmtDate(i.issue_date)}</td><td>${fmtDate(i.due_date)}</td>
          <td class="num">${i.days}</td><td class="num">${money(i.total_gross)}</td><td class="num">${money(i.remaining)}</td></tr>`)}
          <tr><td colspan="5"><strong>Razem do zapłaty</strong></td><td class="num"><strong>${money(r.total)}</strong></td></tr></tbody>
      </table>
      <p>Słownie: ${amountInWords(r.total)}.</p>
      <p>Prosimy o niezwłoczne uregulowanie powyższej kwoty${s.bank ? html` na rachunek bankowy nr <strong>${s.bank}</strong>` : ''} w terminie 7 dni od otrzymania niniejszego wezwania.
        W przypadku braku wpłaty sprawa może zostać skierowana na drogę postępowania sądowego, co narazi Państwa na dodatkowe koszty, w tym odsetki ustawowe za opóźnienie w transakcjach handlowych.</p>
      <p>Jeżeli należność została już uregulowana, prosimy uznać niniejsze wezwanie za bezprzedmiotowe.</p>
      <div class="signs"><div></div><div>Podpis</div></div>
    </article></div>` : html`<div class="card"><div class="empty-state">Kontrahent nie ma przeterminowanych należności. 🎉</div></div>`}`);
  $('[data-print]', el)?.addEventListener('click', () => window.print());
}
