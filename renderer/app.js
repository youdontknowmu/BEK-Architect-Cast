// BEK'_ARCHITECT - fenêtre principale
import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';
import { smoothStroke, pointsToPath, pointsToPolyline } from './smoothing.js';
import { renderLayersPanel, layerKeyCommand, formatDate } from './layers-ui.js';
import { exportAnnotatedPdf } from './export.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
const PDF_OPTS = {
  cMapUrl: new URL('./vendor/pdfjs/cmaps/', import.meta.url).href,
  cMapPacked: true,
  standardFontDataUrl: new URL('./vendor/pdfjs/standard_fonts/', import.meta.url).href,
  wasmUrl: new URL('./vendor/pdfjs/wasm/', import.meta.url).href,
  iccUrl: new URL('./vendor/pdfjs/iccs/', import.meta.url).href,
};

const bek = window.bek;
const $ = (s) => document.querySelector(s);
const SVGNS = 'http://www.w3.org/2000/svg';
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
const clone = (o) => structuredClone(o);
const r2 = (v) => Math.round(v * 100) / 100;
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dpr = () => window.devicePixelRatio || 1;

const PALETTE = ['#e03131', '#f08c00', '#ffd43b', '#2f9e44', '#1c7ed6', '#7048e8', '#d6336c', '#212529', '#ffffff'];
const LAYER_COLORS = ['#f08c00', '#1c7ed6', '#2f9e44', '#e03131', '#7048e8', '#d6336c', '#0ca678', '#f59f00', '#495057'];
const BASE_MAX_PIXELS = 16e6;
const DETAIL_MAX_PIXELS = 24e6;

// ---------------------------------------------------------------------------
// Préférences d'interface (persistées dans le dossier de données de l'app)
// ---------------------------------------------------------------------------
const PREF_KEY = 'bek-prefs-v1';
const defaultPrefs = {
  tool: 'pen',
  smoothing: 0.5,
  styles: {
    pen: { color: '#e03131', width: 3 },
    highlighter: { color: '#ffd43b', width: 22, opacity: 0.45 },
    arrow: { color: '#e03131', width: 3 },
    text: { color: '#e03131', size: 18, bg: true },
  },
  dock: { x: null, y: 70, visible: true },
};
let prefs;
try { prefs = { ...clone(defaultPrefs), ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') }; } catch (_) { prefs = clone(defaultPrefs); }
prefs.styles = { ...clone(defaultPrefs.styles), ...(prefs.styles || {}) };
const savePrefs = () => localStorage.setItem(PREF_KEY, JSON.stringify(prefs));

// ---------------------------------------------------------------------------
// État de l'application
// ---------------------------------------------------------------------------
const S = {
  pdf: null, pdfBytes: null, path: null, name: '', fingerprint: '',
  page: 1, pageCount: 0, pageSize: { w: 0, h: 0 }, pageObj: null,
  model: { layers: [], annotations: [] }, activeLayerId: null, versions: [],
  undo: [], redo: [],
  zoom: 1, panX: 0, panY: 0,
  tool: prefs.tool, selection: new Set(),
  preview: null, versionsOpen: false, versionIndex: 0,
  detached: false,
  saveTimer: null, saving: Promise.resolve(), sidecar: null,
  spaceDown: false,
};

const el = {
  viewport: $('#viewport'), stage: $('#stage'), canvas: $('#pdfCanvas'), detail: $('#detailCanvas'),
  anno: $('#annoLayer'), live: $('#liveLayer'), welcome: $('#welcome'),
  dock: $('#layersDock'), dockBody: $('#layersDockBody'),
};

function svgEl(tag, attrs = {}, parent) {
  const n = document.createElementNS(SVGNS, tag);
  for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) n.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(n);
  return n;
}

let toastTimer;
function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------------------------------------------------------------------------
// Modèle : calques, annotations, annuler/rétablir
// ---------------------------------------------------------------------------
function newLayer(name, idx) {
  return { id: uid(), name, color: LAYER_COLORS[idx % LAYER_COLORS.length], visible: true, locked: false };
}
function defaultModel() {
  const l = newLayer('Calque 1', 0);
  return { layers: [l], annotations: [] };
}
const activeLayer = () => S.model.layers.find((l) => l.id === S.activeLayerId) || S.model.layers[S.model.layers.length - 1];
const layerById = (id) => S.model.layers.find((l) => l.id === id);

function snapshot() { return JSON.stringify({ m: S.model, a: S.activeLayerId }); }
function pushUndo() {
  S.undo.push(snapshot());
  if (S.undo.length > 300) S.undo.shift();
  S.redo = [];
  updateUndoButtons();
}
function restoreSnap(str) {
  const o = JSON.parse(str);
  S.model = o.m; S.activeLayerId = o.a;
  if (!layerById(S.activeLayerId)) S.activeLayerId = activeLayer()?.id;
}
function undo() {
  if (!S.undo.length || S.preview) return;
  S.redo.push(snapshot()); restoreSnap(S.undo.pop());
  S.selection.clear(); changed();
}
function redo() {
  if (!S.redo.length || S.preview) return;
  S.undo.push(snapshot()); restoreSnap(S.redo.pop());
  S.selection.clear(); changed();
}
function updateUndoButtons() {
  $('#btnUndo').disabled = !S.undo.length;
  $('#btnRedo').disabled = !S.redo.length;
}

/** À appeler après toute modification du modèle */
function changed({ save = true } = {}) {
  renderAnnotations();
  broadcastLayers();
  updateUndoButtons();
  updateStatus();
  if (save) scheduleSave();
}

// ---------------------------------------------------------------------------
// Sauvegarde : fichier compagnon « plan.pdf.bek.json » à côté du PDF
// (repli dans le dossier de données de l'app si le dossier est en lecture seule)
// ---------------------------------------------------------------------------
function serialize() {
  return {
    app: 'BEK_ARCHITECT', format: 1,
    pdfName: S.name, fingerprint: S.fingerprint,
    savedAt: new Date().toISOString(),
    activeLayerId: S.activeLayerId,
    current: S.model,
    versions: S.versions,
  };
}
function scheduleSave() {
  if (!S.path) return;
  $('#statusSave').textContent = 'Modifications non enregistrées…';
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(saveNow, 700);
}
function saveNow() {
  clearTimeout(S.saveTimer); S.saveTimer = null;
  if (!S.path) return Promise.resolve();
  const p = S.path, data = serialize();
  S.saving = S.saving.then(async () => {
    const r = await bek.saveAnnotations(p, data);
    if (p !== S.path) return;
    const t = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (r.ok) {
      S.sidecar = r.file;
      $('#statusSave').textContent = r.fallback
        ? `Enregistré à ${t} (dossier du PDF en lecture seule : copie dans les données de l'app)`
        : `Enregistré automatiquement à ${t}`;
    } else {
      $('#statusSave').textContent = `⚠ Échec de l'enregistrement : ${r.error}`;
    }
  });
  return S.saving;
}

// ---------------------------------------------------------------------------
// Ouverture d'un PDF
// ---------------------------------------------------------------------------
async function openFile(path) {
  if (!path) return;
  try {
    if (S.path) await saveNow();
    if (S.versionsOpen) closeVersions(false);
    const { name, data } = await bek.readPdf(path);
    const bytes = new Uint8Array(data);
    const pdf = await pdfjsLib.getDocument({ ...PDF_OPTS, data: bytes.slice() }).promise;
    if (S.pdf) S.pdf.destroy();
    Object.assign(S, {
      pdf, pdfBytes: bytes, path, name, page: 1, pageCount: pdf.numPages,
      fingerprint: (pdf.fingerprints && pdf.fingerprints[0]) || '',
      undo: [], redo: [], selection: new Set(), preview: null, sidecar: null,
    });
    const saved = await bek.loadAnnotations(path);
    if (saved && saved.data && saved.data.current) {
      S.model = saved.data.current;
      if (!S.model.layers || !S.model.layers.length) S.model = defaultModel();
      S.model.annotations = S.model.annotations || [];
      S.versions = normalizeVersions(saved.data.versions || []);
      S.activeLayerId = saved.data.activeLayerId;
      S.sidecar = saved.file;
      $('#statusSave').textContent = `Annotations rechargées (${S.model.annotations.length} éléments, ${S.versions.length} versions)`;
    } else {
      S.model = defaultModel();
      S.versions = [];
      S.activeLayerId = null;
      $('#statusSave').textContent = 'Nouveau plan : les annotations seront enregistrées automatiquement';
    }
    if (!layerById(S.activeLayerId)) S.activeLayerId = activeLayer().id;
    el.welcome.style.display = 'none';
    bek.setTitle(`${name} - BEK'_ARCHITECT`);
    $('#statusFile').textContent = name;
    $('#statusFile').title = path;
    await showPage(1);
    changed({ save: false });
    el.viewport.focus();
  } catch (e) {
    console.error(e);
    toast(`Impossible d'ouvrir ce PDF : ${e.message || e}`, 5000);
  }
}

async function showPage(n) {
  if (!S.pdf) return;
  n = Math.max(1, Math.min(S.pageCount, n));
  S.page = n;
  S.selection.clear();
  const page = await S.pdf.getPage(n);
  if (S.page !== n) return;
  S.pageObj = page;
  const vp = page.getViewport({ scale: 1 });
  S.pageSize = { w: vp.width, h: vp.height };
  const { w, h } = S.pageSize;
  el.stage.style.width = w + 'px';
  el.stage.style.height = h + 'px';
  for (const s of [el.anno, el.live]) {
    s.setAttribute('viewBox', `0 0 ${w} ${h}`);
    s.setAttribute('width', w); s.setAttribute('height', h);
  }
  el.detail.style.display = 'none';
  $('#pageInfo').textContent = `${n} / ${S.pageCount}`;
  $('#btnPrevPage').disabled = n <= 1;
  $('#btnNextPage').disabled = n >= S.pageCount;
  el.stage.classList.add('ready');
  fitToWindow();
  renderAnnotations();
  broadcastLayers();
  await renderBase(page);
}

// ---------------------------------------------------------------------------
// Rendu du PDF : une image de base de la page entière + une image « détail »
// à pleine résolution de la zone visible quand on zoome fort.
// ---------------------------------------------------------------------------
let baseTask = null, detailTask = null, baseScale = 1;
async function renderBase(page) {
  const { w, h } = S.pageSize;
  baseScale = Math.min(4, Math.sqrt(BASE_MAX_PIXELS / (w * h)));
  const vp = page.getViewport({ scale: baseScale });
  const off = document.createElement('canvas');
  off.width = Math.floor(vp.width); off.height = Math.floor(vp.height);
  const ctx = off.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, off.width, off.height);
  if (baseTask) baseTask.cancel();
  baseTask = page.render({ canvas: off, canvasContext: ctx, viewport: vp, background: '#ffffff' });
  try { await baseTask.promise; } catch (e) { if (e?.name !== 'RenderingCancelledException') console.error(e); return; }
  baseTask = null;
  if (S.pageObj !== page) return;
  const c = el.canvas;
  c.width = off.width; c.height = off.height;
  c.style.width = w + 'px'; c.style.height = h + 'px';
  c.getContext('2d').drawImage(off, 0, 0);
  scheduleDetail();
}

