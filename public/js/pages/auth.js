import { $, api, clearFormErrors, html, mount, readForm, showFormError, state, toast } from '../core.js';

/** Drugi krok logowania: kod z aplikacji uwierzytelniającej albo kod awaryjny. */
function renderSecondFactor(root, ticket, { onLogin }) {
  const card = $('.auth-card', root);
  mount(card, html`
    <div class="brand-big"><div class="brand-logo">E</div>
      <div><h1>Weryfikacja dwuetapowa</h1><div class="muted small">Wpisz 6-cyfrowy kod z aplikacji w telefonie</div></div></div>
    <form id="tfaForm" novalidate>
      <div><label for="code">Kod</label>
        <input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="9" required class="code-input" placeholder="000000"></div>
      <button class="btn btn-primary btn-block" type="submit">Potwierdź</button>
      <p class="muted small">Nie masz telefonu? Wpisz jeden z kodów awaryjnych (np. ABCD-EFGH). Każdy działa tylko raz.</p>
      <button class="btn btn-ghost btn-block" type="button" data-back>← Wróć do logowania</button>
    </form>`);
  const form = $('#tfaForm', card);
  const input = $('#code', card);
  input.focus();
  $('[data-back]', card).addEventListener('click', () => renderLogin(root, { onLogin }));
  let busy = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    clearFormErrors(form);
    try {
      const res = await api('/api/auth/2fa', { method: 'POST', body: { ticket, code: input.value.trim() } });
      Object.assign(state, { user: res.user, csrf: res.csrf, settings: res.settings });
      if (res.recovery_left !== undefined) {
        toast(res.recovery_left <= 3 ? `Użyto kodu awaryjnego. Zostało ${res.recovery_left} – wygeneruj nowe w profilu.` : `Użyto kodu awaryjnego (zostało ${res.recovery_left}).`, 'info');
      }
      onLogin();
    } catch (err) {
      if (err.data?.code === 'TICKET_EXPIRED') {
        toast(err.message, 'error');
        return renderLogin(root, { onLogin });
      }
      showFormError(form, err);
      input.value = '';
      input.focus();
    } finally {
      btn.disabled = false;
      busy = false;
    }
  });
  // Automatyczne wysłanie po wpisaniu 6 cyfr
  input.addEventListener('input', () => { if (/^\d{6}$/.test(input.value.trim())) form.requestSubmit(); });
}

export function renderLogin(root, { onLogin }) {
  document.title = 'Logowanie · Mini ERP';
  mount(root, html`
    <div class="auth-wrap">
      <div class="card auth-card">
        <div class="brand-big"><div class="brand-logo">E</div>
          <div><h1>Mini ERP</h1><div class="muted small">Zaloguj się, aby kontynuować</div></div></div>
        <form id="loginForm" novalidate>
          <div><label for="username">Login</label>
            <input id="username" name="username" autocomplete="username" required maxlength="64" autocapitalize="none" spellcheck="false"></div>
          <div><label for="password">Hasło</label>
            <input id="password" name="password" type="password" autocomplete="current-password" required maxlength="128"></div>
          <button class="btn btn-primary btn-block" type="submit">Zaloguj się</button>
        </form>
        <p class="auth-note">Połączenie chronione: sesja HttpOnly, ochrona CSRF, blokada po nieudanych próbach.</p>
      </div>
    </div>`);
  const form = $('#loginForm', root);
  $('#username', root).focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    clearFormErrors(form);
    try {
      const data = readForm(form);
      if (!data.username || !data.password) throw Object.assign(new Error('Podaj login i hasło'), { data: { field: data.username ? 'password' : 'username' } });
      const res = await api('/api/auth/login', { method: 'POST', body: data });
      if (res.two_factor) return renderSecondFactor(root, res.ticket, { onLogin });
      Object.assign(state, { user: res.user, csrf: res.csrf, settings: res.settings });
      onLogin();
    } catch (err) {
      showFormError(form, err);
      $('#password', root).value = '';
    } finally {
      btn.disabled = false;
    }
  });
}

export function passwordForm(idPrefix = 'pw') {
  return html`
    <div><label for="${idPrefix}_cur">Obecne hasło</label>
      <input id="${idPrefix}_cur" name="current_password" type="password" autocomplete="current-password" required maxlength="128"></div>
    <div><label for="${idPrefix}_new">Nowe hasło</label>
      <input id="${idPrefix}_new" name="new_password" type="password" autocomplete="new-password" required minlength="10" maxlength="128">
      <div class="muted small">Min. 10 znaków, litery i cyfry, nie może zawierać loginu.</div></div>
    <div><label for="${idPrefix}_rep">Powtórz nowe hasło</label>
      <input id="${idPrefix}_rep" name="repeat_password" type="password" autocomplete="new-password" required maxlength="128"></div>`;
}

export async function submitPasswordChange(form) {
  const d = readForm(form);
  if (d.new_password !== d.repeat_password) {
    throw Object.assign(new Error('Hasła nie są identyczne'), { data: { field: 'repeat_password' } });
  }
  await api('/api/auth/password', { method: 'POST', body: { current_password: d.current_password, new_password: d.new_password } });
}

export function renderChangePassword(root, { onDone, onLogout }) {
  document.title = 'Zmiana hasła · Mini ERP';
  mount(root, html`
    <div class="auth-wrap">
      <div class="card auth-card">
        <div class="brand-big"><div class="brand-logo">E</div>
          <div><h1>Ustaw nowe hasło</h1><div class="muted small">Ze względów bezpieczeństwa musisz zmienić hasło tymczasowe.</div></div></div>
        <form id="pwForm" novalidate>
          ${passwordForm('fp')}
          <button class="btn btn-primary btn-block" type="submit">Zmień hasło</button>
          <button class="btn btn-ghost btn-block" type="button" id="cancelPw">Wyloguj</button>
        </form>
      </div>
    </div>`);
  const form = $('#pwForm', root);
  $('#cancelPw', root).addEventListener('click', onLogout);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    clearFormErrors(form);
    try {
      await submitPasswordChange(form);
      state.user.must_change_password = false;
      toast('Hasło zostało zmienione');
      onDone();
    } catch (err) {
      showFormError(form, err);
    } finally {
      btn.disabled = false;
    }
  });
}
