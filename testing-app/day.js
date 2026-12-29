// One day as a strip of stitches, the readings under the clasp, and the sample day shown before any sync.
// Pure functions returning data or HTML strings (safe to import and unit-test in Node).
import { EMPTY } from './store.js';

const DAY_MIN = 1440;
const BINS = 144; // one stitch per ten minutes
const HR = { top: 6, bottom: 62 }, SLEEP_Y = 71, STEPS = { top: 80, bottom: 100 };
const ok = (v) => v > 0 && v < 255;
const stepOf = (rec) => rec.interval_s || 86400 / rec.samples.length;

/** Fold samples that span one day into `bins` slots, keeping each slot's lowest and highest reading. */
export function stitches(samples, bins = BINS) {
  const out = [];
  for (const [n, v] of (samples ?? []).entries()) {
    if (!ok(v)) continue;
    const i = Math.floor((n / samples.length) * bins), last = out.at(-1);
    if (last?.i === i) out[out.length - 1] = { i, lo: Math.min(last.lo, v), hi: Math.max(last.hi, v) };
    else out.push({ i, lo: v, hi: v });
  }
  return out;
}

/** SVG path data: one vertical stitch per slot, scaled between `top` and `bottom`. */
export function stitchPath(list, top, bottom) {
  const lo = Math.min(...list.map((s) => s.lo)), span = Math.max(...list.map((s) => s.hi)) - lo || 1;
  const y = (v) => (bottom - ((v - lo) / span) * (bottom - top)).toFixed(1);
  return list.map((s) => `M${s.i + 0.5} ${y(s.lo)}V${y(s.hi)}`).join('');
}

const midnight = (day) => new Date(`${day}T00:00:00`).getTime();
/** Sleep stages as [stage, fromMinute, toMinute], cut to this calendar day. */
function sleepSpans(sleep, day) {
  if (!sleep?.stages?.length) return [];
  const at = (t) => (new Date(t).getTime() - midnight(day)) / 60000;
  return sleep.stages
    .map((s, i) => [s.stage, Math.max(0, at(s.start)), Math.min(DAY_MIN, at(sleep.stages[i + 1]?.start ?? sleep.wake))])
    .filter(([, a, b]) => b > a);
}

/** Heart rate stitches, the sleep thread and hourly steps on one 24-hour axis. */
export function renderStrip(recs, day) {
  const hr = stitches(recs[2]?.samples), steps = recs[0]?.channels?.steps ?? [], most = Math.max(1, ...steps);
  const thread = sleepSpans(recs[15]?.sleep, day)
    .map(([stage, a, b]) => `<path class="${/^\w+$/.test(stage) ? stage : 'light'}" d="M${(a / 10).toFixed(2)} ${SLEEP_Y}H${(b / 10).toFixed(2)}"/>`).join('');
  const blocks = steps.slice(0, 24).map((v, h) => {
    const tall = (v / most) * (STEPS.bottom - STEPS.top);
    return v > 0 ? `<rect x="${h * 6 + 0.4}" y="${(STEPS.bottom - tall).toFixed(1)}" width="5.2" height="${tall.toFixed(1)}"/>` : '';
  }).join('');
  const slept = sleepSpans(recs[15]?.sleep, day).reduce((end, [, , b]) => (b < 1080 ? Math.max(end, b) : end), 0) / DAY_MIN;
  const peak = hr.reduce((a, b) => (b.hi > (a?.hi ?? 0) ? b : a), null);
  const tag = peak ? `<b class="peak" style="left:${Math.min(90, Math.max(8, (peak.i / BINS) * 100)).toFixed(1)}%">${peak.hi} highest</b>` : '';
  return `<svg class="sew" viewBox="0 0 ${BINS} 100" preserveAspectRatio="none" aria-hidden="true">
    ${hr.length ? `<path class="hr" d="${stitchPath(hr, HR.top, HR.bottom)}"/>` : ''}<g class="thread">${thread}</g><g class="blocks">${blocks}</g></svg>
  ${tag}${thread ? `<span class="lab sl" style="left:${(slept * 100).toFixed(1)}%">Sleep</span>` : ''}${blocks ? '<span class="lab st">Steps</span>' : ''}`;
}

/** Nearest valid sample within `reach` minutes of `minute`. */
function near(rec, minute, reach) {
  if (!rec?.samples?.length) return null;
  const step = stepOf(rec), at = Math.floor((minute * 60) / step), span = Math.ceil((reach * 60) / step);
  for (let d = 0; d <= span; d++) for (const i of [at - d, at + d]) if (ok(rec.samples[i])) return rec.samples[i];
  return null;
}

/** Everything the band recorded at one minute of the day; null where it has nothing. */
export function readAt(recs, day, minute) {
  return {
    hr: near(recs[2], minute, 5), spo2: near(recs[4], minute, 10), stress: near(recs[22], minute, 10),
    energy: near(recs[21], minute, 15), temp: near(recs[8], minute, 10), breath: near(recs[19], minute, 10),
    steps: recs[0]?.channels?.steps?.[Math.floor(minute / 60)] ?? null,
    stage: sleepSpans(recs[15]?.sleep, day).find(([, a, b]) => minute >= a && minute < b)?.[0] ?? null,
  };
}

