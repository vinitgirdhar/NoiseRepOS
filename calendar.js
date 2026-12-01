// Month calendar sheet: one capsule per day with a mini ring for the chosen metric.
import { icon, esc } from './ui.js';
import { isoDay } from './scores.js';

/** metric -> [label, daily key, value -> colour (null = no colour)]. Values are 0-100. */
export const CAL_METRICS = {
  strain: ['Strain', 'strain', () => '#f2884b'],
  recovery: ['Recovery', 'recovery', (v) => (v >= 67 ? '#4cd964' : v >= 34 ? '#ffd23f' : '#ff5a3c')],
  sleep: ['Sleep', 'sleepPerf', (v) => (v >= 85 ? '#8b86ff' : v >= 70 ? '#a9b8ff' : '#ff9f0a')],
  stress: ['Stress', 'stress', (v) => (v < 35 ? '#4cd964' : v < 60 ? '#ffd23f' : '#ff5a3c')],
  energy: ['Energy', 'battery', (v) => (v >= 60 ? '#4cd964' : v >= 30 ? '#ffd23f' : '#ff5a3c')],
};

function mini(v, color) {
  const r = 14, c = 2 * Math.PI * r;
  if (v == null) return `<svg class="mr" viewBox="0 0 36 36"><circle cx="18" cy="18" r="${r}" class="mr-empty"/></svg>`;
  const p = Math.max(2, Math.min(100, v));
  return `<svg class="mr" viewBox="0 0 36 36"><circle cx="18" cy="18" r="${r}" fill="none" stroke="${color}" stroke-opacity=".28" stroke-width="5.5"/>
    <circle cx="18" cy="18" r="${r}" fill="none" stroke="${color}" stroke-width="5.5" stroke-linecap="round" stroke-dasharray="${(c * p) / 100} ${c}" transform="rotate(-90 18 18)"/></svg>`;
}

/** Sheet HTML for `month` (any ISO day inside it). Sunday-first, like iOS in en-US. */
export function calendarHTML(m, month, metric, selected, showInfo) {
  const [y, mo] = month.split('-').map(Number);
  const [ty, tmo] = m.today.split('-').map(Number);
  const first = new Date(y, mo - 1, 1), daysIn = new Date(y, mo, 0).getDate(), lead = first.getDay();
  const [, key, colorOf] = CAL_METRICS[metric];
  const has = new Set(m.days);
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push('<span class="cd pad"></span>');
  for (let d = 1; d <= daysIn; d++) {
    const iso = isoDay(new Date(y, mo - 1, d).getTime()), future = iso > m.today;
    const day = has.has(iso) && !future ? m.daily(iso) : null, v = day?.[key] ?? null;
    const nap = has.has(iso) && (m.rec(16, iso)?.naps?.length ?? 0) > 0;
    const cls = ['cd', iso === selected && 'sel', iso === m.today && 'today', future && 'future'].filter(Boolean).join(' ');
    cells.push(`<button class="${cls}" data-d="${iso}" ${future ? 'disabled' : ''} aria-label="${iso}${v != null ? `, ${CAL_METRICS[metric][0]} ${Math.round(v)}` : ''}">
      ${mini(v, v == null ? null : colorOf(v))}<b>${d}</b>${nap ? icon('bed', 'nap') : ''}</button>`);
  }
  while (cells.length % 7) cells.push('<span class="cd pad"></span>');
  const atNow = y === ty && mo === tmo;
  return `<div class="scrim" id="calScrim"></div>
  <div class="calsheet" role="dialog" aria-label="Calendar">
    <div class="cal-head"><button class="cal-title" id="calClose" aria-label="Close calendar">${esc(first.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }))}${icon('chevron')}</button>
      <div class="cal-nav"><button id="calPrev" aria-label="Previous month">${icon('back')}</button>
      <button id="calNext" aria-label="Next month" ${atNow ? 'disabled' : ''}><span style="display:grid;transform:scaleX(-1)">${icon('back')}</span></button></div></div>
    <div class="cal-chips">${Object.entries(CAL_METRICS).map(([k, [label]]) => `<button data-metric="${k}" class="${k === metric ? 'on' : ''}">${label}</button>`).join('')}</div>
    <div class="cal-dow">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<span>${d}</span>`).join('')}</div>
    <div class="cal-grid">${cells.join('')}</div>
    ${showInfo ? `<p class="cal-info">Each ring shows that day’s ${esc(CAL_METRICS[metric][0].toLowerCase())}. Green is good, yellow is moderate, red needs attention; grey means no data synced.</p>` : ''}
    <div class="cal-foot"><button class="today-pill" id="calToday">Today</button><button class="info-btn" id="calInfo" aria-label="What the rings mean">${icon('info')}</button></div>
  </div>`;
}
