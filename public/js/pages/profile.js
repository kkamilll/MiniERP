import {
  $, api, badge, clearFormErrors, confirmDialog, fmtDateTime, formGrid, html, icon, LABELS, modal, mount, showError, showFormError, state, table, toast,
} from '../core.js';
import { passwordForm, submitPasswordChange } from './auth.js';

export async function renderProfile(el, ctx) {
  const u = state.user;
  const [tfa, sessions] = await Promise.all([api('/api/auth/2fa'), api('/api/auth/sessions')]);
  if (ctx && !ctx.isActive()) return;
  const privileged = u.role !== 'employee';
  mount(el, html`
    <div class="page-head"><div><h1>Mój profil</h1></div></div>
    <div class="grid grid-2">
      <div class="card"><div class="card-head"><h2>Dane konta</h2></div><div class="card-body">
        <dl class="props">
          <dt>Imię i nazwisko</dt><dd>${u.full_name}</dd>
          <dt>Login</dt><dd>${u.username}</dd>
          <dt>E-mail</dt><dd>${u.email || '—'}</dd>
          <dt>Rola</dt><dd>${LABELS.role[u.role]}</dd>
        </dl>
        <p class="muted small mt">Zmiany danych konta wykonuje administrator.</p>
      </div></div>
      <div class="card"><div class="card-head"><h2>Zmiana hasła</h2></div><div class="card-body">
        <form id="pwForm" class="stack" novalidate>
          ${passwordForm('pp')}
          <div><button class="btn btn-primary" type="submit">Zmień hasło</button></div>
          <p class="muted small">Po zmianie hasła zostaniesz wylogowany z pozostałych urządzeń.</p>
        </form>
      </div></div>
    </div>

    <div class="card mt"><div class="card-head"><h2>${icon('shield')} Logowanie dwuetapowe (2FA)</h2>
        ${tfa.enabled ? badge('Włączone', 'success') : badge(privileged ? 'Wyłączone – zalecamy włączyć' : 'Wyłączone', privileged ? 'warning' : '')}</div>
      <div class="card-body">
        ${tfa.enabled ? html`
          <p>Przy logowaniu oprócz hasła podajesz kod z aplikacji w telefonie. Nawet jeśli ktoś pozna Twoje hasło, nie zaloguje się bez telefonu.</p>
          <p class="muted small">Pozostało kodów awaryjnych: <strong>${tfa.recovery_left}</strong>${tfa.recovery_left <= 3 ? ' – wygeneruj nowe i schowaj w bezpiecznym miejscu.' : ''}</p>
          <div class="row-gap"><button class="btn" type="button" data-recovery>${icon('key')} Nowe kody awaryjne</button>
            <button class="btn btn-ghost" type="button" data-disable>Wyłącz logowanie dwuetapowe</button></div>`
        : html`
          <p>Dodatkowa ochrona konta: przy logowaniu oprócz hasła wpisujesz 6-cyfrowy kod z aplikacji w telefonie
            (Google Authenticator, Microsoft Authenticator, Authy i in.). ${privileged ? html`<strong>Zalecane dla kont z dostępem do finansów.</strong>` : ''}</p>
          <button class="btn btn-primary" type="button" data-enable>${icon('shield')} Włącz logowanie dwuetapowe</button>`}
      </div></div>

    <div class="card mt"><div class="card-head"><h2>Aktywne sesje</h2>
        ${sessions.length > 1 ? html`<button class="btn btn-sm" type="button" data-revoke-all>${icon('logout')} Wyloguj pozostałe urządzenia</button>` : ''}</div>
      ${table([
        { label: 'Urządzenie', render: (s) => html`${describeAgent(s.user_agent)}${s.current ? html` ${badge('to urządzenie', 'info')}` : ''}` },
        { label: 'Adres IP', render: (s) => html`<span class="mono">${s.ip || '—'}</span>` },
        { label: 'Zalogowano', render: (s) => fmtDateTime(isoLocal(s.created_at)) },
        { label: 'Ostatnia aktywność', render: (s) => fmtDateTime(isoLocal(s.last_seen)) },
        { label: '', cls: 'actions', render: (s) => (s.current ? '' : html`<button class="icon-btn danger" type="button" data-revoke="${s.id}" title="Wyloguj to urządzenie" aria-label="Wyloguj to urządzenie">${icon('logout')}</button>`) },
      ], sessions)}
      <div class="card-body"><p class="muted small">Nie rozpoznajesz któregoś urządzenia? Wyloguj je i od razu zmień hasło.</p></div>
    </div>`);

  const reload = () => renderProfile(el, ctx);
  const form = $('#pwForm', el);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    clearFormErrors(form);
    try {
      await submitPasswordChange(form);
      form.reset();
      toast('Hasło zostało zmienione');
    } catch (err) {
      showFormError(form, err);
    } finally {
      btn.disabled = false;
    }
  });

  $('[data-enable]', el)?.addEventListener('click', async () => {
    const setup = await modal({
      title: 'Włączanie logowania dwuetapowego', size: 'sm', submitLabel: 'Dalej',
      body: html`<p>Potwierdź hasłem, że to Ty.</p>${formGrid([{ name: 'password', label: 'Twoje hasło', type: 'password', required: true, full: true, autocomplete: 'current-password' }])}`,
      onSubmit: (f, d) => api('/api/auth/2fa/setup', { method: 'POST', body: d }),
    });
    if (!setup) return;
    const done = await modal({
      title: 'Dodaj konto w aplikacji', submitLabel: 'Włącz',
      body: html`<ol class="steps">
          <li>Zainstaluj w telefonie aplikację <strong>Google Authenticator</strong> lub <strong>Microsoft Authenticator</strong>.</li>
          <li>W aplikacji wybierz „Dodaj konto” → <strong>„Wpisz klucz konfiguracji”</strong> (konto czasowe) i przepisz klucz:
            <div class="secret-key mono" data-key>${setup.secret.match(/.{1,4}/g).join(' ')}</div>
            <button class="btn btn-sm" type="button" data-copy>${icon('copy')} Kopiuj klucz</button>
            <a class="btn btn-sm" href="${setup.uri}">Otwórz w aplikacji (na telefonie)</a></li>
          <li>Wpisz 6-cyfrowy kod, który pokaże aplikacja:</li>
        </ol>
        ${formGrid([{ name: 'code', label: 'Kod z aplikacji', required: true, full: true, max: 6, autocomplete: 'one-time-code' }])}`,
      onOpen: (f) => $('[data-copy]', f).addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(setup.secret); toast('Skopiowano klucz'); } catch { toast('Nie udało się skopiować – przepisz klucz ręcznie', 'info'); }
      }),
      onSubmit: (f, d) => api('/api/auth/2fa/enable', { method: 'POST', body: d }),
    });
    if (!done) return;
    state.user.totp_enabled = true;
    await showRecoveryCodes(done.recovery_codes);
    toast('Logowanie dwuetapowe zostało włączone');
    reload();
  });

  $('[data-recovery]', el)?.addEventListener('click', async () => {
    const r = await modal({
      title: 'Nowe kody awaryjne', size: 'sm', submitLabel: 'Wygeneruj',
      body: html`<p>Dotychczasowe kody przestaną działać.</p>${formGrid([{ name: 'password', label: 'Twoje hasło', type: 'password', required: true, full: true, autocomplete: 'current-password' }])}`,
      onSubmit: (f, d) => api('/api/auth/2fa/recovery', { method: 'POST', body: d }),
    });
    if (r) { await showRecoveryCodes(r.recovery_codes); reload(); }
  });

  $('[data-disable]', el)?.addEventListener('click', async () => {
    const r = await modal({
      title: 'Wyłączanie logowania dwuetapowego', size: 'sm', submitLabel: 'Wyłącz', submitClass: 'btn-danger',
      body: html`<p>Konto będzie chronione tylko hasłem.</p>${formGrid([
        { name: 'password', label: 'Twoje hasło', type: 'password', required: true, full: true, autocomplete: 'current-password' },
        { name: 'code', label: 'Kod z aplikacji lub kod awaryjny', required: true, full: true, max: 9 },
      ])}`,
      onSubmit: (f, d) => api('/api/auth/2fa/disable', { method: 'POST', body: d }),
    });
    if (r) { state.user.totp_enabled = false; toast('Wyłączono logowanie dwuetapowe', 'info'); reload(); }
  });

  el.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', async () => {
    try { await api('/api/auth/sessions/revoke', { method: 'POST', body: { id: b.dataset.revoke } }); toast('Wylogowano urządzenie'); reload(); } catch (err) { showError(err); }
  }));
  $('[data-revoke-all]', el)?.addEventListener('click', async () => {
    if (!(await confirmDialog('Wylogować wszystkie pozostałe urządzenia? Ta sesja pozostanie aktywna.'))) return;
    try { await api('/api/auth/sessions/revoke', { method: 'POST', body: { id: 'others' } }); toast('Wylogowano pozostałe urządzenia'); reload(); } catch (err) { showError(err); }
  });
}

function showRecoveryCodes(codes) {
  return modal({
    title: 'Kody awaryjne – zapisz je teraz',
    body: html`<p>Gdy zgubisz telefon, zalogujesz się jednym z tych kodów (każdy działa raz). <strong>Są pokazywane tylko teraz.</strong>
        Wydrukuj je albo zapisz w bezpiecznym miejscu – nie w tym komputerze.</p>
      <div class="recovery-codes mono">${codes.map((c) => html`<span>${c}</span>`)}</div>
      <div class="row-gap"><button class="btn btn-sm" type="button" data-copy>${icon('copy')} Kopiuj</button>
        <button class="btn btn-sm" type="button" data-print>${icon('print')} Drukuj</button></div>`,
    onOpen: (f) => {
      $('[data-copy]', f).addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(codes.join('\n')); toast('Skopiowano kody'); } catch { toast('Przepisz kody ręcznie', 'info'); }
      });
      $('[data-print]', f).addEventListener('click', () => window.print());
    },
  });
}

const isoLocal = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

function describeAgent(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Przeglądarka';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return `${browser}${os ? ` · ${os}` : ''}`;
}