let detailTimer = null;
function scheduleDetail() {
  clearTimeout(detailTimer);
  detailTimer = setTimeout(renderDetail, 160);
}
async function renderDetail() {
  const page = S.pageObj;
  if (!page) return;
  const scale = S.zoom * dpr();
  if (scale <= baseScale * 1.05) { el.detail.style.display = 'none'; return; }
  const vr = el.viewport.getBoundingClientRect();
  const { w, h } = S.pageSize;
  // zone visible en coordonnées du plan (+ une marge)
  const m = 0.15;
  let x0 = (-S.panX) / S.zoom, y0 = (-S.panY) / S.zoom;
  let x1 = (vr.width - S.panX) / S.zoom, y1 = (vr.height - S.panY) / S.zoom;
  const mx = (x1 - x0) * m, my = (y1 - y0) * m;
  x0 = Math.max(0, x0 - mx); y0 = Math.max(0, y0 - my);
  x1 = Math.min(w, x1 + mx); y1 = Math.min(h, y1 + my);
  if (x1 <= x0 || y1 <= y0) { el.detail.style.display = 'none'; return; }
  let s = scale;
  const area = (x1 - x0) * (y1 - y0) * s * s;
  if (area > DETAIL_MAX_PIXELS) s *= Math.sqrt(DETAIL_MAX_PIXELS / area);
  if (s <= baseScale * 1.05) { el.detail.style.display = 'none'; return; }
  const vp = page.getViewport({ scale: s, offsetX: -x0 * s, offsetY: -y0 * s });
  const off = document.createElement('canvas');
  off.width = Math.ceil((x1 - x0) * s); off.height = Math.ceil((y1 - y0) * s);
  const ctx = off.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, off.width, off.height);
  if (detailTask) detailTask.cancel();
  const task = page.render({ canvas: off, canvasContext: ctx, viewport: vp, background: '#ffffff' });
  detailTask = task;
  try { await task.promise; } catch (e) { if (e?.name !== 'RenderingCancelledException') console.error(e); return; }
  if (detailTask !== task || S.pageObj !== page) return;
  detailTask = null;
  const d = el.detail;
  d.width = off.width; d.height = off.height;
  d.getContext('2d').drawImage(off, 0, 0);
  Object.assign(d.style, { display: 'block', left: x0 + 'px', top: y0 + 'px', width: (x1 - x0) + 'px', height: (y1 - y0) + 'px' });
}

// ---------------------------------------------------------------------------
// Vue : zoom et déplacement
// ---------------------------------------------------------------------------
let hitRefreshTimer = null;
function applyTransform() {
  el.stage.style.transform = `translate(${S.panX}px, ${S.panY}px) scale(${S.zoom})`;
  $('#zoomInfo').textContent = `${Math.round(S.zoom * 100)} %`;
  scheduleDetail();
  clearTimeout(hitRefreshTimer);
  hitRefreshTimer = setTimeout(() => { if (!drag) renderAnnotations(); }, 250);
  if (textEdit) positionTextEditor();
}
function fitToWindow() {
  const vr = el.viewport.getBoundingClientRect();
  const { w, h } = S.pageSize;
  if (!w) return;
  const pad = 24;
  S.zoom = Math.max(0.02, Math.min((vr.width - pad * 2) / w, (vr.height - pad * 2) / h));
  S.panX = (vr.width - w * S.zoom) / 2;
  S.panY = (vr.height - h * S.zoom) / 2;
  applyTransform();
}
function zoomAt(factor, cx, cy) {
  const nz = Math.max(0.02, Math.min(64, S.zoom * factor));
  const f = nz / S.zoom;
  S.panX = cx - (cx - S.panX) * f;
  S.panY = cy - (cy - S.panY) * f;
  S.zoom = nz;
  applyTransform();
}
function zoomCenter(factor) {
  const vr = el.viewport.getBoundingClientRect();
  zoomAt(factor, vr.width / 2, vr.height / 2);
}
function toPage(e) {
  const r = el.viewport.getBoundingClientRect();
  return [(e.clientX - r.left - S.panX) / S.zoom, (e.clientY - r.top - S.panY) / S.zoom];
}

el.viewport.addEventListener('wheel', (e) => {
  if (!S.pdf) return;
  e.preventDefault();
  const r = el.viewport.getBoundingClientRect();
  let dy = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
  if (e.shiftKey && !e.ctrlKey) { S.panX -= dy; applyTransform(); return; }
  const k = e.ctrlKey ? 0.01 : 0.0018; // pincement du pavé tactile : ctrlKey
  zoomAt(Math.exp(-dy * k), e.clientX - r.left, e.clientY - r.top);
}, { passive: false });

window.addEventListener('resize', () => scheduleDetail());

// ---------------------------------------------------------------------------
// Rendu des annotations (SVG, unités du plan)
// ---------------------------------------------------------------------------
function arrowGeometry(a) {
  const [p0, p1] = a.points;
  const w = a.width;
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L, uy = dy / L;
  const head = Math.min(a.head || w * 4 + 6, L * 0.6);
  const bx = p1[0] - ux * head, by = p1[1] - uy * head;
  const px = -uy * head * 0.5, py = ux * head * 0.5;
  return {
    line: [p0, [bx + ux * head * 0.25, by + uy * head * 0.25]],
    tri: [[p1[0], p1[1]], [bx + px, by + py], [bx - px, by - py]],
  };
}

function strokePath(a) {
  if (a.type === 'arrow') {
    const g = arrowGeometry(a);
    return `M${g.line[0][0]},${g.line[0][1]}L${a.points[1][0]},${a.points[1][1]}`;
  }
  return a.points.length > 2 && !a.straight ? pointsToPath(a.points, a.closed) : pointsToPolyline(a.points);
}

