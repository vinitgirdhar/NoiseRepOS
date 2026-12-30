// The web app inside the page: owns the one Bluetooth link, syncs read-only, saves history and draws three views.
import { createLink } from './link.js';
import { renderProgress } from './progress-view.js';
import { load, save, merge, clearHistory, dayRecords, daysOf, EMPTY } from './store.js';
import { lastMinute, readAt, renderStrip, sampleHistory, SAMPLE_DAY, SAMPLE_MINUTE } from './day.js';
import { esc, renderDeviceStrip, renderFirmwareAuditVisual, renderLive, renderPipeline, renderSettings, renderVisualData } from './ui.js';
import { renderFirmwareAuditTech, renderProtocolSummary, renderShortTech } from './raw.js';
import { buildFirmwareAudit } from './audit.js';
import { addLog, buildLogFile } from './bandlog.js';

const $ = (id) => document.getElementById(id);
const VIEWS = ['health', 'band', 'raw'];
const SAMPLE = sampleHistory();
const state = { view: 'health', day: null, minute: null, live: null, worn: null, step: 'idle', busy: false, errors: 0, drops: 0, frames: [], history: EMPTY };

// ---------- messages ----------
function log(msg) {
  const el = $('log');
  el.textContent = `${new Date().toLocaleTimeString()} ${msg}\n${el.textContent}`.slice(0, 40000);
}
let echo = null; // the band log button, further down the page, repeats these lines while it works
/** tone: info | busy | ok | error */
function status(text, tone = 'busy') {
  echo?.(text);
  $('status').textContent = text;
  $('status').dataset.tone = tone;
}
/** Only touch the DOM when the markup really changed. */
function patch(el, html) {
  if (el._html === html) return;
  el._html = html;
  el.innerHTML = html;
}

// ---------- drawing ----------
const dayDate = (day) => new Date(`${day}T12:00:00`);
/** The day on screen: a saved one, or the labelled sample while nothing is saved. */
function shown() {
  const days = daysOf(state.history);
  if (!days.length) return { days, day: SAMPLE_DAY, history: SAMPLE, sample: true };
  if (!days.includes(state.day)) state.day = days[0];
  return { days, day: state.day, history: state.history, sample: false };
}

function renderReadout() {
  const { day, history, sample } = shown();
  const recs = dayRecords(history, day), minute = state.minute ?? (sample ? SAMPLE_MINUTE : lastMinute(recs)), at = readAt(recs, day, minute);
  const clock = new Date(2026, 0, 2, 0, minute).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const words = `bpm at ${clock}${at.stage ? `, ${at.stage === 'awake' ? 'awake in bed' : `${at.stage === 'rem' ? 'REM' : at.stage} sleep`}` : ''}`;
  $('bpm').textContent = at.hr ?? '–';
  $('bpm').style.setProperty('--w', Math.min(150, Math.max(62, (at.hr ?? 70) + 5))); // a faster heart gets a wider number
  $('when').textContent = words;
  $('strip').style.setProperty('--x', `${(minute / 1440) * 100}%`);
  $('scrub').value = minute;
  $('scrub').setAttribute('aria-valuetext', `${at.hr ?? 'no'} ${words}`);
  patch($('readout'), [['Oxygen', at.spo2, '%'], ['Stress', at.stress, ''], ['Body battery', at.energy, '%'], ['Skin temp', at.temp, '°C'],
    ['Breathing', at.breath, '/min'], ['Steps this hour', at.steps?.toLocaleString(), '']]
    .map(([name, v, unit]) => `<div><dt>${name}</dt><dd>${esc(v ?? '–')}${v == null ? '' : `<small>${unit}</small>`}</dd></div>`).join(''));
}

function renderHealth() {
  const { days, day, history, sample } = shown();
  $('title').textContent = sample ? 'Sample day' : dayDate(day).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  patch($('days'), days.length < 2 ? '' : days.map((d) => `<button data-day="${esc(d)}" aria-pressed="${d === day}">${dayDate(d).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</button>`).join(''));
  patch($('liveRow'), renderLive(link.live && link.connected ? state.live : null));
  patch($('stitches'), renderStrip(dayRecords(history, day), day));
  patch($('visual'), renderVisualData(history, day));
  renderReadout();
}

