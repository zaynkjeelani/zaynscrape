// ── State ─────────────────────────────────────────────────────────────────────
let sources = [];
let busy = false;

// ── Init ──────────────────────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', async () => {
  // Nav
  document.querySelectorAll('.nav-item').forEach(el => {
    el.addEventListener('click', () => switchPanel(el.dataset.panel));
  });

  // Status stream
  zayn.onStatus(msg => setStatus(msg));

  // Update events
  zayn.onUpdateStatus(info => handleUpdateStatus(info));

  // Load API key
  const key = await zayn.getSetting('anthropicKey');
  if (key) document.getElementById('api-key-input').value = key;

  await refreshSources();
  loadAnalysisHistory();
});

// ── Navigation ────────────────────────────────────────────────────────────────
function switchPanel(name) {
  document.querySelectorAll('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.panel === name));
  document.querySelectorAll('.panel').forEach(el => el.classList.toggle('active', el.id === `panel-${name}`));
  if (name === 'data') populateDataSelect();
  if (name === 'analysis') populateAnalysisCheckboxes();
}

// ── Status bar ────────────────────────────────────────────────────────────────
function setStatus(msg, isBusy) {
  document.getElementById('status-text').textContent = msg;
  document.getElementById('status-dot').classList.toggle('busy', !!isBusy);
}
function setBusy(msg) { busy = true; setStatus(msg, true); }
function setIdle(msg = 'Ready') { busy = false; setStatus(msg, false); }

// ── Sources ───────────────────────────────────────────────────────────────────
async function refreshSources() {
  sources = await zayn.getSources();
  renderSourcesList();
  populateDataSelect();
  populateAnalysisCheckboxes();
}

function renderSourcesList() {
  const el = document.getElementById('sources-list');
  if (sources.length === 0) {
    el.innerHTML = '<div class="empty">No sources yet. Add a URL above to get started.</div>';
    return;
  }
  el.innerHTML = sources.map(s => {
    const lastScraped = s.last_scraped ? new Date(s.last_scraped * 1000).toLocaleString() : 'never';
    const hasSchema = !!s.schema;
    const hasSched = !!s.schedule;
    return `
    <div class="source-card" id="sc-${s.id}">
      <div class="sc-info">
        <div class="sc-name">${esc(s.name)}</div>
        <div class="sc-url">${esc(s.url)}</div>
        <div class="sc-desc">${esc(s.description || '')}</div>
        <div class="sc-meta">
          <span>Last scraped: ${lastScraped}</span>
          ${hasSchema ? '<span class="schema-badge">✓ schema</span>' : '<span>no schema</span>'}
          ${hasSched ? `<span class="sched-badge">⏱ ${s.schedule}</span>` : ''}
        </div>
      </div>
      <div class="sc-actions">
        <button onclick="scrape(${s.id})" ${busy ? 'disabled' : ''}>▶ SCRAPE</button>
        <button class="ghost" onclick="showSchedule(${s.id}, '${esc(s.schedule || '')}')">⏱</button>
        <button class="ghost" onclick="resetSchema(${s.id})">↺</button>
        <button class="danger ghost" onclick="deleteSource(${s.id})">✕</button>
      </div>
    </div>`;
  }).join('');
}

function showAddSource() { document.getElementById('add-source-form').style.display = 'block'; }
function hideAddSource() { document.getElementById('add-source-form').style.display = 'none'; }

async function submitAddSource() {
  const name = document.getElementById('src-name').value.trim();
  const url = document.getElementById('src-url').value.trim();
  const desc = document.getElementById('src-desc').value.trim();
  if (!name || !url || !desc) return alert('Fill in all fields.');
  await zayn.addSource(name, url, desc);
  document.getElementById('src-name').value = '';
  document.getElementById('src-url').value = '';
  document.getElementById('src-desc').value = '';
  hideAddSource();
  await refreshSources();
  // Auto-scrape so schema gets generated immediately
  const updated = await zayn.getSources();
  const newest = updated[0];
  if (newest) scrape(newest.id);
}

async function deleteSource(id) {
  if (!confirm('Delete this source and all its data?')) return;
  await zayn.deleteSource(id);
  await refreshSources();
}

async function resetSchema(id) {
  await zayn.resetSchema(id);
  setStatus('Schema cleared — will regenerate on next scrape.');
  await refreshSources();
}

async function scrape(id) {
  if (busy) return;
  setBusy('Scraping...');
  try {
    const results = await zayn.scrapeSource(id);
    setIdle(`Done — ${Array.isArray(results) ? results.length : 0} records`);
    await refreshSources();
    // If data panel is open for this source, refresh it
    const sel = document.getElementById('data-source-select');
    if (sel && parseInt(sel.value) === id) loadDataView();
  } catch (err) {
    setIdle(`Error: ${err.message}`);
    alert(`Scrape failed: ${err.message}`);
  }
}

// ── Schedule ──────────────────────────────────────────────────────────────────
function showSchedule(id, current) {
  const expr = prompt(`Enter cron expression for this source (e.g. "0 */6 * * *" for every 6h)\nCurrent: ${current || 'none'}`, current || '0 */6 * * *');
  if (expr === null) return;
  if (expr === '') {
    zayn.unscheduleSource(id).then(() => { setStatus('Schedule removed.'); refreshSources(); });
  } else {
    zayn.scheduleSource(id, expr).then(() => { setStatus(`Scheduled: ${expr}`); refreshSources(); }).catch(e => alert(e.message));
  }
}

// ── Data view ─────────────────────────────────────────────────────────────────
function populateDataSelect() {
  const sel = document.getElementById('data-source-select');
  if (!sel) return;
  const cur = sel.value;
  sel.innerHTML = '<option value="">— select —</option>' + sources.map(s => `<option value="${s.id}" ${String(s.id) === cur ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
}

async function loadDataView() {
  const id = parseInt(document.getElementById('data-source-select').value);
  const el = document.getElementById('data-view');
  if (!id) { el.innerHTML = ''; return; }

  const snap = await zayn.getLatestSnapshot(id);
  const history = await zayn.getSnapshots(id, 20);

  if (!snap) {
    el.innerHTML = '<div class="empty">No data yet — scrape this source first.</div>';
    return;
  }

  let records;
  try { records = JSON.parse(snap.raw_json); } catch { records = []; }

  const cols = records.length > 0 ? Object.keys(records[0]) : [];

  el.innerHTML = `
    <div style="margin-bottom:12px; display:flex; align-items:center; gap:10px;">
      <span style="font-size:11px; color:var(--muted)">Latest snapshot: ${new Date(snap.scraped_at * 1000).toLocaleString()} — ${records.length} records</span>
      <button class="ghost" onclick="exportCSV(${id})" style="font-size:11px; padding:3px 8px;">↓ CSV</button>
    </div>
    <div class="data-table-wrap">
      <table>
        <thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead>
        <tbody>${records.slice(0, 200).map(r => `<tr>${cols.map(c => `<td title="${esc(String(r[c] ?? ''))}">${esc(String(r[c] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </div>
    <div class="mt16">
      <label>SNAPSHOT HISTORY</label>
      ${history.map(h => `
        <div class="snap-row">
          <span class="snap-time">${new Date(h.scraped_at * 1000).toLocaleString()}</span>
          ${h.error ? `<span class="snap-err">✕ ${esc(h.error)}</span>` : `<span class="snap-count">✓ ${JSON.parse(h.raw_json || '[]').length} records</span>`}
        </div>`).join('')}
    </div>`;
}

async function exportCSV(id) {
  const snap = await zayn.getLatestSnapshot(id);
  if (!snap) return;
  let records;
  try { records = JSON.parse(snap.raw_json); } catch { return; }
  if (!records.length) return;
  const cols = Object.keys(records[0]);
  const csv = [cols.join(','), ...records.map(r => cols.map(c => JSON.stringify(r[c] ?? '')).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `zaynscrape-${id}-${Date.now()}.csv`;
  a.click();
}

// ── Analysis ──────────────────────────────────────────────────────────────────
function populateAnalysisCheckboxes() {
  const el = document.getElementById('analysis-source-checkboxes');
  if (!el) return;
  if (sources.length === 0) { el.innerHTML = '<div style="color:var(--muted); font-size:12px">No sources yet.</div>'; return; }
  el.innerHTML = sources.map(s => `
    <label class="source-checkbox">
      <input type="checkbox" value="${s.id}" checked>
      <span>${esc(s.name)}</span>
      <span class="tag">${s.last_scraped ? new Date(s.last_scraped * 1000).toLocaleDateString() : 'no data'}</span>
    </label>`).join('');
}

async function runAnalysis() {
  const topic = document.getElementById('analysis-topic').value.trim();
  if (!topic) return alert('Enter a research topic.');
  const checked = Array.from(document.querySelectorAll('#analysis-source-checkboxes input:checked')).map(el => parseInt(el.value));
  if (!checked.length) return alert('Select at least one source.');

  const btn = document.getElementById('analyze-btn');
  const out = document.getElementById('analysis-output');
  btn.disabled = true;
  out.style.display = 'block';
  out.textContent = '';
  setBusy('Analyzing...');

  // Stream chunks
  const removeListener = zayn.onAnalysisChunk(text => { out.textContent += text; out.scrollTop = out.scrollHeight; });

  try {
    await zayn.analyze(topic, checked);
    setIdle('Analysis complete.');
    loadAnalysisHistory();
  } catch (err) {
    out.textContent += `\n\n[Error: ${err.message}]`;
    setIdle('Analysis error.');
  }

  btn.disabled = false;
}

async function loadAnalysisHistory() {
  const analyses = await zayn.getAnalyses();
  const sec = document.getElementById('analysis-history-section');
  const el = document.getElementById('analysis-history');
  if (!analyses.length) { sec.style.display = 'none'; return; }
  sec.style.display = 'block';
  el.innerHTML = analyses.map(a => `
    <div style="border:1px solid var(--border); border-radius:4px; padding:10px; margin-top:8px; cursor:pointer;" onclick="this.querySelector('.ah-body').style.display = this.querySelector('.ah-body').style.display === 'none' ? 'block' : 'none'">
      <div style="display:flex; justify-content:space-between; align-items:center;">
        <span style="font-size:12px; font-weight:700">${esc(a.topic)}</span>
        <span style="font-size:11px; color:var(--muted)">${new Date(a.ran_at * 1000).toLocaleString()}</span>
      </div>
      <div class="ah-body" style="display:none; margin-top:10px; white-space:pre-wrap; font-size:12px; line-height:1.6; color:var(--text)">${esc(a.result)}</div>
    </div>`).join('');
}

// ── Settings ──────────────────────────────────────────────────────────────────
async function saveApiKey() {
  const key = document.getElementById('api-key-input').value.trim();
  if (!key) return;
  await zayn.setSetting('anthropicKey', key);
  const btn = document.querySelector('#panel-settings button');
  const orig = btn.textContent;
  btn.textContent = '✓ SAVED';
  btn.style.background = 'var(--green)';
  btn.style.color = '#000';
  setTimeout(() => { btn.textContent = orig; btn.style.background = ''; btn.style.color = ''; }, 2000);
}

// ── Updates ───────────────────────────────────────────────────────────────────
function handleUpdateStatus(info) {
  const badge = document.getElementById('updateBadge');
  if (info.state === 'ready') {
    badge.style.display = 'inline-block';
    badge.textContent = `↓ v${info.version} ready — click to restart`;
  } else if (info.state === 'downloading') {
    setStatus(`Downloading update ${info.percent}%...`);
  } else if (info.state === 'available') {
    setStatus(`Update v${info.version} available — downloading...`);
  }
}

function installUpdate() {
  if (confirm('Restart and install update now?')) zayn.installUpdate();
}

// ── Util ──────────────────────────────────────────────────────────────────────
function esc(str) {
  return String(str ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
