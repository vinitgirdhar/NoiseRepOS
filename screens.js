// The four health screens. Each takes the view model (store.js) and returns HTML.
import { ring, tile, sparkline, bars, lineChart, hypnogram, hbars, esc, hm, tm, num, C, recoveryColor, STAGE_COLOR } from './ui.js';
import { MIN_BASELINE } from './scores.js';

const dayLabel = (day, today) => (day === today ? 'Today'
  : new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }));
const card = (title, body, extra = '') => `<section class="card glass">${title ? `<h3>${title}${extra}</h3>` : ''}${body}</section>`;
const src = (x) => (x?.source ? `<span class="src">${esc(x.source)}</span>` : '');

function insight(s, d, prev) {
  if (!d.steps && !d.sleep && !d.hr) return 'Connect your band and sync to start building your baseline.';
  const parts = [];
  if (s.recovery == null) parts.push(`Recovery is calibrating: ${s.baselineNights} of ${MIN_BASELINE} nights of baseline.`);
  else parts.push(s.recovery >= 67 ? 'Recovered — a good day to push.' : s.recovery >= 34 ? 'Moderately recovered — train, but listen to your body.' : 'Low recovery — prioritise rest today.');
  if (d.hrv && prev?.hrv) parts.push(`HRV ${d.hrv > prev.hrv ? 'up' : 'down'} ${Math.abs(Math.round(d.hrv - prev.hrv))} ms vs yesterday.`);
  if (s.sleepDebt) parts.push(`Sleep debt this week: ${hm(s.sleepDebt)}.`);
  return parts.join(' ');
}

export function today(m, day, live) {
  const s = m.score(day), d = m.daily(day), r14 = m.range(14, day), prev = r14.at(-2);
  const col = (k) => r14.map((x) => x[k] ?? null);
  const rec = s.recovery, st = s.strain?.score, perf = s.sleepPerformance;
  const liveStrip = live ? `<section class="card glass live"><span class="beat" style="--c:${C.heart}"></span>
    <div><b>${num(live.heart_rate)}</b><small>bpm</small></div><div><b>${num(live.spo2)}</b><small>% SpO₂</small></div>
    <div><b>${num(live.stress)}</b><small>stress</small></div><div><b>${num(live.steps)}</b><small>steps</small></div></section>` : '';
  return `<header class="hero"><p class="eyebrow">${esc(dayLabel(day, m.today))}</p>
    <div class="rings">
      ${ring({ pct: rec, color: recoveryColor(rec), value: rec == null ? `${s.baselineNights}/${MIN_BASELINE}` : `${Math.round(rec)}%`, label: rec == null ? 'Calibrating' : 'Recovery', size: 104 })}
      ${ring({ pct: st, color: C.strain, value: st == null ? '–' : num(st, 1), label: 'Strain', size: 104 })}
      ${ring({ pct: perf, color: C.sleep, value: perf == null ? '–' : `${perf}%`, label: 'Sleep', size: 104 })}
    </div><p class="insight">${esc(insight(s, d, prev))}</p></header>
    ${liveStrip}
    <div class="tiles">
      ${tile({ label: 'HRV', value: num(d.hrv), unit: 'ms', color: C.hrv, series: col('hrv'), note: s.night.hrv?.source })}
      ${tile({ label: 'Resting HR', value: num(d.rhr), unit: 'bpm', color: C.heart, series: col('rhr') })}
      ${tile({ label: 'Sleep', value: hm(d.sleep), color: C.sleep, series: col('sleep') })}
      ${tile({ label: 'Respiratory', value: num(d.resp), unit: 'rpm', color: C.hrv, series: col('resp') })}
      ${tile({ label: 'SpO₂', value: num(d.spo2), unit: '%', color: C.spo2, series: col('spo2') })}
      ${tile({ label: 'Skin temp', value: num(d.temp, 1), unit: '°C', color: C.temp, series: col('temp') })}
      ${tile({ label: 'Stress', value: num(d.stress), color: C.stress, series: col('stress') })}
      ${tile({ label: 'Body battery', value: num(d.battery), color: C.green, series: col('battery') })}
      ${tile({ label: 'Steps', value: num(d.steps), color: C.strain, series: col('steps') })}
      ${tile({ label: 'Calories', value: num(d.calories), unit: 'kcal', color: C.temp, series: col('calories') })}
    </div>`;
}