const audit = () => {
  const day = daysOf(state.history).length ? shown().day : null;
  return buildFirmwareAudit(state.history, { live: state.live, day, session: { frames: link.capture.length, errors: state.errors } });
};
function renderBand() {
  patch($('device'), renderDeviceStrip(state.history, state.live, state.worn, link.connected));
  patch($('steps'), renderPipeline(state.step, link.connected, link.deviceName));
  patch($('firmware'), renderSettings(state.history.probes) + renderFirmwareAuditVisual(audit()));
}
function renderRaw() {
  patch($('protocol'), renderProtocolSummary({ connected: link.connected, deviceName: link.deviceName, live: link.live, frameCount: link.capture.length }));
  patch($('ledger'), renderShortTech(state.history, daysOf(state.history).length ? shown().day : null, state.frames, state.live));
  patch($('diff'), renderFirmwareAuditTech(audit()));
}

function renderControls() {
  const on = link.connected;
  $('connect').disabled = state.busy;
  $('connect').textContent = state.busy ? 'Working' : on ? 'Sync now' : 'Connect';
  $('linked').hidden = !on;
  $('live').textContent = link.live ? 'Stop live' : 'Go live';
  for (const id of ['audit', 'probe', 'live', 'disconnect']) $(id).disabled = !on || state.busy;
}

const watchers = [];
/** Tell the rest of the page when the link or the live reading changes: fn({ connected, busy, live }). */
export const watch = (fn) => { watchers.push(fn); };
function renderAll() {
  renderControls();
  ({ health: renderHealth, band: renderBand, raw: renderRaw })[state.view]();
  for (const fn of watchers) fn({ connected: link.connected, busy: state.busy, live: link.live ? state.live : null });
}

// ---------- the link ----------
export const link = createLink({
  log,
  onStep: (step) => { if (step === 'disconnected') state.drops += 1; state.step = step; renderAll(); },
  onStatus: () => renderAll(),
  onWear: (worn) => { state.worn = worn; renderAll(); },
  onLive: (v) => { state.live = v; renderAll(); },
  onFrame: (entry) => { state.frames = [entry, ...state.frames].slice(0, 60); if (state.view === 'raw') renderRaw(); },
  onMessage: (msg) => {
    $('pushes').textContent = `${new Date(msg.t).toLocaleTimeString()} type ${msg.type}: ${JSON.stringify(msg.tree) ?? msg.hex}\n${$('pushes').textContent}`.slice(0, 20000);
  },
});

export const NO_BLUETOOTH = 'This browser has no Bluetooth. Use Chrome or Edge, or on iPhone Safari with BEACIO, or Bluefy.';
async function guard(label, fn) {
  if (!navigator.bluetooth) { status(NO_BLUETOOTH, 'error'); return; }
  try { await fn(); } catch (e) {
    state.errors += 1;
    status(`${label} failed: ${e.message}. Close NoiseFit or Luna so the band is free, then try again.`, 'error');
    log(String(e.stack || e));
  } finally { renderAll(); }
}
/** Run `fn` with the controls locked, and always unlock them again. */
async function busy(fn) {
  if (state.busy) throw new Error('already working');
  state.busy = true;
  renderAll();
  try { return await fn(); } finally {
    state.busy = false;
    state.step = link.connected ? 'ready' : 'idle';
    renderAll();
  }
}

// ---------- saving ----------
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
    status(`This browser could not save the data (${e.message}). Press Export JSON now, before closing this page.`, 'error');
    return false;
  }
}

// ---------- band actions ----------
/** Pick the band and stream from it, without syncing. */
export async function connectBand() {
  status('Pick your Noise REP or Luna band in the Bluetooth window.');
  try {
    await busy(async () => { await link.connect(); await link.setLive(true); });
  } catch (e) { status(`Not connected: ${e.message}`, 'error'); throw e; }
  status('Connected. Press Sync now to read your days from the band.', 'ok');
}

