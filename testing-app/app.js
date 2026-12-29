// Developer BLE Testing App: connects to Noise REP & Luna Band over Web Bluetooth,
// shows the live protocol connection pipeline, renders band data in Visual + Short Technical
// formats, and cross-checks Firmware v1.4.5 vs the verified v1.4.4 baseline.
import { createLink } from './link.js';
import { renderProgress } from './progress-view.js';
import { load, save, merge, clearHistory, daysOf, EMPTY } from './store.js';
import { esc, renderPipeline, renderDeviceStrip, renderVisualData, renderFirmwareAuditVisual } from './ui.js';
import { renderProtocolSummary, renderShortTech, renderFirmwareAuditTech } from './raw.js';
import { buildFirmwareAudit } from './audit.js';

const $ = (id) => document.getElementById(id);
const VIEW_IDX = { visual: 0, both: 1, tech: 2 };
const state = {
  view: 'both',
  day: null,
  live: null,
  worn: null,
  step: 'idle',
  busy: false,
  errors: 0,
  frames: [],
  history: await load().catch(() => EMPTY), // unreadable store: persist() then refuses to overwrite it
};

function log(msg) {
  const el = $('log');
  el.textContent = `${new Date().toLocaleTimeString()} ${msg}\n${el.textContent}`.slice(0, 40000);
}
// Status banner: tone drives colour + icon so non-technical users can read state at a glance.
const TONE_ICON = { info: 'i-info', busy: 'i-sync', ok: 'i-check', error: 'i-alert' };
function status(text, tone = 'busy') {
  const el = $('status');
  el.querySelector('.status-txt').textContent = text;
  el.querySelector('use').setAttribute('href', `#${TONE_ICON[tone] || 'i-info'}`);
  if (el.dataset.tone !== tone) {
    el.dataset.tone = tone;
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }
}

// Only touch the DOM when markup really changed, and play entry animations once per section.
// ponytail: string compare of rendered HTML; fine for a few KB per section.
function patch(el, html) {
  if (el._html === html) return;
  // Coming from the empty placeholder = real data arriving: let it animate in.
  if (el._html !== undefined && !el._html.includes('class="empty')) el.dataset.settled = '';
  el._html = html;
  el.innerHTML = html;
}
function unsettle() {
  for (const id of ['visual', 'visualAudit', 'techSpec', 'techAudit', 'techData']) {
    const el = $(id);
    delete el.dataset.settled;
    el._html = undefined;
  }
}

function toast(text) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = '<svg class="ic"><use href="#i-check"/></svg>';
  t.append(text);
  $('toasts').append(t);
  setTimeout(() => { t.classList.add('out'); t.addEventListener('animationend', () => t.remove(), { once: true }); }, 2400);
}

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
  patch($('pipeline'), renderPipeline(state.step, link.connected, link.deviceName));
  patch($('deviceStrip'), renderDeviceStrip(state.history, state.live, state.worn, link.connected));
}

