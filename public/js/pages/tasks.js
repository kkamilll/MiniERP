import { $, api, can, raw, confirmDialog, fmtDate, formGrid, html, icon, LABELS, lookup, modal, mount, priorityBadge, showError, state, toast } from '../core.js';

const COLS = [['todo', 'Do zrobienia'], ['in_progress', 'W trakcie'], ['done', 'Zrobione']];
let filterMine = false;

async function editTask(existing = null) {
  const users = await lookup('users');
  const canDelete = existing && (can('manager') || existing.created_by === state.user.id);
  return modal({
    title: existing ? 'Edycja zadania' : 'Nowe zadanie',
    body: html`${formGrid([
      { name: 'title', label: 'Tytuł', required: true, max: 200, full: true },
      { name: 'description', label: 'Opis', type: 'textarea', full: true, max: 4000, rows: 4 },
      { name: 'assigned_to', label: 'Przypisane do', type: 'select', options: [['', '— nikt —'], ...users.map((u) => [u.id, u.full_name])] },
      { name: 'due_date', label: 'Termin', type: 'date' },
      { name: 'priority', label: 'Priorytet', type: 'select', options: Object.entries(LABELS.priority) },
      { name: 'status', label: 'Status', type: 'select', options: COLS },
    ], existing || { priority: 'normal', status: 'todo', assigned_to: state.user.id })}
    ${existing ? html`<p class="muted small mt">Utworzył(a): ${existing.created_by_name || '—'} · ${fmtDate(existing.created_at)}</p>` : ''}
    ${canDelete ? html`<button type="button" class="btn btn-ghost" data-del>${icon('trash')} Usuń zadanie</button>` : ''}`,
    onOpen: (form, close) => {
      $('[data-del]', form)?.addEventListener('click', async () => {
        if (!(await confirmDialog('Usunąć to zadanie?', { danger: true, confirmLabel: 'Usuń' }))) return;
        try { await api(`/api/tasks/${existing.id}`, { method: 'DELETE' }); toast('Usunięto zadanie'); close('deleted'); } catch (err) { showError(err); }
      });
    },
    onSubmit: async (form, data) => {
      const res = existing
        ? await api(`/api/tasks/${existing.id}`, { method: 'PUT', body: data })
        : await api('/api/tasks', { method: 'POST', body: data });
      toast(existing ? 'Zapisano zadanie' : 'Dodano zadanie');
      return res;
    },
  });
}

export async function renderTasks(el, ctx) {
  const data = await api('/api/tasks', { query: { pageSize: 1000, mine: filterMine ? 1 : '' } });
  if (!ctx.isActive()) return;
  const tasks = data.items;
  const byId = new Map(tasks.map((t) => [String(t.id), t]));

  const card = (t) => {
    const idx = COLS.findIndex(([s]) => s === t.status);
    const editable = can('manager') || t.created_by === state.user.id || t.assigned_to === state.user.id;
    return html`<div class="task-card ${t.status === 'done' ? 'done' : ''}" data-id="${t.id}" tabindex="0" role="button" aria-label="Zadanie: ${t.title}" ${editable ? raw('draggable="true"') : ''}>
      <div class="t-title">${t.title}</div>
      <div class="t-meta">${priorityBadge(t.priority)}
        ${t.due_date ? html`<span class="${t.overdue ? 'overdue-text' : ''}">📅 ${fmtDate(t.due_date)}</span>` : ''}
        <span>👤 ${t.assigned_name || 'nieprzypisane'}</span></div>
      ${editable ? html`<div class="t-actions">
        ${idx > 0 ? html`<button type="button" class="btn btn-sm" data-move="${COLS[idx - 1][0]}" aria-label="Przenieś do: ${COLS[idx - 1][1]}">${icon('left')}</button>` : html`<span></span>`}
        ${idx < COLS.length - 1 ? html`<button type="button" class="btn btn-sm" data-move="${COLS[idx + 1][0]}" aria-label="Przenieś do: ${COLS[idx + 1][1]}">${COLS[idx + 1][1]} ${icon('right')}</button>` : ''}
      </div>` : ''}
    </div>`;
  };

  mount(el, html`
    <div class="page-head">
      <div><h1>Zadania</h1><div class="sub">Tablica zadań zespołu – przeciągnij kartę, aby zmienić status</div></div>
      <div class="actions">
        <label class="check btn"><input type="checkbox" data-mine ${filterMine ? 'checked' : ''}> Tylko moje</label>
        <button class="btn btn-primary" type="button" data-new>${icon('plus')} Nowe zadanie</button>
      </div>
    </div>
    <div class="kanban">${COLS.map(([s, label]) => {
      const list = tasks.filter((t) => t.status === s);
      return html`<section class="kanban-col" aria-label="${label}" data-status="${s}"><h3>${label} <span class="count">${list.length}</span></h3>
        ${list.length ? list.map(card) : html`<div class="empty-state small">Brak zadań</div>`}</section>`;
    })}</div>`);

  const reload = () => renderTasks(el, ctx);
  $('[data-new]', el).addEventListener('click', async () => { if (await editTask()) reload(); });
  $('[data-mine]', el).addEventListener('change', (e) => { filterMine = e.target.checked; reload(); });
  const open = async (cardEl) => {
    if (await editTask(byId.get(cardEl.dataset.id))) reload();
  };
  el.querySelector('.kanban').addEventListener('click', async (e) => {
    const mv = e.target.closest('[data-move]');
    const cardEl = e.target.closest('.task-card');
    if (!cardEl) return;
    if (mv) {
      try {
        await api(`/api/tasks/${cardEl.dataset.id}`, { method: 'PUT', body: { status: mv.dataset.move } });
        reload();
      } catch (err) { showError(err); }
      return;
    }
    open(cardEl);
  });
  // Przeciągnij i upuść między kolumnami
  const board = el.querySelector('.kanban');
  let dragId = null;
  board.addEventListener('dragstart', (e) => {
    const c = e.target.closest('.task-card');
    if (!c) return;
    dragId = c.dataset.id;
    c.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
  });
  board.addEventListener('dragend', (e) => {
    e.target.closest('.task-card')?.classList.remove('dragging');
    board.querySelectorAll('.drop-target').forEach((x) => x.classList.remove('drop-target'));
  });
  board.addEventListener('dragover', (e) => {
    const col = e.target.closest('.kanban-col');
    if (!col || !dragId) return;
    e.preventDefault();
    board.querySelectorAll('.drop-target').forEach((x) => x !== col && x.classList.remove('drop-target'));
    col.classList.add('drop-target');
  });
  board.addEventListener('drop', async (e) => {
    const col = e.target.closest('.kanban-col');
    if (!col || !dragId) return;
    e.preventDefault();
    const id = dragId;
    dragId = null;
    const t = byId.get(id);
    if (!t || t.status === col.dataset.status) return reload();
    try {
      await api(`/api/tasks/${id}`, { method: 'PUT', body: { status: col.dataset.status } });
      reload();
    } catch (err) { showError(err); reload(); }
  });

  el.querySelector('.kanban').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('task-card')) { e.preventDefault(); open(e.target); }
  });
}