/** Resolves true only when data is saved and the band clock looks right. */
const runSync = () => busy(async () => {
  state.step = 'syncing';
  status('Syncing. Keep this page open and the band close.');
  try {
    let saved = false; // health data is on disk before the slow heartbeat file starts
    const res = await link.sync((s, info) => {
      status(saved && info.stage === 'files' ? `Your health data is saved. Now the heartbeat file: ${Math.round(info.bytes / 1024)} KB` : `Syncing: ${s}`);
      renderProgress($('progress'), info);
    }, async (part) => { saved = await persist((h) => merge(h, part)); renderAll(); });
    const beats = res.files.reduce((n, f) => n + (f.rri?.beats.length ?? 0), 0);
    const logText = $('log').textContent;
    const clean = (await persist((h) => merge(h, res, logText))) && res.clock?.ok !== false;
    if (!pending.length) {
      if (res.clock && !res.clock.ok) status(`Band clock looks wrong: its newest day is ${res.clock.day}, so the band was probably reset. This app never sets the clock. Press Disconnect, open NoiseFit once to set the time, then sync again. Days already saved here are kept.`, 'error');
      else if (res.files.some((f) => f.rri && !f.complete)) status(`Synced ${res.records.length} records. The heartbeat file lost pieces, so it was left out. Your other data is saved.${res.shared ? ' Another app (NoiseFit or similar) is using the band too: close it fully, then sync again.' : ''}`, 'ok');
      else status(`Synced ${res.records.length} records, ${res.files.length} files, ${beats} heartbeat intervals.`, 'ok');
    }
    for (const u of res.unknown) log(`undecoded ${u.label}: ${u.error} ${u.hex}`);
    state.minute = null; // rest the clasp on the newest reading
    return clean;
  } finally { setTimeout(() => renderProgress($('progress'), null), 2500); }
});

const runProbe = () => busy(async () => {
  const results = await link.probe((s) => status(`Reading settings: ${s}`));
  const saved = await persist((h) => ({ ...h, probes: { at: new Date().toISOString(), results } }));
  if (saved) status(`Settings read: ${results.filter((r) => r.replies.length).length} of ${results.length} commands answered.`, 'ok');
  return saved;
});

async function runAudit() {
  if (!(await runSync())) return; // keep the warning on screen
  if (!(await runProbe())) return;
  const { liveFw, counts, items } = audit();
  status(`Firmware ${liveFw || 'unknown'}: ${counts.verified + counts.changed} of ${items.length} areas working or changed.`, 'ok');
}

const runLog = () => busy(async () => {
  status('Reading the band log.');
  const text = await link.pullLog((bytes) => status(`Reading the band log: ${Math.ceil(bytes / 1024)} KB`));
  if (!text) throw new Error('nothing new since NoiseFit or this page last asked');
  await persist((h) => addLog(h, text));
});

/** Everything this band gives, as one text file. The log goes first: the band hands over each line only once.
 *  A part that fails is named in the file instead of losing the rest. */
export async function collectBandLog(say) {
  echo = say;
  try {
    if (!link.connected) await connectBand();
    const missing = [], parts = [['new log lines', runLog], ['settings', runProbe], ['synced days', runSync]];
    for (const [name, run] of parts) {
      const { drops } = state;
      try { await run(); if (state.drops !== drops) throw new Error('the link dropped'); } catch (e) { missing.push(name); log(`${name}: ${e.message}`); }
    }
    if (missing.length === parts.length) throw new Error('the band did not answer. Close NoiseFit or Luna, then try again');
    return { missing, text: buildLogFile({ history: state.history, frames: link.capture, deviceName: link.deviceName, missing }) };
  } finally { echo = null; }
}

const syncNow = async () => { if (!link.connected) await connectBand(); await runSync(); };
const bind = (id, label, fn) => { $(id).onclick = () => guard(label, fn); };
bind('connect', 'Sync', syncNow);
bind('audit', 'Firmware check', runAudit);
bind('probe', 'Reading settings', runProbe);
bind('live', 'Live', () => link.setLive(!link.live));
bind('disconnect', 'Disconnect', async () => { await link.disconnect(); status('Disconnected. The band is free for other apps.', 'info'); });

/** Reconnect without a prompt, only when the visitor opened the app itself: the band serves one app at a time. */
async function tryAutoConnect() {
  try {
    if (!(await link.connectSaved())) return;
    status(`Reconnected to ${link.deviceName || 'your band'}. Syncing.`);
    await link.setLive(true);
    await runSync();
  } catch (e) { log(`startup connect: ${e.message}`); renderAll(); }
}