function renderDays(days, day) {
  const tabsEl = $('dayTabs');
  if (days.length > 0) {
    tabsEl.hidden = false;
    patch(tabsEl, days.map((d) => `<button class="day-tab ${d === day ? 'on' : ''}" role="tab" aria-selected="${d === day}" data-day="${esc(d)}">${esc(d)}</button>`).join(''));
    for (const b of tabsEl.querySelectorAll('[data-day]')) {
      b.onclick = () => { if (state.day !== b.dataset.day) { state.day = b.dataset.day; unsettle(); renderAll(); } };
    }
  } else {
    tabsEl.hidden = true;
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
  patch($('visual'), renderVisualData(state.history, day, state.live));
  patch($('visualAudit'), renderFirmwareAuditVisual(currentAudit(day)));
}

function renderTech(day) {
  if (state.view === 'visual') return;
  patch($('techSpec'), renderProtocolSummary({
    connected: link.connected,
    deviceName: link.deviceName,
    live: link.live,
    frameCount: link.capture.length,
  }));
  patch($('techAudit'), renderFirmwareAuditTech(currentAudit(day)));
  patch($('techData'), renderShortTech(state.history, day, state.frames, state.live));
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
  const connect = $('connect');
  connect.disabled = on || state.busy;
  connect.classList.toggle('connected', on);
  connect.querySelector('.lbl').textContent = on ? `Connected${link.deviceName ? ` · ${link.deviceName}` : ''}` : 'Connect Band';
  connect.querySelector('use').setAttribute('href', on ? '#i-check' : '#i-bt');
  for (const id of ['sync', 'auditBtn', 'probe', 'liveBtn', 'disconnect']) $(id).disabled = !on || state.busy;
  const live = $('liveBtn');
  live.classList.toggle('on', !!link.live);
  live.querySelector('.lbl').textContent = link.live ? 'Stop Live' : 'Start Live';
  live.querySelector('small').textContent = link.live ? 'Streaming now' : 'Real-time stream';
}

async function guard(label, fn, btn) {
  if (!navigator.bluetooth) {
    status('Bluetooth is not available in this browser. Use Chrome or Edge on desktop/Android, Bluefy on iPhone, or Safari with BEACIO.', 'error');
    return;
  }
  btn?.classList.add('is-loading');
  try { await fn(); } catch (e) {
    state.errors += 1;
    status(`${label} failed: ${e.message}. Close NoiseFit / Luna app so the band is free, then retry.`, 'error');
    log(String(e.stack || e));
  } finally {
    btn?.classList.remove('is-loading');
    buttons();
    renderAll();
  }
}

let pending = []; // changes not on disk yet; replayed on the next save so a failed one is not lost
/** Stored history plus unsaved changes. Re-reads because another open tab may have saved newer days. */
const latest = async () => { const stored = await load(); return pending.reduce((h, apply) => apply(h), stored); };

/** Apply `change` and save. A store we cannot read is never overwritten, and a failure is shown. */
async function persist(change) {
  pending = [...pending, change];
  try {
    const next = await latest();
    await save(next);
    state.history = next;
    pending = [];
    return true;
  } catch (e) {
    state.history = change(state.history);
    log(`save: ${e}`);
    status(`This browser could not save the data (${e.message}). Use menu > Export JSON now, before closing this page.`, 'error');
    return false;
  }
}

/** Resolves true only when data is saved and the band clock looks right. */
async function runSync() {
  state.busy = true;
  state.step = 'syncing';
  buttons();
  renderStatusHeader();
  try {
    const res = await link.sync((s, info) => { status(`Syncing: ${s}`); renderProgress($('progress'), info); });
    const beats = res.files.reduce((n, f) => n + (f.rri?.beats.length ?? 0), 0);
    const logText = $('log').textContent;
    const clean = (await persist((h) => merge(h, res, logText))) && res.clock?.ok !== false;
    if (!pending.length) {
      if (res.clock && !res.clock.ok) status(`Band clock looks wrong: its newest day is ${res.clock.day}, so the band was probably reset. This app never sets the clock. Press Disconnect, open NoiseFit once to set the time, then sync again. Days already saved here are kept.`, 'error');
      else status(`Synced ${res.records.length} records, ${res.files.length} files, ${beats} heartbeat intervals.`, 'ok');
    }
    for (const u of res.unknown) log(`undecoded ${u.label}: ${u.error} ${u.hex}`);
    setTimeout(() => renderProgress($('progress'), null), 2500);
    unsettle();
    return clean;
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
    const results = await link.probe((s) => status(`Reading settings: ${s}`));
    const probes = { at: new Date().toISOString(), results };
    const saved = await persist((h) => ({ ...h, probes }));
    if (saved) status(`Settings read: ${results.filter((r) => r.replies.length).length}/${results.length} commands answered.`, 'ok');
    return saved;
  } finally {
    state.busy = false;
    buttons();
    renderAll();
  }
}

async function runAudit() {
  if (!(await runSync())) return; // keep the warning on screen
  if (!(await runProbe())) return;
  const audit = currentAudit(currentDay().day);
  status(`Audit complete on firmware ${audit.liveFw || 'unknown'} — ${audit.counts.verified + audit.counts.changed}/7 areas verified.`, 'ok');
}

async function connectAndPull() {
  status('Pick your Noise REP or Luna band in the Bluetooth window…');
  await link.connect();
  status('Connected — starting live stream and syncing data…');
  await link.setLive(true);
  await runSync();
}

async function tryAutoConnect() {
  if (!navigator.bluetooth?.getDevices) return;
  try {
    const ok = await link.connectSaved();
    if (!ok) return;
    status(`Reconnected to ${link.deviceName || 'saved band'} — syncing…`);
    await link.setLive(true);
    await runSync();
  } catch (e) {
    log(`startup connect: ${e.message}`);
  }
}

const download = (name, text) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast(`Saved ${name}`);
};

