import { $, api, apiRaw, confirmDialog, fmtDateTime, html, icon, modal, mount, pickFile, saveResponse, showError, toast } from './core.js';

const MAX = 10 * 1024 * 1024;
const fmtSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} kB`);

/** Lista załączników z wysyłaniem i pobieraniem; zwraca element do wstawienia lub otwiera okno. */
export function attachmentsPanel(container, entity, id, { onChange } = {}) {
  const load = async () => {
    try {
      const list = await api('/api/attachments', { query: { entity, id } });
      mount(container, html`
        ${list.length ? html`<ul class="files">${list.map((a) => html`<li>
            ${icon(a.mime === 'application/pdf' ? 'file' : 'eye')}
            <button type="button" class="link" data-get="${a.id}" title="Pobierz">${a.name}</button>
            <span class="muted small">${fmtSize(a.size)} · ${fmtDateTime(a.created_at)}${a.user_name ? ` · ${a.user_name}` : ''}</span>
            ${a.mime.startsWith('image/') ? html`<a class="btn btn-sm btn-ghost" href="/api/attachments/${a.id}?inline=1" target="_blank" rel="noopener">Podgląd</a>` : ''}
            <button type="button" class="icon-btn danger" data-del="${a.id}" title="Usuń" aria-label="Usuń załącznik ${a.name}">${icon('trash')}</button>
          </li>`)}</ul>`
        : html`<p class="muted small">Brak załączników.</p>`}
        <div class="drop" data-drop tabindex="0" role="button">${icon('upload')} Przeciągnij plik tutaj albo <strong>kliknij, aby wybrać</strong>
          <div class="muted small">PDF, JPG, PNG lub WEBP, do 10 MB – np. skan faktury, umowa, paragon</div></div>`);
      bind(list);
      onChange?.(list.length);
    } catch (err) { showError(err); }
  };

  const upload = async (file) => {
    if (!file) return;
    if (file.size > MAX) return toast('Plik jest za duży (maks. 10 MB)', 'error');
    try {
      await apiRaw(`/api/attachments?entity=${encodeURIComponent(entity)}&id=${encodeURIComponent(id)}`, {
        method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
      });
      toast(`Dodano „${file.name}”`);
      load();
    } catch (err) { showError(err); }
  };

  const bind = () => {
    const drop = $('[data-drop]', container);
    const pick = async () => upload(await pickFile('.pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*'));
    drop.addEventListener('click', pick);
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); [...(e.dataTransfer?.files || [])].slice(0, 5).forEach(upload); });
    container.querySelectorAll('[data-get]').forEach((b) => b.addEventListener('click', async () => {
      try { await saveResponse(await apiRaw(`/api/attachments/${b.dataset.get}`), b.textContent); } catch (err) { showError(err); }
    }));
    container.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmDialog('Usunąć ten załącznik?', { danger: true, confirmLabel: 'Usuń' }))) return;
      try { await api(`/api/attachments/${b.dataset.del}`, { method: 'DELETE' }); toast('Usunięto załącznik'); load(); } catch (err) { showError(err); }
    }));
  };

  load();
  return { reload: load };
}

export function attachmentsDialog(entity, id, title) {
  return modal({
    title: `Załączniki – ${title}`,
    body: html`<div data-files></div>`,
    onOpen: (form) => attachmentsPanel($('[data-files]', form), entity, id),
  });
}
