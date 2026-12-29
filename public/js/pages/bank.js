import { $, api, badge, csvGet, fmtDate, html, icon, money, mount, parseCsv, pickTextFile, raw, showError, toast } from '../core.js';

/* Rozpoznawanie kolumn w eksportach CSV popularnych banków (mBank, PKO, ING, Santander, Pekao, Millennium…) */
const GUESS = {
  date: ['data operacji', 'data transakcji', 'data księgowania', 'data ksiegowania', 'data waluty', 'data', 'date'],
  amount: ['kwota', 'kwota operacji', 'kwota transakcji', 'kwota w walucie rachunku', 'obciążenia/uznania', 'amount', 'wartość'],
  title: ['tytuł', 'tytul', 'tytuł operacji', 'opis operacji', 'opis', 'szczegóły', 'title', 'description'],
  counterparty: ['nadawca/odbiorca', 'nadawca / odbiorca', 'kontrahent', 'dane kontrahenta', 'nadawca', 'odbiorca', 'nazwa', 'counterparty'],
};
const LABELS = { date: 'Data', amount: 'Kwota', title: 'Tytuł', counterparty: 'Nadawca / odbiorca' };
const CONF = {
  number: ['Numer dokumentu w tytule', 'success'],
  amount_party: ['Kwota i kontrahent', 'info'],
  amount: ['Tylko kwota - sprawdź', 'warning'],
};

/** Niektóre banki dodają nad tabelą kilka wierszy nagłówka - szukamy wiersza z nazwami kolumn. */
function findHeader(text) {
  const lines = text.split(/\r?\n/);
  const idx = lines.findIndex((l) => /data/i.test(l) && /kwota/i.test(l));
  return idx > 0 ? lines.slice(idx).join('\n') : text;
}

