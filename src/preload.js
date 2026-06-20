const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zayn', {
  // Settings
  getSetting: (key) => ipcRenderer.invoke('get-setting', key),
  setSetting: (key, val) => ipcRenderer.invoke('set-setting', key, val),

  // Sources
  getSources: () => ipcRenderer.invoke('get-sources'),
  addSource: (name, url, desc) => ipcRenderer.invoke('add-source', name, url, desc),
  deleteSource: (id) => ipcRenderer.invoke('delete-source', id),
  resetSchema: (id) => ipcRenderer.invoke('reset-schema', id),

  // Scraping
  scrapeSource: (id) => ipcRenderer.invoke('scrape-source', id),
  getSnapshots: (id, limit) => ipcRenderer.invoke('get-snapshots', id, limit),
  getLatestSnapshot: (id) => ipcRenderer.invoke('get-latest-snapshot', id),

  // Scheduling
  scheduleSource: (id, cron) => ipcRenderer.invoke('schedule-source', id, cron),
  unscheduleSource: (id) => ipcRenderer.invoke('unschedule-source', id),
  activeJobs: () => ipcRenderer.invoke('active-jobs'),

  // Analysis
  analyze: (topic, sourceIds) => ipcRenderer.invoke('analyze', topic, sourceIds),
  getAnalyses: () => ipcRenderer.invoke('get-analyses'),

  // Updates
  checkForUpdates: () => ipcRenderer.invoke('check-updates'),
  installUpdate: () => ipcRenderer.invoke('install-update'),
  onUpdateStatus: (cb) => ipcRenderer.on('update-status', (_, msg) => cb(msg)),

  // Status stream from main process
  onStatus: (cb) => ipcRenderer.on('status', (_, msg) => cb(msg)),
  onAnalysisChunk: (cb) => ipcRenderer.on('analysis-chunk', (_, text) => cb(text)),
});
