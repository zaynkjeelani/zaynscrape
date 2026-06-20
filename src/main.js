const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const { autoUpdater } = require('electron-updater');

let mainWin;

function createWindow() {
  mainWin = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0a0a0f',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    }
  });

  mainWin.loadFile(path.join(__dirname, '../windows/index.html'));
}

app.whenReady().then(() => {
  createWindow();
  setupUpdater();
});

app.on('window-all-closed', () => {
  const { closeBrowser } = require('./scraper');
  const scheduler = require('./scheduler');
  scheduler.stopAll();
  closeBrowser().finally(() => app.quit());
});

// ── Auto-updater ─────────────────────────────────────────────────────────────
function setupUpdater() {
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => send('update-status', { state: 'checking' }));
  autoUpdater.on('update-available', (info) => send('update-status', { state: 'available', version: info.version }));
  autoUpdater.on('update-not-available', () => send('update-status', { state: 'up-to-date' }));
  autoUpdater.on('download-progress', (p) => send('update-status', { state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => send('update-status', { state: 'ready', version: info.version }));
  autoUpdater.on('error', (err) => send('update-status', { state: 'error', message: err.message }));

  // Check on startup (skip in dev)
  if (app.isPackaged) {
    autoUpdater.checkForUpdates();
    setInterval(() => autoUpdater.checkForUpdates(), 60 * 60 * 1000); // hourly
  }
}

function send(channel, data) {
  mainWin?.webContents?.send(channel, data);
}

// ── IPC handlers ─────────────────────────────────────────────────────────────
const db = require('./db');
const scraper = require('./scraper');
const scheduler = require('./scheduler');
const analyzer = require('./analyzer');

function apiKey() {
  return db.getSetting('anthropicKey') || '';
}

ipcMain.handle('get-setting', (_, key) => db.getSetting(key));
ipcMain.handle('set-setting', (_, key, val) => { db.setSetting(key, val); });

ipcMain.handle('get-sources', () => db.getSources());
ipcMain.handle('add-source', (_, name, url, desc) => db.addSource(name, url, desc));
ipcMain.handle('delete-source', (_, id) => db.deleteSource(id));
ipcMain.handle('reset-schema', (_, id) => db.updateSourceSchema(id, null));

ipcMain.handle('scrape-source', async (_, id) => {
  return scraper.scrapeSource(id, apiKey(), (msg) => send('status', msg));
});

ipcMain.handle('get-snapshots', (_, id, limit) => db.getSnapshots(id, limit));
ipcMain.handle('get-latest-snapshot', (_, id) => db.getLatestSnapshot(id));

ipcMain.handle('schedule-source', (_, id, cronExpr) => {
  scheduler.start(id, cronExpr, scraper.scrapeSource, apiKey(), (msg) => send('status', msg));
});
ipcMain.handle('unschedule-source', (_, id) => scheduler.stop(id));
ipcMain.handle('active-jobs', () => scheduler.activeJobs());

ipcMain.handle('analyze', async (_, topic, sourceIds) => {
  return analyzer.analyze(topic, sourceIds, apiKey(), (chunk) => send('analysis-chunk', chunk));
});
ipcMain.handle('get-analyses', () => db.getAnalyses());

ipcMain.handle('check-updates', () => {
  if (app.isPackaged) autoUpdater.checkForUpdates();
});
ipcMain.handle('install-update', () => autoUpdater.quitAndInstall());
