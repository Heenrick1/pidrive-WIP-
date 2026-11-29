// PiDrive desktop app (Windows). Shows your PiDrive website in its own window, keeps running in the
// system tray so reminder notifications still appear, and can back up all files to this PC.
const { app, BrowserWindow, Menu, Tray, Notification, dialog, ipcMain, session, shell, safeStorage, nativeImage } = require('electron');
const fs = require('fs'), path = require('path');
const { backup, testConnection } = require('./backup');

let win = null, tray = null, backupWin = null, settingsWin = null, quitting = false, abort = null, cfg = {}, notified = {};
const userFile = n => path.join(app.getPath('userData'), n);
const icon = () => nativeImage.createFromPath(path.join(__dirname, 'assets/icon.png'));

// ---- settings (password is encrypted with Windows when possible) ----
function loadCfg() {
  try {
    const c = JSON.parse(fs.readFileSync(userFile('config.json'), 'utf8'));
    if (c.pwEnc && safeStorage.isEncryptionAvailable()) c.password = safeStorage.decryptString(Buffer.from(c.pwEnc, 'base64'));
    cfg = c;
  } catch (e) { cfg = {}; }
  try { notified = JSON.parse(fs.readFileSync(userFile('notified.json'), 'utf8')); } catch (e) { notified = {}; }
}
function saveCfg(patch) {
  cfg = Object.assign({}, cfg, patch);
  const out = Object.assign({}, cfg);
  if (safeStorage.isEncryptionAvailable() && out.password !== undefined) { out.pwEnc = safeStorage.encryptString(out.password).toString('base64'); delete out.password; }
  fs.writeFileSync(userFile('config.json'), JSON.stringify(out));
}
const base = () => (cfg.url || '').replace(/\/+$/, '');
const authHeader = () => 'Basic ' + Buffer.from('u:' + (cfg.password || '')).toString('base64');

// ---- windows ----
function localWindow(file, w, h, title) {
  const x = new BrowserWindow({ width: w, height: h, title, icon: icon(), autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true } });
  x.setMenu(null); x.loadFile(path.join(__dirname, 'ui', file)); return x;
}
function openSettings() { if (settingsWin && !settingsWin.isDestroyed()) return settingsWin.focus(); settingsWin = localWindow('settings.html', 520, 380, 'PiDrive settings'); settingsWin.on('closed', () => { settingsWin = null; if (base()) showMain(true); }); }
function openBackup() { if (!base()) return openSettings(); if (backupWin && !backupWin.isDestroyed()) return backupWin.focus(); backupWin = localWindow('backup.html', 560, 480, 'Back up PiDrive'); backupWin.on('closed', () => { backupWin = null; }); }

function showMain(reload) {
  if (!base()) return openSettings();
  if (!win || win.isDestroyed()) {
    win = new BrowserWindow({ width: 520, height: 860, title: 'PiDrive', icon: icon(), autoHideMenuBar: false });
    win.on('close', e => { if (!quitting && tray) { e.preventDefault(); win.hide(); } });
    win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => { if (isMain) win.loadURL('data:text/html,' + encodeURIComponent('<body style="font:16px Segoe UI;padding:30px"><h2>Cannot reach your Pi</h2><p>Is it powered on and on the same Wi-Fi?<br>Address: ' + base() + '</p><p>Use File &rarr; Settings to change the address, or File &rarr; Reload to try again.</p>')); });
    reload = true;
  }
  if (reload) win.loadURL(base() + '/');
  win.show(); win.focus();
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [
      { label: 'Back up all files...', accelerator: 'Ctrl+B', click: openBackup },
      { label: 'Settings...', click: openSettings },
      { label: 'Reload', accelerator: 'F5', click: () => showMain(true) },
      { label: 'Start with Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: m => app.setLoginItemSettings({ openAtLogin: m.checked }) },
      { type: 'separator' }, { label: 'Quit', click: () => { quitting = true; app.quit(); } }] },
    { label: 'View', submenu: [{ role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }] },
  ]));
}
function buildTray() {
  tray = new Tray(icon().resize({ width: 32, height: 32 }));
  tray.setToolTip('PiDrive');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open PiDrive', click: () => showMain(false) },
    { label: 'Back up all files...', click: openBackup },
    { label: 'Settings...', click: openSettings },
    { type: 'separator' }, { label: 'Quit', click: () => { quitting = true; app.quit(); } }]));
  tray.on('click', () => showMain(false));
}

// ---- reminder notifications (work even when the window is closed to the tray) ----
async function pollReminders() {
  if (!base()) return;
  try {
    const r = await fetch(base() + '/api/reminders', { headers: { Authorization: authHeader() }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return;
    const now = Date.now(); let changed = false;
    (await r.json()).forEach(x => {
      const t = new Date(x.time).getTime();
      if (t <= now && !notified[x.id]) {
        notified[x.id] = 1; changed = true;
        if (now - t < 864e5) { const n = new Notification({ title: x.title, body: x.notes || new Date(x.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), icon: icon() }); n.on('click', () => showMain(false)); n.show(); }
      }
    });
    if (changed) fs.writeFileSync(userFile('notified.json'), JSON.stringify(notified));
  } catch (e) { /* Pi offline: try again next time */ }
}

// ---- messages from the Settings / Backup windows ----
ipcMain.handle('get-config', () => ({ url: cfg.url || '', password: cfg.password || '', backupDir: cfg.backupDir || '' }));
ipcMain.handle('save-config', (e, c) => { saveCfg({ url: c.url, password: c.password }); return true; });
ipcMain.handle('test-connection', async (e, c) => { try { return await testConnection(c.url, c.password); } catch (err) { return { error: err.cause ? 'cannot reach that address' : err.message }; } });
ipcMain.handle('choose-folder', async () => { const r = await dialog.showOpenDialog(backupWin, { title: 'Choose where to keep the backup', properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? '' : r.filePaths[0]; });
ipcMain.handle('open-folder', (e, p) => shell.openPath(p));
ipcMain.handle('cancel-backup', () => { if (abort) abort.abort(); });
ipcMain.handle('start-backup', async (e, dest) => {
  if (abort) return { error: 'A backup is already running.' };
  abort = new AbortController(); saveCfg({ backupDir: dest });
  try { return await backup({ url: cfg.url, password: cfg.password, dest, signal: abort.signal, onProgress: p => { if (backupWin && !backupWin.isDestroyed()) backupWin.webContents.send('backup-progress', p); } }); }
  catch (err) { return { error: err.message === 'Cancelled' ? 'Backup cancelled.' : 'Backup stopped: ' + (err.cause ? 'cannot reach the Pi' : err.message) }; }
  finally { abort = null; }
});

// ---- start ----
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => showMain(false));
  app.whenReady().then(() => {
    loadCfg(); buildMenu(); buildTray();
    // Log in to the Pi automatically (the website asks for a password otherwise).
    session.defaultSession.webRequest.onBeforeSendHeaders((d, cb) => {
      if (base() && d.url.startsWith(base() + '/')) d.requestHeaders['Authorization'] = authHeader();
      cb({ requestHeaders: d.requestHeaders });
    });
    base() ? showMain(true) : openSettings();
    pollReminders(); setInterval(pollReminders, 30000);
  });
  app.on('window-all-closed', () => { if (!tray) app.quit(); }); // otherwise keep running in the tray
  app.on('before-quit', () => { quitting = true; });
}
