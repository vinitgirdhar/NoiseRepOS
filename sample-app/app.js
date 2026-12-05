// Developer BLE Testing App: connects to Noise REP & Luna Band over Web Bluetooth,
// shows the live protocol connection pipeline, renders band data in Visual + Short Technical
// formats, and cross-checks Firmware v1.4.5 vs the verified v1.4.4 baseline.
import { createLink } from './link.js';
import { renderProgress } from './progress-view.js';
import { load, save, merge, clearHistory, daysOf, KEY } from './store.js';
import { esc, renderPipeline, renderDeviceStrip, renderVisualData, renderFirmwareAuditVisual } from './ui.js';
import { renderProtocolSummary, renderShortTech, renderFirmwareAuditTech } from './raw.js';
import { buildFirmwareAudit } from './audit.js';

const $ = (id) => document.getElementById(id);
const VIEW_IDX = { both: 0, visual: 1, tech: 2 };
const state = {
  view: 'both',
  day: null,
  live: null,
  worn: null,
  step: 'idle',
  busy: false,
  errors: 0,
  frames: [],
  history: load(),
};

function log(msg) {
  const el = $('log');
  el.textContent = `${new Date().toLocaleTimeString()} ${msg}\n${el.textContent}`.slice(0, 40000);
}
const status = (s) => { $('status').textContent = s; };

function currentDay() {
  const days = daysOf(state.history);
  if (!state.day || !days.includes(state.day)) state.day = days[0] ?? null;
  return { days, day: state.day };
}

function renderStatusHeader() {
  const badge = $('conn');
  const txt = state.busy
    ? 'Syncing…'
    : link.connected
      ? `Connected${link.deviceName ? ` · ${link.deviceName}` : ''}`
      : 'Not Connected';
  badge.querySelector('.conn-txt').textContent = txt;
  badge.className = `conn-badge ${state.busy ? 'busy' : link.connected ? 'on' : ''}`;
  $('pipeline').innerHTML = renderPipeline(state.step, link.connected, link.deviceName);
  $('deviceStrip').innerHTML = renderDeviceStrip(state.history, state.live, state.worn, link.connected);
}

function renderDays(days, day) {
  const tabsEl = $('dayTabs');
  if (days.length > 0) {
    tabsEl.hidden = false;
    tabsEl.innerHTML = days.map((d) => `<button class="day-tab ${d === day ? 'on' : ''}" data-day="${esc(d)}">${esc(d)}</button>`).join('');
    for (const b of tabsEl.querySelectorAll('[data-day]')) {
      b.onclick = () => { state.day = b.dataset.day; renderAll(); };
    }
  } else {
    tabsEl.hidden = true;
    tabsEl.innerHTML = '';
  }
}

function currentAudit(day) {
  return buildFirmwareAudit(state.history, {
    live: state.live,
    day,
    session: { frames: link.capture.length, errors: state.errors },
  });
}

function renderVisual(day) {
  if (state.view === 'tech') return;
  $('visual').innerHTML = renderVisualData(state.history, day, state.live);
  $('visualAudit').innerHTML = renderFirmwareAuditVisual(currentAudit(day));
}

function renderTech(day) {
  if (state.view === 'visual') return;
  $('techSpec').innerHTML = renderProtocolSummary({
    connected: link.connected,
    deviceName: link.deviceName,
    live: link.live,
    frameCount: link.capture.length,
  });
  $('techAudit').innerHTML = renderFirmwareAuditTech(currentAudit(day));
  $('techData').innerHTML = renderShortTech(state.history, day, state.frames, state.live);
}

function renderLayoutVisibility() {
  $('workspace').dataset.view = state.view;
  $('visualSection').hidden = state.view === 'tech';
  $('techSection').hidden = state.view === 'visual';
}

function renderAll() {
  const { days, day } = currentDay();
  renderStatusHeader();
  renderDays(days, day);
  renderLayoutVisibility();
  renderVisual(day);
  renderTech(day);
}

const link = createLink({
  log,
  onStep: (step) => { state.step = step; renderStatusHeader(); },
  onStatus: () => { buttons(); renderStatusHeader(); renderTech(currentDay().day); },
  onWear: (worn) => { state.worn = worn; renderStatusHeader(); },
  onLive: (v) => { state.live = v; renderStatusHeader(); renderVisual(currentDay().day); renderTech(currentDay().day); },
  onFrame: (entry) => {
    state.frames.unshift(entry);
    if (state.frames.length > 60) state.frames.length = 60;
    renderTech(currentDay().day);
  },
  onMessage: (msg) => {
    $('pushes').textContent = `${new Date(msg.t).toLocaleTimeString()} type ${msg.type}: ${JSON.stringify(msg.tree) ?? msg.hex}\n${$('pushes').textContent}`.slice(0, 20000);
  },
});

