// Health and Band views for Noise REP & Luna Band data.
// Pure functions returning HTML strings (safe to import and unit-test in Node).
import { decodeProbeEntry } from './noise.js';
import { stitches, stitchPath } from './day.js';
import { activeMinutes, dayRecords, sampleStats } from './store.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const hm = (m) => (m == null ? '–' : `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m`);
export const tm = (t) => (t == null ? '–' : new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
export const num = (v, d = 0) => (v == null ? '–' : Number(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }));

/** [label, value, unit] rows as a definition list; rows without a value are dropped. */
const facts = (rows, cls = 'facts') => `<dl class="${cls}">${rows.filter(([, v]) => v != null && v !== '–')
  .map(([label, v, unit]) => `<div><dt>${esc(label)}</dt><dd>${esc(v)}${unit ? `<small>${esc(unit)}</small>` : ''}</dd></div>`).join('')}</dl>`;

// ---------- connection + device ----------
const PIPELINE_STEPS = [
  ['Find the band', 'Noise_REP_* or Luna*'],
  ['Open the link', 'no PIN needed'],
  ['Find its service', '16186f00'],
  ['Listen for replies', '6f01, 6f02, 6f03'],
  ['Ready to sync', 'chunks of up to 242 bytes'],
];
const STEP_RANK = {
  idle: -1, disconnected: -1, scan: 0, gatt: 1, service: 2, 'notify-6f01': 3, 'notify-6f02': 3, 'notify-6f03': 3, ready: 4, syncing: 4,
};

/** The five Bluetooth steps between this page and the band, and how far it got. */
export function renderPipeline(step, connected, deviceName) {
  const rank = connected ? PIPELINE_STEPS.length : (STEP_RANK[step] ?? -1);
  return `<h3>Connection</h3><p class="pipe-target">${esc(deviceName || 'No band picked yet')}</p>
    <ol class="pipe">${PIPELINE_STEPS.map(([title, sub], i) => `<li class="pipe-step ${i < rank ? 'done' : i === rank ? 'active' : 'idle'}">
      <span class="pipe-dot" aria-hidden="true"></span><div>${esc(title)}<small>${esc(sub)}</small></div></li>`).join('')}</ol>`;
}

/** Hardware identity from cmd 32 / 165 / 420. */
export function renderDeviceStrip(history, live, worn, connected) {
  const d = history.device;
  const battery = live?.battery ?? d?.battery ?? null;
  return `<h3>Battery</h3>${battery == null ? '<p class="muted">Not read yet</p>' : `<b class="huge">${esc(battery)}%</b>`}${facts([
    ['Model', d ? d.model || 'R1' : connected ? 'Sync to read it' : 'No band synced yet'],
    ['Firmware', d?.firmware],
    ['Worn', worn == null ? null : worn ? 'On wrist' : 'Off wrist'],
    ['Address', d?.mac],
    ['Last sync', history.lastSync ? new Date(history.lastSync).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : null],
  ], 'facts id')}`;
}

/** Readings streaming from the wrist right now. The number thumps at the wearer's own pulse. */
export function renderLive(live) {
  if (!live) return '';
  const beat = live.heart_rate ? (60 / live.heart_rate).toFixed(2) : 1;
  return `<div class="live" style="--beat:${beat}s"><p><b>${esc(live.heart_rate ?? '–')}</b><small>bpm live</small></p>${facts([
    ['Oxygen', live.spo2 && `${live.spo2}%`], ['Stress', live.stress], ['Steps', live.steps == null ? null : num(live.steps)],
    ['Calories', live.calories == null ? null : num(live.calories)], ['Battery', live.battery == null ? null : `${live.battery}%`],
  ], '')}</div>`;
}

// ---------- one day ----------
function stepsHalf(recs) {
  const t = recs[0]?.totals, hr = sampleStats(recs[2]?.samples);
  if (!t && !hr) return '';
  const stood = recs[11]?.samples?.filter((v) => v > 0).length;
  return `<div><h3>Steps</h3><b class="huge">${num(t?.steps)}</b>${facts([
    ['Distance', t?.distance_m == null ? null : (t.distance_m / 1000).toFixed(2), 'km'],
    ['Active', activeMinutes(recs[14]), 'min'],
    ['Stood', stood, 'hours'],
    ['Total energy', t?.calories == null ? null : num(t.calories), 'kcal'],
    ['Active energy', t?.active_calories == null ? null : num(t.active_calories), 'kcal'],
    ['Health score', recs[17]?.health_score],
    ['Resting heart', recs[2]?.resting_hr, 'bpm'],
    ['Average heart', hr && Math.round(hr.avg), 'bpm'],
    ['Heart range', hr && `${hr.min}–${hr.max}`],
  ])}</div>`;
}

const LANES = [['awake', 'Awake', '#ff5a1f'], ['rem', 'REM', '#c4c8cb'], ['light', 'Light', '#8b9095'], ['deep', 'Deep', '#fff']];
function sleepLanes(s) {
  if (!s.stages?.length) return '';
  const t = (x) => new Date(x).getTime();
  const start = t(s.stages[0].start), end = t(s.wake), span = Math.max(1, end - start);
  return `<div class="hyp">${LANES.map(([stage, label, color]) => `<div class="lane" style="--c:${color}"><span><b>${label}</b> ${hm(s[`${stage}_min`])}</span><div>${
    s.stages.map((x, i) => (x.stage === stage ? `<i style="left:${(((t(x.start) - start) / span) * 100).toFixed(2)}%;width:${Math.max(0.6, ((t(s.stages[i + 1]?.start ?? s.wake) - t(x.start)) / span) * 100).toFixed(2)}%"></i>` : '')).join('')
  }</div></div>`).join('')}</div>`;
}

