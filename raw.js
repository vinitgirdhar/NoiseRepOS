// Device screen: raw per-day records (technical view, kept for debugging).
import { esc, hm } from './ui.js';

// Zeros are "no reading" on this band, never real values.
function stats(samples) {
  const v = (samples || []).filter((x) => x > 0);
  if (!v.length) return null;
  const avg = v.reduce((a, b) => a + b, 0) / v.length;
  return { min: Math.min(...v), avg: Math.round(avg * 10) / 10, max: Math.max(...v), n: v.length };
}
const t = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });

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

const ORDER = [0, 15, 16, 2, 27, 21, 22, 4, 19, 8, 17, 20, 14, 18, 11, 12, 23, 25, 26];

export function renderRaw(h) {
  const byDay = {};
  for (const r of Object.values(h.records)) (byDay[r.date.slice(0, 10)] ||= []).push(r);
  return Object.keys(byDay).sort().reverse().map((day) => {
    const recs = byDay[day].sort((a, b) => ORDER.indexOf(a.metric) - ORDER.indexOf(b.metric));
    return `<h2>${esc(day)}</h2><table>${recs.map(row).join('')}</table>`;
  }).join('') || '<p class="muted">Nothing synced yet.</p>';
}

export const fileList = (h) => Object.values(h.files).map((f) => `<li>${esc(f.name)} <span class="muted">${f.size} B, ${f.chunks ?? '?'} chunks${f.complete === false ? ' (INCOMPLETE)' : ''}${f.beats != null ? `, ${f.beats} beats` : ''}</span></li>`).join('') || '<li class="muted">none</li>';
