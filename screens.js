// Screens: Home (health dashboard), Recovery / Strain / Sleep detail pages, Journal + Fitness placeholders.
import { ring, energyBar, stressGauge, capsule, trendCard, hypnogram, hrLine, icon, esc, hm, hmShort, tm, num, C } from './ui.js';
import { MIN_BASELINE } from './scores.js';

const recStops = (v) => (v == null ? ['#55565c', '#55565c'] : v >= 67 ? ['#c6e84a', '#5fd068'] : v >= 34 ? ['#ffd23f', '#c6e84a'] : ['#ff5a4e', '#ffd23f']);
const STRAIN = ['#ffd23f', '#f2884b'], SLEEP = ['#a9b8ff', '#6a5cf0'];
const hhmm = (m) => (m == null ? null : `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, '0')}`);

function greeting(name) {
  const h = new Date().getHours();
  return `Good ${h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'}${name ? `, ${esc(name)}` : ''}!`;
}

/** Rule-based coaching line from today's numbers (no invented values). */
function insight(s, d) {
  if (!d.steps && !d.sleep && !d.hr) return ['👋', 'Let’s get your first sync', 'Tap the band button above, pick your Noise band, and your day fills in here.'];
  if (s.recovery == null) return ['🌱', 'Building your baseline', `Recovery needs ${MIN_BASELINE} nights of your own HRV and resting heart rate to compare against. ${s.baselineNights} of ${MIN_BASELINE} so far — keep wearing the band to sleep and sync each morning.`];
  if (s.recovery >= 67) return ['💪', 'Green light to push', `Recovery is ${Math.round(s.recovery)}%. Your body has bounced back — a good day for a harder session.`];
  if (s.recovery >= 34) return ['🏋️', 'Keep today’s push controlled', `Recovery is ${Math.round(s.recovery)}%. Train as planned but don’t chase personal bests.`];
  return ['🛌', 'Make today a recovery day', `Recovery is ${Math.round(s.recovery)}%. Light movement, early night, plenty of water.`];
}

function timeline(m, day) {
  const sl = m.night(day).sleep, s = m.score(day), out = [];
  if (sl) out.push({ t: sl.fell_asleep ?? Date.parse(sl.bedtime), ic: 'bed', ring: SLEEP[1], title: 'Primary sleep', sub: `${s.sleepPerformance ?? '–'}% · ${hm(sl.total_min)}`, go: 'sleep' });
  for (const w of m.rec(20, day)?.workouts ?? []) out.push({ t: Date.parse(w.start), ic: 'run', ring: C.orange, title: `${w.kind[0].toUpperCase()}${w.kind.slice(1)}`, sub: `${w.duration_s ? Math.round(w.duration_s / 60) : '–'} min · ${num(w.steps)} steps`, go: 'strain' });
  return out.sort((a, b) => b.t - a.t);
}