export function renderBank(el) {
  let rows = [];
  let headers = [];
  let matched = null;

  mount(el, html`
    <div class="page-head">
      <div><h1>Import wyciągu bankowego</h1>
        <div class="sub">Wczytaj plik CSV z banku - system sam dopasuje wpłaty do faktur i wydatki do kosztów. Nic się nie zapisze, dopóki nie zatwierdzisz.</div></div>
      <div class="actions"><button class="btn btn-primary" type="button" data-pick>${icon('upload')} Wybierz plik CSV z banku</button></div>
    </div>
    <div data-body><div class="card"><div class="card-body">
      <ol class="steps">
        <li>W bankowości internetowej wybierz historię rachunku za okres i <strong>eksportuj do CSV</strong>.</li>
        <li>Kliknij „Wybierz plik CSV z banku” i sprawdź, czy kolumny zostały rozpoznane.</li>
        <li>Przejrzyj propozycje (najpewniejsze są zaznaczone) i kliknij „Zaksięguj zaznaczone”.</li>
      </ol>
      <p class="muted small">Najlepiej, gdy klienci wpisują w tytule przelewu numer faktury. Ponowne wczytanie tego samego wyciągu nie zaksięguje wpłat drugi raz.</p>
    </div></div></div>`);
  const body = $('[data-body]', el);

  $('[data-pick]', el).addEventListener('click', async () => {
    const text = await pickTextFile('.csv,.txt,text/csv');
    if (!text) return;
    const parsed = parseCsv(findHeader(text));
    if (!parsed.length) return toast('Nie znaleziono operacji w pliku', 'error');
    rows = parsed;
    headers = Object.keys(parsed[0]);
    matched = null;
    showMapping();
  });

  function guess(field) {
    const lower = headers.map((h) => h.toLowerCase().trim());
    for (const g of GUESS[field]) {
      const i = lower.indexOf(g);
      if (i >= 0) return headers[i];
    }
    for (const g of GUESS[field]) {
      const i = lower.findIndex((h) => h.includes(g));
      if (i >= 0) return headers[i];
    }
    return '';
  }

  function showMapping() {
    const map = Object.fromEntries(Object.keys(LABELS).map((k) => [k, guess(k)]));
    mount(body, html`<div class="card"><div class="card-head"><h2>Kolumny w pliku</h2><span class="muted small">${rows.length} wierszy</span></div>
      <div class="card-body"><div class="form-grid cols-4">
        ${Object.entries(LABELS).map(([k, label]) => html`<div class="field"><label for="map_${k}">${label}</label>
          <select id="map_${k}" data-map="${k}"><option value="">- brak -</option>${headers.map((h) => html`<option value="${h}" ${h === map[k] ? raw('selected') : ''}>${h}</option>`)}</select></div>`)}
      </div>
      <div class="row-gap mt"><button class="btn btn-primary" type="button" data-match>${icon('search')} Dopasuj operacje</button></div></div></div>
      <div data-result class="mt"></div>`);
    $('[data-match]', body).addEventListener('click', runMatch);
  }

  async function runMatch() {
    const map = Object.fromEntries([...body.querySelectorAll('[data-map]')].map((s) => [s.dataset.map, s.value]));
    if (!map.date || !map.amount) return toast('Wskaż kolumny z datą i kwotą', 'error');
    const payload = rows.map((r) => ({
      date: csvGet(r, map.date), amount: csvGet(r, map.amount),
      title: map.title ? csvGet(r, map.title) : '', counterparty: map.counterparty ? csvGet(r, map.counterparty) : '',
    }));
    try {
      matched = (await api('/api/bank/match', { method: 'POST', body: { rows: payload } })).rows;
      showResult();
    } catch (err) { showError(err); }
  }

  function showResult() {
    const box = $('[data-result]', body);
    const matches = matched.filter((r) => r.status === 'match');
    const done = matched.filter((r) => r.status === 'done').length;
    const invalid = matched.filter((r) => r.status === 'invalid').length;
    const incomingNone = matched.filter((r) => r.status === 'none' && r.amount > 0).length;
    mount(box, html`
      <div class="kpis">
        <div class="card kpi"><div class="label">Dopasowane</div><div class="value pos">${matches.length}</div></div>
        <div class="card kpi"><div class="label">Wpływy bez dopasowania</div><div class="value">${incomingNone}</div><div class="hint">zaksięguj ręcznie w fakturze</div></div>
        <div class="card kpi"><div class="label">Już zaksięgowane</div><div class="value">${done}</div></div>
        ${invalid ? html`<div class="card kpi"><div class="label">Pominięte (zły format)</div><div class="value neg">${invalid}</div></div>` : ''}
      </div>
      <div class="card"><div class="card-head"><h2>Propozycje</h2>
          <button class="btn btn-success" type="button" data-apply ${matches.length ? '' : raw('disabled')}>${icon('check')} Zaksięguj zaznaczone</button></div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th></th><th>Data</th><th>Tytuł / kontrahent</th><th class="num">Kwota</th><th>Dopasowanie</th></tr></thead>
          <tbody>${matched.filter((r) => r.status !== 'invalid').map((r, i) => html`<tr class="${r.status === 'done' ? 'muted' : ''}">
            <td>${r.status === 'match' ? html`<input type="checkbox" data-row="${matched.indexOf(r)}" aria-label="Zaksięguj" ${r.confidence !== 'amount' ? raw('checked') : ''}>` : ''}</td>
            <td>${fmtDate(r.date)}</td>
            <td><div class="clip">${r.title || '-'}</div><div class="muted small">${r.counterparty}</div></td>
            <td class="num ${r.amount < 0 ? 'neg-text' : ''}"><strong>${money(r.amount)}</strong></td>
            <td>${r.status === 'done' ? badge('Już zaksięgowane')
              : r.status === 'none' ? html`<span class="muted small">${r.amount > 0 ? 'Brak pasującej faktury' : 'Brak pasującego kosztu'}</span>`
              : html`${badge(CONF[r.confidence][0], CONF[r.confidence][1])}
                <div class="small mt-xs">${r.kind === 'invoice'
                  ? html`<a href="#/invoices/${r.target.id}" target="_blank" rel="noopener noreferrer">${r.target.label}</a> · ${r.target.contractor_name} · do zapłaty ${money(r.target.remaining)}`
                  : html`Koszt: ${r.target.label}${r.target.document_no ? ` (${r.target.document_no})` : ''}${r.target.contractor_name ? ` · ${r.target.contractor_name}` : ''}`}
                  ${r.amount_diff > 0 ? html`<div class="overdue-text">Nadpłata ${money(r.amount_diff)} - zaksięgujemy tylko należność</div>` : ''}
                  ${r.amount_diff < 0 ? html`<div class="muted">Wpłata częściowa (brakuje ${money(-r.amount_diff)})</div>` : ''}</div>`}</td>
          </tr>`)}</tbody>
        </table></div>
      </div>`);
    $('[data-apply]', box)?.addEventListener('click', async (e) => {
      const btn = e.currentTarget; // po await zdarzenie nie ma już currentTarget
      const items = [...box.querySelectorAll('[data-row]:checked')].map((c) => matched[Number(c.dataset.row)])
        .map((r) => ({ kind: r.kind, id: r.target.id, amount: r.amount / 100, date: r.date, ref: r.ref, title: r.title }));
      if (!items.length) return toast('Zaznacz operacje do zaksięgowania', 'info');
      btn.disabled = true;
      try {
        const res = await api('/api/bank/apply', { method: 'POST', body: { items } });
        toast(`Zaksięgowano: ${res.invoices} wpłat (${money(res.amount)}) i ${res.expenses} kosztów${res.skipped ? ` · pominięto ${res.skipped}` : ''}`);
        await runMatch();
      } catch (err) { showError(err); btn.disabled = false; }
    });
  }
}