function buildAnno(a, interactive, unit) {
  const g = svgEl('g', { class: 'anno' + (interactive ? ' interactive' : ''), 'data-id': a.id, 'data-type': a.type });
  if (a.type === 'pen' || a.type === 'highlighter') {
    svgEl('path', {
      d: strokePath(a), fill: 'none', stroke: a.color, 'stroke-width': a.width,
      'stroke-linecap': a.type === 'highlighter' && a.straight ? 'butt' : 'round', 'stroke-linejoin': 'round',
      opacity: a.type === 'highlighter' ? a.opacity : (a.opacity ?? 1),
      class: a.type === 'highlighter' ? 'hl' : null, 'pointer-events': 'none',
    }, g);
  } else if (a.type === 'arrow') {
    const geo = arrowGeometry(a);
    svgEl('path', { d: `M${geo.line[0].join(',')}L${geo.line[1].join(',')}`, fill: 'none', stroke: a.color, 'stroke-width': a.width, 'stroke-linecap': 'round', 'pointer-events': 'none' }, g);
    svgEl('path', { d: `M${geo.tri.map((p) => p.join(',')).join('L')}Z`, fill: a.color, stroke: a.color, 'stroke-width': a.width * 0.6, 'stroke-linejoin': 'round', 'pointer-events': 'none' }, g);
  } else if (a.type === 'text') {
    svgEl('rect', { class: 'bg', fill: '#ffffff', opacity: a.bg ? 0.88 : 0, rx: a.size * 0.15, 'pointer-events': 'none' }, g);
    const t = svgEl('text', { x: a.x, y: a.y, fill: a.color, 'font-size': a.size, 'font-weight': 600, 'pointer-events': 'none' }, g);
    a.text.split('\n').forEach((line, i) => {
      const ts = svgEl('tspan', { x: a.x, dy: i === 0 ? a.size * 0.93 : a.size * 1.2 }, t);
      ts.textContent = line || ' ';
    });
  }
  if (interactive) {
    if (a.type === 'text') {
      svgEl('rect', { class: 'hit', fill: 'transparent', 'pointer-events': 'all' }, g);
    } else {
      svgEl('path', {
        class: 'hit', d: strokePath(a), fill: 'none', stroke: 'transparent',
        'stroke-width': Math.max(a.width, 14 * unit), 'stroke-linecap': 'round', 'pointer-events': 'stroke',
      }, g);
    }
  }
  return g;
}

function layoutText(g) {
  const t = g.querySelector('text');
  const size = parseFloat(t.getAttribute('font-size'));
  const bb = t.getBBox();
  const pad = size * 0.22;
  for (const r of g.querySelectorAll('rect')) {
    r.setAttribute('x', bb.x - pad); r.setAttribute('y', bb.y - pad * 0.6);
    r.setAttribute('width', bb.width + pad * 2); r.setAttribute('height', bb.height + pad * 1.2);
  }
}

function renderAnnotations() {
  const svg = el.anno;
  svg.textContent = '';
  if (!S.pdf) return;
  const model = S.preview || S.model;
  const unit = 1 / S.zoom;
  const byLayer = new Map(model.layers.map((l) => [l.id, []]));
  const editingId = textEdit && textEdit.existing ? textEdit.existing.id : null;
  for (const a of model.annotations) if (a.page === S.page && byLayer.has(a.layerId) && a.id !== editingId) byLayer.get(a.layerId).push(a);
  for (const l of model.layers) {
    if (!l.visible) continue;
    const lg = svgEl('g', { 'data-layer': l.id }, svg);
    const interactive = !S.preview && !l.locked;
    for (const a of byLayer.get(l.id)) lg.appendChild(buildAnno(a, interactive, unit));
  }
  svg.querySelectorAll('g[data-type=text]').forEach(layoutText);
  drawSelection();
}

function drawSelection() {
  el.anno.querySelectorAll('.sel-box').forEach((n) => n.remove());
  // nettoie les sélections devenues invisibles
  for (const id of [...S.selection]) if (!el.anno.querySelector(`g.interactive[data-id="${id}"]`)) S.selection.delete(id);
  const unit = 1 / S.zoom;
  for (const id of S.selection) {
    const g = el.anno.querySelector(`g[data-id="${id}"]`);
    const bb = g.getBBox();
    const p = 5 * unit;
    svgEl('rect', { class: 'sel-box', x: bb.x - p, y: bb.y - p, width: bb.width + 2 * p, height: bb.height + 2 * p, 'stroke-width': 1.5 * unit, 'stroke-dasharray': `${6 * unit} ${4 * unit}` }, el.anno);
  }
  updateSelectionBar();
}

function updateSelectionBar() {
  const bar = $('#selectionBar');
  if (!S.selection.size) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  $('#selInfo').textContent = `${S.selection.size} élément${S.selection.size > 1 ? 's' : ''} sélectionné${S.selection.size > 1 ? 's' : ''}`;
  const hasText = S.model.annotations.some((a) => S.selection.has(a.id) && a.type === 'text');
  $('#selTextSize').classList.toggle('hidden', !hasText);
  const sel = $('#selMoveLayer');
  sel.innerHTML = '<option value="">Déplacer vers le calque…</option>' +
    S.model.layers.slice().reverse().map((l) => `<option value="${l.id}">${l.name.replace(/</g, '&lt;')}</option>`).join('');
}

// ---------------------------------------------------------------------------
// Outils et styles
// ---------------------------------------------------------------------------
const DRAW_TOOLS = ['pen', 'highlighter', 'arrow', 'text'];
function setTool(t) {
  if (textEdit) commitText();
  S.tool = t;
  prefs.tool = t; savePrefs();
  document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  el.viewport.className = el.viewport.className.replace(/\btool-\S+/g, '').trim();
  el.viewport.classList.add('tool-' + t);
  el.viewport.classList.toggle('pan', t === 'pan');
  if (t !== 'select') { S.selection.clear(); drawSelection(); }
  updateStyleControls();
}

function currentStyle() {
  if (S.tool === 'select' && S.selection.size) {
    const a = S.model.annotations.find((x) => S.selection.has(x.id));
    // Valeurs réelles de l'élément sélectionné, ramenées en pixels écran
    if (a) {
      return {
        kind: a.type,
        st: {
          color: a.color,
          size: Math.round(a.size * S.zoom) || prefs.styles.text.size,
          width: Math.max(1, Math.round((a.width || 0) * S.zoom)),
          opacity: a.opacity ?? prefs.styles.highlighter.opacity,
          bg: a.bg,
        },
      };
    }
  }
  const kind = DRAW_TOOLS.includes(S.tool) ? S.tool : 'pen';
  return { kind, st: prefs.styles[kind] };
}

function updateStyleControls() {
  const { kind, st } = currentStyle();
  const show = DRAW_TOOLS.includes(S.tool) || (S.tool === 'select' && S.selection.size);
  // visibility (et non display) : la barre garde sa hauteur, le plan ne « saute » pas
  $('#styleGroup').style.visibility = show ? 'visible' : 'hidden';
  const color = st.color;
  document.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('active', s.dataset.color.toLowerCase() === color.toLowerCase()));
  $('#colorPicker').value = color;
  const wr = $('#widthRange');
  if (kind === 'text') {
    $('#widthCtl span').textContent = 'Taille';
    wr.min = 6; wr.max = Math.max(120, st.size); wr.value = st.size;
    $('#widthOut').textContent = st.size;
  } else {
    $('#widthCtl span').textContent = 'Épaisseur';
    wr.min = 1; wr.max = Math.max(kind === 'highlighter' ? 80 : 30, st.width); wr.value = st.width;
    $('#widthOut').textContent = st.width;
  }
  $('#opacityCtl').style.display = kind === 'highlighter' ? '' : 'none';
  $('#opacityRange').value = Math.round((prefs.styles.highlighter.opacity) * 100);
  $('#opacityOut').textContent = Math.round(prefs.styles.highlighter.opacity * 100) + ' %';
  $('#smoothCtl').style.display = (kind === 'pen' || kind === 'highlighter') && S.tool !== 'select' ? '' : 'none';
  $('#smoothRange').value = Math.round(prefs.smoothing * 100);
  $('#smoothOut').textContent = Math.round(prefs.smoothing * 100) + ' %';
  $('#textBgCtl').style.display = kind === 'text' ? '' : 'none';
  $('#textBg').checked = !!st.bg;
}

/** Applique un changement de style à la sélection (outil Sélection) */
function applyToSelection(fn) {
  if (S.tool !== 'select' || !S.selection.size) return false;
  pushUndo();
  for (const a of S.model.annotations) if (S.selection.has(a.id)) fn(a);
  changed();
  return true;
}

function setColor(c) {
  const { kind } = currentStyle();
  if (!(S.tool === 'select' && S.selection.size)) { prefs.styles[kind].color = c; savePrefs(); }
  applyToSelection((a) => { a.color = c; });
  if (textEdit) textEdit.ta.style.color = c;
  updateStyleControls();
}

