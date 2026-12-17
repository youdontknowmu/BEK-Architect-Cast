'use strict';
// BEK'_ARCHITECT - processus principal Electron
const { app, BrowserWindow, ipcMain, dialog, protocol, net, screen, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');

const APP_NAME = "BEK'_ARCHITECT";
const APP_ID = 'BEK_ARCHITECT';
const IS_WIN = process.platform === 'win32';

// ---------------------------------------------------------------------------
// Mode portable : toutes les données de l'app (préférences, annotations de
// secours) restent à côté de l'exécutable, dans le dossier "data".
// Si ce dossier n'est pas accessible en écriture, on retombe sur %APPDATA%.
// ---------------------------------------------------------------------------
function setupPortableData() {
  if (!app.isPackaged) return;
  const exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
  const dataDir = path.join(exeDir, 'data');
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.accessSync(dataDir, fs.constants.W_OK);
    app.setPath('userData', dataDir);
  } catch (_) { /* on garde le dossier par défaut */ }
}
setupPortableData();
app.setAppUserModelId(APP_ID);

protocol.registerSchemesAsPrivileged([
  { scheme: 'bek', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

// ---------------------------------------------------------------------------
// Préférences
// ---------------------------------------------------------------------------
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settings = {};
function loadSettings() {
  try { settings = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (_) { settings = {}; }
}
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (e) { console.error(e); }
}

// ---------------------------------------------------------------------------
// Fenêtres
// ---------------------------------------------------------------------------
let mainWin = null;
let layersWin = null;
let pendingFile = null;

function fileFromArgv(argv) {
  const args = argv.slice(app.isPackaged ? 1 : 2);
  for (const a of args) {
    if (!a || a.startsWith('-')) continue;
    if (/\.pdf$/i.test(a) && fs.existsSync(a)) return path.resolve(a);
  }
  return null;
}

function createMainWindow() {
  const b = settings.mainBounds || {};
  mainWin = new BrowserWindow({
    width: b.width || 1400,
    height: b.height || 900,
    x: b.x, y: b.y,
    minWidth: 800, minHeight: 500,
    title: APP_NAME,
    backgroundColor: '#1e1f22',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  if (b.maximized) mainWin.maximize();
  Menu.setApplicationMenu(null);
  mainWin.loadURL('bek://app/renderer/index.html');

  mainWin.webContents.on('did-finish-load', () => {
    if (pendingFile) { mainWin.webContents.send('open-file', pendingFile); pendingFile = null; }
    if (!app.isPackaged && process.env.BEK_TEST_SCRIPT) require(process.env.BEK_TEST_SCRIPT)(mainWin, { app, getLayersWin: () => layersWin });
  });

  const rememberBounds = () => {
    if (!mainWin || mainWin.isDestroyed()) return;
    settings.mainBounds = { ...mainWin.getNormalBounds(), maximized: mainWin.isMaximized() };
  };
  mainWin.on('resize', rememberBounds);
  mainWin.on('move', rememberBounds);

  mainWin.on('close', (e) => {
    rememberBounds();
    saveSettings();
    if (mainWin.__forceClose) return;
    e.preventDefault();
    mainWin.webContents.send('before-close');
  });
  mainWin.on('closed', () => {
    mainWin = null;
    if (layersWin && !layersWin.isDestroyed()) layersWin.destroy();
  });

  // Les liens externes s'ouvrent dans le navigateur
  mainWin.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

function createLayersWindow() {
  if (layersWin && !layersWin.isDestroyed()) { layersWin.show(); layersWin.focus(); return; }
  let b = settings.layersBounds;
  // Si l'écran mémorisé n'existe plus, on place la fenêtre près de la fenêtre principale
  if (b) {
    const visible = screen.getAllDisplays().some((d) => {
      const r = d.workArea;
      return b.x + 50 < r.x + r.width && b.x + b.width - 50 > r.x && b.y + 20 < r.y + r.height && b.y + 20 > r.y - 10;
    });
    if (!visible) b = null;
  }
  if (!b && mainWin) {
    const mb = mainWin.getBounds();
    b = { x: mb.x + mb.width - 340, y: mb.y + 80, width: 300, height: 560 };
  }
  layersWin = new BrowserWindow({
    ...(b || { width: 300, height: 560 }),
    minWidth: 220, minHeight: 240,
    title: 'Calques - ' + APP_NAME,
    backgroundColor: '#25262b',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    alwaysOnTop: settings.layersOnTop !== false,
    skipTaskbar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  // Exclut la fenêtre de la capture d'écran (Teams, Zoom, Meet...) sous Windows 10 2004+ / macOS
  layersWin.setContentProtection(settings.hideFromCapture !== false);
  layersWin.loadURL('bek://app/renderer/layers.html');
  const remember = () => { if (layersWin && !layersWin.isDestroyed()) settings.layersBounds = layersWin.getBounds(); };
  layersWin.on('resize', remember);
  layersWin.on('move', remember);
  layersWin.on('closed', () => {
    layersWin = null;
    saveSettings();
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('layers-window-closed');
  });
}

// ---------------------------------------------------------------------------
// Instance unique : un 2e lancement (clic droit sur un autre PDF) ouvre le
// fichier dans la fenêtre déjà ouverte.
// ---------------------------------------------------------------------------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const f = fileFromArgv(argv);
    if (mainWin) {
      if (mainWin.isMinimized()) mainWin.restore();
      mainWin.focus();
      if (f) mainWin.webContents.send('open-file', f);
    }
  });

  app.whenReady().then(() => {
    loadSettings();
    const appRoot = __dirname;
    protocol.handle('bek', (request) => {
      const u = new URL(request.url);
      let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
      const full = path.normalize(path.join(appRoot, rel));
      if (!full.startsWith(appRoot)) return new Response('Interdit', { status: 403 });
      return net.fetch(pathToFileURL(full).toString());
    });
    pendingFile = fileFromArgv(process.argv);
    createMainWindow();
    if (IS_WIN) refreshContextMenuIfMoved();
  });

  app.on('window-all-closed', () => app.quit());
}

// ---------------------------------------------------------------------------
// Fichiers : lecture PDF, annotations (fichier "compagnon" à côté du PDF)
// ---------------------------------------------------------------------------
function sidecarPaths(pdfPath) {
  const near = pdfPath + '.bek.json';
  const hash = crypto.createHash('sha1').update(pdfPath.toLowerCase()).digest('hex').slice(0, 16);
  const fallback = path.join(app.getPath('userData'), 'annotations', path.basename(pdfPath) + '.' + hash + '.bek.json');
  return { near, fallback };
}

function writeFileAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, file);
}

ipcMain.handle('open-dialog', async () => {
  const r = await dialog.showOpenDialog(mainWin, {
    title: 'Ouvrir un plan PDF',
    filters: [{ name: 'Plans PDF', extensions: ['pdf'] }],
    properties: ['openFile'],
    defaultPath: settings.lastDir || undefined,
  });
  if (r.canceled || !r.filePaths[0]) return null;
  settings.lastDir = path.dirname(r.filePaths[0]);
  return r.filePaths[0];
});

ipcMain.handle('read-pdf', async (_e, file) => {
  const buf = await fs.promises.readFile(file);
  settings.lastDir = path.dirname(file);
  settings.recent = [file, ...(settings.recent || []).filter((f) => f !== file)].slice(0, 10);
  saveSettings();
  return { name: path.basename(file), data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
});

ipcMain.handle('load-annotations', async (_e, pdfPath) => {
  const { near, fallback } = sidecarPaths(pdfPath);
  const candidates = [near, fallback]
    .filter((f) => fs.existsSync(f))
    .map((f) => ({ f, t: fs.statSync(f).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const c of candidates) {
    try { return { data: JSON.parse(fs.readFileSync(c.f, 'utf8')), file: c.f }; } catch (_) {}
  }
  return null;
});

ipcMain.handle('save-annotations', async (_e, pdfPath, data) => {
  const { near, fallback } = sidecarPaths(pdfPath);
  const json = JSON.stringify(data);
  try {
    writeFileAtomic(near, json);
    return { ok: true, file: near };
  } catch (_) {
    try { writeFileAtomic(fallback, json); return { ok: true, file: fallback, fallback: true }; }
    catch (e2) { return { ok: false, error: String(e2.message || e2) }; }
  }
});

ipcMain.handle('export-pdf', async (_e, suggestedName, bytes) => {
  const r = await dialog.showSaveDialog(mainWin, {
    title: 'Exporter le plan annoté',
    defaultPath: path.join(settings.lastDir || app.getPath('documents'), suggestedName),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return null;
  await fs.promises.writeFile(r.filePath, Buffer.from(bytes));
  return r.filePath;
});

ipcMain.handle('show-in-folder', (_e, f) => shell.showItemInFolder(f));
ipcMain.handle('get-recent', () => (settings.recent || []).filter((f) => fs.existsSync(f)));
ipcMain.handle('confirm', async (e, opts) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showMessageBox(win, {
    type: opts.type || 'question',
    buttons: opts.buttons || ['OK', 'Annuler'],
    defaultId: 0, cancelId: (opts.buttons || ['OK', 'Annuler']).length - 1,
    title: APP_NAME, message: opts.message, detail: opts.detail || '',
  });
  return r.response;
});

ipcMain.on('close-confirmed', () => {
  if (mainWin) { mainWin.__forceClose = true; mainWin.close(); }
});
ipcMain.on('set-title', (_e, t) => { if (mainWin) mainWin.setTitle(t); });
ipcMain.on('toggle-fullscreen', () => { if (mainWin) mainWin.setFullScreen(!mainWin.isFullScreen()); });

// ---------------------------------------------------------------------------
// Fenêtre de calques flottante : le processus principal relaie l'état
// (fenêtre principale -> fenêtre calques) et les commandes (calques -> principale)
// ---------------------------------------------------------------------------
let lastLayerState = null;
ipcMain.on('open-layers-window', () => createLayersWindow());
ipcMain.on('close-layers-window', () => { if (layersWin && !layersWin.isDestroyed()) layersWin.close(); });
ipcMain.on('layer-state', (_e, state) => {
  lastLayerState = state;
  if (layersWin && !layersWin.isDestroyed()) layersWin.webContents.send('layer-state', state);
});
ipcMain.handle('get-layer-state', () => lastLayerState);
ipcMain.on('layer-command', (_e, cmd) => {
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('layer-command', cmd);
});
ipcMain.handle('get-settings', () => ({
  layersOnTop: settings.layersOnTop !== false,
  hideFromCapture: settings.hideFromCapture !== false,
  prefs: settings.prefs || {},
}));
ipcMain.on('set-pref', (_e, key, value) => {
  settings.prefs = settings.prefs || {};
  settings.prefs[key] = value;
  saveSettings();
});
ipcMain.on('set-layers-window-option', (_e, key, value) => {
  settings[key] = value;
  saveSettings();
  if (!layersWin || layersWin.isDestroyed()) return;
  if (key === 'layersOnTop') layersWin.setAlwaysOnTop(!!value);
  if (key === 'hideFromCapture') layersWin.setContentProtection(!!value);
});

// ---------------------------------------------------------------------------
// Menu clic droit de l'Explorateur Windows (HKCU : aucun droit admin requis)
// HKCU\Software\Classes\SystemFileAssociations\.pdf\shell\BEK_ARCHITECT
// ---------------------------------------------------------------------------
const REG_KEY = 'HKCU\\Software\\Classes\\SystemFileAssociations\\.pdf\\shell\\BEK_ARCHITECT';

function runReg(args) {
  return new Promise((resolve) => {
    execFile('reg.exe', args, { windowsHide: true }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || err?.message || '') });
    });
  });
}

function regEscape(s) { return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"'); }

async function registerContextMenu() {
  if (!IS_WIN) return { ok: false, error: 'Disponible uniquement sous Windows.' };
  const exe = process.execPath;
  const command = `"${exe}" "%1"`;
  const keyPath = REG_KEY.replace(/^HKCU/, 'HKEY_CURRENT_USER');
  const content = [
    'Windows Registry Editor Version 5.00',
    '',
    `[${keyPath}]`,
    `@="${regEscape("Projeter dans BEK'_ARCHITECT")}"`,
    `"Icon"="${regEscape(exe + ',0')}"`,
    '',
    `[${keyPath}\\command]`,
    `@="${regEscape(command)}"`,
    '',
  ].join('\r\n');
  const tmp = path.join(os.tmpdir(), `bek-architect-${process.pid}.reg`);
  // reg import attend de l'UTF-16 LE avec BOM pour gérer les accents et l'apostrophe
  fs.writeFileSync(tmp, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(content, 'utf16le')]));
  const r = await runReg(['import', tmp]);
  try { fs.unlinkSync(tmp); } catch (_) {}
  if (r.ok) { settings.contextMenuExe = exe; saveSettings(); }
  return r.ok ? { ok: true } : { ok: false, error: r.stderr };
}

async function unregisterContextMenu() {
  if (!IS_WIN) return { ok: false, error: 'Disponible uniquement sous Windows.' };
  const r = await runReg(['delete', REG_KEY, '/f']);
  delete settings.contextMenuExe; saveSettings();
  return r.ok ? { ok: true } : { ok: false, error: r.stderr };
}

async function contextMenuStatus() {
  if (!IS_WIN) return { supported: false, registered: false };
  const r = await runReg(['query', REG_KEY + '\\command', '/ve']);
  if (!r.ok) return { supported: true, registered: false };
  const pointsHere = r.stdout.toLowerCase().includes(process.execPath.toLowerCase());
  return { supported: true, registered: true, pointsHere };
}

// App portable déplacée dans un autre dossier : on remet le menu à jour tout seul
async function refreshContextMenuIfMoved() {
  if (!app.isPackaged) return;
  const st = await contextMenuStatus();
  if (st.registered && !st.pointsHere) await registerContextMenu();
}

ipcMain.handle('context-menu-status', () => contextMenuStatus());
ipcMain.handle('context-menu-register', () => registerContextMenu());
ipcMain.handle('context-menu-unregister', () => unregisterContextMenu());
// ---------------------------------------------------------------------------
// Vérification des mises à jour (notification seulement, jamais bloquante).
// Le réseau de l'hôpital peut bloquer GitHub : dans ce cas on renvoie
// simplement « impossible de vérifier », sans erreur ni attente longue.
// net.fetch utilise les réglages proxy du système (comme Chrome / Edge).
// ---------------------------------------------------------------------------
const UPDATE_URL = (!app.isPackaged && process.env.BEK_UPDATE_URL) || 'https://api.github.com/repos/youdontknowmu/BEK-Architect-Cast/releases/latest';
const RELEASES_PAGE = 'https://github.com/youdontknowmu/BEK-Architect-Cast/releases/latest';

function compareVersions(a, b) {
  const pa = String(a).replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

async function checkForUpdate() {
  const current = app.getVersion();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await net.fetch(UPDATE_URL, {
      signal: ctrl.signal,
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'BEK_ARCHITECT-update-check' },
      cache: 'no-store',
    });
    if (res.status === 404) return { status: 'uptodate', current };
    if (!res.ok) return { status: 'unreachable', current, error: `HTTP ${res.status}` };
    const rel = await res.json();
    const latest = String(rel.tag_name || '').replace(/^v/i, '');
    if (!latest) return { status: 'unreachable', current, error: 'réponse inattendue' };
    if (compareVersions(latest, current) > 0) {
      return { status: 'update', current, latest, url: rel.html_url || RELEASES_PAGE, notes: String(rel.body || '').slice(0, 2000) };
    }
    return { status: 'uptodate', current, latest };
  } catch (e) {
    return { status: 'unreachable', current, error: e.name === 'AbortError' ? 'délai dépassé' : String(e.message || e) };
  } finally {
    clearTimeout(timer);
  }
}
ipcMain.handle('check-update', () => checkForUpdate());
ipcMain.handle('open-update-page', (_e, url) => {
  const u = String(url || RELEASES_PAGE);
  if (u.startsWith('https://github.com/youdontknowmu/BEK-Architect-Cast/')) shell.openExternal(u);
});

ipcMain.handle('app-info', () => ({ version: app.getVersion(), platform: process.platform, userData: app.getPath('userData') }));
