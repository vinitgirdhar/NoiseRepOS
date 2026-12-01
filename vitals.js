// Stage two: derived night vitals (sleep stages, HRV, resting HR).
// 1:1 ports of the Python client (noiserep/scores.py, analytics.py,
// sleepstage.py). Times are ms epochs in the phone's zone, which the band
// clock follows. Anything not computable stays null; estimates are labelled.

const S = 1000, EPOCH_S = 300, EPOCH = EPOCH_S * S;
export const AWAKE = 'awake', LIGHT = 'light', DEEP = 'deep', REM = 'rem';

// ---------- Python-compatible stats ----------
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
function median(a) {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const pstdev = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
function pyRound(x) { // round-half-even, like Python's round()
  const f = Math.floor(x), d = x - f;
  return d > 0.5 ? f + 1 : d < 0.5 ? f : (f % 2 ? f + 1 : f);
}
const r1 = (x) => Math.round(x * 10) / 10;
/** Percentile rank 0..1 among the non-null values (null -> 0.5). */
function ranks(values) {
  const known = values.filter((v) => v !== null).sort((a, b) => a - b);
  if (known.length < 2) return values.map(() => 0.5);
  return values.map((v) => (v === null ? 0.5
    : (known.filter((k) => k < v).length + 0.5 * known.filter((k) => k === v).length) / known.length));
}

// ---------- HRV: RMSSD (Task Force 1996) with Malik ectopic filter ----------
export function cleanRr(rr) {
  const ok = (v) => v >= 300 && v <= 2000;
  return rr.map((v, i) => {
    if (!ok(v)) return null;
    const med = median(rr.slice(Math.max(0, i - 2), i + 3).filter(ok));
    return Math.abs(v - med) <= 0.2 * med ? v : null;
  });
}
export function rmssd(clean) {
  const d = [];
  for (let i = 1; i < clean.length; i++) if (clean[i - 1] !== null && clean[i] !== null) d.push(clean[i] - clean[i - 1]);
  return d.length < 29 ? null : Math.sqrt(mean(d.map((x) => x * x)));
}
/** Beats grouped per epoch; slots repeat a beat longer than 1 s, so exact repeats collapse. */
function epochBeats(beats, start, n, size) {
  const out = Array.from({ length: n }, () => []);
  let prev;
  for (const [t, rr] of beats) {
    if (rr === prev) continue;
    prev = rr;
    const i = Math.floor((t - start) / size);
    if (t >= start && i < n) out[i].push(rr);
  }
  return out;
}
/** Five-minute RMSSDs in [start, end]. */
export function hrvWindows(beats, start, end) {
  const n = Math.floor((end - start) / EPOCH) + 1;
  return epochBeats(beats.filter(([t]) => t <= end), start, n, EPOCH)
    .map((b, k) => [start + k * EPOCH, b.length ? rmssd(cleanRr(b)) : null]).filter(([, v]) => v !== null);
}
/** Median of five-minute RMSSDs: an app estimate, not the vendor formula. */
export function nightlyHrv(beats, start, end) {
  const v = hrvWindows(beats, start, end).map(([, x]) => x);
  return v.length ? r1(median(v)) : null;
}

// ---------- resting HR ----------
/** Lowest 5-minute mean HR (>= 5 readings) in the window. */
export function nightlyRhr(hr, start, end) {
  const bins = new Map();
  for (const [t, bpm] of hr) {
    if (t < start || t > end || bpm < 25) continue;
    const k = Math.floor((t - start) / EPOCH);
    bins.set(k, [...(bins.get(k) || []), bpm]);
  }
  const means = [...bins.values()].filter((v) => v.length >= 5).map(mean);
  return means.length ? r1(Math.min(...means)) : null;
}

// ---------- sleep-stage estimate (sleepstage.py) ----------
// Cole-Kripke-style wake from movement + HR rise; deep/REM from an arousal
// rank of HR, HR spread and RMSSD (Walch 2019). An ESTIMATE, not EEG.
const KERNEL = [0.25, 0.5, 0.25];

function epochFeatures(bed, n, hr, movement) {
  const hrBins = Array.from({ length: n }, () => []);
  for (const [t, bpm] of hr) {
    const i = Math.floor((t - bed) / EPOCH);
    if (t >= bed && i < n && bpm >= 25) hrBins[i].push(bpm);
  }
  const act = new Array(n).fill(0);
  for (const [t, level] of movement || []) {
    const i = Math.floor((t - bed) / EPOCH);
    if (t >= bed && i < n) act[i] = Math.max(act[i], level);
  }
  const pad = [0, ...act, 0];
  const smooth = act.map((_, i) => KERNEL.reduce((s, k, j) => s + k * pad[i + j], 0));
  return { hrBins, smooth, hrMean: hrBins.map((b) => (b.length ? mean(b) : null)) };
}

function arousalRank(asleep, hrBins, hrMean, hrv) {
  const spread = hrBins.map((_, i) => {
    const w = hrBins.slice(Math.max(0, i - 1), i + 2).flat();
    return w.length >= 5 ? pstdev(w) : null;
  });
  const sub = (xs) => asleep.map((i) => xs[i]);
  const [rHr, rSp, rHrv] = [ranks(sub(hrMean)), ranks(sub(spread)), ranks(sub(hrv))];
  const raw = new Map(asleep.map((i, k) => [i, (rHr[k] + rSp[k] + (1 - rHrv[k])) / 3]));
  const arousal = new Map(asleep.map((i) => [i,
    [-1, 0, 1].reduce((s, d, j) => s + KERNEL[j] * (raw.has(i + d) ? raw.get(i + d) : raw.get(i)), 0)]));
  const order = ranks(asleep.map((i) => arousal.get(i)));
  return { arousal, rank: new Map(asleep.map((i, k) => [i, order[k]])) };
}

/** Per-epoch stages for [bed, wake]; hr/movement/rri are [ms, value] lists.
 *  movement = null means "not synced" (HR-only wake detection). */
export function stageNight(bed, wake, hr, movement, rri = []) {
  const tibS = (wake - bed) / S, n = Math.ceil(tibS / EPOCH_S);
  if (n < 12) return null;
  const { hrBins, smooth, hrMean } = epochFeatures(bed, n, hr, movement);
  if (hrBins.filter((b) => b.length).length < 0.5 * n) return null;
  const base = median(hrMean.filter((v) => v !== null));
  const awake = smooth.map((s, i) => s >= 1.5 || (hrMean[i] !== null && hrMean[i] > base + 12));
  let onset = -1;
  for (let i = 0; i + 3 <= n && onset < 0; i++) if (!awake.slice(i, i + 3).some(Boolean)) onset = i;
  if (onset < 0) return null;
  for (let i = 0; i < onset; i++) awake[i] = true;

  const hrv = epochBeats(rri, bed, n, EPOCH).map((b) => (b.length >= 30 ? rmssd(cleanRr(b)) : null));
  const asleep = [...Array(n).keys()].filter((i) => !awake[i]);
  const { arousal, rank } = arousalRank(asleep, hrBins, hrMean, hrv);
  const stage = awake.map((a) => (a ? AWAKE : LIGHT));
  const deepPool = asleep.filter((i) => smooth[i] === 0 && rank.get(i) <= 0.35 && i < onset + (2 / 3) * (n - onset))
    .sort((a, b) => arousal.get(a) - arousal.get(b));
  for (const i of deepPool.slice(0, Math.floor(0.22 * asleep.length))) stage[i] = DEEP;
  const remPool = asleep.filter((i) => stage[i] === LIGHT && rank.get(i) >= 0.7 && i >= onset + 12)
    .sort((a, b) => arousal.get(b) - arousal.get(a));
  for (const i of remPool.slice(0, Math.floor(0.27 * asleep.length))) stage[i] = REM;
  for (let i = 1; i < n - 1; i++) { // a lone epoch between two identical stages is noise
    if (stage[i - 1] === stage[i + 1] && stage[i + 1] !== stage[i] && stage[i] !== AWAKE) stage[i] = stage[i - 1];
  }
  return { stage, onset, tibS };
}

/** AASM-style roll-up of a stageNight result. */
export function summarizeNight(bed, night) {
  const { stage, onset, tibS } = night;
  const secs = { [AWAKE]: 0, [LIGHT]: 0, [DEEP]: 0, [REM]: 0 };
  const changes = [];
  stage.forEach((s, i) => {
    secs[s] += Math.min(EPOCH_S, tibS - i * EPOCH_S);
    if (s !== stage[i - 1]) changes.push({ start: bed + i * EPOCH, stage: s });
  });
  const mins = Object.fromEntries(Object.entries(secs).map(([k, v]) => [k, pyRound(v / 60)]));
  const tib = pyRound(tibS / 60), tst = tib - mins[AWAKE];
  const last = stage.findLastIndex((s) => s !== AWAKE);
  return {
    bedtime: bed, wake: bed + tibS * S, fell_asleep: bed + onset * EPOCH, woke_up: bed + (last + 1) * EPOCH,
    total_min: tst, deep_min: mins[DEEP], light_min: mins[LIGHT], rem_min: mins[REM], awake_min: mins[AWAKE],
    latency_min: pyRound((onset * EPOCH_S) / 60), efficiency: pyRound((100 * tst) / tib), in_bed_min: tib, stages: changes,
  };
}

// ---------- one night from stored history ----------
const H = 3600 * S;
const midnight = (iso) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
function seriesPairs(records, metric, lo, hi) {
  return Object.values(records).filter((r) => r.metric === metric && r.samples && r.interval_s)
    .flatMap((r) => r.samples.map((v, i) => [midnight(r.date) + i * r.interval_s * S, v]))
    .filter(([t, v]) => v > 0 && t >= lo && t <= hi).sort((a, b) => a[0] - b[0]);
}

/** Longest asleep block in [lo, hi], split by >= 30 min of continuous wake. */
export function mainSleepBlock(lo, hi, hr, movement, beats) {
  const first = stageNight(lo, hi, hr, movement, beats);
  if (!first) return null;
  const blocks = [];
  let cur = null, wakeRun = 0;
  first.stage.forEach((s, i) => {
    if (s === AWAKE) { if (++wakeRun === 6 && cur) { blocks.push(cur); cur = null; } return; }
    wakeRun = 0;
    if (cur) { cur.end = i; cur.n++; } else cur = { start: i, end: i, n: 1 };
  });
  if (cur) blocks.push(cur);
  const best = blocks.sort((a, b) => b.n - a.n)[0];
  return best ? [lo + best.start * EPOCH, Math.min(hi, lo + (best.end + 1) * EPOCH)] : null;
}

/** Night ending on `dayIso` (prev 18:00 .. day 14:00). Band values win; estimates are labelled. */
export function nightVitals(history, dayIso) {
  const lo = midnight(dayIso) - 6 * H, hi = midnight(dayIso) + 14 * H;
  const recs = history.records || {};
  const hr = seriesPairs(recs, 2, lo, hi);
  const hasMove = Object.values(recs).some((r) => r.metric === 14 && midnight(r.date) >= lo - 18 * H && midnight(r.date) <= hi);
  const movement = hasMove ? seriesPairs(recs, 14, lo, hi) : null;
  const beats = Object.entries(history.beats || {}).map(([s, v]) => [s * S, v])
    .filter(([t, v]) => t >= lo && t <= hi && v >= 250 && v <= 3000).sort((a, b) => a[0] - b[0]);

  const band = recs[`15|${dayIso.slice(0, 10)}T00:00:00`]?.sleep;
  let sleep = null, win = null;
  if (band) { sleep = { ...band, source: 'band' }; win = [Date.parse(band.bedtime), Date.parse(band.wake)]; }
  else if (hr.length) {
    // RRI bursts can't mark the window (this band leaves multi-hour beat gaps at night), so
    // stage the whole HR span, keep the longest sleep block, and stage that block again.
    win = mainSleepBlock(hr[0][0], hr.at(-1)[0], hr, movement, beats);
    const night = win && stageNight(win[0], win[1], hr, movement, beats);
    if (night) sleep = { ...summarizeNight(win[0], night), source: movement?.length ? 'estimate (HR + movement)' : 'estimate (HR only, no movement recorded)' };
  }

  const w0 = sleep ? (sleep.fell_asleep ?? win[0]) : null, w1 = sleep ? (sleep.woke_up ?? win[1]) : null;
  const vendorHrv = w0 ? seriesPairs(recs, 27, w0, w1).map(([, v]) => v) : [];
  const beatHrv = w0 ? nightlyHrv(beats, w0, w1) : null;
  const hrv = vendorHrv.length ? { value: r1(mean(vendorHrv)), source: 'band sleep HRV' }
    : beatHrv !== null ? { value: beatHrv, unit: 'ms RMSSD', source: 'estimate from beats' } : null;
  const bandRhr = recs[`2|${dayIso.slice(0, 10)}T00:00:00`]?.resting_hr;
  const estRhr = w0 ? nightlyRhr(hr, w0, w1) : null;
  const rhr = bandRhr ? { value: bandRhr, source: 'band' } : estRhr !== null ? { value: estRhr, source: 'estimate: lowest 5-min avg asleep' } : null;
  return { sleep, hrv, rhr, beats: beats.length };
}
