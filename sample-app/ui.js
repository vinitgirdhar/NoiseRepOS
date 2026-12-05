// Visual format renderer for Noise REP & Luna Band data + BLE protocol connection pipeline.
// Pure functions returning HTML strings (safe to import and unit-test in Node).
import { decodeProbeEntry } from './noise.js';
import { activeMinutes, dayRecords, sampleStats } from './store.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const hm = (m) => (m == null ? '–' : `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m`);
export const tm = (t) => (t == null ? '–' : new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
export const num = (v, d = 0) => (v == null ? '–' : Number(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }));

let chartUid = 0;

const PIPELINE_STEPS = [
  { id: 'scan', title: '1. Discover', sub: 'Noise_REP_* / Luna*' },
  { id: 'gatt', title: '2. GATT Link', sub: 'Cleartext · No PIN' },
  { id: 'service', title: '3. Service', sub: '16186f00 (807f)' },
  { id: 'notify', title: '4. Notify CCCD', sub: '6f01 · 6f02 · 6f03' },
  { id: 'ready', title: '5. SEWear Sync', sub: 'Chunked ≤242 B' },
];

const STEP_RANK = {
  idle: -1,
  disconnected: -1,
  scan: 0,
  gatt: 1,
  service: 2,
  'notify-6f01': 3,
  'notify-6f02': 3,
  'notify-6f03': 3,
  ready: 4,
  syncing: 4,
};

/** Visual 5-stage BLE protocol pipeline showing how the app connects to the band. */
export function renderPipeline(step, connected, deviceName) {
  const rank = connected ? 4 : (STEP_RANK[step] ?? -1);
  const pct = connected ? 100 : rank < 0 ? 0 : Math.round(((rank + 0.6) / PIPELINE_STEPS.length) * 100);
  return `<div class="pipe-head">
      <span class="pipe-title">BLE Protocol Connection Pipeline</span>
      <span class="pipe-target">${deviceName ? esc(deviceName) : 'Noise REP & Luna Band (Model R1)'}</span>
    </div>
    <div class="pipe-track" aria-hidden="true"><i style="--pct:${pct}%"></i></div>
    <ol class="pipe">${PIPELINE_STEPS.map((s, i) => {
    const cls = connected
      ? 'done'
      : rank < 0 ? 'idle' : i < rank ? 'done' : i === rank ? 'active' : 'idle';
    const badge = cls === 'done' ? '✓' : String(i + 1);
    return `<li class="pipe-step ${cls}">
      <span class="pipe-dot">${badge}</span>
      <div><b>${esc(s.title)}</b><small>${esc(s.sub)}</small></div>
    </li>`;
  }).join('')}</ol>`;
}

/** Visual hardware identity strip populated from cmd 32 / 165 / 420. */
export function renderDeviceStrip(history, live, worn, connected) {
  const d = history.device;
  const batt = live?.battery ?? (d?.battery ?? null);
  const wearLabel = worn === true ? 'On wrist' : worn === false ? 'Off wrist' : '–';
  const last = history.lastSync ? new Date(history.lastSync).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : 'Not synced yet';
  return `<div class="dev-grid">
    <div class="dev-item"><small>Band</small><b>${d ? `${esc(d.model || 'R1')} · fw ${esc(d.firmware || '–')}` : (connected ? 'Connected (syncing…)' : 'No band synced')}</b></div>
    <div class="dev-item"><small>MAC</small><b>${d ? `${esc(d.mac || '–')}` : '–'}</b></div>
    <div class="dev-item"><small>Battery</small><b>${batt != null ? `${batt}%` : '–'}</b></div>
    <div class="dev-item"><small>Wear (420)</small><b>${esc(wearLabel)}</b></div>
    <div class="dev-item"><small>Last Sync</small><b>${esc(last)}</b></div>
  </div>`;
}

