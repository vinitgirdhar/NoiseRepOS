import { METRICS } from './noise.js';
import { createLink } from './link.js';
import { renderProgress } from './progress-view.js';
import { nightVitals } from './vitals.js';

const $ = (id) => document.getElementById(id);
const KEY = 'noiserep-history-v1';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const load = () => JSON.parse(localStorage.getItem(KEY) || '{"records":{},"files":{},"device":null,"lastSync":null}');

function log(msg) {
  const el = $('log');
  el.textContent = `${new Date().toLocaleTimeString()} ${msg}\n${el.textContent}`.slice(0, 40000);
}
const status = (s) => { $('status').textContent = s; };

function merge(history, res) {
  const records = { ...history.records };
  for (const r of res.records) records[`${r.metric}|${r.date}`] = r; // newer sync wins
  // R-R beats keyed by epoch second: overlapping RRI files from repeat syncs dedupe here.
  // ponytail: localStorage caps ~5 MB (~2-3 weeks of beats); move to IndexedDB when it fills.
  const beats = { ...history.beats };
  const files = { ...history.files };
  for (const f of res.files) {
    if (f.rri) for (const [t, v] of f.rri.beats) beats[t / 1000] = v;
    files[f.name] = { name: f.name, size: f.size, chunks: f.chunks, complete: f.complete,
      beats: f.rri ? f.rri.beats.length : null, start: f.rri?.start, end: f.rri?.end, hex: f.hex };
  }
  // Raw replies we cannot decode yet (workout list etc.) + log ride along in Export JSON.
  return { records, files, beats, device: res.device ?? history.device, lastSync: new Date().toISOString(),
    lastSyncDebug: { other: res.other, unknown: res.unknown, log: $('log').textContent.slice(0, 30000) } };
}

// Zeros are "no reading" on this band, never real values.
function stats(samples) {
  const v = (samples || []).filter((x) => x > 0);
  if (!v.length) return null;
  const avg = v.reduce((a, b) => a + b, 0) / v.length;
  return { min: Math.min(...v), avg: Math.round(avg * 10) / 10, max: Math.max(...v), n: v.length };
}
const t = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
const hm = (m) => (m == null ? '–' : `${Math.floor(m / 60)}h ${m % 60}m`);

function row(rec) {
  const name = esc(rec.name);
  if (rec.metric === 0) {
    const x = rec.totals || {};
    return `<tr><td>Steps</td><td><b>${x.steps ?? '–'}</b></td></tr>
      <tr><td>Distance</td><td>${x.distance_m != null ? (x.distance_m / 1000).toFixed(2) + ' km' : '–'}</td></tr>
      <tr><td>Calories (total / active)</td><td>${x.calories ?? '–'} / ${x.active_calories ?? '–'} kcal</td></tr>
      <tr><td>Steps by hour</td><td class="small">${(rec.channels?.steps || []).join(' ')}</td></tr>`;
  }
  if (rec.metric === 15) {
    const s = rec.sleep;
    if (!s) return `<tr><td>Sleep</td><td>none recorded</td></tr>`;
    return `<tr><td>Sleep</td><td><b>${hm(s.total_min)}</b> · ${t(s.bedtime)} → ${t(s.wake)}<br>
      deep ${hm(s.deep_min)} · light ${hm(s.light_min)} · REM ${hm(s.rem_min)} · awake ${hm(s.awake_min)}<br>
      score ${s.score ?? '–'} · efficiency ${s.efficiency ?? '–'} · latency ${hm(s.latency_min)}</td></tr>`;
  }
  if (rec.metric === 16) return rec.naps.map((n) => `<tr><td>Nap</td><td>${t(n.start)} → ${t(n.end)} (${hm(n.total_min)})</td></tr>`).join('');
  if (rec.metric === 20) {
    if (!rec.workouts.length) return `<tr><td>Workouts</td><td>none</td></tr>`;
    return rec.workouts.map((w) => `<tr><td>Workout: ${esc(w.kind)}</td><td>${t(w.start)} · ${w.duration_s != null ? Math.round(w.duration_s / 60) + ' min' : '–'} · ${w.steps ?? '–'} steps · ${w.kcal ?? '–'} kcal · ${esc(w.level ?? '')}</td></tr>`).join('');
  }
  if (rec.metric === 17) return `<tr><td>Health score</td><td>${rec.health_score ?? '–'} · sedentary ${hm(rec.sedentary_min)}</td></tr>`;
  const s = stats(rec.samples);
  const extra = rec.resting_hr ? ` · resting ${rec.resting_hr}` : '';
  if (!s) return `<tr><td>${name}</td><td class="muted">no readings${rec.raw_hex ? ' (raw kept)' : ''}</td></tr>`;
  return `<tr><td>${name}</td><td>avg <b>${s.avg}</b> · min ${s.min} · max ${s.max}${extra} <span class="muted">(${s.n} readings${rec.interval_s ? `, every ${rec.interval_s / 60} min` : ''})</span></td></tr>`;
}

