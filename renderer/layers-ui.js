// Composant « liste des calques », utilisé à la fois dans le panneau ancré
// de la fenêtre principale et dans la fenêtre détachée.
// state = { hasDoc, layers:[{id,name,color,visible,locked,count}], activeId,
//           versions:[{id,label,date}], page, pageCount }
// send(cmd) envoie une commande à la fenêtre principale.

const ICON_EYE = '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" fill="none"/><circle cx="12" cy="12" r="3" fill="none"/></svg>';
const ICON_EYE_OFF = '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2" fill="none"/></svg>';
const ICON_LOCK = '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2" fill="none"/><path d="M8 11V7a4 4 0 0 1 8 0v4" fill="none"/></svg>';
const ICON_UNLOCK = '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2" fill="none"/><path d="M8 11V7a4 4 0 0 1 7.5-2" fill="none"/></svg>';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function formatDate(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function renderLayersPanel(root, state, send, opts = {}) {
  // Ne pas reconstruire pendant une saisie de nom
  if (root.querySelector('.layer-name input')) return;
  if (!state || !state.hasDoc) {
    root.innerHTML = '<div class="empty-note">Ouvrez un plan PDF pour gérer ses calques.</div>';
    return;
  }
  const layers = state.layers.slice().reverse(); // le calque du dessus en haut de la liste
  const indexOf = (id) => state.layers.findIndex((l) => l.id === id);
  let html = '<ul class="layers-list">';
  for (const l of layers) {
    const n = indexOf(l.id) + 1;
    html += `<li class="layer-row${l.id === state.activeId ? ' active' : ''}${l.visible ? '' : ' hidden-layer'}" data-id="${l.id}" draggable="true" title="Clic : calque actif · Double-clic : renommer · Alt+clic sur l'œil : afficher ce calque seul">
      <span class="layer-key">${n <= 9 ? n : ''}</span>
      <button class="mini eye ${l.visible ? 'on' : 'off'}" data-act="toggle" title="Afficher / masquer (${n <= 9 ? 'touche ' + n : ''})">${l.visible ? ICON_EYE : ICON_EYE_OFF}</button>
      <span class="layer-color" style="background:${esc(l.color)}" title="Couleur d'étiquette"><input type="color" value="${esc(l.color)}" data-act="color"></span>
      <span class="layer-name">${esc(l.name)}</span>
      <span class="layer-count" title="Annotations sur ce calque">${l.count || ''}</span>
      <button class="mini lock ${l.locked ? 'on' : ''}" data-act="lock" title="${l.locked ? 'Déverrouiller' : 'Verrouiller (empêche les modifications)'}">${l.locked ? ICON_LOCK : ICON_UNLOCK}</button>
    </li>`;
  }
  html += '</ul>';
  html += `<div class="layers-actions">
    <button data-act="add" title="Nouveau calque">+ Nouveau</button>
    <button data-act="duplicate" title="Dupliquer le calque actif">Dupliquer</button>
    <button data-act="delete" title="Supprimer le calque actif" ${state.layers.length <= 1 ? 'disabled' : ''}>Supprimer</button>
    <button data-act="show-all">Tout afficher</button>
    <button data-act="hide-all">Tout masquer</button>
  </div>`;
  if (opts.showVersions) {
    html += '<div class="section-title"><span>Versions</span><button class="mini" data-act="save-version" title="Enregistrer une version (F5)">+</button></div>';
    if (state.versions && state.versions.length) {
      html += '<ul class="mini-versions">';
      for (const v of state.versions.slice().reverse().slice(0, 30)) {
        html += `<li data-version="${v.id}" title="Restaurer cette version (annulable avec Ctrl+Z)"><span>${esc(v.label)}</span><small>${formatDate(v.date)}</small></li>`;
      }
      html += '</ul>';
    } else {
      html += '<div class="empty-note">Aucune version. F5 pour en enregistrer une.</div>';
    }
  }
  if (opts.showPages && state.pageCount > 1) {
    html += `<div class="page-mini"><button class="mini" data-act="prev-page" title="Page précédente">‹</button><span>Page ${state.page} / ${state.pageCount}</span><button class="mini" data-act="next-page" title="Page suivante">›</button></div>`;
  }
  root.innerHTML = html;

  // --- Événements ---
  root.querySelectorAll('.layer-row').forEach((row) => {
    const id = row.dataset.id;
    row.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'toggle') send({ type: e.altKey ? 'solo' : 'toggle', id });
      else if (act === 'lock') send({ type: 'lock', id });
      else if (act === 'color') return;
      else send({ type: 'select', id });
    });
    row.querySelector('input[type=color]').addEventListener('change', (e) => send({ type: 'color', id, color: e.target.value }));
    row.querySelector('.layer-name').addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const span = e.currentTarget;
      const layer = state.layers.find((l) => l.id === id);
      span.innerHTML = `<input type="text" value="${esc(layer.name)}">`;
      const input = span.querySelector('input');
      input.focus(); input.select();
      let done = false;
      const finish = (ok) => {
        if (done) return; done = true;
        const v = input.value.trim();
        span.textContent = layer.name;
        if (ok && v && v !== layer.name) send({ type: 'rename', id, name: v });
        else renderLayersPanel(root, state, send, opts);
      };
      input.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Enter') finish(true);
        if (ev.key === 'Escape') finish(false);
      });
      input.addEventListener('blur', () => finish(true));
    });
    // Glisser-déposer pour réordonner
    row.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-bek-layer', id); e.dataTransfer.effectAllowed = 'move'; });
    row.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/x-bek-layer')) return;
      e.preventDefault();
      const r = row.getBoundingClientRect();
      const before = e.clientY < r.top + r.height / 2;
      row.classList.toggle('drop-before', before);
      row.classList.toggle('drop-after', !before);
    });
    row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      const src = e.dataTransfer.getData('text/x-bek-layer');
      const before = row.classList.contains('drop-before');
      row.classList.remove('drop-before', 'drop-after');
      if (!src || src === id) return;
      // La liste est affichée inversée : « avant » visuellement = au-dessus = après dans le tableau
      send({ type: 'reorder', id: src, target: id, position: before ? 'above' : 'below' });
    });
  });
  root.querySelectorAll('.layers-actions [data-act], .section-title [data-act], .page-mini [data-act]').forEach((b) => {
    b.addEventListener('click', () => send({ type: b.dataset.act }));
  });
  root.querySelectorAll('.mini-versions li').forEach((li) => {
    li.addEventListener('click', () => send({ type: 'restore-version', id: li.dataset.version }));
  });
}

/** Raccourcis clavier communs aux deux fenêtres pour les calques */
export function layerKeyCommand(e, state) {
  if (!state || !state.hasDoc) return null;
  if (!/^Digit[1-9]$/.test(e.code) && !/^Numpad[1-9]$/.test(e.code)) return null;
  const n = parseInt(e.code.slice(-1), 10);
  const layer = state.layers[n - 1];
  if (!layer) return null;
  if (e.ctrlKey || e.metaKey) return { type: 'select', id: layer.id };
  if (e.altKey) return { type: 'solo', id: layer.id };
  if (e.shiftKey) return null;
  return { type: 'toggle', id: layer.id };
}
