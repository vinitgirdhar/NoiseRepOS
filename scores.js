// Daily scores (Whoop-style): strain, sleep need/debt, recovery.
// 1:1 port of the Python client's noiserep/scores.py. Published methods;
// constants marked OWN there are approximations, so scores are trends, not clinical.
import { nightVitals } from './vitals.js';

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const pstdev = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const r1 = (x) => Math.round(x * 10) / 10;

// ---------- heart-rate zones + strain ----------
/** Tanaka 2001 (208 - 0.7 age), raised to the observed 99.5th percentile. */
export function hrMax(age, hrValues) {
  let predicted = age ? 208 - 0.7 * age : 190;
  if (hrValues.length >= 1000) {
    const s = [...hrValues].sort((a, b) => a - b);
    predicted = Math.max(predicted, s[Math.floor(0.995 * (s.length - 1))]);
  }
  return r1(predicted);
}
const ZONES = [0.5, 0.6, 0.7, 0.8, 0.9]; // Edwards 1993, % HRmax
export const zoneOf = (bpm, hrmax) => ZONES.filter((f) => bpm >= f * hrmax).length;

/** Edwards TRIMP -> { score 0-100, minutes per zone 1-5, trimp }. */
export function strain(hrValues, hrmax, cadenceS = 30) {
  const minutes = [0, 0, 0, 0, 0];
  for (const bpm of hrValues) { const z = zoneOf(bpm, hrmax); if (z) minutes[z - 1] += cadenceS / 60; }
  const trimp = minutes.reduce((s, m, i) => s + (i + 1) * m, 0);
  return { score: r1(100 * (1 - Math.exp(-trimp / 150))), minutes: minutes.map(r1), trimp: r1(trimp) };
}

// ---------- sleep ----------
export const sleepNeedMin = (age) => (age != null && age < 18 ? 540 : 480); // Hirshkowitz 2015
export const sleepDebtMin = (slept, need) => Math.trunc(slept.reduce((s, m) => s + Math.max(0, need - m), 0));

// ---------- recovery ----------
export const BASELINE_NIGHTS = 30, MIN_BASELINE = 4;
const W = { hrv: 0.5, rhr: 0.25, sleep: 0.25 };
function z(value, history, invert, floor) {
  if (value == null || history.length < MIN_BASELINE) return null;
  const v = (value - mean(history)) / Math.max(pstdev(history), floor);
  return invert ? -v : v;
}
function erf(x) { // Abramowitz-Stegun 7.1.26 (|error| < 1.5e-7)
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x >= 0 ? y : -y;
}
/** 0-100 vs the trailing 30-night baseline; null until 4 nights. A baseline night reads ~60. */
export function recovery(hrv, rhr, sleepScore, history) {
  const past = history.slice(-BASELINE_NIGHTS);
  const zs = {
    hrv: z(hrv, past.map((h) => h.hrv).filter(Boolean), false, 5),
    rhr: z(rhr, past.map((h) => h.rhr).filter(Boolean), true, 2),
    sleep: sleepScore != null ? (sleepScore - 75) / 12 : null,
  };
  if (zs.hrv === null && zs.rhr === null) return null;
  const used = Object.entries(zs).filter(([, v]) => v !== null);
  const zbar = used.reduce((s, [k, v]) => s + W[k] * v, 0) / used.reduce((s, [k]) => s + W[k], 0);
  return r1(100 * 0.5 * (1 + erf((zbar + 0.25) / Math.SQRT2)));
}

// ---------- one calendar day from stored history ----------
const DAY = 86400000;
const midnight = (iso) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
export const isoDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function hrOf(history, dayIso) {
  const r = history.records?.[`2|${dayIso}T00:00:00`];
  return r ? r.samples.filter((v) => v > 0) : [];
}

/** Everything for one day; missing inputs stay null. `age` optional (Settings); `nightOf` lets callers memoise. */
export function dayScores(history, dayIso, age = null, nightOf = (d) => nightVitals(history, d)) {
  const night = nightOf(dayIso);
  const out = { day: dayIso, night, sleepNeed: sleepNeedMin(age), strain: null, hrmax: null, recovery: null, baselineNights: 0, sleepDebt: null };
  const hrDay = hrOf(history, dayIso);
  if (hrDay.length) {
    const hist = [];
    for (let b = 30; b >= 0; b--) hist.push(...hrOf(history, isoDay(midnight(dayIso) - b * DAY)));
    out.hrmax = hrMax(age, hist);
    out.strain = strain(hrDay, out.hrmax);
  }
  const past = [], slept = [];
  for (let b = BASELINE_NIGHTS; b >= 1; b--) {
    const v = nightOf(isoDay(midnight(dayIso) - b * DAY));
    past.push({ hrv: v.hrv?.value ?? null, rhr: v.rhr?.value ?? null });
    if (b <= 7 && v.sleep?.total_min) slept.push(v.sleep.total_min);
  }
  out.baselineNights = past.filter((h) => h.hrv).length;
  if (night.sleep?.total_min) slept.push(night.sleep.total_min);
  out.sleepDebt = slept.length ? sleepDebtMin(slept, out.sleepNeed) : null;
  out.sleepPerformance = night.sleep?.total_min ? Math.min(100, Math.round((100 * night.sleep.total_min) / out.sleepNeed)) : null;
  out.recovery = recovery(night.hrv?.value ?? null, night.rhr?.value ?? null, night.sleep?.score ?? null, past);
  return out;
}