function buildPalette() {
  const p = $('#palette');
  p.innerHTML = PALETTE.map((c) => `<button class="swatch" data-color="${c}" style="background:${c}" title="${c}"></button>`).join('');
  p.addEventListener('click', (e) => { const b = e.target.closest('.swatch'); if (b) setColor(b.dataset.color); });
  $('#colorPicker').addEventListener('change', (e) => setColor(e.target.value));
  $('#widthRange').addEventListener('input', (e) => {
    const { kind } = currentStyle();
    const v = +e.target.value;
    $('#widthOut').textContent = v;
    if (S.tool === 'select' && S.selection.size) return; // appliqué à la sélection au relâchement
    if (kind === 'text') prefs.styles.text.size = v; else prefs.styles[kind].width = v;
    savePrefs();
    if (textEdit) positionTextEditor();
  });
  $('#widthRange').addEventListener('change', (e) => {
    const { kind } = currentStyle();
    const v = +e.target.value / S.zoom;
    applyToSelection((a) => { if (a.type === 'text') a.size = v; else a.width = v; });
  });
  $('#opacityRange').addEventListener('input', (e) => {
    prefs.styles.highlighter.opacity = +e.target.value / 100; savePrefs();
    $('#opacityOut').textContent = e.target.value + ' %';
  });
  $('#opacityRange').addEventListener('change', (e) => {
    applyToSelection((a) => { if (a.type === 'highlighter') a.opacity = +e.target.value / 100; });
  });
  $('#smoothRange').addEventListener('input', (e) => {
    prefs.smoothing = +e.target.value / 100; savePrefs();
    $('#smoothOut').textContent = e.target.value + ' %';
  });
  $('#textBg').addEventListener('change', (e) => {
    if (!(S.tool === 'select' && S.selection.size)) { prefs.styles.text.bg = e.target.checked; savePrefs(); }
    applyToSelection((a) => { if (a.type === 'text') a.bg = e.target.checked; });
  });
}

// ---------------------------------------------------------------------------
// Interaction souris / stylet / tactile
// ---------------------------------------------------------------------------
let drag = null; // geste en cours

function drawableLayer() {
  const l = activeLayer();
  if (!l) return null;
  if (l.locked) { toast(`Le calque « ${l.name} » est verrouillé`); return null; }
  if (!l.visible) { l.visible = true; changed(); toast(`Calque « ${l.name} » ré-affiché`); }
  return l;
}

function snapAngle(p0, p1, stepDeg = 15) {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
  const L = Math.hypot(dx, dy);
  const step = (stepDeg * Math.PI) / 180;
  const ang = Math.round(Math.atan2(dy, dx) / step) * step;
  return [p0[0] + Math.cos(ang) * L, p0[1] + Math.sin(ang) * L];
}

el.viewport.addEventListener('contextmenu', (e) => e.preventDefault());

el.viewport.addEventListener('pointerdown', (e) => {
  if (!S.pdf || e.target.closest('#textEditor')) return;
  if (textEdit) { commitText(); if (S.tool === 'text') return; }
  el.viewport.focus();
  const panGesture = e.button === 1 || e.button === 2 || S.spaceDown || (S.tool === 'pan' && e.button === 0);
  if (panGesture) {
    e.preventDefault();
    drag = { kind: 'pan', x: e.clientX, y: e.clientY, px: S.panX, py: S.panY };
    el.viewport.classList.add('panning');
    el.viewport.setPointerCapture(e.pointerId);
    return;
  }
  if (e.button !== 0) return;
  if (S.preview) { toast('Prévisualisation d\'une version : Échap pour revenir, Entrée pour la restaurer'); return; }
  const p = toPage(e);
  const unit = 1 / S.zoom;
  const t = S.tool;

  if (t === 'pen' || t === 'highlighter') {
    const layer = drawableLayer(); if (!layer) return;
    const st = prefs.styles[t];
    const path = svgEl('path', {
      fill: 'none', stroke: st.color, 'stroke-width': st.width * unit, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      opacity: t === 'highlighter' ? st.opacity : 1, style: t === 'highlighter' ? 'mix-blend-mode:multiply' : null,
    }, el.live);
    drag = { kind: t, layer, raw: [p], disp: [p], path, start: p, unit };
  } else if (t === 'arrow') {
    const layer = drawableLayer(); if (!layer) return;
    drag = { kind: 'arrow', layer, start: p, end: p, unit, g: svgEl('g', {}, el.live) };
  } else if (t === 'text') {
    // Clic sur un texte existant : on le modifie au lieu d'en créer un nouveau
    const existing = textAt(p);
    if (existing) { startTextEditor({ existing }); e.preventDefault(); return; }
    const layer = drawableLayer(); if (!layer) return;
    startTextEditor({ x: p[0], y: p[1], layer });
    e.preventDefault();
    return;
  } else if (t === 'eraser') {
    drag = { kind: 'eraser', erased: new Set(), snap: snapshot() };
    eraseAt(e);
  } else if (t === 'select') {
    const hit = e.target.closest && e.target.closest('g.interactive[data-id]');
    if (hit) {
      const id = hit.dataset.id;
      if (e.shiftKey || e.ctrlKey) {
        if (S.selection.has(id)) S.selection.delete(id); else S.selection.add(id);
      } else if (!S.selection.has(id)) { S.selection.clear(); S.selection.add(id); }
      drawSelection(); updateStyleControls();
      drag = { kind: 'move', start: p, last: p, moved: false, snap: snapshot() };
    } else {
      if (!e.shiftKey) { S.selection.clear(); drawSelection(); updateStyleControls(); }
      drag = { kind: 'band', start: p, rect: svgEl('rect', { fill: 'rgba(28,126,214,.08)', stroke: '#1c7ed6', 'stroke-width': unit, 'stroke-dasharray': `${4 * unit} ${3 * unit}` }, el.live) };
    }
  }
  if (drag) el.viewport.setPointerCapture(e.pointerId);
});

el.viewport.addEventListener('dblclick', (e) => {
  if (S.tool !== 'select' || S.preview) return;
  // (la capture du pointeur redirige la cible du double-clic : on teste sous le curseur)
  const hit = document.elementsFromPoint(e.clientX, e.clientY)
    .map((n) => n.closest && n.closest('#annoLayer g.interactive[data-type=text]')).find(Boolean);
  if (!hit) return;
  const a = S.model.annotations.find((x) => x.id === hit.dataset.id);
  if (a) startTextEditor({ existing: a });
});

el.viewport.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (drag.kind === 'pan') {
    S.panX = drag.px + (e.clientX - drag.x);
    S.panY = drag.py + (e.clientY - drag.y);
    applyTransform();
    return;
  }
  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  if (drag.kind === 'pen' || drag.kind === 'highlighter') {
    const lag = 1 - 0.55 * prefs.smoothing; // stabilisation légère pendant le tracé
    for (const ev of (events.length ? events : [e])) {
      const p = toPage(ev);
      drag.raw.push(p);
      const last = drag.disp[drag.disp.length - 1];
      drag.disp.push([last[0] + (p[0] - last[0]) * lag, last[1] + (p[1] - last[1]) * lag]);
    }
    if (drag.kind === 'highlighter' && e.shiftKey) {
      drag.straight = true;
      drag.path.setAttribute('stroke-linecap', 'butt');
      drag.path.setAttribute('d', pointsToPolyline([drag.start, snapAngle(drag.start, toPage(e))]));
    } else {
      drag.straight = false;
      drag.path.setAttribute('d', pointsToPolyline(drag.disp));
    }
  } else if (drag.kind === 'arrow') {
    let p = toPage(e);
    if (e.shiftKey) p = snapAngle(drag.start, p);
    drag.end = p;
    const st = prefs.styles.arrow;
    const a = { type: 'arrow', points: [drag.start, p], width: st.width * drag.unit, color: st.color, head: (st.width * 4 + 8) * drag.unit };
    drag.g.textContent = '';
    drag.g.appendChild(buildAnno(a, false, drag.unit));
  } else if (drag.kind === 'eraser') {
    for (const ev of events.length ? events : [e]) eraseAt(ev);
  } else if (drag.kind === 'move') {
    const p = toPage(e);
    const dx = p[0] - drag.last[0], dy = p[1] - drag.last[1];
    if (!drag.moved && Math.hypot(p[0] - drag.start[0], p[1] - drag.start[1]) * S.zoom < 3) return;
    drag.moved = true;
    drag.last = p;
    for (const a of S.model.annotations) {
      if (!S.selection.has(a.id)) continue;
      if (a.type === 'text') { a.x += dx; a.y += dy; }
      else a.points = a.points.map((q) => [q[0] + dx, q[1] + dy]);
    }
    renderAnnotations();
  } else if (drag.kind === 'band') {
    const p = toPage(e);
    const x = Math.min(p[0], drag.start[0]), y = Math.min(p[1], drag.start[1]);
    Object.assign(drag, { box: { x, y, w: Math.abs(p[0] - drag.start[0]), h: Math.abs(p[1] - drag.start[1]) } });
    drag.rect.setAttribute('x', x); drag.rect.setAttribute('y', y);
    drag.rect.setAttribute('width', drag.box.w); drag.rect.setAttribute('height', drag.box.h);
  }
});

