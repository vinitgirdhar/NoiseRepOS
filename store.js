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

  /** Daily values for one metric key, for sparklines / trends. */
  function daily(day) {
    const s = score(day), n = s.night, act = rec(0, day)?.totals;
    return {
      day, recovery: s.recovery, strain: s.strain?.score ?? null, sleep: n.sleep?.total_min ?? null,
      sleepPerf: s.sleepPerformance, hrv: n.hrv?.value ?? null, rhr: n.rhr?.value ?? null,
      steps: act?.steps ?? null, calories: act?.calories ?? null, activeCal: act?.active_calories ?? null,
      distance: act?.distance_m ?? null, spo2: avg(nz(rec(4, day)?.samples)), resp: avg(nz(rec(19, day)?.samples)),
      temp: avg(nz(rec(8, day)?.samples)), stress: avg(nz(rec(22, day)?.samples)),
      battery: nz(rec(21, day)?.samples).at(-1) ?? null, hr: avg(nz(rec(2, day)?.samples)),
    };
  }
  /** Last `n` calendar days ending at `end` (gaps included as null). */
  function range(n, end = today) {
    const [y, m, d] = end.split('-').map(Number);
    return Array.from({ length: n }, (_, i) => isoDay(new Date(y, m - 1, d - (n - 1 - i)).getTime()))
      .map((day) => (days.includes(day) ? daily(day) : { day }));
  }
  return { history, days, today, rec, night, score, daily, range };
}