// Stage-two night vitals; plain rows on purpose (UI comes later).
function nightRows(h, day) {
  const v = nightVitals(h, day), s = v.sleep, tm = (x) => new Date(x).toLocaleTimeString([], { timeStyle: 'short' });
  const src = (x) => `<span class="muted">(${esc(x.source)})</span>`;
  return (s ? `<tr><td>Night sleep</td><td><b>${hm(s.total_min)}</b> · ${tm(s.fell_asleep ?? s.bedtime)} → ${tm(s.woke_up ?? s.wake)}<br>
      deep ${hm(s.deep_min)} · light ${hm(s.light_min)} · REM ${hm(s.rem_min)} · awake ${hm(s.awake_min)} · eff ${s.efficiency ?? '–'}% ${src(s)}<br>
      <span class="small">${(s.stages || []).map((c) => `${tm(c.start)} ${c.stage}`).join(' · ')}</span></td></tr>` : '')
    + (v.hrv ? `<tr><td>Night HRV</td><td><b>${v.hrv.value}</b> ms ${src(v.hrv)}</td></tr>` : '')
    + (v.rhr ? `<tr><td>Resting HR</td><td><b>${v.rhr.value}</b> bpm ${src(v.rhr)}</td></tr>` : '');
}

const ORDER = [0, 15, 16, 2, 27, 21, 22, 4, 19, 8, 17, 20, 14, 18, 11, 12, 23, 25, 26];

function render() {
  const h = load();
  $('device').textContent = h.device
    ? `${h.device.model} · fw ${h.device.firmware} · ${h.device.mac}`
    : 'no band synced yet';
  $('last').textContent = h.lastSync ? `last sync ${t(h.lastSync)}` : '';
  const byDay = {};
  for (const r of Object.values(h.records)) (byDay[r.date.slice(0, 10)] ||= []).push(r);
  $('days').innerHTML = Object.keys(byDay).sort().reverse().map((day) => {
    const recs = byDay[day].sort((a, b) => ORDER.indexOf(a.metric) - ORDER.indexOf(b.metric));
    return `<section><h2>${esc(day)}</h2><table>${nightRows(h, day)}${recs.map(row).join('')}</table></section>`;
  }).join('') || '<p class="muted">Tap Sync to pull data from the band.</p>';
  const files = Object.values(h.files);
  $('files').innerHTML = files.length
    ? files.map((f) => `<li>${esc(f.name)} <span class="muted">${f.size} B, ${f.chunks ?? '?'} chunks${f.complete === false ? ' (INCOMPLETE)' : ''}${f.beats != null ? `, ${f.beats} beats` : ''}</span></li>`).join('')
    : '<li class="muted">none</li>';
}

const link = createLink({
  log,
  onStatus: (s) => { $('conn').textContent = s; buttons(); },
  onLive: (v) => {
    $('live').textContent = `${new Date(v.at).toLocaleTimeString()} · HR ${v.heart_rate ?? '–'} · SpO2 ${v.spo2 ?? '–'} · stress ${v.stress ?? '–'} · steps ${v.steps} · ${v.distance_m ?? '–'} m · ${v.calories} kcal (${v.active_calories ?? '–'} active) · battery ${v.battery ?? '–'}% · band sleep ${v.sleep_duration ?? '–'} min`;
  },
  onMessage: (m) => { // anything unsolicited that is not a live report: workout pushes etc.
    $('pushes').textContent = `${new Date(m.t).toLocaleTimeString()} type ${m.type}: ${JSON.stringify(m.tree) ?? m.hex}
${$('pushes').textContent}`.slice(0, 20000);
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
    return;
  }
  try { await fn(); } catch (e) {
    status(`${label} failed: ${e.message}. If connecting fails, force stop NoiseFit so the band is free.`);
    log(String(e.stack || e));
  } finally { buttons(); }
}

async function runSync() {
  const res = await link.sync((s, info) => { status(`syncing: ${s}`); renderProgress($('progress'), info); });
  localStorage.setItem(KEY, JSON.stringify(merge(load(), res)));
  status(`done: ${res.records.length} records, ${res.files.length} files, ${res.files.reduce((n, f) => n + (f.rri?.beats.length ?? 0), 0)} beats${res.unknown.length ? `, ${res.unknown.length} undecoded frames (see log)` : ''}`);
  for (const u of res.unknown) log(`undecoded ${u.label}: ${u.error} ${u.hex}`);
  render();
}

async function runProbe() {
  const results = await link.probe((s) => status(s));
  const h = load();
  localStorage.setItem(KEY, JSON.stringify({ ...h, probes: { at: new Date().toISOString(), results } }));
  status(`probe done: ${results.filter((r) => r.replies.length).length}/${results.length} commands answered (saved in Export JSON)`);
}

const download = (name, text) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
};

$('connect').onclick = () => guard('connect', async () => { status('choose your Noise band…'); await link.connect(); status('connected: stays connected until you tap Disconnect'); });
$('disconnect').onclick = () => guard('disconnect', () => link.disconnect());
$('sync').onclick = () => guard('sync', runSync);
$('probe').onclick = () => guard('probe', runProbe);
$('liveBtn').onclick = () => guard('live', () => link.setLive(!link.live));
$('export').onclick = () => download(`noiserep-${new Date().toISOString().slice(0, 10)}.json`, localStorage.getItem(KEY) || '{}');
$('capture').onclick = () => download(`noiserep-capture-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  JSON.stringify({ exported: new Date().toISOString(), frames: link.capture }));
$('clear').onclick = () => { if (confirm('Delete all synced data stored on this phone?')) { localStorage.removeItem(KEY); render(); } };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
buttons();
render();