const segWrap = document.querySelector('.seg');
for (const b of document.querySelectorAll('.seg-btn')) {
  b.onclick = () => {
    if (state.view === b.dataset.view) return;
    state.view = b.dataset.view;
    segWrap.style.setProperty('--seg-i', VIEW_IDX[state.view] ?? 0);
    for (const x of document.querySelectorAll('.seg-btn')) {
      x.classList.toggle('on', x === b);
      x.setAttribute('aria-selected', String(x === b));
    }
    unsettle();
    const go = () => renderAll();
    if (!document.startViewTransition || document.hidden) { go(); return; }
    const vt = document.startViewTransition(go);
    vt.ready.catch(() => {}); // aborted transition (tab hidden / rapid clicks) still applies the DOM update
    vt.finished.catch(() => {});
  };
}

const bind = (id, label, fn) => { $(id).onclick = () => guard(label, fn, $(id)); };
bind('connect', 'Connect', connectAndPull);
bind('disconnect', 'Disconnect', async () => { await link.disconnect(); status('Disconnected. Band is free for other apps.', 'info'); });
bind('sync', 'Sync', runSync);
bind('auditBtn', 'Audit', runAudit);
bind('probe', 'Probe', runProbe);
bind('liveBtn', 'Live stream', () => link.setLive(!link.live));

// Hamburger menu (developer actions) with animated open/close, outside-click and Esc to dismiss.
const menu = $('menu');
const menuBtn = $('menuBtn');
function closeAnimated(el, after) {
  if (el.hidden) return;
  el.classList.add('closing');
  el.addEventListener('animationend', () => { el.hidden = true; el.classList.remove('closing'); after?.(); }, { once: true });
}
function setMenu(open) {
  menuBtn.setAttribute('aria-expanded', String(open));
  if (open) { menu.hidden = false; menu.querySelector('.menu-item').focus({ preventScroll: true }); } else closeAnimated(menu);
}
menuBtn.onclick = (e) => { e.stopPropagation(); setMenu(menu.hidden); };
document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) setMenu(false); });
menu.addEventListener('click', (e) => { if (e.target.closest('.menu-item')) setMenu(false); });

function openLogs() { $('scrim').hidden = false; $('logs').hidden = false; $('logsClose').focus({ preventScroll: true }); }
function closeLogs() { closeAnimated($('logs')); closeAnimated($('scrim')); }
$('logsBtn').onclick = openLogs;
$('logsClose').onclick = closeLogs;
$('scrim').onclick = closeLogs;
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!menu.hidden) { setMenu(false); menuBtn.focus(); }
  if (!$('logs').hidden) closeLogs();
});

const exportJson = () => download(`noiserep-luna-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(state.history));
$('export').onclick = exportJson;
$('capture').onclick = () => download(`noiserep-luna-capture-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  JSON.stringify({ exported: new Date().toISOString(), frames: link.capture }));
$('clear').onclick = () => {
  const dlg = $('confirmDlg');
  dlg.returnValue = '';
  dlg.onclose = async () => {
    if (dlg.returnValue !== 'ok') return;
    try {
      state.history = await latest(); // unreadable store: stop here, before anything is deleted
      exportJson(); // the band may no longer hold these days, so always leave a copy
      await clearHistory();
      pending = [];
      state.history = await load();
    } catch (e) { status(`Could not clear the cache: ${e.message}`, 'error'); return; }
    state.day = null;
    unsettle();
    renderAll();
    toast('Local cache cleared');
  };
  dlg.showModal();
};

window.addEventListener('scroll', () => $('topbar').classList.toggle('scrolled', window.scrollY > 6), { passive: true });
navigator.storage?.persist?.().catch(() => {}); // ask the browser not to evict saved history
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
buttons();
renderAll();
tryAutoConnect();
