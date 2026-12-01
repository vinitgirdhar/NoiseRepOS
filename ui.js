// Small SVG/HTML components for the liquid-glass UI. Pure functions -> HTML strings.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const hm = (m) => (m == null ? '–' : `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m`);
export const tm = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const num = (v, d = 0) => (v == null ? '–' : Number(v).toLocaleString(undefined, { maximumFractionDigits: d }));

export const C = {
  green: '#34d399', yellow: '#fbbf24', red: '#fb7185', strain: '#60a5fa', sleep: '#a78bfa',
  hrv: '#2dd4bf', heart: '#fb7185', spo2: '#38bdf8', temp: '#f59e0b', stress: '#f472b6', muted: 'rgba(235,240,255,.45)',
};
export const recoveryColor = (v) => (v == null ? C.muted : v >= 67 ? C.green : v >= 34 ? C.yellow : C.red);
export const STAGE_COLOR = { awake: '#fbbf24', rem: '#38bdf8', light: '#818cf8', deep: '#6d28d9' };

let uid = 0;
/** Activity-style ring. `pct` 0..100 (null = empty track). */
export function ring({ pct, color, value, unit = '', label, size = 104, stroke = 10 }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, id = `g${uid++}`;
  const off = pct == null ? c : c * (1 - Math.max(0, Math.min(100, pct)) / 100);
  return `<div class="ring" style="--size:${size}px">
    <svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".65"/><stop offset="1" stop-color="${color}"/></linearGradient></defs>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-track" stroke-width="${stroke}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-arc" stroke="url(#${id})" stroke-width="${stroke}"
        stroke-dasharray="${c}" style="--c:${c};--off:${off}" transform="rotate(-90 ${size / 2} ${size / 2})" filter="drop-shadow(0 0 6px ${color}66)"/>
    </svg>
    <div class="ring-center"><b>${esc(value)}</b><small>${esc(unit)}</small></div>
    <div class="ring-label">${esc(label)}</div></div>`;
}

/** Sparkline with soft area; nulls break the line. */
export function sparkline(values, color, w = 120, h = 34) {
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => v != null);
  if (!pts.length) return `<svg class="spark" viewBox="0 0 ${w} ${h}"><line x1="0" y1="${h - 2}" x2="${w}" y2="${h - 2}" class="spark-empty"/></svg>`;
  const vs = pts.map(([, v]) => v), lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
  const x = (i) => (values.length < 2 ? w / 2 : (i / (values.length - 1)) * (w - 6) + 3);
  const y = (v) => h - 4 - ((v - lo) / span) * (h - 10);
  const d = pts.map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const id = `s${uid++}`, [li, lv] = pts.at(-1);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    ${pts.length > 1 ? `<path d="${d}L${x(pts.at(-1)[0])},${h}L${x(pts[0][0])},${h}Z" fill="url(#${id})"/>` : ''}
    <path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    <circle cx="${x(li)}" cy="${y(lv)}" r="2.6" fill="${color}"/></svg>`;
}

/** Vertical bars (hourly steps, trends). `labels` optional, same length. */
export function bars(values, color, { h = 90, labels = [], hi } = {}) {
  const max = hi ?? Math.max(1, ...values.map((v) => v ?? 0));
  return `<div class="bars" style="--h:${h}px">${values.map((v, i) => `<div class="bar-col"><div class="bar ${v == null ? 'bar-none' : ''}"
    style="height:${v ? Math.max(3, (v / max) * 100) : 3}%;background:${color}"></div>${labels[i] != null ? `<span>${esc(labels[i])}</span>` : ''}</div>`).join('')}</div>`;
}

/** Day line chart from [t, v] points over [start, end]; gaps > 10 min break the line. */
export function lineChart(points, color, { start, end, h = 120, w = 340 } = {}) {
  if (!points.length) return '<div class="empty">No readings yet</div>';
  const vs = points.map(([, v]) => v), lo = Math.min(...vs) - 5, hi = Math.max(...vs) + 5;
  const x = (t) => ((t - start) / (end - start)) * w, y = (v) => h - ((v - lo) / (hi - lo)) * h;
  let d = '', prev = null;
  for (const [t, v] of points) { d += `${prev && t - prev < 600000 ? 'L' : 'M'}${x(t).toFixed(1)},${y(v).toFixed(1)}`; prev = t; }
  return `<svg class="line" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>
    <div class="axis"><span>${tm(start)}</span><span>${Math.round(Math.min(...vs))}–${Math.round(Math.max(...vs))} bpm</span><span>${tm(end)}</span></div>`;
}

/** Hypnogram: stage blocks on 4 lanes (awake top, deep bottom). */
export function hypnogram(stages, end) {
  if (!stages?.length) return '<div class="empty">No stage data</div>';
  const lanes = ['awake', 'rem', 'light', 'deep'], start = Date.parse(stages[0].start) || stages[0].start, span = end - start;
  const blocks = stages.map((s, i) => {
    const t0 = Date.parse(s.start) || s.start, t1 = i + 1 < stages.length ? (Date.parse(stages[i + 1].start) || stages[i + 1].start) : end;
    return `<div class="hyp-b" style="left:${((t0 - start) / span) * 100}%;width:${Math.max(0.4, ((t1 - t0) / span) * 100)}%;top:${lanes.indexOf(s.stage) * 25}%;background:${STAGE_COLOR[s.stage]}"></div>`;
  }).join('');
  return `<div class="hyp"><div class="hyp-lanes">${lanes.map((l) => `<span>${l === 'rem' ? 'REM' : l[0].toUpperCase() + l.slice(1)}</span>`).join('')}</div>
    <div class="hyp-plot">${blocks}</div></div><div class="axis"><span>${tm(start)}</span><span>${tm(end)}</span></div>`;
}

/** Horizontal labelled bars (HR zones, sleep stages). rows: [label, value, color, text] */
export function hbars(rows) {
  const max = Math.max(1, ...rows.map(([, v]) => v || 0));
  return `<div class="hbars">${rows.map(([l, v, c, text]) => `<div class="hb"><span>${esc(l)}</span><div class="hb-track"><div style="width:${((v || 0) / max) * 100}%;background:${c}"></div></div><b>${esc(text)}</b></div>`).join('')}</div>`;
}

/** Glass stat tile with a 14-day sparkline. */
export function tile({ label, value, unit, color, series, note }) {
  return `<div class="tile glass"><div class="tile-top"><span class="dot" style="background:${color}"></span>${esc(label)}</div>
    <div class="tile-val">${esc(value)}<small>${esc(unit ?? '')}</small></div>${sparkline(series, color)}${note ? `<div class="tile-note">${esc(note)}</div>` : ''}</div>`;
}
