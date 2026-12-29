// Short Technical Protocol view: concise protocol connection spec, metric ledger,
// file summary, and compact live TX/RX frame feed for developers.
import { dayRecords, sampleStats } from './store.js';
import { esc, hm } from './ui.js';

const ORDER = [0, 15, 16, 2, 27, 21, 22, 4, 19, 8, 17, 20, 14, 18, 11, 12, 23, 25, 26];

const WIRE_FORMAT = {
  0: 'SEDailyData · 24×u16 BE',
  2: 'f9→f3 · u8 @ 30s + rhr f6',
  4: 'f9→f3 · u8 @ 5m',
  8: 'f9→f3 · u16 BE × 0.01°C',
  11: 'f9→f3 · u8 @ 1h',
  12: 'f9→f3 · u8 @ 1h',
  14: 'f9→f2 · u8 @ 5m',
  15: 'SERingSleepResultData',
  16: 'SERingSleepNapData',
  17: 'SERingHealthScoreData',
  18: 'f9→f2 · u8 @ 5m',
  19: 'f9→f2 · u8 @ 5m',
  20: 'SEAutoActiveSportData',
  21: 'f9→f3 · u8 @ 15m',
  22: 'f9→f3 · u8 @ 5m',
  23: 'f9→f3 · u8 @ 1h',
  27: 'f9→f2 · u8 @ 30s',
};

function shortSummary(rec) {
  if (rec.metric === 0) {
    const t = rec.totals || {};
    return `steps=${t.steps ?? '–'} · dist=${t.distance_m ?? '–'}m · kcal=${t.calories ?? '–'} (active ${t.active_calories ?? '–'})`;
  }
  if (rec.metric === 15) {
    const s = rec.sleep;
    if (!s) return 'exsit_sleep=0 (empty)';
    return `${hm(s.total_min)} · score=${s.score ?? '–'} · eff=${s.efficiency ?? '–'}% · D=${hm(s.deep_min)} L=${hm(s.light_min)} R=${hm(s.rem_min)} · ${s.stages?.length ?? 0} stages`;
  }
  if (rec.metric === 16) return `${rec.naps?.length ?? 0} nap(s)`;
  if (rec.metric === 20) {
    if (!rec.workouts?.length) return '0 workouts';
    return rec.workouts.map((w) => `${w.kind} ${w.duration_s ?? 0}s (${w.steps ?? 0} steps)`).join('; ');
  }
  if (rec.metric === 17) return `score=${rec.health_score ?? '–'} · sedentary=${hm(rec.sedentary_min)}`;
  const s = sampleStats(rec.samples, rec.metric === 8 ? 65535 : 255);
  if (!s) return `0/${rec.samples?.length ?? 0} valid`;
  const rhr = rec.resting_hr ? ` · rhr=${rec.resting_hr}` : '';
  const cad = rec.interval_s ? `@${rec.interval_s}s` : '';
  return `${s.count}/${s.total} ${cad} · min=${s.min} avg=${s.avg} max=${s.max}${rhr}`;
}

/** Concise protocol connection overview for developers. */
export function renderProtocolSummary({ connected, deviceName, live, frameCount }) {
  return `<section class="card panel tech-spec">
    <div class="panel-head"><h3>Protocol Connection Summary</h3><span class="tech-tag">${connected ? 'BLE ACTIVE' : 'IDLE'} · ${frameCount} frames</span></div>
    <div class="spec-grid">
      <div><small>Bands & Scan Filters</small><code>Noise_REP_* / Luna* / LUNA* (R1)</code></div>
      <div><small>GATT Service (807f)</small><code>16186f00-0000-1000-8000-00807f9b34fb</code></div>
      <div><small>Characteristics</small><code>6f01 Notify/ACK · 6f02 Cmd/ACK · 6f03 Sport</code></div>
      <div><small>Transport Framing</small><code>[00 00 00 00 n] ↔ [00 00 01 01/00] · ≤242 B</code></div>
      <div><small>Active Link / Auth</small><code>${esc(deviceName || 'Unpaired')} · Cleartext (No PIN) · ${live ? '164 Live ON' : '420 10s Poll'}</code></div>
      <div><small>Safety Policy</small><code>Read-only allowlist (115, 121, 123 blocked)</code></div>
    </div>
  </section>`;
}

