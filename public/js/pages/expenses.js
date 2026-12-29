import { $, addDays, api, badge, confirmDialog, csvMoney, fmtDate, formGrid, html, icon, lookup, modal, money, PERIOD_OPTIONS, showError, todayStr, toast, VAT_OPTIONS, vatLabel } from '../core.js';
import { attachmentsDialog } from '../attachments.js';
import { actionBtn, listPage } from '../list.js';

async function editExpense(existing = null) {
  const [categories, contractors] = await Promise.all([api('/api/expenses/categories'), lookup('contractors')]);
  const suppliers = contractors.filter((c) => c.kind !== 'client' || c.id === existing?.contractor_id);
  return modal({
    title: existing ? 'Edycja kosztu' : 'Nowy koszt',
    body: html`${formGrid([
      { name: 'description', label: 'Opis', required: true, max: 300, full: true, placeholder: 'np. Abonament internetowy - grudzień' },
      { name: 'expense_date', label: 'Data', type: 'date', required: true },
      { name: 'category', label: 'Kategoria', required: true, max: 60, list: 'expense-cats' },
      { name: 'amount_net', label: 'Kwota netto (zł)', type: 'money', required: true },
      { name: 'vat_rate', label: 'VAT', type: 'select', options: VAT_OPTIONS },
      { name: 'contractor_id', label: 'Dostawca', type: 'select', options: [['', '- brak -'], ...suppliers.map((c) => [c.id, c.name])] },
      { name: 'document_no', label: 'Nr dokumentu', max: 60, placeholder: 'np. FV/123/2026' },
      { name: 'paid', label: 'Opłacone', type: 'checkbox' },
      { name: 'due_date', label: 'Termin płatności', type: 'date', hint: 'Dla nieopłaconych - przypomni o zobowiązaniu' },
    ], existing || { expense_date: todayStr(), vat_rate: 23, paid: 1 })}
    <datalist id="expense-cats">${categories.map((c) => html`<option value="${c}">`)}</datalist>
    <p class="muted small" data-gross></p>`,
    onOpen: (form) => {
      const upd = () => {
        const net = Number(String(form.elements.amount_net.value).replace(/\s/g, '').replace(',', '.')) || 0;
        const rate = Number(form.elements.vat_rate.value);
        const vat = rate > 0 ? Math.round(net * rate) : 0;
        $('[data-gross]', form).textContent = `Kwota brutto: ${money(Math.round(net * 100) + vat)}`;
      };
      form.addEventListener('input', upd);
      upd();
      // Termin płatności ma sens tylko dla nieopłaconych kosztów
      const syncDue = () => {
        const due = form.elements.due_date;
        due.disabled = form.elements.paid.checked;
        if (!due.disabled && !due.value) due.value = addDays(form.elements.expense_date.value || todayStr(), 14);
      };
      form.elements.paid.addEventListener('change', syncDue);
      syncDue();
    },
    onSubmit: async (form, data) => {
      const res = existing
        ? await api(`/api/expenses/${existing.id}`, { method: 'PUT', body: data })
        : await api('/api/expenses', { method: 'POST', body: data });
      toast(existing ? 'Zapisano zmiany' : 'Dodano koszt');
      return res;
    },
  });
}