/** Sparkline SVG for continuous vitals arrays (zeros excluded). */
function sparklineSvg(samples, color, invalid = 255) {
  const pts = (samples || []).map((v, i) => (v > 0 && v !== invalid ? [i, v] : null)).filter(Boolean);
  const w = 180, h = 48, pad = 4;
  if (pts.length < 2) {
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" class="spark-empty"/></svg>`;
  }
  const n = Math.max(1, (samples?.length || 1) - 1);
  const ys = pts.map(([, v]) => v);
  const lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const x = (i) => pad + (i / n) * (w - pad * 2);
  const y = (v) => h - pad - ((v - lo) / span) * (h - pad * 2);
  let d = '', prevIdx = -10;
  const gap = Math.max(2, Math.floor((samples?.length || 1) / 36));
  for (const [i, v] of pts) {
    d += `${i - prevIdx <= gap ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    prevIdx = i;
  }
  const [lx, ly] = [x(pts.at(-1)[0]), y(pts.at(-1)[1])];
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true">
    <path class="spark-path" pathLength="1" d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="3.5" fill="${color}"/>
  </svg>`;
}

/** 24-hour steps bar chart SVG (Metric 0 hourly channels). */
function stepsBarSvg(hourly) {
  if (!hourly?.length) return '';
  const w = 360, h = 92, max = Math.max(1, ...hourly), bw = w / 24;
  const grid = `<line x1="0" y1="${h - 1}" x2="${w}" y2="${h - 1}" stroke="rgba(60,60,67,0.12)" stroke-width="1"/>
    <line x1="0" y1="${Math.round(h / 2)}" x2="${w}" y2="${Math.round(h / 2)}" stroke="rgba(60,60,67,0.06)" stroke-dasharray="3 3" stroke-width="1"/>`;
  const bars = hourly.slice(0, 24).map((v, i) => {
    const bh = Math.max(v > 0 ? 4 : 2, (v / max) * (h - 14));
    const fill = v > 0 ? '#ff9500' : 'rgba(60,60,67,0.10)';
    return `<rect class="bar-rect" style="animation-delay:${i * 14}ms" x="${(i * bw + 2).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${(bw - 4).toFixed(1)}" height="${bh.toFixed(1)}" rx="3.5" fill="${fill}"><title>${String(i).padStart(2, '0')}:00 — ${v} steps</title></rect>`;
  }).join('');
  return `<svg class="barchart" viewBox="0 0 ${w} ${h}" aria-hidden="true">${grid}${bars}</svg>
    <div class="axis"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:00</span></div>`;
}

/** 24-hour HR waveform SVG (Metric 2 samples). */
function hrChartSvg(samples) {
  const pts = (samples || []).map((v, i) => (v > 0 && v < 255 ? [i, v] : null)).filter(Boolean);
  if (pts.length < 2) return '';
  const id = `hrg${chartUid++}`;
  const w = 360, h = 96, pad = 4, n = Math.max(1, samples.length - 1);
  const ys = pts.map(([, v]) => v), lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const x = (i) => pad + (i / n) * (w - pad * 2);
  const y = (v) => h - pad - ((v - lo) / span) * (h - pad * 2);
  let d = '', prev = -100;
  for (const [i, v] of pts) {
    d += `${i - prev <= 20 ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    prev = i;
  }
  const area = `${d}L${x(pts.at(-1)[0]).toFixed(1)},${h}L${x(pts[0][0]).toFixed(1)},${h}Z`;
  return `<svg class="hrchart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ff3b30" stop-opacity=".16"/><stop offset="100%" stop-color="#ff3b30" stop-opacity="0"/></linearGradient></defs>
    <path d="${area}" fill="url(#${id})"/>
    <path class="hr-path" pathLength="1" d="${d}" fill="none" stroke="#ff3b30" stroke-width="1.8" vector-effect="non-scaling-stroke"/>
  </svg><div class="axis"><span>00:00</span><span>Range ${lo}–${hi} bpm</span><span>23:59</span></div>`;
}

/** 4-lane sleep hypnogram from Metric 15 stages. */
function hypnogramSvg(stages, wakeIso) {
  if (!stages?.length) return '';
  const lanes = ['awake', 'rem', 'light', 'deep'];
  const col = { awake: '#ff9500', rem: '#5ac8fa', light: '#007aff', deep: '#5856d6' };
  const t = (s) => (typeof s === 'number' ? s : Date.parse(s));
  const start = t(stages[0].start), end = t(wakeIso) || t(stages.at(-1).start) + 300000;
  const span = Math.max(1, end - start);
  return `<div class="hyp">${stages.map((s, i) => {
    const a = t(s.start), b = i + 1 < stages.length ? t(stages[i + 1].start) : end;
    const lane = Math.max(0, lanes.indexOf(s.stage));
    return `<i title="${esc(s.stage)} ${tm(a)}" style="left:${((a - start) / span) * 100}%;width:${Math.max(0.6, ((b - a) / span) * 100)}%;top:${lane * 25}%;background:${col[s.stage] || '#8e8e93'};animation-delay:${Math.min(i * 15, 250)}ms"></i>`;
  }).join('')}</div><div class="axis"><span>${tm(start)}</span><span>Awake · REM · Light · Deep</span><span>${tm(end)}</span></div>`;
}

function vitalCard({ title, unit, stats, samples, color, invalid = 255, extra = '' }) {
  const val = stats ? `${num(stats.avg, unit === '°C' ? 1 : 0)}` : '–';
  const sub = stats ? `min ${stats.min} · max ${stats.max} · ${stats.count} pts` : 'No readings on band';
  return `<div class="vcard card">
    <div class="vtop"><span>${esc(title)}</span><small>${esc(sub)}</small></div>
    <div class="vmid"><b>${esc(val)}<small>${stats ? esc(unit) : ''}</small></b>${extra}</div>
    ${sparklineSvg(samples, color, invalid)}
  </div>`;
}

/** Main Visual Format view: clean visual charts & cards for all band data (no technical raw dumps). */
export function renderVisualData(history, day, live) {
  const recs = dayRecords(history, day);
  const act = recs[0];
  const hrRec = recs[2];
  const spo2Rec = recs[4];
  const tempRec = recs[8];
  const standRec = recs[11];
  const moveRec = recs[14];
  const sleepRec = recs[15]?.sleep;
  const napRec = recs[16]?.naps || [];
  const hsRec = recs[17];
  const respRec = recs[19];
  const woRec = recs[20]?.workouts || [];
  const bbRec = recs[21];
  const stressRec = recs[22];
  const batRec = recs[23];
  const hrvRec = recs[27];

  const hasAny = Object.keys(recs).length > 0 || Object.keys(history.files || {}).length > 0 || !!live;
  if (!hasAny) {
    return `<section class="empty card anim-in">
      <div class="empty-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="m7 7 10 10-5 5V2l5 5L7 17"/>
        </svg>
      </div>
      <h3>No band data loaded yet</h3>
      <p class="muted">Tap <b>Connect Band</b> above to pair with your Noise REP or Luna Band over BLE and pull live and historical data automatically.</p>
    </section>`;
  }

  const liveHtml = live ? `<section class="card panel anim-in">
    <div class="panel-head"><span class="live-pill"><i class="pulse-dot"></i>Live Stream (165)</span><small class="muted">${tm(live.at)}</small></div>
    <div class="stat-grid">
      <div class="stat"><span>Heart Rate</span><b>${live.heart_rate ?? '–'}<small> bpm</small></b></div>
      <div class="stat"><span>SpO₂</span><b>${live.spo2 ?? '–'}<small> %</small></b></div>
      <div class="stat"><span>Stress</span><b>${live.stress ?? '–'}<small> /100</small></b></div>
      <div class="stat"><span>Steps</span><b>${num(live.steps)}</b></div>
      <div class="stat"><span>Calories</span><b>${num(live.calories)}<small> kcal</small></b></div>
      <div class="stat"><span>Battery</span><b>${live.battery ?? '–'}<small> %</small></b></div>
    </div>
  </section>` : '';

  const actStats = act?.totals || {};
  const actMin = activeMinutes(moveRec);
  const standHrs = standRec?.samples ? standRec.samples.filter((v) => v > 0).length : null;
  const activityHtml = act ? `<section class="card panel anim-in">
    <div class="panel-head"><h3>Daily Activity</h3><small class="muted">${esc(day)}</small></div>
    <div class="stat-grid">
      <div class="stat"><span>Steps</span><b>${num(actStats.steps)}</b></div>
      <div class="stat"><span>Distance</span><b>${actStats.distance_m != null ? (actStats.distance_m / 1000).toFixed(2) : '–'}<small> km</small></b></div>
      <div class="stat"><span>Total Energy</span><b>${num(actStats.calories)}<small> kcal</small></b></div>
      <div class="stat"><span>Active Energy</span><b>${num(actStats.active_calories)}<small> kcal</small></b></div>
      <div class="stat"><span>Active Time</span><b>${actMin != null ? `${actMin}` : '–'}<small> min</small></b></div>
      <div class="stat"><span>Standing · Score</span><b>${standHrs ?? '–'}h · ${hsRec?.health_score ?? '–'}</b></div>
    </div>
    ${stepsBarSvg(act.channels?.steps)}
  </section>` : '';

  const hrStats = sampleStats(hrRec?.samples, 255);
  const hrHtml = hrRec ? `<section class="card panel anim-in">
    <div class="panel-head"><h3>Heart Rate (24h)</h3><small class="muted">${hrStats ? `${hrStats.count} readings` : 'no readings'}</small></div>
    <div class="pill-row">
      <span class="pill">Resting: <b>${hrRec.resting_hr ?? '–'}</b> bpm</span>
      <span class="pill">Average: <b>${hrStats?.avg ?? '–'}</b> bpm</span>
      <span class="pill">Min / Max: <b>${hrStats ? `${hrStats.min}–${hrStats.max}` : '–'}</b> bpm</span>
    </div>
    ${hrChartSvg(hrRec.samples)}
  </section>` : '';

  const sleepHtml = sleepRec ? `<section class="card panel anim-in">
    <div class="panel-head"><h3>Sleep Stages (GoMore)</h3><small class="muted">${tm(sleepRec.bedtime)} → ${tm(sleepRec.wake)}</small></div>
    <div class="stat-grid">
      <div class="stat"><span>Asleep</span><b>${hm(sleepRec.total_min)}</b></div>
      <div class="stat"><span>Score</span><b>${sleepRec.score ?? '–'}</b></div>
      <div class="stat"><span>Efficiency</span><b>${sleepRec.efficiency ?? '–'}<small>%</small></b></div>
      <div class="stat"><span>Deep / REM</span><b>${hm(sleepRec.deep_min)} / ${hm(sleepRec.rem_min)}</b></div>
      <div class="stat"><span>Light / Awake</span><b>${hm(sleepRec.light_min)} / ${hm(sleepRec.awake_min)}</b></div>
      <div class="stat"><span>Latency</span><b>${hm(sleepRec.latency_min)}</b></div>
    </div>
    ${hypnogramSvg(sleepRec.stages, sleepRec.wake)}
  </section>` : (recs[15] ? `<section class="card panel anim-in">
    <div class="panel-head"><h3>Sleep</h3><small class="muted">${esc(day)}</small></div>
    <p class="muted small">Band reported no sleep stored for this date (sync before opening NoiseFit / Luna app so records are not cleared).</p>
  </section>` : '');

  const spo2S = sampleStats(spo2Rec?.samples);
  const tempS = sampleStats(tempRec?.samples, 65535);
  const stressS = sampleStats(stressRec?.samples);
  const bbS = sampleStats(bbRec?.samples);
  const respS = sampleStats(respRec?.samples);
  const hrvS = sampleStats(hrvRec?.samples);
  const batS = sampleStats(batRec?.samples);

  const vitalsGrid = `<section class="vgrid">
    ${vitalCard({ title: 'SpO₂', unit: '%', stats: spo2S, samples: spo2Rec?.samples, color: '#0090c1' })}
    ${vitalCard({ title: 'Skin Temp', unit: '°C', stats: tempS, samples: tempRec?.samples, color: '#e07100', invalid: 65535 })}
    ${vitalCard({ title: 'Stress', unit: '/100', stats: stressS, samples: stressRec?.samples, color: '#ff9500',
      extra: stressS ? `<div class="bar-mini"><i style="width:${Math.min(100, stressS.latest)}%;background:#ff9500"></i></div>` : '' })}
    ${vitalCard({ title: 'Body Battery', unit: '%', stats: bbS, samples: bbRec?.samples, color: '#248a3d',
      extra: bbS ? `<div class="bar-mini"><i style="width:${Math.min(100, bbS.latest)}%;background:#34c759"></i></div>` : '' })}
    ${vitalCard({ title: 'Resp Rate', unit: 'brpm', stats: respS, samples: respRec?.samples, color: '#5856d6' })}
    ${vitalCard({ title: 'Sleep HRV', unit: 'ms', stats: hrvS, samples: hrvRec?.samples, color: '#af52de' })}
    ${batRec ? vitalCard({ title: 'Band Battery', unit: '%', stats: batS, samples: batRec.samples, color: '#0071e3' }) : ''}
  </section>`;

  const files = Object.values(history.files || {});
  const extrasHtml = (woRec.length || napRec.length || files.length) ? `<section class="card panel anim-in">
    <div class="panel-head"><h3>Workouts, Naps &amp; RRI Files</h3></div>
    <div class="list-cards">
      ${woRec.map((w) => `<div class="mini-row"><b>Workout · ${esc(w.kind)}</b><span>${tm(w.start)} · ${w.duration_s != null ? Math.round(w.duration_s / 60) + ' min' : '–'} · ${num(w.steps)} steps · ${w.kcal ?? '–'} kcal</span></div>`).join('')}
      ${napRec.map((n) => `<div class="mini-row"><b>Nap</b><span>${tm(n.start)} → ${tm(n.end)} · ${hm(n.total_min)}</span></div>`).join('')}
      ${files.map((f) => `<div class="mini-row"><b>1 Hz RRI · ${esc(f.name)}</b><span>${f.beats != null ? `${num(f.beats)} beats` : `${num(f.size)} B`} · ${f.complete ? 'complete' : 'partial'}</span></div>`).join('')}
    </div>
  </section>` : '';

  const probes = history.probes?.results;
  const probesHtml = probes?.length ? `<section class="card panel anim-in">
    <div class="panel-head"><h3>Band Configuration Snapshot</h3><small class="muted">${tm(history.probes.at)}</small></div>
    <div class="probe-pills">${probes.map((p) => {
    const dec = decodeProbeEntry(p);
    return `<span class="pill">${esc(p.name)}: <b>${esc(dec.summary)}</b></span>`;
  }).join('')}</div>
  </section>` : '';

  return `${liveHtml}${activityHtml}${hrHtml}${sleepHtml}${vitalsGrid}${extrasHtml}${probesHtml}`;
}

const AUDIT_LABELS = {
  changed: ['Changed vs 1.4.4', 'badge-blue'],
  verified: ['Live Verified', 'badge-green'],
  checked: ['Probed', 'badge-neutral'],
  warning: ['Check Needed', 'badge-warn'],
  pending: ['Awaiting Band', 'badge-neutral'],
};

/** Visual Format card comparing NoiseFit Firmware v1.4.5 patch notes against the v1.4.4 baseline. */
export function renderFirmwareAuditVisual(audit) {
  const fwTag = audit.liveFw
    ? (audit.updatedTo145 ? `Live Band: v${esc(audit.liveFw)} ✓` : `Live Band: v${esc(audit.liveFw)}`)
    : 'Awaiting Live Band';
  const fwCls = audit.updatedTo145 ? 'badge-green' : audit.liveFw ? 'badge-warn' : 'badge-neutral';

  const rows = audit.items.map((item) => {
    const [lbl, cls] = AUDIT_LABELS[item.status] || AUDIT_LABELS.pending;
    return `<div class="audit-item">
      <div class="audit-top">
        <div>
          <b>${esc(item.title)}</b>
          <small class="muted">${esc(item.promise)}</small>
        </div>
        <span class="audit-badge ${cls}">${esc(lbl)}</span>
      </div>
      <div class="audit-cols">
        <div class="audit-box"><small>1.4.4 Baseline (Logs)</small><p>${esc(item.baseline144)}</p></div>
        <div class="audit-box live"><small>Current Band Cross-Check</small><p>${esc(item.liveCheck)}</p></div>
      </div>
    </div>`;
  }).join('');

  return `<section class="card panel anim-in">
    <div class="panel-head">
      <div><h3>Firmware 1.4.5 Audit</h3><small class="muted">Cross-checking NoiseFit patch notes vs verified v1.4.4 logs</small></div>
      <span class="audit-badge ${fwCls}">${fwTag}</span>
    </div>
    <div class="pill-row">
      <span class="pill">Baseline: <b>v${esc(audit.baselineFw)}</b></span>
      <span class="pill">Verified/Changed: <b>${audit.counts.verified + audit.counts.changed}/7</b></span>
      <span class="pill">Probes: <b>${audit.appNotes.supportedProbeCount}/${audit.appNotes.probeCount}</b> supported</span>
      <span class="pill">NoiseFit Min: <b>iOS 5.5.2+ · Android all</b></span>
    </div>
    <div class="audit-list">${rows}</div>
  </section>`;
}