// ---------- views, days and the clasp ----------
function show(view) {
  state.view = view;
  for (const v of VIEWS) {
    $(v).hidden = v !== view;
    $(`tab-${v}`).setAttribute('aria-selected', String(v === view));
    $(`tab-${v}`).tabIndex = v === view ? 0 : -1;
  }
  renderAll();
}
for (const v of VIEWS) $(`tab-${v}`).onclick = () => show(v);
document.querySelector('.wells').onkeydown = (e) => {
  const turn = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!turn) return;
  show(VIEWS[(VIEWS.indexOf(state.view) + turn + VIEWS.length) % VIEWS.length]);
  $(`tab-${state.view}`).focus();
};
$('days').onclick = (e) => {
  const day = e.target.closest('[data-day]')?.dataset.day;
  if (day) { state.day = day; state.minute = null; renderAll(); }
};
const moveTo = (minute) => { state.minute = Math.min(1439, Math.max(0, Math.round(minute))); renderReadout(); };
$('scrub').oninput = (e) => moveTo(Number(e.target.value));
// The range input covers keyboards and screen readers; iOS only drags its thumb, so pointers are read from the strip.
const strip = $('strip');
const slide = (e) => { const r = strip.getBoundingClientRect(); moveTo(((e.clientX - r.left) / r.width) * 1440); };
let landed = null; // a finger that may still be scrolling the page: it has to go sideways, or tap, to move the clasp
strip.onpointerdown = (e) => {
  strip.setPointerCapture(e.pointerId);
  landed = e.pointerType === 'touch' ? { x: e.clientX, y: e.clientY } : null;
  if (!landed) slide(e);
};
strip.onpointermove = (e) => {
  if (!strip.hasPointerCapture(e.pointerId)) return;
  if (landed && Math.abs(e.clientX - landed.x) <= Math.max(6, Math.abs(e.clientY - landed.y))) return;
  landed = null;
  slide(e);
};
strip.onpointerup = (e) => {
  if (!strip.hasPointerCapture(e.pointerId)) return;
  if (!landed || Math.hypot(e.clientX - landed.x, e.clientY - landed.y) < 10) slide(e);
};

// ---------- files ----------
function download(name, data) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const exportJson = () => download(`noiserep-luna-${new Date().toISOString().slice(0, 10)}.json`, state.history);
$('export').onclick = () => {
  if (!daysOf(state.history).length) { status('Nothing to export yet. The day on screen is a sample. Connect your band first.', 'info'); return; }
  exportJson();
  status('Exported every saved day as one JSON file.', 'ok');
};
$('capture').onclick = () => download(`noiserep-luna-capture-${new Date().toISOString().replace(/[:.]/g, '-')}.json`, { exported: new Date().toISOString(), frames: link.capture });
$('clear').onclick = () => {
  const dialog = $('wipe');
  dialog.returnValue = '';
  dialog.onclose = async () => {
    if (dialog.returnValue !== 'delete') return;
    try {
      state.history = await latest(); // unreadable store: stop here, before anything is deleted
      exportJson(); // the band may no longer hold these days, so always leave a copy
      await clearHistory();
      pending = [];
      state.history = await load();
      status('Saved days deleted. The backup file is in your downloads.', 'ok');
    } catch (e) { status(`Could not clear the saved data: ${e.message}`, 'error'); return; }
    state.day = null;
    state.minute = null;
    renderAll();
  };
  dialog.showModal();
};

// ---------- start ----------
navigator.storage?.persist?.().catch(() => {}); // ask the browser not to evict saved history
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => log(`offline copy: ${e.message}`));
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
show('health');
load().then((h) => { if (!pending.length && !state.history.lastSync) state.history = h; }, (e) => { // persist() then refuses to overwrite it
  status(`Saved days could not be opened (${e.message}). They were not deleted. Reload the page to try again.`, 'error');
}).then(() => {
  renderAll();
  if (installed && !location.hash) location.hash = '#app'; // the home-screen icon opens the app, not the landing page
  if (location.hash === '#app') tryAutoConnect();
});