export function home(m, day, ctx) {
  const s = m.score(day), d = m.daily(day), live = day === m.today ? ctx.live : null;
  const [emoji, title, body] = insight(s, d);
  const st = (k) => m.status(k, day);
  const rec = s.recovery, strain = s.strain?.score ?? null;
  const target = rec == null ? null : rec >= 67 ? [40, 70] : rec >= 34 ? [25, 50] : [10, 30]; // OWN: recovery-scaled strain target
  const sub = ctx.connected ? `Band connected${live?.battery != null ? ` · ${live.battery}% battery` : ''}`
    : m.history.lastSync ? `Band offline · synced ${new Date(m.history.lastSync).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Band not connected yet';
  const events = timeline(m, day);
  const stressNow = live?.stress ?? d.stressNow;
  return `<section class="greet"><h1>${greeting(ctx.name)}</h1><p class="sub"><span class="led ${ctx.connected ? 'on' : ''}"></span>${esc(sub)}</p></section>
  <section class="rings">
    <button data-go="strain">${ring({ pct: strain, stops: STRAIN, value: strain == null ? '–' : Math.round(strain), label: 'Strain', target })}</button>
    <button data-go="recovery">${ring({ pct: rec, stops: recStops(rec), value: rec == null ? `${s.baselineNights}/${MIN_BASELINE}` : Math.round(rec), unit: rec == null ? '' : '%', label: 'Recovery' })}</button>
    <button data-go="sleep">${ring({ pct: s.sleepPerformance, stops: SLEEP, value: s.sleepPerformance ?? '–', label: 'Sleep' })}</button>
  </section>
  <button class="card insight" data-go="recovery"><h3><span>${emoji}</span>${esc(title)}</h3><p>${esc(body)}</p>
    <div class="ins-foot"><span>${m.history.lastSync ? tm(m.history.lastSync) : ''}</span><span class="round">${icon('arrow')}</span></div></button>
  ${live ? `<section class="card livebar"><span class="beat"></span><div><b>${num(live.heart_rate)}</b><small>bpm now</small></div><div><b>${num(live.spo2)}</b><small>SpO₂</small></div><div><b>${num(live.steps)}</b><small>steps</small></div></section>` : ''}
  <h2>Stress &amp; Energy</h2>
  <section class="card stress"><div><h4>Today’s stress</h4><p class="muted">${live?.stress != null ? 'Live from your band' : d.stress != null ? `Average ${Math.round(d.stress)}` : 'No readings yet'}</p></div>${stressGauge(stressNow)}</section>
  ${energyBar(d.battery)}
  <h2>Health Monitor</h2>
  <section class="caps">
    ${capsule({ value: d.resp, unit: 'rpm', ic: 'lungs', st: st('resp') })}
    ${capsule({ value: d.rhr, unit: 'bpm', ic: 'heart', st: st('rhr') })}
    ${capsule({ value: d.hrv, unit: 'ms', ic: 'pulse', st: st('hrv') })}
    ${capsule({ value: d.spo2, unit: '%', ic: 'drop', st: st('spo2') })}
    ${capsule({ value: d.temp, unit: '°C', ic: 'thermo', st: st('temp') })}
    ${capsule({ value: hhmm(d.sleep), unit: 'hrs', ic: 'bed', st: st('sleep') })}
  </section>
  <h2>Timeline</h2><p class="muted h2sub">${events.length} event${events.length === 1 ? '' : 's'}</p>
  <section class="card tl">${events.length ? events.map((e) => `<button class="tl-row" data-go="${e.go}"><span class="tl-ic" style="--c:${e.ring}">${icon(e.ic)}</span>
    <span class="tl-txt"><small>${tm(e.t)}</small><b>${esc(e.title)}</b><span>${esc(e.sub)}</span></span>${icon('arrow', 'tl-go')}</button>`).join('')
    : '<p class="muted pad">Sleep and workouts from your band show up here.</p>'}</section>`;
}

// ---------- detail pages ----------
const fmt = {
  pct: (v) => (v == null ? 'No data' : Math.round(v)), one: (v) => (v == null ? 'No data' : num(v, 1)), int: (v) => (v == null ? 'No data' : num(v)),
  dur: (v) => (v == null ? 'No data' : hmShort(v)),
};
const PAGES = {
  recovery: { color: C.green, cards: [
    ['recovery', 'sprout', 'Recovery Score', '%', fmt.pct], ['hrv', 'pulse', 'Resting HRV', 'ms', fmt.one], ['rhr', 'heart', 'Resting HR', 'bpm', fmt.one],
    ['resp', 'lungs', 'Respiratory Rate', 'rpm', fmt.one], ['spo2', 'drop', 'Oxygen Saturation', '%', fmt.one], ['temp', 'thermo', 'Wrist Temperature', '°C', fmt.one]] },
  strain: { color: C.orange, cards: [
    ['strain', 'gauge', 'Strain Score', '%', fmt.pct], ['exercise', 'clock', 'Exercise Duration', '', fmt.dur], ['dayHr', 'heart', 'Daytime HR', 'bpm', fmt.int],
    ['calories', 'flame', 'Total Energy', 'kcal', fmt.int], ['steps', 'steps', 'Step Count', '', fmt.int]] },
  sleep: { color: C.periwinkle, cards: [
    ['sleepPerf', 'zzz', 'Sleep Score', '%', fmt.pct], ['sleep', 'clock', 'Time Asleep', '', fmt.dur], ['rem', 'moon', 'REM sleep', '', fmt.dur],
    ['deep', 'moon', 'Deep Sleep', '', fmt.dur], ['dip', 'heart', 'Heart Rate Dip', '%', fmt.pct], ['sleepDebt', 'bank', 'Sleep Debt (7d)', '', fmt.dur]] },
};

function hero(kind, m, day) {
  const s = m.score(day), d = m.daily(day);
  if (kind === 'recovery') {
    const r = s.recovery;
    return `<section class="hero">${ring({ pct: r, stops: recStops(r), value: r == null ? `${s.baselineNights}/${MIN_BASELINE}` : Math.round(r), unit: r == null ? '' : '%', label: r == null ? 'Calibrating' : 'Recovery' })}
      <p class="muted">${r == null ? `Needs ${MIN_BASELINE} nights of baseline. HRV leads the score, then resting HR and sleep.` : 'HRV-led score vs your last 30 nights.'}</p></section>`;
  }
  if (kind === 'strain') {
    const pts = m.hrPairs(day), z = s.strain?.minutes, zmax = z ? Math.max(1, ...z) : 1;
    return `<section class="hero">${ring({ pct: s.strain?.score, stops: STRAIN, value: s.strain ? Math.round(s.strain.score) : '–', label: 'Strain' })}</section>
      ${pts.length ? `<section class="card pad">${hrLine(pts)}</section>` : ''}
      ${z ? `<section class="card zones">${z.map((v, i) => `<div><span>Zone ${i + 1}</span><i style="--w:${(v / zmax) * 100}%;--c:${['#6e8cff', '#5fd068', '#ffd23f', '#f2884b', '#ff5a4e'][i]}"></i><b>${Math.round(v)}m</b></div>`).join('')}</section>` : ''}`;
  }
  const sl = m.night(day).sleep;
  if (!sl) return '<section class="hero"><p class="muted">No sleep found for this night. Sync in the morning before opening NoiseFit.</p></section>';
  const end = sl.woke_up ?? Date.parse(sl.wake);
  return `<section class="hero"><h1 class="big">${hm(sl.total_min)}</h1><p class="muted">${tm(sl.fell_asleep ?? Date.parse(sl.bedtime))} → ${tm(end)} · ${d.sleepPerf ?? '–'}% of need</p></section>
    <section class="card pad">${hypnogram(sl.stages, end)}<p class="src">${esc(sl.source)}</p></section>`;
}

export function detail(kind, m, day) {
  const p = PAGES[kind], d = m.daily(day);
  return `<div class="page page-${kind}">${hero(kind, m, day)}<h2>Trends</h2>
    ${p.cards.map(([key, ic, label, unit, f]) => {
    const calibrating = key === 'recovery' && d.recovery == null && (d.hrv != null || d.rhr != null);
    const st = calibrating ? { state: 'baseline' } : m.status(key, day);
    return trendCard({ ic, label, value: calibrating ? 'Calibrating' : f(d[key]), unit: calibrating ? '' : unit, st, points: m.trend(key, day), color: p.color });
  }).join('')}</div>`;
}
export const TITLES = { recovery: 'Recovery', strain: 'Strain', sleep: 'Sleep' };

export const placeholder = (ic, title, text) => `<section class="soon">${icon(ic)}<h1>${esc(title)}</h1><p class="muted">${esc(text)}</p><span class="chip">Under development</span></section>`;
