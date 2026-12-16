import {
  $, api, badge, clearFormErrors, confirmDialog, fmtDateTime, formGrid, html, icon, LABELS, modal, mount, readForm,
  showError, showFormError, showSecret, state, toast, invalidateLookup, apiRaw, saveResponse,
} from '../core.js';
import { actionBtn, listPage } from '../list.js';
import { refreshShell } from '../app.js';
import { bindNipLookup } from './contractors.js';
import { table } from '../core.js';

const fmtSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} kB`);

/* ------------------------------ Użytkownicy ------------------------------ */

async function editUser(existing = null) {
  const defs = [
    ...(existing ? [] : [{ name: 'username', label: 'Login', required: true, max: 64, autocomplete: 'off', hint: 'Litery, cyfry oraz . _ -' }]),
    { name: 'full_name', label: 'Imię i nazwisko', required: true, max: 120 },
    { name: 'email', label: 'E-mail', type: 'email', max: 254 },
    { name: 'role', label: 'Rola', type: 'select', options: Object.entries(LABELS.role) },
    ...(existing ? [] : [{ name: 'password', label: 'Hasło początkowe', type: 'password', max: 128, autocomplete: 'new-password', hint: 'Zostaw puste, aby wygenerować bezpieczne hasło tymczasowe' }]),
    { name: 'active', label: 'Konto aktywne', type: 'checkbox', full: true },
  ];
  return modal({
    title: existing ? `Edycja: ${existing.username}` : 'Nowy użytkownik',
    body: html`${formGrid(defs, existing || { role: 'employee', active: 1 })}
      <div class="notice mt small">
        <strong>Pracownik</strong> – kontrahenci, zamówienia, magazyn (ruchy), zadania, podgląd faktur.<br>
        <strong>Kierownik</strong> – dodatkowo faktury, koszty, raporty, produkty, usuwanie.<br>
        <strong>Administrator</strong> – pełny dostęp, użytkownicy, ustawienia, dziennik, kopie zapasowe.
      </div>`,
    onSubmit: async (form, data) => {
      const res = existing
        ? await api(`/api/users/${existing.id}`, { method: 'PUT', body: data })
        : await api('/api/users', { method: 'POST', body: data });
      invalidateLookup('users');
      toast(existing ? 'Zapisano zmiany' : 'Utworzono użytkownika');
      return res;
    },
  });
}

export function renderUsers(el) {
  const list = listPage(el, {
    key: 'users',
    title: 'Użytkownicy',
    subtitle: 'Konta, role i dostęp do systemu',
    endpoint: '/api/users',
    searchPlaceholder: 'Szukaj użytkownika…',
    actions: html`<a class="btn" href="/api/admin/backup" download>${icon('database')} Pobierz kopię bazy</a>
      <button class="btn btn-primary" data-new type="button">${icon('plus')} Dodaj użytkownika</button>`,
    columns: [
      { label: 'Użytkownik', render: (r) => html`<span class="strong">${r.full_name}</span><div class="muted small">${r.username}${r.email ? ` · ${r.email}` : ''}</div>` },
      { label: 'Rola', render: (r) => badge(LABELS.role[r.role], r.role === 'admin' ? 'danger' : r.role === 'manager' ? 'info' : '') },
      { label: 'Status', render: (r) => html`${r.active ? badge('Aktywny', 'success') : badge('Nieaktywny')} ${r.locked ? badge('Zablokowany', 'danger') : ''} ${r.must_change_password ? badge('Hasło tymczasowe', 'warning') : ''} ${r.totp_enabled ? badge('2FA', 'success') : ''}` },
      { label: 'Ostatnie logowanie', render: (r) => fmtDateTime(r.last_login_at) },
      { label: '', cls: 'actions', render: (r) => html`${actionBtn('edit', 'edit', 'Edytuj')}${r.id !== state.user.id ? actionBtn('reset', 'key', 'Resetuj hasło') : ''}${r.totp_enabled && r.id !== state.user.id ? actionBtn('reset2fa', 'shield', 'Wyłącz 2FA (zgubiony telefon)') : ''}${actionBtn('logout', 'logout', 'Wyloguj ze wszystkich urządzeń')}` },
    ],
    onAction: async (action, row) => {
      if (action === 'edit') { if (await editUser(row)) list.reload(); }
      else if (action === 'reset') {
        if (!(await confirmDialog(`Wygenerować nowe hasło tymczasowe dla „${row.username}”? Użytkownik zostanie wylogowany.`))) return;
        try {
          const r = await api(`/api/users/${row.id}/reset-password`, { method: 'POST' });
          await showSecret('Nowe hasło tymczasowe', `Hasło dla użytkownika ${row.username}:`, r.temporary_password);
          list.reload();
        } catch (err) { showError(err); }
      } else if (action === 'reset2fa') {
        if (!(await confirmDialog(`Wyłączyć logowanie dwuetapowe użytkownikowi „${row.username}”? Zrób to tylko wtedy, gdy zgubił telefon i kody awaryjne – po zalogowaniu powinien włączyć je ponownie.`, { danger: true, confirmLabel: 'Wyłącz 2FA' }))) return;
        try { await api(`/api/users/${row.id}/reset-2fa`, { method: 'POST' }); toast('Wyłączono 2FA użytkownika'); list.reload(); } catch (err) { showError(err); }
      } else if (action === 'logout') {
        if (!(await confirmDialog(`Zakończyć wszystkie sesje użytkownika „${row.username}”?`))) return;
        try { await api(`/api/users/${row.id}/logout-all`, { method: 'POST' }); toast('Sesje zakończone'); } catch (err) { showError(err); }
      }
    },
  });
  $('[data-new]', el).addEventListener('click', async () => {
    const res = await editUser();
    if (!res) return;
    if (res.temporary_password) await showSecret('Konto utworzone', 'Hasło tymczasowe nowego użytkownika:', res.temporary_password);
    list.reload();
  });
}

/* ------------------------------ Ustawienia ------------------------------ */

export async function renderSettings(el, ctx) {
  const [s, backups] = await Promise.all([api('/api/settings'), api('/api/admin/backups')]);
  if (!ctx.isActive()) return;
  mount(el, html`
    <form id="settingsForm" novalidate>
      <div class="page-head"><div><h1>Ustawienia firmy</h1><div class="sub">Dane widoczne na fakturach i ustawienia systemu</div></div>
        <div class="actions"><button class="btn btn-primary" type="submit">Zapisz ustawienia</button></div></div>
      <div class="stack">
        <div class="card"><div class="card-head"><h2>Dane firmy (sprzedawcy)</h2></div><div class="card-body">
          ${formGrid([
            { name: 'company_name', label: 'Nazwa firmy', required: true, max: 200, full: true },
            { name: 'company_nip', label: 'NIP', max: 20 },
            { name: 'company_phone', label: 'Telefon', max: 24 },
            { name: 'company_address', label: 'Ulica i numer', max: 200, full: true },
            { name: 'company_postal', label: 'Kod pocztowy', max: 10 },
            { name: 'company_city', label: 'Miasto', max: 100 },
            { name: 'company_email', label: 'E-mail', type: 'email', max: 254 },
            { name: 'company_bank', label: 'Numer konta bankowego', max: 60, placeholder: 'PL00 0000 0000 0000 0000 0000 0000' },
          ], s)}
          <div class="row-gap mt"><button type="button" class="btn btn-sm" data-gus>${icon('download')} Uzupełnij z białej listy VAT (po NIP)</button>
            <span class="muted small" data-gus-info></span></div></div></div>
        <div class="card"><div class="card-head"><h2>Dokumenty i magazyn</h2></div><div class="card-body">
          ${formGrid([
            { name: 'invoice_prefix', label: 'Prefiks numeru faktury', required: true, max: 10, hint: 'Numer: PREFIKS/nr/MM/RRRR' },
            { name: 'order_prefix', label: 'Prefiks numeru zamówienia', required: true, max: 10, hint: 'Numer: PREFIKS/nr/RRRR' },
            { name: 'correction_prefix', label: 'Prefiks faktury korygującej', required: true, max: 10, hint: 'Numer: PREFIKS/nr/MM/RRRR' },
            { name: 'invoice_footer', label: 'Stopka faktury', type: 'textarea', full: true, max: 1000, rows: 2, hint: 'Np. dane rejestrowe (KRS, kapitał zakładowy), podziękowanie, informacja o BDO' },
            { name: 'payment_days', label: 'Domyślny termin płatności (dni)', type: 'number' },
            { name: 'quote_prefix', label: 'Prefiks numeru oferty', max: 10, hint: 'Numer: PREFIKS/nr/RRRR' },
            { name: 'quote_valid_days', label: 'Ważność oferty (dni)', type: 'number' },
            { name: 'quote_terms', label: 'Domyślne warunki oferty', type: 'textarea', full: true, max: 2000, rows: 2, hint: 'Wstawiane do każdej nowej oferty, np. czas realizacji, gwarancja, warunki płatności' },
            { name: 'allow_negative_stock', label: 'Zezwalaj na ujemne stany magazynowe', type: 'checkbox', full: true },
          ], s)}</div></div>
        <div class="card"><div class="card-head"><h2>Bezpieczeństwo i dane</h2></div><div class="card-body">
          <p class="muted">${backups.keep
            ? `System codziennie automatycznie tworzy kopię bazy i przechowuje ${backups.keep} ostatnich. Mimo to regularnie pobieraj kopię i trzymaj ją poza tym komputerem (np. na dysku zewnętrznym).`
            : 'Automatyczne kopie są wyłączone (BACKUP_KEEP=0). Regularnie pobieraj kopię zapasową ręcznie.'}</p>
          <div class="row-gap">
            <button class="btn btn-primary" type="button" data-backup-enc>${icon('shield')} Pobierz kopię zaszyfrowaną hasłem</button>
            <a class="btn" href="/api/admin/backup" download>${icon('database')} Pobierz kopię bez szyfrowania</a>
            ${backups.keep ? html`<button class="btn" type="button" data-backup-now>${icon('refresh')} Utwórz dzisiejszą kopię teraz</button>` : ''}
            <a class="btn" href="#/audit">${icon('log')} Dziennik zdarzeń</a>
          </div>
          <p class="muted small mt">Katalog kopii: <span class="mono">${backups.dir}</span></p>
        </div>
        ${table([
          { label: 'Kopia automatyczna', render: (b) => html`<span class="mono">${b.name}</span>` },
          { label: 'Rozmiar', cls: 'num', render: (b) => fmtSize(b.size) },
          { label: '', cls: 'actions', render: (b) => html`<a class="btn btn-sm" href="/api/admin/backups/file?name=${encodeURIComponent(b.name)}" download>${icon('download')} Pobierz</a>` },
        ], backups.items, { empty: 'Brak kopii automatycznych (pierwsza powstanie kilka sekund po starcie serwera)' })}
        </div>
      </div>
    </form>`);
  const form = $('#settingsForm', el);
  bindNipLookup(form, { name: 'company_name', address: 'company_address', postal_code: 'company_postal', city: 'company_city', nip: 'company_nip' });
  $('[data-backup-enc]', el).addEventListener('click', async () => {
    const ok = await modal({
      title: 'Kopia zaszyfrowana', size: 'sm', submitLabel: 'Utwórz i pobierz',
      body: html`<p>Kopia obejmuje bazę i załączniki. Bez hasła nikt jej nie odczyta – możesz ją bezpiecznie trzymać na pendrivie lub w chmurze.</p>
        <p class="muted small"><strong>Zapamiętaj hasło</strong> – bez niego kopii nie da się przywrócić. Odszyfrowanie: <span class="mono">npm run decrypt-backup -- plik.erpbak</span></p>
        ${formGrid([
          { name: 'password', label: 'Hasło do kopii (min. 12 znaków)', type: 'password', required: true, full: true, autocomplete: 'new-password' },
          { name: 'password2', label: 'Powtórz hasło', type: 'password', required: true, full: true, autocomplete: 'new-password' },
        ])}`,
      onSubmit: async (f, d) => {
        if (d.password !== d.password2) throw Object.assign(new Error('Hasła nie są takie same'), { data: { field: 'password2' } });
        if (d.password.length < 12) throw Object.assign(new Error('Hasło musi mieć co najmniej 12 znaków'), { data: { field: 'password' } });
        const res = await apiRaw('/api/admin/backup/encrypted', { method: 'POST', json: { password: d.password } });
        await saveResponse(res, 'minierp.erpbak');
        return true;
      },
    });
    if (ok) toast('Pobrano zaszyfrowaną kopię');
  });
  $('[data-backup-now]', el)?.addEventListener('click', async () => {
    try { const r = await api('/api/admin/backups', { method: 'POST' }); toast(`Kopia gotowa: ${r.name}`); renderSettings(el, ctx); } catch (err) { showError(err); }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    clearFormErrors(form);
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body: readForm(form) });
      toast('Zapisano ustawienia');
      refreshShell();
    } catch (err) {
      showFormError(form, err);
    } finally {
      btn.disabled = false;
    }
  });
}

/* ------------------------------ Dziennik ------------------------------ */

const ACTIONS = {
  login: 'Logowanie', logout: 'Wylogowanie', login_failed: 'Nieudane logowanie', account_locked: 'Blokada konta',
  password_changed: 'Zmiana hasła', reset_password: 'Reset hasła', logout_all: 'Zakończenie sesji',
  create: 'Utworzenie', update: 'Edycja', delete: 'Usunięcie', status: 'Zmiana statusu', paid: 'Płatność', unpaid: 'Cofnięcie płatności',
  cancel: 'Anulowanie', backup: 'Kopia zapasowa', backup_download: 'Pobranie kopii', stock_in: 'Przyjęcie', stock_out: 'Wydanie', stock_adjust: 'Korekta stanu',
  stock_receipt: 'Przyjęcie dostawy (PZ)', import: 'Import CSV',
  login_2fa_failed: 'Błędny kod 2FA', '2fa_enabled': 'Włączenie 2FA', '2fa_disabled': 'Wyłączenie 2FA', '2fa_reset': 'Reset 2FA przez admina',
  '2fa_recovery_regenerated': 'Nowe kody awaryjne', sessions_revoked: 'Wylogowanie urządzeń', backup_encrypted: 'Kopia zaszyfrowana',
  attach: 'Dodanie załącznika', detach: 'Usunięcie załącznika', bank_import: 'Import wyciągu', inventory: 'Inwentaryzacja',
};
const ENTITIES = { user: 'Użytkownik', contractor: 'Kontrahent', product: 'Produkt', order: 'Zamówienie', invoice: 'Faktura', expense: 'Koszt', task: 'Zadanie', settings: 'Ustawienia', system: 'System', quote: 'Oferta', recurring: 'Faktura cykliczna', cash: 'Kasa', stock: 'Magazyn' };

export function renderAudit(el) {
  listPage(el, {
    key: 'audit',
    title: 'Dziennik zdarzeń',
    subtitle: 'Historia logowań i zmian w systemie',
    endpoint: '/api/audit',
    pageSize: 50,
    searchPlaceholder: 'Szukaj w dzienniku…',
    filters: [{ name: 'action', label: 'Zdarzenie', options: [['', 'Wszystkie zdarzenia'], ...Object.entries(ACTIONS)] }],
    columns: [
      { label: 'Czas', render: (r) => html`<span class="nowrap">${fmtDateTime(r.created_at)}</span>` },
      { label: 'Użytkownik', render: (r) => r.username || '—' },
      { label: 'Zdarzenie', render: (r) => badge(ACTIONS[r.action] || r.action, ['login_failed', 'account_locked', 'delete'].includes(r.action) ? 'danger' : '') },
      { label: 'Obiekt', render: (r) => (r.entity ? `${ENTITIES[r.entity] || r.entity}${r.entity_id ? ` #${r.entity_id}` : ''}` : '—') },
      { label: 'Szczegóły', render: (r) => html`<span class="small muted">${r.details || ''}</span>` },
      { label: 'IP', render: (r) => html`<span class="mono small">${r.ip || ''}</span>` },
    ],
    csv: { filename: 'dziennik.csv', map: (r) => ({ Czas: r.created_at, Użytkownik: r.username, Zdarzenie: ACTIONS[r.action] || r.action, Obiekt: r.entity, ID: r.entity_id, Szczegóły: r.details, IP: r.ip }) },
  });
}