/** Where the clasp rests first: the newest heart rate reading, or noon. */
export function lastMinute(recs) {
  const at = recs[2]?.samples?.findLastIndex(ok) ?? -1;
  return at < 0 ? 720 : Math.min(DAY_MIN - 1, Math.floor((at * stepOf(recs[2])) / 60));
}

// ---------- sample day: made-up numbers, always labelled, never saved or exported ----------
export const SAMPLE_DAY = '2026-01-02';
export const SAMPLE_MINUTE = 1106; // mid-run
const WAKE = 410, RUN = [1080, 1118];
const NIGHT = [['light', 25], ['deep', 45], ['light', 40], ['rem', 20], ['light', 50], ['deep', 35], ['light', 45], ['awake', 8],
  ['rem', 35], ['light', 55], ['deep', 15], ['rem', 40], ['light', 35], ['awake', 12]];
const WALKS = [6, 9, 12, 17];
const wobble = (i) => (Math.sin(i * 0.71) + Math.sin(i * 0.233 + 1) + Math.sin(i * 1.93 + 2)) / 3;

function sampleHeart(m) {
  if (m < WAKE) return 52 + wobble(m) * 4 + 5 * Math.sin(m / 55);
  if (m >= RUN[0] && m < RUN[1] + 14) return m < RUN[1] ? 158 - 70 * Math.exp(-(m - RUN[0]) / 6) + wobble(m) * 5 : 96 + wobble(m) * 6;
  return 68 + 7 * Math.sin(m / 83) + 5 * Math.sin(m / 31) + wobble(m) * (6 + 4 * Math.sin(m / 57)) + (WALKS.includes(Math.floor(m / 60)) ? 20 + wobble(m * 3) * 8 : 0);
}

/** A history object shaped exactly like a synced one, so the same views can draw it. */
export function sampleHistory() {
  const every = (n, fn) => Array.from({ length: n }, (_, i) => fn((i * DAY_MIN) / n, i));
  const asleep = (m, v) => (m < WAKE ? v : 0);
  const steps = [0, 0, 0, 0, 0, 0, 340, 210, 620, 1480, 260, 240, 1100, 380, 210, 190, 240, 860, 4310, 420, 310, 120, 60, 0];
  const bed = midnight(SAMPLE_DAY) - 50 * 60000, total = (kind) => NIGHT.reduce((n, [s, min]) => n + (s === kind ? min : 0), 0);
  const starts = NIGHT.map((_, i) => NIGHT.slice(0, i).reduce((n, [, min]) => n + min, 0));
  const iso = (min) => new Date(bed + min * 60000).toISOString();
  const data = {
    0: { channels: { steps }, totals: { steps: steps.reduce((a, b) => a + b, 0), distance_m: 8390, calories: 2310, active_calories: 540 } },
    2: { interval_s: 30, resting_hr: 49, samples: every(2880, (m) => Math.round(sampleHeart(m))) },
    4: { interval_s: 300, samples: every(288, (m, i) => Math.round(97 + wobble(i) * 1.8)) },
    8: { interval_s: 300, samples: every(288, (m, i) => Math.round((asleep(m, 1.4) + 33.1 + wobble(i) * 0.5) * 10) / 10) },
    11: { interval_s: 3600, samples: steps.map((v) => (v > 100 ? 1 : 0)) },
    14: { interval_s: 300, samples: every(288, (m) => (m >= RUN[0] && m < RUN[1] ? 3 : WALKS.includes(Math.floor(m / 60)) && m % 60 < 20 ? 1 : 0)) },
    15: { sleep: {
      bedtime: iso(0), wake: iso(460), total_min: total('deep') + total('light') + total('rem'), deep_min: total('deep'), light_min: total('light'),
      rem_min: total('rem'), awake_min: total('awake'), score: 84, efficiency: 96, latency_min: 9, stages: NIGHT.map(([stage], i) => ({ stage, start: iso(starts[i]) })),
    } },
    17: { health_score: 82 },
    19: { interval_s: 300, samples: every(288, (m, i) => asleep(m, Math.round(14 + wobble(i) * 2))) },
    20: { workouts: [{ kind: 'run', start: iso(50 + RUN[0]), duration_s: (RUN[1] - RUN[0]) * 60, steps: 4310, kcal: 362 }] },
    21: { interval_s: 900, samples: every(96, (m) => Math.round(m < WAKE ? 38 + (m / WAKE) * 54 : 92 - ((m - WAKE) / (DAY_MIN - WAKE)) * 58 - (m > RUN[0] ? 8 : 0))) },
    22: { interval_s: 300, samples: every(288, (m, i) => Math.round((m < WAKE ? 18 : 41) + wobble(i) * 16)) },
    27: { interval_s: 30, samples: every(2880, (m, i) => asleep(m, Math.round(58 + wobble(i / 9) * 17))) },
  };
  const date = `${SAMPLE_DAY}T00:00:00`;
  return { ...EMPTY, records: Object.fromEntries(Object.entries(data).map(([id, rec]) => [`${id}|${date}`, { metric: Number(id), date, ...rec }])) };
}
