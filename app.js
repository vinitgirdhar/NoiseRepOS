// App shell: Home / Journal / Fitness tabs, pushed detail pages, band status, one-tap sync.
import { createLink } from './link.js';
import { renderProgress } from './progress-view.js';
import { load, save, merge, model, settings, saveSettings, KEY } from './store.js';
import { isoDay } from './scores.js';
import * as screens from './screens.js';
import { renderRaw, fileList } from './raw.js';
import { icon, esc } from './ui.js';

const $ = (id) => document.getElementById(id);
const state = { tab: 'home', page: null, day: isoDay(Date.now()), live: null, m: null, busy: false };

function log(msg) {
  const el = $('log');
  el.textContent = `${new Date().toLocaleTimeString()} ${msg}\n${el.textContent}`.slice(0, 40000);
}
const status = (s) => { $('status').textContent = s; };
const refreshModel = () => { state.m = model(load(), settings().age); };
const initials = (n) => esc((n || '').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()) || icon('band');

// ---------- header ----------
function header() {
  const m = state.m;
  if (state.page) {
    const title = state.page === 'settings' ? 'Settings' : screens.TITLES[state.page];
    $('top').innerHTML = `<button class="navbtn" id="back" aria-label="Back">${icon('back')}</button><span class="title">${esc(title)}</span><span style="width:46px"></span>`;
    $('back').onclick = () => go(null);
    return;
  }
  const label = (d) => (d === m.today ? 'Today' : new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: 'long' }));
  const pretty = new Date(`${state.day}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const band = state.busy ? 'busy' : link.connected ? 'on' : '';
  $('top').innerHTML = `<button class="date" id="dayBtn" aria-label="Choose day"><small>${esc(label(state.day))}</small><b>${esc(pretty)}${icon('chevron')}</b></button>
    <div class="pillbar"><button class="bandbtn ${band}" id="bandBtn" aria-label="${link.connected ? 'Band connected, sync' : 'Connect band'}">${icon(state.busy ? 'sync' : 'band')}</button>
      <button class="avatar" id="avatar" aria-label="Settings">${initials(settings().name)}</button></div>`;
  $('dayBtn').onclick = () => openCalendar();
  $('bandBtn').onclick = quickSync;
  $('avatar').onclick = () => go('settings');
}

// ---------- screens ----------
function render() {
  header();
  const settingsOpen = state.page === 'settings';
  $('settings').hidden = !settingsOpen;
  $('screen').hidden = settingsOpen;
  const tabs = [...document.querySelectorAll('.tab')];
  tabs.forEach((b) => b.classList.toggle('on', !state.page && b.dataset.tab === state.tab));
  document.querySelector('.lens').style.setProperty('--i', tabs.findIndex((b) => b.dataset.tab === state.tab));
  if (settingsOpen) return renderSettings();
  const m = state.m, ctx = { name: settings().name, live: state.live, connected: link.connected };
  const html = state.page ? screens.detail(state.page, m, state.day)
    : state.tab === 'home' ? screens.home(m, state.day, ctx)
      : state.tab === 'journal' ? screens.placeholder('book', 'Journal', 'Log how you feel, what you ate and how you trained — and see what moves your recovery.')
        : screens.placeholder('dumbbell', 'Fitness', 'Workouts, live heart-rate zones and training load from your band.');
  $('screen').innerHTML = `<div class="${state.anim || 'enter'}">${html}</div>`;
  state.anim = null;
  for (const b of $('screen').querySelectorAll('[data-go]')) b.onclick = () => go(b.dataset.go);
}

function go(page) {
  state.page = page;
  render();
  window.scrollTo(0, 0);
}

function renderSettings() {
  const h = state.m.history, s = settings();
  $('device').textContent = h.device ? `${h.device.model} · firmware ${h.device.firmware}` : 'No band synced yet';
  $('last').textContent = h.lastSync ? `· last sync ${new Date(h.lastSync).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}` : '';
  $('days').innerHTML = renderRaw(h);
  $('files').innerHTML = fileList(h);
  $('age').value = s.age ?? '';
  $('name').value = s.name ?? '';
}

// ---------- band link ----------
const link = createLink({
  log,
  onStatus: (s) => { $('conn').textContent = s; buttons(); if (!state.page) render(); },
  onLive: (v) => {
    state.live = v;
    $('live').textContent = `${new Date(v.at).toLocaleTimeString()} · HR ${v.heart_rate ?? '–'} · SpO2 ${v.spo2 ?? '–'} · stress ${v.stress ?? '–'} · steps ${v.steps} · battery ${v.battery ?? '–'}%`;
    if (!state.page && state.tab === 'home' && state.day === state.m.today) render();
  },
  onMessage: (msg) => {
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
    status('Bluetooth not available. On iPhone: enable the BEACIO extension for this site in Safari (aA menu → Manage Extensions), then reload.');
    go('settings');
    return;
  }
  try { await fn(); } catch (e) {
    status(`${label} failed: ${e.message}. If connecting fails, force stop NoiseFit so the band is free.`);
    log(String(e.stack || e));
  } finally { buttons(); }
}

function setBusy(on) {
  state.busy = on;
  $('quickSync').classList.toggle('busy', on);
  $('quickSync').innerHTML = icon(on ? 'sync' : 'plus');
  if (!state.page) header();
}

async function runSync() {
  $('sheet').hidden = false;
  setBusy(true);
  try {
    const res = await link.sync((s, info) => { status(`syncing: ${s}`); renderProgress($('progress'), info); });
    save(merge(load(), res, $('log').textContent));
    status(`done: ${res.records.length} records, ${res.files.length} files, ${res.files.reduce((n, f) => n + (f.rri?.beats.length ?? 0), 0)} beats`);
    for (const u of res.unknown) log(`undecoded ${u.label}: ${u.error} ${u.hex}`);
    refreshModel();
    setTimeout(() => { $('sheet').hidden = true; renderProgress($('progress'), null); }, 2500);
  } catch (e) {
    $('sheet').hidden = true;
    throw e;
  } finally { setBusy(false); render(); }
}

const quickSync = () => guard('sync', async () => {
  if (state.busy) return;
  if (!link.connected) { status('choose your Noise band…'); await link.connect(); await link.setLive(true); }
  await runSync();
});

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
for (const b of document.querySelectorAll('.tab')) b.onclick = () => { state.tab = b.dataset.tab; go(null); };
$('quickSync').onclick = quickSync;
$('connect').onclick = () => guard('connect', async () => { status('choose your Noise band…'); await link.connect(); status('connected: stays connected until you tap Disconnect'); });
$('disconnect').onclick = () => guard('disconnect', () => link.disconnect());
$('sync').onclick = () => guard('sync', runSync);
$('probe').onclick = () => guard('probe', runProbe);
$('liveBtn').onclick = () => guard('live', () => link.setLive(!link.live));
$('export').onclick = () => download(`noiserep-${new Date().toISOString().slice(0, 10)}.json`, localStorage.getItem(KEY) || '{}');
$('capture').onclick = () => download(`noiserep-capture-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  JSON.stringify({ exported: new Date().toISOString(), frames: link.capture }));
$('clear').onclick = () => { if (confirm('Delete all synced data stored on this phone?')) { localStorage.removeItem(KEY); refreshModel(); render(); } };
$('age').onchange = () => { const a = Number($('age').value); saveSettings({ ...settings(), age: a >= 10 && a <= 100 ? a : null }); refreshModel(); };
$('name').onchange = () => saveSettings({ ...settings(), name: $('name').value.trim().slice(0, 30) || null });
// ---------- day swipe: right = earlier day, left = later (never past today) ----------
function shiftDay(dir) {
  const [y, mo, d] = state.day.split('-').map(Number);
  const next = isoDay(new Date(y, mo - 1, d + dir).getTime());
  if (next > state.m.today) return false;
  state.day = next;
  state.anim = dir < 0 ? 'slide-r' : 'slide-l';
  render();
  return true;
}
let touch = null;
$('screen').addEventListener('touchstart', (e) => { touch = state.page || state.tab !== 'home' ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY }; }, { passive: true });
$('screen').addEventListener('touchend', (e) => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y;
  touch = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) shiftDay(dx > 0 ? -1 : 1);
}, { passive: true });

