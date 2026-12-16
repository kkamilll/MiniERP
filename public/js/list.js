import { $, api, debounce, downloadCsv, html, icon, loading, mount, pagination, showError, table, toast } from './core.js';

const memory = new Map(); // zapamiętany stan list (wyszukiwanie, strona, filtry)

/**
 * Generyczny widok listy z wyszukiwaniem, filtrami, sortowaniem, paginacją i eksportem CSV.
 * cfg: { key, title, subtitle, endpoint, columns, filters:[{name,label,options}], actions (SafeHtml),
 *        searchPlaceholder, onRowClick(row), onAction(action,row), csv:{filename,map}, pageSize, defaultFilters }
 */
export function listPage(el, cfg) {
  const st = memory.get(cfg.key) || { q: '', page: 1, sort: null, dir: 'desc', filters: { ...(cfg.defaultFilters || {}) } };
  memory.set(cfg.key, st);
  let items = [];

  mount(el, html`
    <div class="page-head">
      <div><h1>${cfg.title}</h1>${cfg.subtitle ? html`<div class="sub">${cfg.subtitle}</div>` : ''}</div>
      <div class="actions">${cfg.actions || ''}</div>
    </div>
    <div class="card">
      <div class="toolbar">
        <div class="search">${icon('search')}
          <input type="search" name="q" placeholder="${cfg.searchPlaceholder || 'Szukaj…'}" value="${st.q}" aria-label="Szukaj" maxlength="100">
        </div>
        ${(cfg.filters || []).map((f) => html`
          <select name="${f.name}" data-filter aria-label="${f.label}">
            ${f.options.map(([v, l]) => html`<option value="${v}" ${String(st.filters[f.name] ?? '') === String(v) ? 'selected' : ''}>${l}</option>`)}
          </select>`)}
        <span class="spacer"></span>
        ${cfg.csv ? html`<button class="btn btn-sm" data-csv type="button">${icon('download')} CSV</button>` : ''}
      </div>
      <div data-results>${loading()}</div>
    </div>`);

  const results = $('[data-results]', el);

  const buildQuery = (extra = {}) => ({
    q: st.q, page: st.page, pageSize: cfg.pageSize || 25,
    sort: st.sort, dir: st.dir, ...st.filters, ...extra,
  });

  async function load() {
    try {
      const data = await api(cfg.endpoint, { query: buildQuery() });
      if (data.items.length === 0 && st.page > 1 && data.total > 0) {
        st.page = 1;
        return load();
      }
      items = data.items;
      mount(results, html`
        ${table(cfg.columns, items, { clickable: !!cfg.onRowClick, sort: st.sort, dir: st.dir, empty: st.q ? 'Brak wyników wyszukiwania' : cfg.empty || 'Brak danych' })}
        ${data.total > data.pageSize || st.page > 1 ? pagination(data.total, data.page, data.pageSize) : ''}`);
    } catch (err) {
      showError(err);
      mount(results, html`<div class="empty-state">Nie udało się wczytać danych.</div>`);
    }
  }

  const search = debounce(() => { st.page = 1; load(); }, 300);
  $('input[name="q"]', el).addEventListener('input', (e) => { st.q = e.target.value; search(); });

  el.addEventListener('change', (e) => {
    if (e.target.matches('[data-filter]')) {
      st.filters[e.target.name] = e.target.value;
      st.page = 1;
      load();
    }
  });

  el.addEventListener('click', async (e) => {
    const pageBtn = e.target.closest('[data-page]');
    if (pageBtn && results.contains(pageBtn)) {
      st.page = Number(pageBtn.dataset.page);
      load();
      return;
    }
    const th = e.target.closest('th[data-sort]');
    if (th) {
      const key = th.dataset.sort;
      if (st.sort === key) st.dir = st.dir === 'asc' ? 'desc' : 'asc';
      else { st.sort = key; st.dir = 'asc'; }
      load();
      return;
    }
    if (e.target.closest('[data-csv]')) {
      try {
        const data = await api(cfg.endpoint, { query: buildQuery({ page: 1, pageSize: 5000 }) });
        downloadCsv(cfg.csv.filename, data.items.map(cfg.csv.map));
        if (data.total > 5000) toast('Wyeksportowano pierwsze 5000 rekordów', 'info');
      } catch (err) { showError(err); }
      return;
    }
    const actionBtn = e.target.closest('[data-action]');
    if (actionBtn && results.contains(actionBtn)) {
      e.stopPropagation();
      const tr = actionBtn.closest('tr');
      const row = items.find((r) => String(r.id) === tr?.dataset.id);
      if (row) cfg.onAction?.(actionBtn.dataset.action, row);
      return;
    }
    const tr = e.target.closest('tbody tr[data-id]');
    if (tr && cfg.onRowClick && !e.target.closest('a,button,input,select')) {
      const row = items.find((r) => String(r.id) === tr.dataset.id);
      if (row) cfg.onRowClick(row);
    }
  });

  load();
  return { reload: load };
}

export const actionBtn = (action, ic, label, cls = '') =>
  html`<button type="button" class="icon-btn ${cls}" data-action="${action}" title="${label}" aria-label="${label}">${icon(ic)}</button>`;
