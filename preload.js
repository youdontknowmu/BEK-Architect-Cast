'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (cb) => {
  const fn = (_e, ...args) => cb(...args);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld('bek', {
  openDialog: () => ipcRenderer.invoke('open-dialog'),
  readPdf: (f) => ipcRenderer.invoke('read-pdf', f),
  loadAnnotations: (f) => ipcRenderer.invoke('load-annotations', f),
  saveAnnotations: (f, d) => ipcRenderer.invoke('save-annotations', f, d),
  exportPdf: (name, bytes) => ipcRenderer.invoke('export-pdf', name, bytes),
  showInFolder: (f) => ipcRenderer.invoke('show-in-folder', f),
  getRecent: () => ipcRenderer.invoke('get-recent'),
  confirm: (opts) => ipcRenderer.invoke('confirm', opts),
  closeConfirmed: () => ipcRenderer.send('close-confirmed'),
  setTitle: (t) => ipcRenderer.send('set-title', t),
  toggleFullscreen: () => ipcRenderer.send('toggle-fullscreen'),
  pathForFile: (file) => webUtils.getPathForFile(file),

  openLayersWindow: () => ipcRenderer.send('open-layers-window'),
  closeLayersWindow: () => ipcRenderer.send('close-layers-window'),
  sendLayerState: (s) => ipcRenderer.send('layer-state', s),
  getLayerState: () => ipcRenderer.invoke('get-layer-state'),
  sendLayerCommand: (c) => ipcRenderer.send('layer-command', c),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setPref: (k, v) => ipcRenderer.send('set-pref', k, v),
  setLayersWindowOption: (k, v) => ipcRenderer.send('set-layers-window-option', k, v),

  contextMenuStatus: () => ipcRenderer.invoke('context-menu-status'),
  contextMenuRegister: () => ipcRenderer.invoke('context-menu-register'),
  contextMenuUnregister: () => ipcRenderer.invoke('context-menu-unregister'),
  appInfo: () => ipcRenderer.invoke('app-info'),
  checkUpdate: () => ipcRenderer.invoke('check-update'),
  openUpdatePage: (url) => ipcRenderer.invoke('open-update-page', url),

  onOpenFile: on('open-file'),
  onBeforeClose: on('before-close'),
  onLayerState: on('layer-state'),
  onLayerCommand: on('layer-command'),
  onLayersWindowClosed: on('layers-window-closed'),
});
