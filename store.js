// Local history (localStorage) + per-day derived series, memoised per load.
import { nightVitals } from './vitals.js';
import { dayScores, isoDay } from './scores.js';

export const KEY = 'noiserep-history-v1';
const SETTINGS = 'noiserep-settings-v1';
const EMPTY = { records: {}, files: {}, beats: {}, device: null, lastSync: null };

export const load = () => ({ ...EMPTY, ...JSON.parse(localStorage.getItem(KEY) || '{}') });
export const save = (h) => localStorage.setItem(KEY, JSON.stringify(h));
export const settings = () => ({ age: null, ...JSON.parse(localStorage.getItem(SETTINGS) || '{}') });
export const saveSettings = (s) => localStorage.setItem(SETTINGS, JSON.stringify(s));

/** Fold one sync result into history. Newer records win; beats dedupe per second. */
export function merge(history, res, logText = '') {
  const records = { ...history.records };
  for (const r of res.records) records[`${r.metric}|${r.date}`] = r;
  // ponytail: localStorage caps ~5 MB (~2-3 weeks of beats); move to IndexedDB when it fills.
  const beats = { ...history.beats };
  const files = { ...history.files };
  for (const f of res.files) {
    if (f.rri) for (const [t, v] of f.rri.beats) beats[t / 1000] = v;
    files[f.name] = { name: f.name, size: f.size, chunks: f.chunks, complete: f.complete,
      beats: f.rri ? f.rri.beats.length : null, start: f.rri?.start, end: f.rri?.end, hex: f.hex };
  }
  return { ...history, records, files, beats, device: res.device ?? history.device, lastSync: new Date().toISOString(),
    lastSyncDebug: { other: res.other, unknown: res.unknown, log: logText.slice(0, 30000) } };
}

const nz = (a) => (a || []).filter((v) => v > 0);
/** Typical adult ranges, used only until 4 days of personal baseline exist. */
const TYPICAL = { resp: [12, 20], spo2: [95, 100], rhr: [40, 80], sleep: [420, 540], temp: null };
const FLOOR = { hrv: 5, rhr: 2, resp: 1, spo2: 1, temp: 0.3, sleep: 30, rem: 10, deep: 10, recovery: 8, strain: 5, steps: 500, calories: 100, dayHr: 3, exercise: 5, dip: 3, sleepPerf: 5 };
/** Personal normal band: mean ± 1 SD of up to 30 prior days (needs 4), else the typical range. */
export function band(prior, key) {
  const v = prior.filter((x) => x != null);
  if (v.length >= 4) {
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.max(Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length), FLOOR[key] ?? 1);
    return { lo: m - sd, hi: m + sd, source: 'personal' };
  }
  const t = TYPICAL[key];
  return t ? { lo: t[0], hi: t[1], source: 'typical' } : { lo: null, hi: null, source: null };
}
const avg = (a) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : null);

/** View model: memoised nights/scores for one loaded history. */
export function model(history, age) {
  const nights = new Map(), scores = new Map();
  const rec = (m, day) => history.records[`${m}|${day}T00:00:00`];
  const night = (day) => nights.get(day) ?? nights.set(day, nightVitals(history, day)).get(day);
  const days = [...new Set(Object.values(history.records).map((r) => r.date.slice(0, 10)))].sort();
  const today = isoDay(Date.now());

  function score(day) {
    if (!scores.has(day)) {
      scores.set(day, dayScores(history, day, age, night));
    }
    return scores.get(day);
  }

  /** HR samples of `day` as [ms, bpm] (non-zero). */
  function hrPairs(day) {
    const r = rec(2, day);
    if (!r) return [];
    const t0 = new Date(`${day}T00:00:00`).getTime();
    return r.samples.map((v, i) => [t0 + i * r.interval_s * 1000, v]).filter(([, v]) => v > 0);
  }

  /** Every per-day value the screens use; null when the band gave nothing. */
  function daily(day) {
    const s = score(day), n = s.night, sl = n.sleep, act = rec(0, day)?.totals;
    const hr = hrPairs(day), t0 = new Date(`${day}T00:00:00`).getTime();
    const dayHr = avg(hr.filter(([t]) => t >= t0 + 9 * 3600e3 && t < t0 + 21 * 3600e3).map(([, v]) => v));
    const w0 = sl ? (sl.fell_asleep ?? Date.parse(sl.bedtime)) : null, w1 = sl ? (sl.woke_up ?? Date.parse(sl.wake)) : null;
    const nightHr = w0 ? avg(hr.filter(([t]) => t >= w0 && t <= w1).map(([, v]) => v)) : null;
    const wo = rec(20, day)?.workouts ?? [];
    return {
      day, recovery: s.recovery, strain: s.strain?.score ?? null, sleep: sl?.total_min ?? null,
      sleepPerf: s.sleepPerformance, rem: sl?.rem_min ?? null, deep: sl?.deep_min ?? null, sleepDebt: s.sleepDebt,
      hrv: n.hrv?.value ?? null, rhr: n.rhr?.value ?? null, dayHr,
      dip: dayHr && nightHr ? Math.round(((dayHr - nightHr) / dayHr) * 100) : null,
      exercise: wo.length ? Math.round(wo.reduce((m, w) => m + (w.duration_s || 0), 0) / 60) : (rec(0, day) ? 0 : null),
      steps: act?.steps ?? null, calories: act?.calories ?? null, activeCal: act?.active_calories ?? null,
      distance: act?.distance_m ?? null, spo2: avg(nz(rec(4, day)?.samples)), resp: avg(nz(rec(19, day)?.samples)),
      temp: avg(nz(rec(8, day)?.samples)), stress: avg(nz(rec(22, day)?.samples)), stressNow: nz(rec(22, day)?.samples).at(-1) ?? null,
      battery: nz(rec(21, day)?.samples).at(-1) ?? null, hr: avg(nz(rec(2, day)?.samples)),
    };
  }
  /** Last `n` calendar days ending at `end` (gaps included as null). */
  function range(n, end = today) {
    const [y, m, d] = end.split('-').map(Number);
    return Array.from({ length: n }, (_, i) => isoDay(new Date(y, m - 1, d - (n - 1 - i)).getTime()))
      .map((day) => (days.includes(day) ? daily(day) : { day }));
  }

  /** 30-day trend for one key, each day with the personal normal band from the days before it. */
  function trend(key, end = today, n = 30) {
    const all = range(n + 30, end).map((x) => x[key] ?? null);
    return all.slice(30).map((v, i) => ({ v, ...band(all.slice(i, i + 30), key) }));
  }
  /** Where `day`'s value sits vs its band: 'normal' | 'above' | 'below' | 'none'. */
  function status(key, day = today) {
    const t = trend(key, day, 1)[0];
    if (t.v == null) return { state: 'none', ...t };
    if (t.lo == null) return { state: 'baseline', ...t };
    return { state: t.v > t.hi ? 'above' : t.v < t.lo ? 'below' : 'normal', ...t };
  }
  return { history, days, today, rec, night, score, daily, range, trend, status, hrPairs };
}