function endDrag(e) {
  if (!drag) return;
  const d = drag; drag = null;
  try { el.viewport.releasePointerCapture(e.pointerId); } catch (_) {}
  if (d.kind === 'pan') { el.viewport.classList.remove('panning'); renderAnnotations(); return; }
  if (d.kind === 'pen' || d.kind === 'highlighter') {
    d.path.remove();
    const st = prefs.styles[d.kind];
    let points, closed = false, straight = false;
    if (d.straight) {
      points = [d.start, snapAngle(d.start, toPage(e))];
      straight = true;
    } else {
      const res = smoothStroke(d.raw, prefs.smoothing, d.unit);
      points = res.points; closed = res.closed;
    }
    const a = {
      id: uid(), type: d.kind, layerId: d.layer.id, page: S.page,
      points: points.map((p) => [r2(p[0]), r2(p[1])]), closed, straight,
      color: st.color, width: r2(st.width * d.unit),
    };
    if (d.kind === 'highlighter') a.opacity = st.opacity;
    pushUndo();
    S.model.annotations.push(a);
    changed();
  } else if (d.kind === 'arrow') {
    d.g.remove();
    if (Math.hypot(d.end[0] - d.start[0], d.end[1] - d.start[1]) * S.zoom < 4) return;
    const st = prefs.styles.arrow;
    pushUndo();
    S.model.annotations.push({
      id: uid(), type: 'arrow', layerId: d.layer.id, page: S.page,
      points: [d.start, d.end].map((p) => [r2(p[0]), r2(p[1])]),
      color: st.color, width: r2(st.width * d.unit), head: r2((st.width * 4 + 8) * d.unit),
    });
    changed();
  } else if (d.kind === 'eraser') {
    if (d.erased.size) {
      S.undo.push(d.snap); S.redo = [];
      changed();
    }
  } else if (d.kind === 'move') {
    if (d.moved) { S.undo.push(d.snap); S.redo = []; changed(); }
  } else if (d.kind === 'band') {
    d.rect.remove();
    if (d.box && d.box.w * S.zoom > 3) {
      const b = d.box;
      el.anno.querySelectorAll('g.interactive[data-id]').forEach((g) => {
        const bb = g.getBBox();
        if (bb.x < b.x + b.w && bb.x + bb.width > b.x && bb.y < b.y + b.h && bb.y + bb.height > b.y) S.selection.add(g.dataset.id);
      });
      drawSelection(); updateStyleControls();
    }
  }
}
el.viewport.addEventListener('pointerup', endDrag);
el.viewport.addEventListener('pointercancel', endDrag);

function eraseAt(ev) {
  // On teste le segment parcouru depuis le dernier événement, avec une petite
  // tolérance autour du curseur : un geste rapide n'« enjambe » pas un trait.
  const cur = [ev.clientX, ev.clientY];
  const prev = drag.lastPt || cur;
  drag.lastPt = cur;
  const L = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]);
  const steps = Math.max(1, Math.ceil(L / 4));
  const R = 6;
  const offsets = [[0, 0], [R, 0], [-R, 0], [0, R], [0, -R]];
  let any = false;
  for (let i = 1; i <= steps; i++) {
    const x = prev[0] + ((cur[0] - prev[0]) * i) / steps, y = prev[1] + ((cur[1] - prev[1]) * i) / steps;
    for (const [ox, oy] of offsets) {
      for (const h of document.elementsFromPoint(x + ox, y + oy)) {
        const g = h.closest && h.closest('#annoLayer g.interactive[data-id]');
        if (g && !drag.erased.has(g.dataset.id)) { drag.erased.add(g.dataset.id); g.remove(); any = true; }
      }
    }
  }
  if (any) S.model.annotations = S.model.annotations.filter((a) => !drag.erased.has(a.id));
}

/** Texte modifiable (calque visible et non verrouillé) sous un point du plan */
function textAt(p) {
  const pad = 4 / S.zoom;
  const groups = [...el.anno.querySelectorAll('g.interactive[data-type=text]')].reverse(); // le plus au-dessus d'abord
  for (const g of groups) {
    const bb = g.getBBox();
    if (p[0] >= bb.x - pad && p[0] <= bb.x + bb.width + pad && p[1] >= bb.y - pad && p[1] <= bb.y + bb.height + pad) {
      return S.model.annotations.find((a) => a.id === g.dataset.id) || null;
    }
  }
  return null;
}

function deleteSelection() {
  if (!S.selection.size) return;
  pushUndo();
  S.model.annotations = S.model.annotations.filter((a) => !S.selection.has(a.id));
  S.selection.clear();
  changed();
}

// ---------------------------------------------------------------------------
// Texte
// ---------------------------------------------------------------------------
let textEdit = null;
function startTextEditor({ x, y, layer, existing }) {
  const ta = document.createElement('textarea');
  ta.id = 'textEditor';
  ta.spellcheck = false;
  const st = prefs.styles.text;
  textEdit = existing
    ? { ta, existing, x: existing.x, y: existing.y, size: existing.size, color: existing.color, bg: existing.bg }
    : { ta, layer, x, y, size: st.size / S.zoom, color: st.color, bg: st.bg };
  ta.value = existing ? existing.text : '';
  ta.style.color = textEdit.color;
  el.viewport.appendChild(ta);
  if (existing) renderAnnotations();
  positionTextEditor();
  ta.addEventListener('input', positionTextEditor);
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); commitText(); }
  });
  setTimeout(() => ta.focus(), 0);
}
function positionTextEditor() {
  if (!textEdit) return;
  const { ta } = textEdit;
  if (!textEdit.existing && S.tool === 'text') textEdit.size = prefs.styles.text.size / S.zoom;
  const fs = textEdit.size * S.zoom;
  ta.style.left = (S.panX + textEdit.x * S.zoom) + 'px';
  ta.style.top = (S.panY + textEdit.y * S.zoom) + 'px';
  ta.style.fontSize = fs + 'px';
  ta.style.fontWeight = 600;
  const lines = ta.value.split('\n');
  ta.style.height = (lines.length * fs * 1.2 + 4) + 'px';
  ta.style.width = '10px';
  ta.style.width = Math.max(fs * 3, ta.scrollWidth + fs * 0.6) + 'px';
}
function commitText() {
  if (!textEdit) return;
  const t = textEdit; textEdit = null;
  const text = t.ta.value.replace(/\s+$/, '');
  t.ta.remove();
  if (t.existing) {
    const idx = S.model.annotations.indexOf(t.existing);
    if (text !== t.existing.text) {
      pushUndo();
      if (!text) S.model.annotations.splice(idx, 1); else t.existing.text = text;
    }
    changed();
  } else if (text) {
    pushUndo();
    S.model.annotations.push({
      id: uid(), type: 'text', layerId: t.layer.id, page: S.page,
      x: r2(t.x), y: r2(t.y), text, size: r2(t.size), color: t.color, bg: !!t.bg,
    });
    changed();
  }
  el.viewport.focus();
}

// ---------------------------------------------------------------------------
// Calques : commandes (panneau ancré + fenêtre détachée)
// ---------------------------------------------------------------------------
function layerState() {
  const counts = {};
  for (const a of S.model.annotations) counts[a.layerId] = (counts[a.layerId] || 0) + 1;
  return {
    hasDoc: !!S.pdf,
    layers: S.model.layers.map((l) => ({ ...l, count: counts[l.id] || 0 })),
    activeId: S.activeLayerId,
    versions: S.versions.map((v) => ({ id: v.id, label: v.label, date: v.date })),
    page: S.page, pageCount: S.pageCount, fileName: S.name,
    preview: !!S.preview,
  };
}
function broadcastLayers() {
  const st = layerState();
  renderLayersPanel(el.dockBody, st, handleLayerCommand, { showVersions: false });
  bek.sendLayerState(st);
  updateStatus();
}

