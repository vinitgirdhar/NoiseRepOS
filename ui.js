// Components: pure functions returning HTML strings. Own icon set (simple strokes).
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const hm = (m) => (m == null ? '–' : `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m`);
export const hmShort = (m) => (m == null ? '–' : m >= 60 ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m` : `${Math.round(m)}m`);
export const tm = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const num = (v, d = 0) => (v == null ? '–' : Number(v).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }));

export const C = {
  green: '#5fd068', lime: '#c6e84a', yellow: '#ffd23f', orange: '#f2884b', red: '#ff5a4e', blue: '#6e8cff',
  indigo: '#6a5cf0', periwinkle: '#a9b8ff', teal: '#5bbf8f', text2: '#8e8e93',
};

// ---------- icons (24x24 strokes) ----------
const P = {
  lungs: '<path d="M12 4v7M12 11c-1.5 1-3 1.5-3 1.5M12 11c1.5 1 3 1.5 3 1.5"/><path d="M8.5 7C6 7.5 4 11 4 15.5c0 2 1 3.5 3 3.5s2.5-1.5 2.5-3.5V8.5C9.5 7.5 9 7 8.5 7ZM15.5 7C18 7.5 20 11 20 15.5c0 2-1 3.5-3 3.5s-2.5-1.5-2.5-3.5V8.5c0-1 .5-1.5 1-1.5Z"/>',
  heart: '<path d="M12 20s-7-4.3-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.7-7 10-7 10Z"/>',
  pulse: '<path d="M3 12h4l2-5 3 10 2-5h7"/>',
  drop: '<path d="M12 3.5s-6 6.5-6 10.5a6 6 0 0 0 12 0c0-4-6-10.5-6-10.5Z"/><circle cx="18.5" cy="5" r="1.5"/>',
  thermo: '<path d="M10 14.5V5a2 2 0 0 1 4 0v9.5a3.5 3.5 0 1 1-4 0Z"/><path d="M12 9v7"/>',
  bed: '<path d="M3 18v-8M3 15h18v3M21 15v-3a3 3 0 0 0-3-3h-7v6"/><circle cx="7" cy="11.5" r="1.8"/>',
  flame: '<path d="M12 21c4 0 6.5-2.6 6.5-6.2 0-3.6-2.8-5.6-3.8-8.8-1.6 1.6-2.2 3.3-2.2 4.6C11 9 9.2 7.8 8.5 5.5 6.6 8 5.5 10.6 5.5 14.8 5.5 18.4 8 21 12 21Z"/>',
  steps: '<path d="M8 3.5c1.7 0 2.5 1.6 2.5 4S9.4 11 8 11 5.5 9.8 5.5 7.5 6.3 3.5 8 3.5ZM16 9.5c1.7 0 2.5 1.6 2.5 4S17.4 17 16 17s-2.5-1.2-2.5-3.5.8-4 2.5-4Z"/><path d="M6 13.5h4M14 19.5h4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z"/>',
  zzz: '<path d="M4 9h5l-5 6h5M13 5h4l-4 5h4M16 14h3l-3 4h3"/>',
  sprout: '<path d="M12 20v-8"/><path d="M12 12C12 8 9 6 5 6c0 4 3 6 7 6ZM12 10c0-3 2.5-5 6-5 0 3.5-2.5 5-6 5Z"/>',
  gauge: '<path d="M4.5 16a8 8 0 1 1 15 0"/><path d="M12 12l4-3"/><circle cx="12" cy="12" r="1.2"/>',
  bank: '<path d="M4 9.5 12 5l8 4.5M5.5 10v7M10 10v7M14 10v7M18.5 10v7M4 19h16"/>',
  bolt: '<path d="M13.5 3 6 13.5h5L10 21l8-11h-5.5L13.5 3Z" fill="currentColor" stroke="none"/>',
  run: '<circle cx="15" cy="4.5" r="1.8"/><path d="m8 21 3-6 3 2.5V22M6.5 11.5 9 8.5l4 .5 2.5 3.5 3 .5M11 9l-1.5 5"/>',
  dumbbell: '<path d="M4 9v6M7 7v10M17 7v10M20 9v6M7 12h10"/>',
  home: '<path d="M4 11.5 12 5l8 6.5V20h-5.5v-5h-5v5H4v-8.5Z" fill="currentColor" stroke="none"/>',
  book: '<path d="M6 4h11a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6.5A1.5 1.5 0 0 1 5 18.5v-13A1.5 1.5 0 0 1 6.5 4H6Z"/><path d="M8.5 8.5h6M8.5 12h6M5 17.5h13"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.4"/>',
  sync: '<path d="M20 12a8 8 0 0 1-13.7 5.7M4 12a8 8 0 0 1 13.7-5.7"/><path d="M20 5v4.5h-4.5M4 19v-4.5h4.5"/>',
  band: '<rect x="8" y="3" width="8" height="18" rx="4"/><path d="M10.5 9.5h3"/>',
  check: '<circle cx="12" cy="12" r="9" fill="currentColor" stroke="none"/><path d="m8 12.3 2.6 2.6L16 9.5" stroke="#000" stroke-width="2.2"/>',
  up: '<circle cx="12" cy="12" r="9" fill="currentColor" stroke="none"/><path d="M12 16.5v-9M8 11l4-4 4 4" stroke="#000" stroke-width="2.2"/>',
  down: '<circle cx="12" cy="12" r="9" fill="currentColor" stroke="none"/><path d="M12 7.5v9M8 13l4 4 4-4" stroke="#000" stroke-width="2.2"/>',
  none: '<circle cx="12" cy="12" r="9" fill="currentColor" stroke="none"/><path d="m9 9 6 6M15 9l-6 6" stroke="#000" stroke-width="2.2"/>',
  dots: '<circle cx="12" cy="12" r="9" fill="currentColor" stroke="none"/><path d="M8 12h.01M12 12h.01M16 12h.01" stroke="#000" stroke-width="2.6"/>',
};
export const icon = (name, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;

let uid = 0;

/** Bezel ring: raised outer disc, recessed groove, progress arc, raised inner disc with the number.
 *  `stops` = gradient colours along the arc. `target` = [lo, hi] % shown hatched. */
export function ring({ pct, stops, value, unit = '%', label, target }) {
  const S = 120, cx = 60, r = 46, sw = 11, circ = 2 * Math.PI * r, id = `r${uid++}`;
  const p = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  const arc = (from, to) => `stroke-dasharray="${(circ * (to - from)) / 100} ${circ}" stroke-dashoffset="${(-circ * from) / 100}"`;
  const dot = (frac) => { const a = (frac / 100) * 2 * Math.PI - Math.PI / 2; return [cx + r * Math.cos(a), cx + r * Math.sin(a)]; };
  const [dx, dy] = dot(p);
  const draw = p >= 1.5
    ? `<circle cx="${cx}" cy="${cx}" r="${r}" class="r-arc" stroke="url(#${id}g)" stroke-width="${sw}" ${arc(0, p)} transform="rotate(-90 ${cx} ${cx})" style="--len:${(circ * p) / 100}"/>`
    : pct == null ? '' : `<circle cx="${dx}" cy="${dy}" r="${sw / 2 - 0.5}" fill="${stops[0]}"/>`;
  const hatch = target ? `<circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="url(#${id}h)" stroke-width="${sw - 3}" ${arc(target[0], target[1])} transform="rotate(-90 ${cx} ${cx})"/>
      <line x1="${dot(target[0])[0]}" y1="${dot(target[0])[1]}" x2="${cx + (r + 7) * Math.cos((target[0] / 50) * Math.PI - Math.PI / 2)}" y2="${cx + (r + 7) * Math.sin((target[0] / 50) * Math.PI - Math.PI / 2)}" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".85"/>` : '';
  return `<div class="ring"><svg viewBox="0 0 ${S} ${S}" aria-hidden="true">
    <defs>
      <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1">${stops.map((c, i) => `<stop offset="${i / Math.max(1, stops.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient>
      <radialGradient id="${id}o" cx=".35" cy=".25" r=".9"><stop offset="0" stop-color="#3a3b40"/><stop offset="1" stop-color="#1f2024"/></radialGradient>
      <radialGradient id="${id}i" cx=".4" cy=".3" r=".9"><stop offset="0" stop-color="#34353a"/><stop offset="1" stop-color="#25262a"/></radialGradient>
      <pattern id="${id}h" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="#5a4a2c"/><rect width="1.8" height="4" fill="#a8864d"/></pattern>
    </defs>
    <circle cx="${cx}" cy="${cx}" r="59" fill="url(#${id}o)" stroke="rgba(255,255,255,.07)"/>
    <circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="#111215" stroke-width="${sw + 4}"/>
    ${hatch}${draw}
    <circle cx="${cx}" cy="${cx}" r="${r - sw / 2 - 2.5}" fill="url(#${id}i)" class="r-inner"/>
  </svg><div class="r-val">${esc(value)}${value !== '–' && unit ? `<small>${esc(unit)}</small>` : ''}</div><div class="r-label">${esc(label)}</div></div>`;
}

/** Segmented energy bar (body battery). */
export function energyBar(pct) {
  const n = 34, on = pct == null ? 0 : Math.round((pct / 100) * n);
  return `<div class="energy card">${icon('bolt', 'bolt')}<div class="ticks">${Array.from({ length: n }, (_, i) => `<i class="${i < on ? 'on' : ''}"></i>`).join('')}</div><b>${pct == null ? '–' : `${pct}%`}</b></div>`;
}

/** Stress half-gauge: coloured ticks, current value highlighted. */
export function stressGauge(v) {
  const n = 25, cx = 70, cy = 66, r1 = 48, r2 = 60;
  const cols = ['#5fd068', '#9ad85a', '#ffd23f', '#f2884b', '#ff5a4e'];
  const ticks = Array.from({ length: n }, (_, i) => {
    const f = i / (n - 1), a = Math.PI + f * Math.PI, c = cols[Math.min(4, Math.floor(f * 5))];
    const active = v != null && Math.round((v / 100) * (n - 1)) === i;
    return `<line x1="${cx + r1 * Math.cos(a)}" y1="${cy + r1 * Math.sin(a)}" x2="${cx + (active ? r2 + 4 : r2) * Math.cos(a)}" y2="${cy + (active ? r2 + 4 : r2) * Math.sin(a)}" stroke="${active ? '#fff' : c}" stroke-width="${active ? 4 : 3}" stroke-linecap="round" opacity="${v == null ? .25 : active ? 1 : .55}"/>`;
  }).join('');
  return `<svg class="gauge" viewBox="0 0 140 76" aria-hidden="true">${ticks}<text x="70" y="64" text-anchor="middle" class="g-val">${v == null ? '–' : Math.round(v)}</text></svg>`;
}

/** Health-monitor capsule: vertical track, coloured normal range, ring marker at the value. */
export function capsule({ value, unit, ic, st, dec = 1 }) {
  const color = st.state === 'normal' ? C.teal : st.state === 'none' || st.state === 'baseline' ? '#6b6c72' : C.orange;
  let pos = 50; // % from top
  if (st.v != null && st.lo != null) {
    const span = st.hi - st.lo || 1, f = (st.v - st.lo) / span; // 0..1 inside the band
    pos = 80 - Math.max(-0.3, Math.min(1.3, f)) * 60; // band covers 20%..80% of the track
  }
  return `<div class="cap card"><div class="cap-track">
      <i class="seg" style="top:6%"></i><i class="seg" style="top:12%"></i>
      <i class="band" style="top:20%;bottom:20%;background:${color}"></i>
      <i class="seg" style="bottom:12%"></i><i class="seg" style="bottom:6%"></i>
      ${st.v != null ? `<i class="mark" style="top:${pos}%;--c:${color}"></i>` : ''}
    </div><b>${value == null ? '–' : typeof value === 'string' ? esc(value) : num(value, dec)}</b><small>${esc(unit)}</small>${icon(ic, 'cap-ic')}</div>`;
}

const STATE = {
  normal: ['check', C.green, 'Normal range'], above: ['up', C.orange, 'Above normal'], below: ['down', C.orange, 'Below normal'],
  baseline: ['dots', C.text2, 'Building baseline'], none: ['none', '#6b6c72', 'No data today'],
};
export const statusLine = (st) => { const [ic, c, t] = STATE[st.state]; return `<div class="status" style="color:${c}">${icon(ic)}${t}</div>`; };

/** Trend sparkline: normal band (polygon) + line + glowing end dot. */
export function trendChart(points, color) {
  const w = 150, h = 64, pad = 6, f0 = points.findIndex((p) => p.v != null);
  const vals = points.flatMap((p, i) => (i >= f0 ? [p.v, ...(p.source === 'personal' ? [p.lo, p.hi] : [])] : [])).filter((v) => v != null);
  if (!points.some((p) => p.v != null)) return `<svg class="trend" viewBox="0 0 ${w} ${h}"><line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" class="t-empty"/></svg>`;
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const x = (i) => pad + (i / Math.max(1, points.length - 1)) * (w - 2 * pad - 8);
  const y = (v) => h - pad - ((v - lo) / span) * (h - 2 * pad);
  const first = points.findIndex((p) => p.v != null); // band starts where your data starts
  const bandPts = points.map((p, i) => [i, p]).filter(([i, p]) => p.source === 'personal' && i >= first); // typical ranges drive status only
  const poly = bandPts.length > 1 ? `<path d="${bandPts.map(([i, p], k) => `${k ? 'L' : 'M'}${x(i)},${y(p.hi)}`).join('')}${[...bandPts].reverse().map(([i, p]) => `L${x(i)},${y(p.lo)}`).join('')}Z" fill="${color}" opacity=".28"/>` : '';
  let d = '', last = null;
  points.forEach((p, i) => { if (p.v == null) return; d += `${last === i - 1 ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`; last = i; });
  const li = points.map((p) => p.v).findLastIndex((v) => v != null);
  return `<svg class="trend" viewBox="0 0 ${w} ${h}" aria-hidden="true">${poly}
    <path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(li)}" cy="${y(points[li].v)}" r="6" fill="${color}" opacity=".3"/><circle cx="${x(li)}" cy="${y(points[li].v)}" r="4" fill="#1c1c1e" stroke="${color}" stroke-width="2.2"/></svg>`;
}

/** Trend card: icon + label, big value + unit, status line, sparkline on the right. */
export function trendCard({ ic, label, value, unit, st, points, color }) {
  return `<div class="tcard card"><div class="t-left"><div class="t-label">${icon(ic)}${esc(label)}</div>
    <div class="t-val">${esc(value)}${unit && value !== 'No data' ? `<small>${esc(unit)}</small>` : ''}</div>${statusLine(st)}</div>
    ${icon('arrow', 't-arrow')}${trendChart(points, color)}</div>`;
}

/** Hypnogram (4 lanes, awake top). */
export function hypnogram(stages, end) {
  if (!stages?.length) return '';
  const lanes = ['awake', 'rem', 'light', 'deep'], col = { awake: '#ffd23f', rem: '#7fb2ff', light: '#8b86ff', deep: '#5b3fd6' };
  const t = (s) => (typeof s === 'number' ? s : Date.parse(s));
  const start = t(stages[0].start), span = end - start;
  return `<div class="hyp">${stages.map((s, i) => {
    const a = t(s.start), b = i + 1 < stages.length ? t(stages[i + 1].start) : end;
    return `<i style="left:${((a - start) / span) * 100}%;width:${Math.max(0.5, ((b - a) / span) * 100)}%;top:${lanes.indexOf(s.stage) * 25}%;background:${col[s.stage]}"></i>`;
  }).join('')}</div><div class="axis"><span>${tm(start)}</span><span>${tm(end)}</span></div>`;
}

/** Day heart-rate line. */
export function hrLine(points, color = C.orange) {
  if (points.length < 2) return '';
  const w = 340, h = 90, vs = points.map(([, v]) => v), lo = Math.min(...vs), hi = Math.max(...vs), t0 = points[0][0], t1 = points.at(-1)[0];
  let d = '', prev = null;
  for (const [t, v] of points) { d += `${prev && t - prev < 600000 ? 'L' : 'M'}${(((t - t0) / (t1 - t0)) * w).toFixed(1)},${(h - 4 - ((v - lo) / (hi - lo || 1)) * (h - 8)).toFixed(1)}`; prev = t; }
  return `<svg class="hrline" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>
    <div class="axis"><span>${tm(t0)}</span><span>${Math.round(lo)}–${Math.round(hi)} bpm</span><span>${tm(t1)}</span></div>`;
}
