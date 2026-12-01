// App shell: tabs, day navigation, one-tap connect+sync, live values, Device screen wiring.
import { createLink } from './link.js';
import { renderProgress } from './progress-view.js';
import { load, save, merge, model, settings, saveSettings, KEY } from './store.js';
import { isoDay } from './scores.js';
import * as screens from './screens.js';
import { renderRaw, fileList } from './raw.js';

const $ = (id) => document.getElementById(id);
const state = { tab: 'today', day: isoDay(Date.now()), trends: 7, live: null, m: null };

function log(msg) {
  const el = $('log');
  el.textContent = `${new Date().toLocaleTimeString()} ${msg}\n${el.textContent}`.slice(0, 40000);
}
const status = (s) => { $('status').textContent = s; };

// ---------- rendering ----------
function refreshModel() { state.m = model(load(), settings().age); }

function render() {
  const m = state.m, days = m.days.length ? m.days : [m.today];
  if (!days.includes(state.day) && state.day !== m.today) state.day = days.at(-1);
  $('dayLabel').textContent = state.day === m.today ? 'Today'
    : new Date(`${state.day}T12:00:00`).toLocaleDateString([], { month: 'short', day: 'numeric' });
  $('prevDay').disabled = !m.days.some((d) => d < state.day);
  $('nextDay').disabled = state.day >= m.today;
  document.querySelector('.daynav').hidden = state.tab === 'trends' || state.tab === 'device';

  const dev = state.tab === 'device';
  $('device-screen').hidden = !dev;
  $('screen').hidden = dev;
  for (const b of document.querySelectorAll('.tabbar button')) b.classList.toggle('on', b.dataset.tab === state.tab);
  if (dev) return renderDevice();
  const html = state.tab === 'today' ? screens.today(m, state.day, state.day === m.today ? state.live : null)
    : state.tab === 'sleep' ? screens.sleep(m, state.day)
      : state.tab === 'activity' ? screens.activity(m, state.day)
        : screens.trends(m, state.trends);
  const el = $('screen');
  el.innerHTML = `<div class="screen-in">${html}</div>`;
  for (const b of el.querySelectorAll('[data-range]')) b.onclick = () => { state.trends = Number(b.dataset.range); render(); };
}

function renderDevice() {
  const h = state.m.history;
  $('device').textContent = h.device ? `${h.device.model} · fw ${h.device.firmware}` : 'no band synced yet';
  $('last').textContent = h.lastSync ? `· last sync ${new Date(h.lastSync).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}` : '';
  $('days').innerHTML = renderRaw(h);
  $('files').innerHTML = fileList(h);
  $('age').value = settings().age ?? '';
}

function setPill() {
  const busy = $('quickSync').classList.contains('spin');
  $('pill').className = `pill ${busy ? 'busy' : link.connected ? 'on' : ''}`;
  $('pillText').textContent = busy ? 'Syncing' : link.connected ? (link.live ? 'Live' : 'Connected') : 'Offline';
}

// ---------- band link ----------
const link = createLink({
  log,
  onStatus: (s) => { $('conn').textContent = s; buttons(); setPill(); },
  onLive: (v) => {
    state.live = v;
    $('live').textContent = `${new Date(v.at).toLocaleTimeString()} · HR ${v.heart_rate ?? '–'} · SpO2 ${v.spo2 ?? '–'} · stress ${v.stress ?? '–'} · steps ${v.steps} · battery ${v.battery ?? '–'}%`;
    if (state.tab === 'today' && state.day === state.m.today) render();
  },
  onMessage: (msg) => { // unsolicited, not a live report: workout pushes etc.
    $('pushes').textContent = `${new Date(msg.t).toLocaleTimeString()} type ${msg.type}: ${JSON.stringify(msg.tree) ?? msg.hex}\n${$('pushes').textContent}`.slice(0, 20000);
  },
});

function buttons() {
  const on = link.connected;
  $('connect').disabled = on;
  for (const id of ['sync', 'probe', 'liveBtn', 'disconnect']) $(id).disabled = !on;
  $('liveBtn').textContent = link.live ? 'Stop live' : 'Start live';
}

async function guard(label, fn) {
  if (!navigator.bluetooth) {
    status('Bluetooth not available. On iPhone: enable the BEACIO extension for this site in Safari (aA menu → Manage Extensions), then reload. On Android/desktop: use Chrome or Edge.');
    state.tab = 'device'; render();
    return;
  }
  try { await fn(); } catch (e) {
    status(`${label} failed: ${e.message}. If connecting fails, force stop NoiseFit so the band is free.`);
    log(String(e.stack || e));
  } finally { buttons(); setPill(); }
}

async function runSync() {
  $('sheet').hidden = false;
  $('quickSync').classList.add('spin');
  setPill();
  try {
    const res = await link.sync((s, info) => { status(`syncing: ${s}`); renderProgress($('progress'), info); });
    save(merge(load(), res, $('log').textContent));
    status(`done: ${res.records.length} records, ${res.files.length} files, ${res.files.reduce((n, f) => n + (f.rri?.beats.length ?? 0), 0)} beats${res.unknown.length ? `, ${res.unknown.length} undecoded frames (see log)` : ''}`);
    for (const u of res.unknown) log(`undecoded ${u.label}: ${u.error} ${u.hex}`);
    refreshModel();
    render();
    setTimeout(() => { $('sheet').hidden = true; renderProgress($('progress'), null); }, 2500);
  } catch (e) {
    $('sheet').hidden = true;
    throw e;
  } finally { $('quickSync').classList.remove('spin'); setPill(); }
}

async function runProbe() {
  const results = await link.probe((s) => status(s));
  save({ ...load(), probes: { at: new Date().toISOString(), results } });
  status(`probe done: ${results.filter((r) => r.replies.length).length}/${results.length} commands answered (saved in Export JSON)`);
}

const download = (name, text) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
};

// ---------- events ----------
for (const b of document.querySelectorAll('.tabbar button')) b.onclick = () => { state.tab = b.dataset.tab; render(); window.scrollTo(0, 0); };
const shiftDay = (dir) => {
  const days = state.m.days;
  state.day = dir < 0 ? days.filter((d) => d < state.day).at(-1) ?? state.day : days.find((d) => d > state.day) ?? state.m.today;
  render();
};
$('prevDay').onclick = () => shiftDay(-1);
$('nextDay').onclick = () => shiftDay(1);
$('quickSync').onclick = () => guard('sync', async () => {
  if (!link.connected) { status('choose your Noise band…'); await link.connect(); await link.setLive(true); }
  await runSync();
});
$('connect').onclick = () => guard('connect', async () => { status('choose your Noise band…'); await link.connect(); status('connected: stays connected until you tap Disconnect'); });
$('disconnect').onclick = () => guard('disconnect', () => link.disconnect());
$('sync').onclick = () => guard('sync', runSync);
$('probe').onclick = () => guard('probe', runProbe);
$('liveBtn').onclick = () => guard('live', () => link.setLive(!link.live));
$('export').onclick = () => download(`noiserep-${new Date().toISOString().slice(0, 10)}.json`, localStorage.getItem(KEY) || '{}');
$('capture').onclick = () => download(`noiserep-capture-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  JSON.stringify({ exported: new Date().toISOString(), frames: link.capture }));
$('clear').onclick = () => { if (confirm('Delete all synced data stored on this phone?')) { localStorage.removeItem(KEY); refreshModel(); render(); } };
$('age').onchange = () => {
  const age = Number($('age').value);
  saveSettings({ ...settings(), age: age >= 10 && age <= 100 ? age : null });
  refreshModel();
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
refreshModel();
buttons();
setPill();
render();
