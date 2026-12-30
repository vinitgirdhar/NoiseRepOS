// Sync progress visual for the Noise REP sync.
// Only renderProgress touches the DOM; importing this module in Node is safe. Styles are in app.css.

const STEPS = [
  ['device', 'Device info'],
  ['index', 'Data index'],
  ['records', 'Health records'],
  ['controls', 'Workout list'],
  ['files', 'Beat files'],
  ['done', 'Done'],
];

let host = null;      // element last rendered into
let last = null;      // last info received
let timer = null;     // single 1 s ticker
let stageName = null; // stage currently being timed
let stageSince = 0;   // ms epoch when stageName first appeared (files cap, records ETA)
let runStart = null;  // startedAt of the current sync; a new run resets timing

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

const num = (v) => (Number.isFinite(v) ? v : 0);

function fmt(ms) {
  if (!Number.isFinite(ms)) return '--:--';
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function track(info, now) {
  if (info.stage !== stageName || info.startedAt !== runStart) {
    stageName = info.stage ?? null;
    stageSince = now;
    runStart = info.startedAt;
  }
}

function values(info, now) {
  const elapsed = Number.isFinite(info.startedAt) ? now - info.startedAt : NaN;
  const done = num(info.done);
  const total = num(info.total);
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const inStage = now - stageSince;
  const eta = done >= 2 && total > done ? fmt((inStage / done) * (total - done)) : '';
  const kb = (num(info.bytes) / 1024).toFixed(1);
  return {
    elapsed: fmt(elapsed),
    count: total > 0 ? `${done} / ${total}` : `${done}`,
    pct: `${pct}%`,
    barw: `${pct}%`,
    eta: eta ? `ETA ${eta}` : '',
    metric: info.metric ?? '',
    day: info.day ?? '',
    chunks: `${num(info.chunks)} ${info.chunks === 1 ? 'chunk' : 'chunks'} · ${kb} KB received`,
    file: info.file ?? '',
    cap: Number.isFinite(info.filesCapMs) ? fmt(info.filesCapMs - inStage) : '--:--',
    summary: `Synced in ${fmt(elapsed)} · ${num(info.records)} records · ${num(info.chunks)} ${info.chunks === 1 ? 'chunk' : 'chunks'} · ${num(info.beats)} beats`,
  };
}

function body(stage) {
  if (stage === 'records') {
    return '<div class="pv-card"><div class="pv-row"><span data-pv="count"></span><span data-pv="pct"></span></div>'
      + '<div class="pv-track"><div class="pv-fill" data-pvw="barw"></div></div>'
      + '<div class="pv-row pv-sub"><span data-pv="metric"></span><span data-pv="day"></span></div>'
      + '<div class="pv-row pv-sub"><span></span><span data-pv="eta"></span></div></div>';
  }
  if (stage === 'files') {
    return '<div class="pv-card"><div class="pv-track pv-indet"><div class="pv-fill"></div></div>'
      + '<div class="pv-row"><span data-pv="chunks"></span></div>'
      + '<div class="pv-row pv-sub"><span data-pv="file"></span></div>'
      + '<div class="pv-row pv-sub"><span>Stops by itself in <b data-pv="cap"></b></span>'
      + '<span class="pv-hint">usually ~13–25 chunks</span></div></div>';
  }
  if (stage === 'done') {
    return '<div class="pv-card pv-ok" data-pv="summary"></div>';
  }
  const step = STEPS.find(([k]) => k === stage);
  return `<div class="pv-card pv-sub">${esc(step ? step[1] : 'Working')}…</div>`;
}

function skeleton(info) {
  const idx = STEPS.findIndex(([k]) => k === info.stage);
  const finished = info.stage === 'done';
  const steps = STEPS.map(([, label], i) => {
    const cls = finished || i < idx ? 'pv-past' : i === idx ? 'pv-current' : 'pv-future';
    const mark = cls === 'pv-past' ? '✓' : String(i + 1);
    return `<li class="pv-step ${cls}"><span class="pv-dot">${mark}</span><span>${esc(label)}</span></li>`;
  }).join('');
  return `<ol class="pv-steps">${steps}</ol>${body(info.stage)}`
    + '<div class="pv-meta">Elapsed <span data-pv="elapsed"></span></div>';
}

function fill(el, vals) {
  for (const node of el.querySelectorAll('[data-pv]')) {
    if (node.dataset.pv in vals) node.innerHTML = esc(vals[node.dataset.pv]);
  }
  for (const node of el.querySelectorAll('[data-pvw]')) {
    if (node.dataset.pvw in vals) node.style.width = vals[node.dataset.pvw];
  }
}

function tick() {
  if (host && last) fill(host, values(last, Date.now()));
}

function startTimer() {
  if (!timer) timer = setInterval(tick, 1000);
}

function stopTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

export function renderProgress(el, info) {
  if (!info) {
    stopTimer();
    host = null;
    last = null;
    el.textContent = '';
    el.removeAttribute('data-pv-stage');
    return;
  }
  const now = Date.now();
  track(info, now);
  host = el;
  last = info;
  // Rebuild markup only when the stage changes so pulse/stripe animations are not restarted.
  const key = String(info.stage);
  if (el.getAttribute('data-pv-stage') !== key) {
    el.innerHTML = skeleton(info);
    el.setAttribute('data-pv-stage', key);
  }
  fill(el, values(info, now));
  if (info.stage === 'done') stopTimer();
  else startTimer();
}