/** Short Technical Format view: compact per-command ledger + files + live short frame trace. */
export function renderShortTech(history, day, frames = [], live = null) {
  const recs = Object.values(dayRecords(history, day))
    .sort((a, b) => ORDER.indexOf(a.metric) - ORDER.indexOf(b.metric));
  const files = Object.values(history.files || {});

  const liveRow = live ? `<div class="tech-live">
    <code>cmd=165 SEBasicData</code>
    <span>steps=${live.steps ?? '–'} · hr=${live.heart_rate ?? '–'} · spo2=${live.spo2 ?? '–'} · stress=${live.stress ?? '–'} · kcal=${live.calories ?? '–'} · batt=${live.battery ?? '–'}%</span>
  </div>` : '';

  const rows = recs.map((r) => `<tr>
    <td data-label="Cmd"><code>113 m=${r.metric}</code></td>
    <td data-label="Metric"><b>${esc(r.name)}</b></td>
    <td data-label="Wire format" class="muted">${esc(WIRE_FORMAT[r.metric] || `u8 @ ${r.interval_s || '?'}s`)}</td>
    <td data-label="Decoded">${esc(shortSummary(r))}</td>
  </tr>`).join('');

  const fileRows = files.map((f) => `<tr>
    <td data-label="Cmd"><code>4097</code></td>
    <td data-label="File"><b>${esc(f.name)}</b></td>
    <td data-label="Transfer" class="muted">${f.chunks ?? '?'} chunks · ${f.size} B · ${f.complete ? 'complete' : 'incomplete'}</td>
    <td data-label="Decoded">${f.beats != null ? `${f.beats} beats (u16 LE 1 Hz)` : 'binary blob'}</td>
  </tr>`).join('');

  const frameLines = frames.slice(0, 25).map((f) => {
    const t = new Date(f.t).toLocaleTimeString([], { hour12: false });
    return `<div class="fline ${f.dir}"><b>${t}</b> <em>${f.dir.toUpperCase()}</em> <code>${esc(f.name)} (${f.type ?? '?'})</code> <span>${esc(f.note)}</span></div>`;
  }).join('') || '<p class="muted small">No BLE frames exchanged yet in this session.</p>';

  return `<section class="card panel">
    <div class="panel-head"><h3>Decoded Data Summary</h3><small class="muted">${esc(day || 'No day')}</small></div>
    ${liveRow}
    ${(rows || fileRows)
      ? `<div class="table-wrap"><table class="tech-table">
          <thead><tr><th>Cmd</th><th>Metric / File</th><th>Wire Format</th><th>Short Decoded Summary</th></tr></thead>
          <tbody>${rows}${fileRows}</tbody>
        </table></div>`
      : '<p class="muted small">No synced records yet.</p>'}
  </section>
  <section class="card panel">
    <div class="panel-head"><h3>Live Packet Trace</h3><small class="muted">Latest ${Math.min(frames.length, 25)} frames</small></div>
    <div class="trace-list">${frameLines}</div>
  </section>`;
}

export const renderRaw = (h) => {
  const days = [...new Set(Object.values(h.records || {}).map((r) => r.date.slice(0, 10)))].sort().reverse();
  return days[0] ? renderShortTech(h, days[0], []) : '<p class="muted">Nothing synced yet.</p>';
};

export const fileList = (h) => Object.values(h.files || {})
  .map((f) => `<li>${esc(f.name)} <span class="muted">${f.size} B, ${f.chunks ?? '?'} chunks${f.complete === false ? ' (INCOMPLETE)' : ''}${f.beats != null ? `, ${f.beats} beats` : ''}</span></li>`)
  .join('') || '<li class="muted">none</li>';

/** Short Technical Format table for the Firmware v1.4.4 -> v1.4.5 audit & probe registers. */
export function renderFirmwareAuditTech(audit) {
  const rows = audit.items.map((item) => `<tr>
    <td data-label="Update area"><b>${esc(item.title)}</b><br><span class="muted">${esc(item.status.toUpperCase())}</span></td>
    <td data-label="BLE cmds"><code>${esc(item.cmds)}</code></td>
    <td data-label="Live cross-check">${esc(item.liveCheck)}</td>
  </tr>`).join('');

  const probeRows = (audit.probeList || []).map((p) => `<tr>
    <td data-label="Cmd"><code>${p.id}</code></td>
    <td data-label="Register"><b>${esc(p.name)}</b></td>
    <td data-label="Decoded reply">${esc(p.summary)}</td>
  </tr>`).join('');

  return `<section class="card panel anim-in">
    <div class="panel-head">
      <h3>Firmware Diff Summary (1.4.4 → ${esc(audit.liveFw || '1.4.5')})</h3>
      <span class="tech-tag">${audit.appNotes.newlySupported.length ? `NEW CMDS: ${audit.appNotes.newlySupported.join(',')}` : 'READ-ONLY DIFF'}</span>
    </div>
    <div class="table-wrap"><table class="tech-table">
      <thead><tr><th>Update Area</th><th>BLE Cmds</th><th>Live Cross-Check Result</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    ${probeRows ? `<details class="drawer"><summary>Decoded Probe Registers (${audit.probeList.length} GET cmds)</summary>
      <div class="table-wrap"><table class="tech-table">
        <thead><tr><th>Cmd</th><th>Register</th><th>Decoded Reply</th></tr></thead>
        <tbody>${probeRows}</tbody>
      </table></div>
    </details>` : ''}
  </section>`;
}