function handleLayerCommand(cmd) {
  if (!S.pdf) return;
  if (S.preview && !['restore-version'].includes(cmd.type)) { closeVersions(false); }
  const L = S.model.layers;
  const layer = cmd.id ? layerById(cmd.id) : null;
  switch (cmd.type) {
    case 'select':
      if (layer) { S.activeLayerId = layer.id; broadcastLayers(); toastLayer(layer); }
      return;
    case 'toggle':
      if (!layer) return;
      pushUndo(); layer.visible = !layer.visible; break;
    case 'solo': {
      if (!layer) return;
      pushUndo();
      const onlyThis = L.every((l) => l.visible === (l.id === layer.id));
      L.forEach((l) => { l.visible = onlyThis ? true : l.id === layer.id; });
      break;
    }
    case 'lock': if (!layer) return; pushUndo(); layer.locked = !layer.locked; break;
    case 'color': if (!layer) return; pushUndo(); layer.color = cmd.color; break;
    case 'rename': if (!layer) return; pushUndo(); layer.name = cmd.name; break;
    case 'add': {
      pushUndo();
      const nl = newLayer(`Calque ${L.length + 1}`, L.length);
      const idx = L.findIndex((l) => l.id === S.activeLayerId);
      L.splice(idx + 1, 0, nl);
      S.activeLayerId = nl.id;
      break;
    }
    case 'duplicate': {
      const src = activeLayer(); if (!src) return;
      pushUndo();
      const nl = { ...clone(src), id: uid(), name: src.name + ' (copie)', locked: false };
      L.splice(L.indexOf(src) + 1, 0, nl);
      for (const a of S.model.annotations.filter((x) => x.layerId === src.id)) S.model.annotations.push({ ...clone(a), id: uid(), layerId: nl.id });
      S.activeLayerId = nl.id;
      break;
    }
    case 'delete': {
      const target = layer || activeLayer();
      if (!target || L.length <= 1) return;
      const n = S.model.annotations.filter((a) => a.layerId === target.id).length;
      const go = () => {
        pushUndo();
        const i = L.indexOf(target);
        L.splice(i, 1);
        S.model.annotations = S.model.annotations.filter((a) => a.layerId !== target.id);
        S.activeLayerId = (L[i] || L[i - 1]).id;
        changed();
        toast(`Calque « ${target.name} » supprimé (Ctrl+Z pour annuler)`);
      };
      if (n === 0) go();
      else bek.confirm({ message: `Supprimer le calque « ${target.name} » et ses ${n} annotation${n > 1 ? 's' : ''} ?`, detail: 'Vous pourrez annuler avec Ctrl+Z.', buttons: ['Supprimer', 'Annuler'], type: 'warning' })
        .then((r) => { if (r === 0) go(); });
      return;
    }
    case 'show-all': pushUndo(); L.forEach((l) => { l.visible = true; }); break;
    case 'hide-all': pushUndo(); L.forEach((l) => { l.visible = false; }); break;
    case 'reorder': {
      const src = layerById(cmd.id), tgt = layerById(cmd.target);
      if (!src || !tgt) return;
      pushUndo();
      L.splice(L.indexOf(src), 1);
      const ti = L.indexOf(tgt);
      L.splice(cmd.position === 'above' ? ti + 1 : ti, 0, src);
      break;
    }
    case 'save-version': saveVersion(); return;
    case 'restore-version': {
      const v = S.versions.find((x) => x.id === cmd.id);
      if (v) restoreVersion(v);
      return;
    }
    case 'prev-page': showPage(S.page - 1); return;
    case 'next-page': showPage(S.page + 1); return;
    case 'key': return handleKey(cmd.event);
    default: return;
  }
  changed();
}
function toastLayer(l) { toast(`Calque actif : ${l.name}`, 1200); }

bek.onLayerCommand(handleLayerCommand);
bek.onLayersWindowClosed(() => {
  S.detached = false;
  updateDock();
});

// Panneau ancré déplaçable
function updateDock() {
  const show = prefs.dock.visible && !S.detached;
  el.dock.classList.toggle('hidden-panel', !show);
  $('#btnLayers').classList.toggle('on', show || S.detached);
  if (show) placeDock();
}
function placeDock() {
  const vr = el.viewport.getBoundingClientRect();
  const w = el.dock.offsetWidth || 270;
  let x = prefs.dock.x ?? (vr.right - w - 16);
  let y = prefs.dock.y ?? (vr.top + 16);
  x = Math.max(0, Math.min(window.innerWidth - w, x));
  y = Math.max(vr.top, Math.min(window.innerHeight - 60, y));
  el.dock.style.left = x + 'px';
  el.dock.style.top = y + 'px';
}
(function dockDrag() {
  const head = $('#layersDockHead');
  let st = null;
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    st = { x: e.clientX, y: e.clientY, l: el.dock.offsetLeft, t: el.dock.offsetTop };
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener('pointermove', (e) => {
    if (!st) return;
    prefs.dock.x = st.l + e.clientX - st.x;
    prefs.dock.y = st.t + e.clientY - st.y;
    placeDock();
  });
  head.addEventListener('pointerup', () => { if (st) { st = null; savePrefs(); } });
  window.addEventListener('resize', () => { if (!el.dock.classList.contains('hidden-panel')) placeDock(); });
})();
$('#btnDetach').addEventListener('click', () => {
  S.detached = true;
  updateDock();
  bek.openLayersWindow();
});
$('#btnDockClose').addEventListener('click', () => { prefs.dock.visible = false; savePrefs(); updateDock(); });
$('#btnLayers').addEventListener('click', toggleLayersPanel);
function toggleLayersPanel() {
  if (S.detached) { bek.openLayersWindow(); return; } // ramène la fenêtre détachée au premier plan
  prefs.dock.visible = !prefs.dock.visible; savePrefs(); updateDock();
}

// ---------------------------------------------------------------------------
// Versions (F5 / F9)
// ---------------------------------------------------------------------------
// Une version garde un numéro fixe (« Version 3 ») et peut recevoir un titre
// facultatif (« Version 3 - Chambre bien faite »).
function normalizeVersions(list) {
  let max = 0;
  for (const v of list) if (Number.isInteger(v.number)) max = Math.max(max, v.number);
  list.forEach((v, i) => {
    if (!Number.isInteger(v.number)) {
      // anciens fichiers : on récupère le numéro et le titre depuis l'ancien libellé
      const m = /^Version (\d+)(?:\s*-\s*(.*))?$/.exec(v.label || '');
      v.number = m ? +m[1] : ++max;
      if (m) v.title = m[2] || v.title || '';
      else if (v.label && v.title === undefined) v.title = v.label;
      max = Math.max(max, v.number);
    }
    v.title = v.title || '';
    v.label = versionLabel(v);
  });
  return list;
}
function versionLabel(v) { return `Version ${v.number}` + (v.title ? ` - ${v.title}` : ''); }
const nextVersionNumber = () => S.versions.reduce((m, v) => Math.max(m, v.number || 0), 0) + 1;

function saveVersion(title = '') {
  if (!S.pdf) return;
  if (textEdit) commitText();
  const date = new Date().toISOString();
  const v = { id: uid(), date, number: nextVersionNumber(), title, model: clone(S.model), activeLayerId: S.activeLayerId };
  v.label = versionLabel(v);
  S.versions.push(v);
  saveNow();
  broadcastLayers();
  if (S.versionsOpen) renderVersionsList();
  toast(`✓ ${v.label} enregistrée (${formatDate(date)})`);
}

function restoreVersion(v) {
  pushUndo();
  S.model = clone(v.model);
  if (v.activeLayerId && layerById(v.activeLayerId)) S.activeLayerId = v.activeLayerId;
  else S.activeLayerId = activeLayer().id;
  S.preview = null;
  S.selection.clear();
  changed();
  toast(`« ${v.label} » restaurée - Ctrl+Z pour revenir`);
}