export function renderExpenses(el) {
  const list = listPage(el, {
    key: 'expenses',
    title: 'Koszty',
    subtitle: 'Rejestr wydatków firmy',
    endpoint: '/api/expenses',
    searchPlaceholder: 'Szukaj po opisie, kategorii, dostawcy…',
    actions: html`<a class="btn" href="#/bank">${icon('bank')} Import wyciągu</a>
      <button class="btn btn-primary" data-new type="button">${icon('plus')} Dodaj koszt</button>`,
    filters: [
      { name: 'paid', label: 'Płatność', options: [['', 'Wszystkie'], ['1', 'Opłacone'], ['0', 'Do zapłaty'], ['overdue', 'Po terminie']] },
      { name: 'period', label: 'Okres', options: PERIOD_OPTIONS },
    ],
    columns: [
      { label: 'Data', sort: 'expense_date', render: (r) => fmtDate(r.expense_date) },
      { label: 'Opis', render: (r) => html`<span class="strong">${r.description}</span>${r.files ? html` <span class="muted small" title="Liczba załączników">${icon('clip')}${r.files}</span>` : ''}${r.document_no ? html`<div class="muted small">${r.document_no}</div>` : ''}` },
      { label: 'Kategoria', sort: 'category', render: (r) => r.category },
      { label: 'Dostawca', render: (r) => r.contractor_name || '-' },
      { label: 'Netto', cls: 'num', render: (r) => money(r.amount_net) },
      { label: 'VAT', cls: 'num', render: (r) => vatLabel(r.vat_rate) },
      { label: 'Brutto', cls: 'num', sort: 'amount_gross', render: (r) => html`<span class="strong">${money(r.amount_gross)}</span>` },
      { label: 'Status', render: (r) => (r.paid ? html`${badge('Opłacone', 'success')}${r.cash_number ? html`<div class="muted small">${r.cash_number}</div>` : ''}`
        : html`${badge(r.overdue ? 'Po terminie' : 'Do zapłaty', r.overdue ? 'danger' : 'warning')}${r.due_date ? html`<div class="muted small">termin ${fmtDate(r.due_date)}</div>` : ''}`) },
      { label: '', cls: 'actions', render: (r) => html`${r.paid ? '' : actionBtn('pay', 'money', 'Oznacz jako opłacone')}${actionBtn('files', 'clip', r.files ? `Załączniki (${r.files})` : 'Załączniki')}${actionBtn('edit', 'edit', 'Edytuj')}${actionBtn('delete', 'trash', 'Usuń', 'danger')}` },
    ],
    onAction: async (action, row) => {
      if (action === 'edit') { if (await editExpense(row)) list.reload(); }
      else if (action === 'files') { await attachmentsDialog('expense', row.id, row.description); list.reload(); }
      else if (action === 'pay') {
        const r = await modal({
          title: 'Zapłata kosztu', size: 'sm', submitLabel: 'Oznacz jako opłacone', submitClass: 'btn-success',
          body: html`<p>${row.description} · <strong>${money(row.amount_gross)}</strong></p>
            ${formGrid([{ name: 'cash', label: 'Zapłacono gotówką z kasy (utwórz dokument KW)', type: 'checkbox', full: true }])}`,
          onSubmit: (form, d) => api(`/api/expenses/${row.id}/pay`, { method: 'POST', body: { paid: true, cash: d.cash } }),
        });
        if (r) { toast(r.cash ? `Opłacone - utworzono ${r.cash}` : 'Oznaczono jako opłacone'); list.reload(); }
      }
      else if (action === 'delete') {
        if (!(await confirmDialog(`Usunąć koszt „${row.description}”?`, { danger: true, confirmLabel: 'Usuń' }))) return;
        try { await api(`/api/expenses/${row.id}`, { method: 'DELETE' }); toast('Usunięto koszt'); list.reload(); } catch (err) { showError(err); }
      }
    },
    csv: {
      filename: 'koszty.csv',
      map: (r) => ({ Data: r.expense_date, Opis: r.description, Kategoria: r.category, Dostawca: r.contractor_name, 'Nr dokumentu': r.document_no, Netto: csvMoney(r.amount_net), VAT: vatLabel(r.vat_rate), 'Kwota VAT': csvMoney(r.amount_vat), Brutto: csvMoney(r.amount_gross), Opłacone: r.paid ? 'tak' : 'nie', 'Termin płatności': r.due_date }),
    },
  });
  $('[data-new]', el).addEventListener('click', async () => { if (await editExpense()) list.reload(); });
}