// ---------- calendar sheet ----------
function openCalendar(month) {
  const m = state.m, [ty, tm0] = m.today.split('-').map(Number);
  const [sy, sm] = (month ?? state.day).split('-').map(Number);
  const first = new Date(sy, sm - 1, 1), daysIn = new Date(sy, sm, 0).getDate(), lead = (first.getDay() + 6) % 7; // Monday first
  const has = new Set(m.days);
  const cells = Array.from({ length: lead }, () => '<span></span>').concat(Array.from({ length: daysIn }, (_, i) => {
    const iso = isoDay(new Date(sy, sm - 1, i + 1).getTime());
    const cls = [has.has(iso) && 'has', iso === m.today && 'today', iso === state.day && 'sel'].filter(Boolean).join(' ');
    return `<button data-d="${iso}" class="${cls}" ${iso > m.today ? 'disabled' : ''}>${i + 1}</button>`;
  }));
  const shift = (k) => isoDay(new Date(sy, sm - 1 + k, 1).getTime());
  const atNow = sy === ty && sm === tm0;
  $('cal').innerHTML = `<div class="scrim" id="calScrim"></div><div class="calsheet" role="dialog" aria-label="Choose a day">
    <div class="cal-head"><button id="calPrev" aria-label="Previous month">${icon('back')}</button>
      <b>${first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</b>
      <button id="calNext" aria-label="Next month" ${atNow ? 'disabled' : ''} style="transform:scaleX(-1)">${icon('back')}</button></div>
    <div class="cal-dow">${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d) => `<span>${d}</span>`).join('')}</div>
    <div class="cal-grid">${cells.join('')}</div>
    <div class="cal-foot"><button id="calToday">Today</button></div></div>`;
  const close = () => { $('cal').innerHTML = ''; };
  $('calScrim').onclick = close;
  $('calPrev').onclick = () => openCalendar(shift(-1));
  $('calNext').onclick = () => openCalendar(shift(1));
  $('calToday').onclick = () => { state.day = m.today; close(); render(); };
  for (const b of $('cal').querySelectorAll('[data-d]')) b.onclick = () => { state.day = b.dataset.d; close(); render(); };
}

window.addEventListener('scroll', () => $('top').classList.toggle('scrolled', window.scrollY > 8), { passive: true });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
refreshModel();
buttons();
render();