export function sleep(m, day) {
  const s = m.score(day), n = s.night, sl = n.sleep;
  if (!sl) return `<header class="hero"><p class="eyebrow">${esc(dayLabel(day, m.today))}</p><h1>Sleep</h1></header>${card('', '<div class="empty">No sleep found for this night yet. Sync in the morning before opening NoiseFit.</div>')}`;
  const start = sl.fell_asleep ?? Date.parse(sl.bedtime), end = sl.woke_up ?? Date.parse(sl.wake);
  const stages = [['Awake', sl.awake_min, STAGE_COLOR.awake], ['REM', sl.rem_min, STAGE_COLOR.rem], ['Light', sl.light_min, STAGE_COLOR.light], ['Deep', sl.deep_min, STAGE_COLOR.deep]];
  return `<header class="hero"><p class="eyebrow">${esc(dayLabel(day, m.today))}</p><h1>${hm(sl.total_min)}</h1>
    <p class="sub">${tm(start)} → ${tm(end)} · ${s.sleepPerformance ?? '–'}% of your ${hm(s.sleepNeed)} need</p></header>
    ${card('Stages', hypnogram(sl.stages, sl.wake ? Date.parse(sl.wake) || sl.wake : end), src(sl))}
    ${card('Breakdown', hbars(stages.map(([l, v, c]) => [l, v, c, hm(v)])))}
    <div class="tiles">
      ${tile({ label: 'Efficiency', value: num(sl.efficiency), unit: '%', color: C.sleep, series: m.range(14, day).map(() => null) })}
      ${tile({ label: 'Fell asleep in', value: num(sl.latency_min), unit: 'min', color: C.sleep, series: [] })}
      ${tile({ label: 'Night HRV', value: num(n.hrv?.value), unit: 'ms', color: C.hrv, series: m.range(14, day).map((x) => x.hrv ?? null), note: n.hrv?.source })}
      ${tile({ label: 'Resting HR', value: num(n.rhr?.value), unit: 'bpm', color: C.heart, series: m.range(14, day).map((x) => x.rhr ?? null), note: n.rhr?.source })}
      ${tile({ label: 'Sleep debt (7d)', value: hm(s.sleepDebt), color: C.yellow, series: [] })}
      ${tile({ label: 'Respiratory', value: num(m.daily(day).resp), unit: 'rpm', color: C.hrv, series: m.range(14, day).map((x) => x.resp ?? null) })}
    </div>`;
}

export function activity(m, day) {
  const s = m.score(day), d = m.daily(day), hr = m.rec(2, day), steps = m.rec(0, day)?.channels?.steps;
  const t0 = new Date(`${day}T00:00:00`).getTime();
  const pts = hr ? hr.samples.map((v, i) => [t0 + i * hr.interval_s * 1000, v]).filter(([, v]) => v > 0) : [];
  const zones = s.strain?.minutes ?? [0, 0, 0, 0, 0];
  const zc = ['#60a5fa', '#34d399', '#fbbf24', '#fb923c', '#fb7185'];
  const wo = m.rec(20, day)?.workouts ?? [];
  return `<header class="hero"><p class="eyebrow">${esc(dayLabel(day, m.today))}</p>
    <div class="rings">${ring({ pct: s.strain?.score, color: C.strain, value: s.strain ? num(s.strain.score, 1) : '–', label: 'Day strain', size: 140, stroke: 12 })}</div>
    <p class="sub">${num(d.steps)} steps · ${d.distance != null ? (d.distance / 1000).toFixed(2) : '–'} km · ${num(d.activeCal)} active kcal</p></header>
    ${card('Heart rate', pts.length ? lineChart(pts, C.heart, { start: pts[0][0], end: pts.at(-1)[0] }) : '<div class="empty">No heart-rate readings</div>')}
    ${card('Heart-rate zones', hbars(zones.map((v, i) => [`Zone ${i + 1}`, v, zc[i], `${Math.round(v)} min`])), s.hrmax ? `<span class="src">HRmax ${s.hrmax}</span>` : '')}
    ${card('Steps by hour', steps ? bars(steps, C.strain, { labels: steps.map((_, i) => (i % 6 === 0 ? `${i}h` : '')) }) : '<div class="empty">No step data</div>')}
    ${card('Workouts', wo.length ? wo.map((w) => `<div class="row"><b>${esc(w.kind)}</b><span>${tm(Date.parse(w.start))} · ${w.duration_s ? Math.round(w.duration_s / 60) : '–'} min · ${num(w.steps)} steps · ${num(w.kcal)} kcal</span></div>`).join('')
      : '<div class="empty">No workouts detected. Your band auto-detects walks and runs after 5 min of continuous activity.</div>')}`;
}

export function trends(m, n) {
  const r = m.range(n), lab = r.map((x, i) => (i === 0 || i === r.length - 1 || (n <= 7) ? new Date(`${x.day}T12:00:00`).toLocaleDateString([], { day: 'numeric', month: n <= 7 ? undefined : 'short', weekday: n <= 7 ? 'narrow' : undefined }) : ''));
  const block = (title, key, color, fmt = (v) => num(v), unit = '') => {
    const v = r.map((x) => x[key] ?? null), have = v.filter((x) => x != null);
    const avg = have.length ? have.reduce((a, b) => a + b, 0) / have.length : null;
    return card(title, bars(v, color, { labels: lab, h: 80 }), `<span class="src">avg ${avg == null ? '–' : fmt(avg) + unit}</span>`);
  };
  return `<header class="hero"><h1>Trends</h1><div class="seg glass"><button data-range="7" class="${n === 7 ? 'on' : ''}">7 days</button><button data-range="30" class="${n === 30 ? 'on' : ''}">30 days</button></div></header>
    ${block('Recovery', 'recovery', C.green, (v) => Math.round(v), '%')}
    ${block('Strain', 'strain', C.strain, (v) => num(v, 1))}
    ${block('Sleep', 'sleep', C.sleep, hm)}
    ${block('HRV', 'hrv', C.hrv, (v) => num(v), ' ms')}
    ${block('Resting HR', 'rhr', C.heart, (v) => num(v), ' bpm')}
    ${block('Steps', 'steps', C.strain)}
    ${block('SpO₂', 'spo2', C.spo2, (v) => num(v), '%')}
    ${block('Stress', 'stress', C.stress)}`;
}
