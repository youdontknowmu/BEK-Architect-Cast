// Fenêtre de calques détachée (déplaçable sur un 2e écran)
import { renderLayersPanel, layerKeyCommand } from './layers-ui.js';

const bek = window.bek;
const body = document.getElementById('lwBody');
let state = null;
const send = (cmd) => bek.sendLayerCommand(cmd);

function render() {
  renderLayersPanel(body, state, send, { showVersions: true, showPages: true });
  document.getElementById('lwTitle').textContent = state && state.fileName ? `Calques · ${state.fileName}` : 'Calques';
  document.getElementById('lwTitle').title = document.getElementById('lwTitle').textContent;
}

bek.onLayerState((s) => { state = s; render(); });
bek.getLayerState().then((s) => { if (s && !state) { state = s; render(); } });
if (!state) render();

bek.getSettings().then((s) => {
  document.getElementById('optOnTop').checked = s.layersOnTop;
  document.getElementById('optHideCapture').checked = s.hideFromCapture;
});
document.getElementById('optOnTop').addEventListener('change', (e) => bek.setLayersWindowOption('layersOnTop', e.target.checked));
document.getElementById('optHideCapture').addEventListener('change', (e) => bek.setLayersWindowOption('hideFromCapture', e.target.checked));
document.getElementById('btnRedock').addEventListener('click', () => window.close());

// Raccourcis : calques ici, le reste (F5, F9, Ctrl+Z, outils…) est transmis à la fenêtre principale
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' && e.target.type === 'text') return;
  const lc = layerKeyCommand(e, state);
  if (lc) { send(lc); e.preventDefault(); return; }
  const fwd = ['F5', 'F9', 'F11', 'PageUp', 'PageDown', 'Escape', 'Enter', 'ArrowUp', 'ArrowDown'];
  if (fwd.includes(e.key) || ((e.ctrlKey || e.metaKey) && ['KeyZ', 'KeyY'].includes(e.code))) {
    e.preventDefault();
    send({ type: 'key', event: { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey } });
  }
});
