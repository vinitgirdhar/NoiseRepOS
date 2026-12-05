// Sync progress visual for the Noise REP sync.
// Only renderProgress touches the DOM; importing this module in Node is safe.

const STEPS = [
  ['device', 'Device info'],
  ['index', 'Data index'],
  ['records', 'Health records'],
  ['controls', 'Workout list'],
  ['files', 'Beat files'],
  ['done', 'Done'],
];

const CSS = `
.pv-steps{list-style:none;margin:0 0 12px;padding:0;display:grid;grid-template-columns:repeat(6,1fr);gap:4px}
.pv-step{display:flex;flex-direction:column;align-items:center;gap:4px;color:#636369;font-size:10.5px;font-weight:500;text-align:center;line-height:1.2}
.pv-dot{width:22px;height:22px;border-radius:50%;border:1px solid rgba(60,60,67,.18);background:#fff;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;transition:all .25s ease}
.pv-past{color:#1d1d1f}
.pv-past .pv-dot{background:#34c759;border-color:#34c759;color:#fff}
.pv-current{color:#1d1d1f;font-weight:600}
.pv-current .pv-dot{background:#0071e3;border-color:#0071e3;color:#fff;animation:pv-pulse 1.5s ease-in-out infinite}
.pv-future{opacity:.55}
.pv-card{background:#f5f5f7;border:1px solid rgba(60,60,67,.10);border-radius:12px;padding:11px 13px;font-size:13px;color:#1d1d1f;margin-bottom:6px}
.pv-row{display:flex;justify-content:space-between;gap:8px;align-items:baseline;flex-wrap:wrap}
.pv-sub{color:#52525b;font-size:12px;margin-top:4px}
.pv-track{height:6px;background:rgba(60,60,67,.12);border-radius:99px;overflow:hidden;margin:8px 0}
.pv-fill{height:100%;width:0;background:linear-gradient(90deg,#0071e3,#34c759);border-radius:99px;transition:width .35s cubic-bezier(.22,1,.36,1)}
.pv-indet .pv-fill{width:100%;background:repeating-linear-gradient(45deg,#0071e3 0 8px,#5ac8fa 8px 16px);background-size:23px 23px;animation:pv-stripes 1s linear infinite}
.pv-meta{color:#636369;font-size:12px;text-align:right;margin-top:4px}
.pv-ok{color:#248a3d;font-weight:650;background:rgba(52,199,89,.12);border-color:rgba(52,199,89,.28)}
.pv-hint{color:#636369}
@keyframes pv-pulse{0%,100%{box-shadow:0 0 0 0 rgba(0,113,227,.38)}50%{box-shadow:0 0 0 6px rgba(0,113,227,0)}}
@keyframes pv-stripes{to{background-position:23px 0}}
@media (prefers-reduced-motion: reduce){.pv-current .pv-dot,.pv-indet .pv-fill{animation:none}.pv-fill{transition:none}}
`;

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
    chunks: `${num(info.chunks)} chunks · ${kb} KB received`,
    file: info.file ?? '',
    cap: Number.isFinite(info.filesCapMs) ? fmt(info.filesCapMs - inStage) : '--:--',
    summary: `Synced in ${fmt(elapsed)} · ${num(info.records)} records · ${num(info.chunks)} chunks · ${num(info.beats)} beats`,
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
      + '<div class="pv-row pv-sub"><span>Cap in <b data-pv="cap"></b></span>'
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

function ensureCss() {
  if (document.getElementById('progress-view-css')) return;
  const style = document.createElement('style');
  style.id = 'progress-view-css';
  style.textContent = CSS;
  document.head.appendChild(style);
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
  ensureCss();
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