function buttons() {
  const on = link.connected;
  $('connect').disabled = on;
  for (const id of ['sync', 'auditBtn', 'probe', 'liveBtn', 'disconnect']) $(id).disabled = !on || state.busy;
  $('liveBtn').textContent = link.live ? 'Stop Live' : 'Start Live';
}

async function guard(label, fn) {
  if (!navigator.bluetooth) {
    status('Web Bluetooth unavailable here. Open on Chrome/Edge (Desktop or Android), Bluefy on iOS, or Safari with BEACIO enabled.');
    return;
  }
  try { await fn(); } catch (e) {
    state.errors += 1;
    status(`${label} failed: ${e.message}. Force-stop NoiseFit / Luna app so the band is free.`);
    log(String(e.stack || e));
  } finally { buttons(); renderAll(); }
}

async function runSync() {
  state.busy = true;
  state.step = 'syncing';
  buttons();
  renderStatusHeader();
  try {
    const res = await link.sync((s, info) => { status(`syncing: ${s}`); renderProgress($('progress'), info); });
    state.history = merge(state.history, res, $('log').textContent);
    save(state.history);
    const beats = res.files.reduce((n, f) => n + (f.rri?.beats.length ?? 0), 0);
    status(`synced: ${res.records.length} records, ${res.files.length} files, ${beats} RRI beats`);
    for (const u of res.unknown) log(`undecoded ${u.label}: ${u.error} ${u.hex}`);
    setTimeout(() => renderProgress($('progress'), null), 2500);
  } finally {
    state.busy = false;
    state.step = link.connected ? 'ready' : 'idle';
    buttons();
    renderAll();
  }
}

async function runProbe() {
  state.busy = true;
  buttons();
  try {
    const results = await link.probe((s) => status(s));
    state.history = { ...state.history, probes: { at: new Date().toISOString(), results } };
    save(state.history);
    status(`probe done: ${results.filter((r) => r.replies.length).length}/${results.length} commands answered`);
  } finally {
    state.busy = false;
    buttons();
    renderAll();
  }
}

async function runAudit() {
  await runSync();
  await runProbe();
  const audit = currentAudit(currentDay().day);
  status(`1.4.5 audit complete on fw ${audit.liveFw || 'unknown'} — ${audit.counts.verified + audit.counts.changed}/7 areas verified`);
}

async function connectAndPull() {
  status('choose your Noise REP or Luna Band…');
  await link.connect();
  status('connected — starting live telemetry, syncing band data & probing firmware registers…');
  await link.setLive(true);
  await runAudit();
}

async function tryAutoConnect() {
  if (!navigator.bluetooth?.getDevices) return;
  try {
    const ok = await link.connectSaved();
    if (!ok) return;
    status(`reconnected to ${link.deviceName || 'saved band'} — running live sync & 1.4.5 audit…`);
    await link.setLive(true);
    await runAudit();
  } catch (e) {
    log(`startup connect: ${e.message}`);
  }
}

const download = (name, text) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
};

const segWrap = document.querySelector('.seg');
for (const b of document.querySelectorAll('.seg-btn')) {
  b.onclick = () => {
    state.view = b.dataset.view;
    segWrap.style.setProperty('--seg-i', VIEW_IDX[state.view] ?? 0);
    for (const x of document.querySelectorAll('.seg-btn')) x.classList.toggle('on', x === b);
    renderAll();
  };
}

$('connect').onclick = () => guard('connect', connectAndPull);
$('disconnect').onclick = () => guard('disconnect', () => link.disconnect());
$('sync').onclick = () => guard('sync', runSync);
$('auditBtn').onclick = () => guard('audit', runAudit);
$('probe').onclick = () => guard('probe', runProbe);
$('liveBtn').onclick = () => guard('live', () => link.setLive(!link.live));
$('export').onclick = () => download(`noiserep-luna-${new Date().toISOString().slice(0, 10)}.json`, localStorage.getItem(KEY) || '{}');
$('capture').onclick = () => download(`noiserep-luna-capture-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  JSON.stringify({ exported: new Date().toISOString(), frames: link.capture }));
$('clear').onclick = () => {
  if (confirm('Clear locally cached band data? (Does not touch band memory.)')) {
    clearHistory();
    state.history = load();
    state.day = null;
    renderAll();
  }
};

window.addEventListener('scroll', () => document.querySelector('.topbar').classList.toggle('scrolled', window.scrollY > 6), { passive: true });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
buttons();
renderAll();
tryAutoConnect();
