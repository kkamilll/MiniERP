import { q } from '../db.js';
import { HttpError } from '../http.js';
import { hasRole, listQuery, route } from '../router.js';
import { idParam, validate } from '../validate.js';

const SCHEMA = {
  title: { type: 'string', required: true, max: 200, label: 'Tytuł' },
  description: { type: 'text', max: 4000, label: 'Opis' },
  status: { type: 'enum', values: ['todo', 'in_progress', 'done'], default: 'todo', label: 'Status' },
  priority: { type: 'enum', values: ['low', 'normal', 'high'], default: 'normal', label: 'Priorytet' },
  due_date: { type: 'date', label: 'Termin' },
  assigned_to: { type: 'id', label: 'Przypisane do' },
};
const COLS = Object.keys(SCHEMA);

function getTask(id) {
  const t = q.get('SELECT * FROM tasks WHERE id = ?', id);
  if (!t) throw new HttpError(404, 'Nie znaleziono zadania');
  return t;
}

const canModify = (user, t) => hasRole(user, 'manager') || t.created_by === user.id || t.assigned_to === user.id;

function checkAssignee(id) {
  if (id && !q.get('SELECT 1 FROM users WHERE id = ? AND active = 1', id)) {
    throw new HttpError(400, 'Wybrany użytkownik nie istnieje lub jest nieaktywny', { field: 'assigned_to' });
  }
}

route('GET', '/api/tasks', (ctx) => listQuery(ctx, {
  from: 'tasks t LEFT JOIN users a ON a.id = t.assigned_to LEFT JOIN users c ON c.id = t.created_by',
  select: `t.*, a.full_name AS assigned_name, c.full_name AS created_by_name,
           (t.status <> 'done' AND t.due_date IS NOT NULL AND t.due_date < date('now','localtime')) AS overdue`,
  search: ['t.title', 't.description'],
  defaultSort: `CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, COALESCE(t.due_date, '9999-12-31') ASC, t.id DESC`,
  filters: {
    status: (v) => (['todo', 'in_progress', 'done'].includes(v) ? ['t.status = ?', v] : null),
    mine: (v) => (v === '1' ? ['t.assigned_to = ?', ctx.user.id] : null),
    assigned_to: (v) => (/^\d+$/.test(v) ? ['t.assigned_to = ?', Number(v)] : null),
  },
}));

route('POST', '/api/tasks', (ctx) => {
  const d = validate(ctx.body, SCHEMA);
  checkAssignee(d.assigned_to);
  const r = q.run(
    `INSERT INTO tasks (${COLS.join(',')}, created_by) VALUES (${COLS.map(() => '?').join(',')}, ?)`,
    ...COLS.map((c) => d[c]), ctx.user.id,
  );
  const id = Number(r.lastInsertRowid);
  ctx.audit('create', 'task', id, { title: d.title });
  return { id };
});

route('PUT', '/api/tasks/:id', (ctx) => {
  const id = idParam(ctx);
  const t = getTask(id);
  if (!canModify(ctx.user, t)) throw new HttpError(403, 'Możesz edytować tylko swoje zadania');
  const d = validate(ctx.body, SCHEMA, { partial: true });
  if ('assigned_to' in d) checkAssignee(d.assigned_to);
  if ('title' in d && !d.title) throw new HttpError(400, 'Pole "Tytuł" jest wymagane');
  const keys = Object.keys(d);
  if (!keys.length) return { id };
  q.run(
    `UPDATE tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now','localtime') WHERE id = ?`,
    ...keys.map((k) => d[k]), id,
  );
  ctx.audit('update', 'task', id, d.status ? { status: d.status } : null);
  return { id };
});

route('DELETE', '/api/tasks/:id', (ctx) => {
  const id = idParam(ctx);
  const t = getTask(id);
  if (!hasRole(ctx.user, 'manager') && t.created_by !== ctx.user.id) {
    throw new HttpError(403, 'Możesz usuwać tylko zadania utworzone przez siebie');
  }
  q.run('DELETE FROM tasks WHERE id = ?', id);
  ctx.audit('delete', 'task', id, { title: t.title });
  return { ok: true };
});