function openVersions() {
  if (!S.pdf) return;
  if (textEdit) commitText();
  S.versionsOpen = true;
  S.versionIndex = 0; // 0 = état actuel
  $('#versionsPanel').classList.remove('hidden');
  renderVersionsList();
}
function closeVersions(restore) {
  if (restore && S.versionIndex > 0) {
    const v = S.versions[S.versions.length - S.versionIndex];
    S.preview = null;
    restoreVersion(v);
  } else {
    S.preview = null;
    renderAnnotations();
  }
  S.versionsOpen = false;
  $('#versionsPanel').classList.add('hidden');
  broadcastLayers();
  el.viewport.focus();
}
function previewVersion(i) {
  S.versionIndex = Math.max(0, Math.min(S.versions.length, i));
  S.preview = S.versionIndex === 0 ? null : S.versions[S.versions.length - S.versionIndex].model;
  renderAnnotations();
  renderVersionsList();
}
function renderVersionsList() {
  const ul = $('#versionsList');
  const items = [{ current: true }, ...S.versions.slice().reverse()];
  ul.innerHTML = items.map((v, i) => v.current
    ? `<li data-i="0" class="${S.versionIndex === 0 ? 'selected' : ''}"><span class="v-label current">État actuel</span><span class="v-meta">${S.model.annotations.length} annotations</span></li>`
    : `<li data-i="${i}" class="${S.versionIndex === i ? 'selected' : ''}" title="Double-clic ou crayon : donner un titre à cette version"><span class="v-label"><span class="v-num">Version ${v.number}</span>${v.title ? `<span class="v-title">- ${esc(v.title)}</span>` : ''}<button class="mini v-edit" title="Ajouter ou modifier le titre">✎</button></span><span class="v-meta">${formatDate(v.date)} · ${v.model.annotations.length} annot.</span><button class="mini v-del" title="Supprimer cette version">✕</button></li>`).join('');
  ul.querySelectorAll('li').forEach((li) => {
    const i = +li.dataset.i;
    li.addEventListener('click', (e) => {
      if (e.target.closest('.v-del')) {
        const v = S.versions[S.versions.length - i];
        bek.confirm({ message: `Supprimer « ${v.label} » ?`, detail: 'Cette version sera définitivement supprimée.', buttons: ['Supprimer', 'Annuler'], type: 'warning' }).then((r) => {
          if (r !== 0) return;
          S.versions.splice(S.versions.length - i, 1);
          previewVersion(0); saveNow(); broadcastLayers();
        });
        return;
      }
      previewVersion(i);
    });
    const editTitle = () => {
      if (i === 0) return;
      const v = S.versions[S.versions.length - i];
      const span = li.querySelector('.v-label');
      span.innerHTML = `<span class="v-num">Version ${v.number} -</span><input type="text" placeholder="Titre ou note (facultatif)">`;
      const inp = span.querySelector('input');
      inp.value = v.title || ''; inp.focus(); inp.select();
      let done = false;
      const fin = (ok) => {
        if (done) return; done = true;
        if (ok) { v.title = inp.value.trim(); v.label = versionLabel(v); saveNow(); broadcastLayers(); }
        renderVersionsList();
      };
      inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') fin(true); if (ev.key === 'Escape') fin(false); });
      inp.addEventListener('click', (ev) => ev.stopPropagation());
      inp.addEventListener('blur', () => fin(true));
    };
    li.querySelector('.v-edit')?.addEventListener('click', (e) => { e.stopPropagation(); editTitle(); });
    li.addEventListener('dblclick', editTitle);
  });
  const sel = ul.querySelector('.selected');
  if (sel) sel.scrollIntoView({ block: 'nearest' });
  $('#btnVersionRestore').disabled = S.versionIndex === 0;
}
$('#btnVersions').addEventListener('click', () => (S.versionsOpen ? closeVersions(false) : openVersions()));
$('#btnVersionClose').addEventListener('click', () => closeVersions(false));
$('#btnVersionRestore').addEventListener('click', () => closeVersions(true));
$('#btnVersionNow').addEventListener('click', () => { previewVersion(0); saveVersion(); });

// ---------------------------------------------------------------------------
// Export PDF
// ---------------------------------------------------------------------------
async function doExport() {
  if (!S.pdf) return;
  if (textEdit) commitText();
  try {
    toast('Export en cours…', 10000);
    const bytes = await exportAnnotatedPdf(S.pdfBytes, S.pdf, S.model);
    const base = S.name.replace(/\.pdf$/i, '');
    const stamp = formatDate(new Date().toISOString()).replace(/[/:]/g, '-').replace(' ', '_');
    const out = await bek.exportPdf(`${base}_annoté_${stamp}.pdf`, bytes);
    toast(out ? `PDF exporté : ${out}` : 'Export annulé', 3500);
  } catch (e) {
    console.error(e);
    toast(`Erreur à l'export : ${e.message || e}`, 6000);
  }
}

// ---------------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------------
async function openSettings() {
  $('#settingsPanel').classList.remove('hidden');
  const s = await bek.getSettings();
  $('#optOnTop').checked = s.layersOnTop;
  $('#optHideCapture').checked = s.hideFromCapture;
  const info = await bek.appInfo();
  $('#appInfo').textContent = `Version ${info.version} · Données de l'application : ${info.userData}`;
  $('#optAutoUpdate').checked = prefs.autoUpdate !== false;
  if (lastUpdate) showUpdateResult(lastUpdate); else $('#updStatus').textContent = 'Pas encore vérifié.';
  refreshCtxStatus();
}
// ---------------------------------------------------------------------------
// Mises à jour : simple notification, jamais bloquante
// ---------------------------------------------------------------------------
let lastUpdate = null;
let appVersion = '';
// Version toujours visible : barre d'état et écran d'accueil
bek.appInfo().then((info) => {
  appVersion = info.version;
  const b = $('#updateBadge');
  if (!lastUpdate) { b.textContent = `v${appVersion}`; b.title = 'Version de BEK\'_ARCHITECT. Cliquez pour vérifier les mises à jour.'; b.classList.remove('hidden'); }
  $('#welcomeVersion').textContent = `Version ${appVersion}`;
});
function showUpdateResult(r, { manual = false } = {}) {
  lastUpdate = r;
  const badge = $('#updateBadge');
  const st = $('#updStatus');
  badge.classList.remove('available', 'hidden');
  const v = `v${appVersion}`;
  if (r.status === 'update') {
    badge.textContent = `${v} · ⬆ Mise à jour ${r.latest} disponible`;
    badge.title = 'Ouvrir la page de téléchargement de la nouvelle version';
    badge.classList.add('available');
    st.textContent = `Version ${r.latest} disponible (vous avez la ${r.current}).`;
    if (manual) toast(`Version ${r.latest} disponible : cliquez sur le badge en bas à droite`, 4000);
    else toast(`Nouvelle version ${r.latest} disponible : cliquez sur le badge orange en bas à droite`, 8000);
  } else if (r.status === 'uptodate') {
    badge.textContent = `${v} · ✓ à jour`;
    badge.title = 'Vous avez la dernière version. Cliquez pour les réglages des mises à jour.';
    st.textContent = `✓ À jour (version ${r.current}).`;
    if (manual) toast('BEK\'_ARCHITECT est à jour');
  } else {
    badge.textContent = `${v} · mises à jour : vérification impossible`;
    badge.title = `Le réseau ne permet pas de joindre GitHub (${r.error || 'inconnu'}). L'application fonctionne normalement.`;
    st.textContent = `Impossible de vérifier les mises à jour (réseau bloqué ou hors ligne : ${r.error || 'inconnu'}).`;
    if (manual) toast('Impossible de vérifier les mises à jour (réseau)', 3500);
  }
}
async function checkUpdate(manual = false) {
  $('#updStatus').textContent = 'Vérification…';
  $('#updateBadge').textContent = `v${appVersion} · vérification des mises à jour…`;
  let r;
  try { r = await bek.checkUpdate(); } catch (e) { r = { status: 'unreachable', error: String(e.message || e) }; }
  showUpdateResult(r, { manual });
}
$('#updateBadge').addEventListener('click', () => {
  if (lastUpdate && lastUpdate.status === 'update') bek.openUpdatePage(lastUpdate.url);
  else { openSettings(); checkUpdate(true); }
});
$('#btnCheckUpdate').addEventListener('click', () => checkUpdate(true));
$('#optAutoUpdate').addEventListener('change', (e) => { prefs.autoUpdate = e.target.checked; savePrefs(); });

async function refreshCtxStatus() {
  const st = await bek.contextMenuStatus();
  const btn = $('#btnCtxToggle');
  if (!st.supported) {
    $('#ctxStatus').textContent = 'Disponible uniquement sous Windows.';
    btn.style.display = 'none';
    return;
  }
  btn.style.display = '';
  if (st.registered) {
    $('#ctxStatus').textContent = st.pointsHere ? '✓ Installé' : '⚠ Installé, mais pointe vers un autre emplacement de l\'application';
    btn.textContent = st.pointsHere ? 'Retirer du menu' : 'Mettre à jour';
    btn.dataset.action = st.pointsHere ? 'remove' : 'add';
  } else {
    $('#ctxStatus').textContent = 'Non installé';
    btn.textContent = 'Ajouter au menu clic droit';
    btn.dataset.action = 'add';
  }
}
$('#btnCtxToggle').addEventListener('click', async () => {
  const r = $('#btnCtxToggle').dataset.action === 'add' ? await bek.contextMenuRegister() : await bek.contextMenuUnregister();
  if (!r.ok) toast(`Échec : ${r.error}`, 5000);
  else toast($('#btnCtxToggle').dataset.action === 'add'
    ? 'Ajouté ! Sous Windows 11 : clic droit > « Afficher plus d\'options »'
    : 'Retiré du menu clic droit', 4000);
  refreshCtxStatus();
});
$('#optOnTop').addEventListener('change', (e) => bek.setLayersWindowOption('layersOnTop', e.target.checked));
$('#optHideCapture').addEventListener('change', (e) => bek.setLayersWindowOption('hideFromCapture', e.target.checked));
$('#btnSettings').addEventListener('click', openSettings);
$('#btnSettingsClose').addEventListener('click', () => $('#settingsPanel').classList.add('hidden'));
$('#settingsPanel').addEventListener('click', (e) => { if (e.target.id === 'settingsPanel') $('#settingsPanel').classList.add('hidden'); });