function sleepHalf(rec) {
  if (!rec) return '';
  const s = rec.sleep;
  if (!s) return '<div><h3>Sleep</h3><b class="huge">–</b><p>The band has no sleep stored for this day. Sync here before you open NoiseFit, which clears it.</p></div>';
  const notes = [`${tm(s.bedtime)} to ${tm(s.wake)}`, s.score != null && `score ${s.score}`, s.efficiency != null && `${s.efficiency}% efficient`, s.latency_min != null && `asleep in ${s.latency_min} min`];
  return `<div><h3>Sleep</h3><b class="huge">${hm(s.total_min)}</b><p>${esc(notes.filter(Boolean).join(', '))}</p>${sleepLanes(s)}</div>`;
}

const SIGNALS = [ // metric, name, unit, decimals, show the newest reading instead of the average
  [4, 'Blood oxygen', '%', 0], [27, 'HRV in sleep', 'ms', 0], [22, 'Stress', '', 0], [21, 'Body battery', '%', 0, true],
  [8, 'Skin temperature', '°C', 1], [19, 'Breathing rate', 'per min', 0], [23, 'Band battery', '%', 0, true],
];
function signal(recs, [metric, name, unit, digits, newest]) {
  const samples = recs[metric]?.samples, s = sampleStats(samples);
  if (!s) return '';
  return `<div class="signal"><div><h3>${name}</h3><p>${newest ? 'newest' : 'average'}, ${num(s.min, digits)} to ${num(s.max, digits)} in the day</p></div>
    <b class="sigv">${num(newest ? s.latest : s.avg, digits)}<small>${unit}</small></b>
    <svg viewBox="0 0 144 100" preserveAspectRatio="none" aria-hidden="true"><path d="${stitchPath(stitches(samples), 4, 96)}"/></svg></div>`;
}

function extraRows(recs, files) {
  const rows = [
    ...(recs[20]?.workouts ?? []).map((w) => [`Workout: ${w.kind}`, `${tm(w.start)}, ${w.duration_s == null ? '–' : Math.round(w.duration_s / 60)} min, ${num(w.steps)} steps, ${w.kcal ?? '–'} kcal`]),
    ...(recs[16]?.naps ?? []).map((n) => ['Nap', `${tm(n.start)} to ${tm(n.end)}, ${hm(n.total_min)}`]),
    ...files.map((f) => [`Heartbeat file: ${f.name}`, `${f.beats == null ? `${num(f.size)} bytes` : `${num(f.beats)} beats`}, ${f.complete ? 'complete' : 'partial'}`]),
  ];
  return rows.length ? `<div class="rows">${rows.map(([a, b]) => `<div><b>${esc(a)}</b><span>${esc(b)}</span></div>`).join('')}</div>` : '';
}

/** Everything below the day strip: steps, sleep, signals, workouts and heartbeat files. */
export function renderVisualData(history, day) {
  const recs = dayRecords(history, day);
  const halves = stepsHalf(recs) + sleepHalf(recs[15]);
  const signals = SIGNALS.map((s) => signal(recs, s)).join('');
  return `${halves ? `<div class="halves">${halves}</div>` : ''}${signals ? `<div class="signals">${signals}</div>` : ''}${extraRows(recs, Object.values(history.files || {}))}`;
}

// ---------- firmware ----------
const AUDIT_LABELS = {
  changed: ['Changed since 1.4.4', 'badge-blue'],
  verified: ['Working', 'badge-green'],
  checked: ['Read', ''],
  warning: ['Needs a look', 'badge-warn'],
  pending: ['Not checked', ''],
};

/** Settings the band answered in the last read. */
export function renderSettings(probes) {
  if (!probes?.results?.length) return '';
  return `<section class="panel"><div class="panel-head"><h3>Band settings</h3><small class="muted">read ${esc(tm(probes.at))}</small></div>
    <div class="pills">${probes.results.map((p) => `<span>${esc(p.name)} <b>${esc(decodeProbeEntry(p).summary)}</b></span>`).join('')}</div></section>`;
}

/** NoiseFit's 1.4.5 release notes, each checked against the 1.4.4 logs and what this band reports. */
export function renderFirmwareAuditVisual(audit) {
  const rows = audit.items.map((item) => {
    const [label, cls] = AUDIT_LABELS[item.status] || AUDIT_LABELS.pending;
    return `<div class="audit-item">
      <div class="audit-top"><div><b>${esc(item.title)}</b><span class="muted">${esc(item.promise)}</span></div><span class="audit-badge ${cls}">${esc(label)}</span></div>
      <div class="audit-cols"><div><small>Your band now</small><p>${esc(item.liveCheck)}</p></div><div><small>On 1.4.4</small><p>${esc(item.baseline144)}</p></div></div>
    </div>`;
  }).join('');
  return `<section class="panel"><div class="panel-head"><h3>Firmware 1.4.5 check</h3>
      <span class="audit-badge ${audit.updatedTo145 ? 'badge-green' : audit.liveFw ? 'badge-warn' : ''}">${audit.liveFw ? `Your band: ${esc(audit.liveFw)}` : 'No band read yet'}</span></div>
    <div class="pills"><span>Working or changed <b>${audit.counts.verified + audit.counts.changed} of ${audit.items.length}</b></span>
      <span>Settings answered <b>${audit.appNotes.supportedProbeCount} of ${audit.appNotes.probeCount}</b></span></div>
    ${rows}</section>`;
}
