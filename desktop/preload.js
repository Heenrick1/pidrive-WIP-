// Safe bridge between the little local windows (Settings / Backup) and the app.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('pd', {
  getConfig: () => ipcRenderer.invoke('get-config'),
  saveConfig: c => ipcRenderer.invoke('save-config', c),
  testConnection: c => ipcRenderer.invoke('test-connection', c),
  chooseFolder: () => ipcRenderer.invoke('choose-folder'),
  startBackup: dest => ipcRenderer.invoke('start-backup', dest),
  cancelBackup: () => ipcRenderer.invoke('cancel-backup'),
  openFolder: p => ipcRenderer.invoke('open-folder', p),
  onProgress: cb => ipcRenderer.on('backup-progress', (e, p) => cb(p)),
});