// ---------------------------------------------------------------------------
// Mode projection
// ---------------------------------------------------------------------------
function togglePresent() {
  document.body.classList.toggle('present');
  const hint = $('#presentHint');
  if (document.body.classList.contains('present')) {
    hint.classList.add('show');
    setTimeout(() => hint.classList.remove('show'), 1800);
  }
  setTimeout(() => { if (S.pdf) scheduleDetail(); }, 50);
}

// ---------------------------------------------------------------------------
// Clavier
// ---------------------------------------------------------------------------
const TOOL_KEYS = { KeyV: 'select', KeyH: 'pan', KeyP: 'pen', KeyS: 'highlighter', KeyA: 'arrow', KeyT: 'text', KeyE: 'eraser' };

function handleKey(e) {
  const ctrl = e.ctrlKey || e.metaKey;
  if (S.versionsOpen) {
    if (e.key === 'ArrowDown') { previewVersion(S.versionIndex + 1); return true; }
    if (e.key === 'ArrowUp') { previewVersion(S.versionIndex - 1); return true; }
    if (e.key === 'Enter') { closeVersions(true); return true; }
    if (e.key === 'Escape' || e.key === 'F9') { closeVersions(false); return true; }
  }
  if (e.key === 'F5') { saveVersion(); return true; }
  if (e.key === 'F9') { openVersions(); return true; }
  if (e.key === 'F11') { bek.toggleFullscreen(); return true; }
  if (ctrl && e.code === 'KeyO') { openDialog(); return true; }
  if (ctrl && e.code === 'KeyE') { doExport(); return true; }
  if (ctrl && e.code === 'KeyS') { saveNow(); toast('Enregistré'); return true; }
  if (!S.pdf) return false;
  if (ctrl && e.code === 'KeyZ' && !e.shiftKey) { undo(); return true; }
  if (ctrl && (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey))) { redo(); return true; }
  if (ctrl && e.code === 'KeyA') { setTool('select'); el.anno.querySelectorAll('g.interactive[data-id]').forEach((g) => S.selection.add(g.dataset.id)); drawSelection(); updateStyleControls(); return true; }
  const lc = layerKeyCommand(e, layerState());
  if (lc) { handleLayerCommand(lc); return true; }
  if (ctrl || e.altKey) return false;
  if (TOOL_KEYS[e.code]) { setTool(TOOL_KEYS[e.code]); return true; }
  if (e.key === 'Delete' || e.key === 'Backspace') { deleteSelection(); return true; }
  if (e.key === 'Escape') {
    if (S.selection.size) { S.selection.clear(); drawSelection(); updateStyleControls(); }
    else if (document.body.classList.contains('present')) togglePresent();
    return true;
  }
  if (e.key === 'Tab') { togglePresent(); return true; }
  if (e.code === 'KeyF') { fitToWindow(); return true; }
  if (e.code === 'KeyL') { toggleLayersPanel(); return true; }
  if (e.key === '+' || e.code === 'NumpadAdd' || e.key === '=') { zoomCenter(1.25); return true; }
  if (e.key === '-' || e.code === 'NumpadSubtract') { zoomCenter(0.8); return true; }
  if (e.key === 'PageDown') { showPage(S.page + 1); return true; }
  if (e.key === 'PageUp') { showPage(S.page - 1); return true; }
  return false;
}

window.addEventListener('keydown', (e) => {
  const tag = e.target.tagName;
  if ((tag === 'INPUT' && e.target.type === 'text') || tag === 'TEXTAREA') return;
  if (e.code === 'Space' && !S.spaceDown) {
    S.spaceDown = true; el.viewport.classList.add('pan'); e.preventDefault(); return;
  }
  if (handleKey(e)) e.preventDefault();
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') { S.spaceDown = false; if (S.tool !== 'pan') el.viewport.classList.remove('pan'); }
});
window.addEventListener('blur', () => { S.spaceDown = false; if (S.tool !== 'pan') el.viewport.classList.remove('pan'); });

// ---------------------------------------------------------------------------
// Boutons, glisser-déposer, démarrage
// ---------------------------------------------------------------------------
async function openDialog() {
  const f = await bek.openDialog();
  if (f) openFile(f);
}
$('#btnOpen').addEventListener('click', openDialog);
$('#btnOpenWelcome').addEventListener('click', openDialog);
$('#btnSaveVersion').addEventListener('click', () => saveVersion());
$('#btnExport').addEventListener('click', doExport);
$('#btnUndo').addEventListener('click', undo);
$('#btnRedo').addEventListener('click', redo);
$('#btnZoomIn').addEventListener('click', () => zoomCenter(1.25));
$('#btnZoomOut').addEventListener('click', () => zoomCenter(0.8));
$('#btnFit').addEventListener('click', fitToWindow);
$('#btnPrevPage').addEventListener('click', () => showPage(S.page - 1));
$('#btnNextPage').addEventListener('click', () => showPage(S.page + 1));
$('#btnPresent').addEventListener('click', togglePresent);
$('#btnFullscreen').addEventListener('click', () => bek.toggleFullscreen());
$('#btnSelDelete').addEventListener('click', deleteSelection);
function scaleSelectedText(f) {
  applyToSelection((a) => { if (a.type === 'text') a.size = r2(Math.max(1, a.size * f)); });
  updateStyleControls();
}
$('#btnTextSmaller').addEventListener('click', () => scaleSelectedText(1 / 1.2));
$('#btnTextBigger').addEventListener('click', () => scaleSelectedText(1.2));
$('#selMoveLayer').addEventListener('change', (e) => {
  const id = e.target.value;
  if (!id) return;
  const n = S.selection.size;
  applyToSelection((a) => { a.layerId = id; });
  toast(`${n} élément${n > 1 ? 's' : ''} déplacé${n > 1 ? 's' : ''} vers « ${layerById(id).name} »`);
});
document.querySelectorAll('.tool').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));

el.viewport.addEventListener('dragover', (e) => { e.preventDefault(); el.viewport.classList.add('dragover'); });
el.viewport.addEventListener('dragleave', () => el.viewport.classList.remove('dragover'));
el.viewport.addEventListener('drop', (e) => {
  e.preventDefault();
  el.viewport.classList.remove('dragover');
  const f = [...e.dataTransfer.files].find((x) => /\.pdf$/i.test(x.name));
  if (f) openFile(bek.pathForFile(f)); else toast('Seuls les fichiers PDF sont pris en charge pour l\'instant');
});

function updateStatus() {
  const l = activeLayer();
  $('#statusLayer').innerHTML = S.pdf && l ? `Calque actif : <b></b>${l.locked ? ' 🔒' : ''}${l.visible ? '' : ' (masqué)'}` : '';
  if (S.pdf && l) $('#statusLayer b').textContent = l.name;
}

bek.onOpenFile((f) => openFile(f));
bek.onBeforeClose(async () => {
  if (textEdit) commitText();
  try { await saveNow(); } finally { bek.closeConfirmed(); }
});

async function showRecent() {
  const list = await bek.getRecent();
  const box = $('#recentList');
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = '<h4>Plans récents</h4>';
  for (const f of list.slice(0, 6)) {
    const b = document.createElement('button');
    const name = f.split(/[\\/]/).pop();
    b.innerHTML = `<span></span><small></small>`;
    b.querySelector('span').textContent = name;
    b.querySelector('small').textContent = f.slice(0, f.length - name.length);
    b.title = f;
    b.addEventListener('click', () => openFile(f));
    box.appendChild(b);
  }
}

buildPalette();
setTool(S.tool);
updateUndoButtons();
updateDock();
broadcastLayers();
showRecent();
if (prefs.autoUpdate !== false) setTimeout(() => checkUpdate(false), 4000);

// Accès pour les tests automatisés
window.__bek = { S, openFile, saveVersion, showPage, setTool, handleLayerCommand, renderAnnotations, fitToWindow, zoomAt, doExport, exportAnnotatedPdf, openVersions, closeVersions, previewVersion };
