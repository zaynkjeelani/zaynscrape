const path = require('path');
const fs = require('fs');
const { app } = require('electron');

let _data = null;
let _dbPath = null;

function dbPath() {
  if (!_dbPath) _dbPath = path.join(app.getPath('userData'), 'zaynscrape-data.json');
  return _dbPath;
}

function load() {
  if (_data) return _data;
  try {
    _data = JSON.parse(fs.readFileSync(dbPath(), 'utf8'));
  } catch {
    _data = { sources: [], snapshots: [], analyses: [], settings: {}, _nextId: 1 };
  }
  return _data;
}

function save() {
  fs.writeFileSync(dbPath(), JSON.stringify(_data, null, 2), { encoding: 'utf8' });
}

function nextId() {
  const id = _data._nextId++;
  save();
  return id;
}

function now() { return Math.floor(Date.now() / 1000); }

// Sources
function getSources() { return load().sources.slice().reverse(); }
function getSource(id) { return load().sources.find(s => s.id === id) || null; }

function addSource(name, url, description) {
  load();
  const id = nextId();
  _data.sources.push({ id, name, url, description, schema: null, schedule: null, last_scraped: null, created: now() });
  save();
  return id;
}

function updateSourceSchema(id, schema) {
  load();
  const s = _data.sources.find(s => s.id === id);
  if (s) { s.schema = schema ? JSON.stringify(schema) : null; save(); }
}

function updateSourceSchedule(id, schedule) {
  load();
  const s = _data.sources.find(s => s.id === id);
  if (s) { s.schedule = schedule; save(); }
}

function updateLastScraped(id) {
  load();
  const s = _data.sources.find(s => s.id === id);
  if (s) { s.last_scraped = now(); save(); }
}

function deleteSource(id) {
  load();
  _data.sources = _data.sources.filter(s => s.id !== id);
  _data.snapshots = _data.snapshots.filter(s => s.source_id !== id);
  save();
}

// Snapshots
function saveSnapshot(sourceId, data, error = null) {
  load();
  _data.snapshots.push({ id: nextId(), source_id: sourceId, scraped_at: now(), raw_json: data ? JSON.stringify(data) : null, error });
  // Keep at most 100 snapshots per source to avoid unbounded growth
  const keep = _data.snapshots.filter(s => s.source_id === sourceId).slice(-100);
  _data.snapshots = _data.snapshots.filter(s => s.source_id !== sourceId).concat(keep);
  save();
}

function getSnapshots(sourceId, limit = 50) {
  load();
  return _data.snapshots.filter(s => s.source_id === sourceId).slice(-limit).reverse();
}

function getLatestSnapshot(sourceId) {
  load();
  const all = _data.snapshots.filter(s => s.source_id === sourceId && !s.error);
  return all.length ? all[all.length - 1] : null;
}

// Analysis
function saveAnalysis(topic, sourceIds, result) {
  load();
  const id = nextId();
  _data.analyses.push({ id, topic, source_ids: JSON.stringify(sourceIds), result, ran_at: now() });
  save();
  return id;
}

function getAnalyses(limit = 20) {
  load();
  return _data.analyses.slice(-limit).reverse();
}

// Settings
function getSetting(key) { return load().settings[key] ?? null; }
function setSetting(key, value) { load(); _data.settings[key] = String(value); save(); }

module.exports = {
  getSources, getSource, addSource, updateSourceSchema, updateSourceSchedule,
  updateLastScraped, deleteSource,
  saveSnapshot, getSnapshots, getLatestSnapshot,
  saveAnalysis, getAnalyses,
  getSetting, setSetting
};
