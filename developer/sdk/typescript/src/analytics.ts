// Optional derived vitals & daily readiness scores (RMSSD HRV, Nightly RHR, Sleep Staging, TRIMP Strain, Z-Score Recovery).
// Clearly separated from native band firmware values so apps can label estimates honestly.

const S = 1000;
const EPOCH_S = 300;
const EPOCH = EPOCH_S * S;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const KERNEL = [0.25, 0.5, 0.25];

export const STAGE_AWAKE = 'awake' as const;
export const STAGE_LIGHT = 'light' as const;
export const STAGE_DEEP = 'deep' as const;
export const STAGE_REM = 'rem' as const;

export const BASELINE_NIGHTS = 30;
export const MIN_BASELINE = 4;

const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
function median(a: number[]): number {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const pstdev = (a: number[]): number => {
  const m = mean(a);
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)));
};
function pyRound(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  return d > 0.5 ? f + 1 : d < 0.5 ? f : f % 2 ? f + 1 : f;
}
const r1 = (x: number): number => Math.round(x * 10) / 10;

function ranks(values: Array<number | null>): number[] {
  const known = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (known.length < 2) return values.map(() => 0.5);
  return values.map((v) =>
    v === null
      ? 0.5
      : (known.filter((k) => k < v).length + 0.5 * known.filter((k) => k === v).length) / known.length,
  );
}

/** Malik ectopic filter: keeps 300–2000 ms beats within ±20% of local 5-beat median. */
export function cleanRr(rr: ReadonlyArray<number>): Array<number | null> {
  const ok = (v: number): boolean => v >= 300 && v <= 2000;
  return rr.map((v, i) => {
    if (!ok(v)) return null;
    const med = median(rr.slice(Math.max(0, i - 2), i + 3).filter(ok));
    return Math.abs(v - med) <= 0.2 * med ? v : null;
  });
}

export function rmssd(clean: ReadonlyArray<number | null>): number | null {
  const diffs: number[] = [];
  for (let i = 1; i < clean.length; i++) {
    const prev = clean[i - 1];
    const curr = clean[i];
    if (prev !== null && curr !== null) diffs.push(curr - prev);
  }
  return diffs.length < 29 ? null : Math.sqrt(mean(diffs.map((x) => x * x)));
}

function epochBeats(
  beats: ReadonlyArray<[number, number]>,
  start: number,
  n: number,
  size: number,
): number[][] {
  const out = Array.from({ length: n }, () => [] as number[]);
  let prev: number | undefined;
  for (const [t, rr] of beats) {
    if (rr === prev) continue;
    prev = rr;
    const i = Math.floor((t - start) / size);
    if (t >= start && i < n) out[i].push(rr);
  }
  return out;
}

export function hrvWindows(
  beats: ReadonlyArray<[number, number]>,
  start: number,
  end: number,
): Array<[number, number]> {
  const n = Math.floor((end - start) / EPOCH) + 1;
  return epochBeats(
    beats.filter(([t]) => t <= end),
    start,
    n,
    EPOCH,
  )
    .map((b, k) => [start + k * EPOCH, b.length ? rmssd(cleanRr(b)) : null] as [number, number | null])
    .filter((entry): entry is [number, number] => entry[1] !== null);
}

export function nightlyHrv(
  beats: ReadonlyArray<[number, number]>,
  start: number,
  end: number,
): number | null {
  const v = hrvWindows(beats, start, end).map(([, x]) => x);
  return v.length ? r1(median(v)) : null;
}

export function nightlyRhr(
  hr: ReadonlyArray<[number, number]>,
  start: number,
  end: number,
): number | null {
  const bins = new Map<number, number[]>();
  for (const [t, bpm] of hr) {
    if (t < start || t > end || bpm < 25 || bpm >= 255) continue;
    const k = Math.floor((t - start) / EPOCH);
    bins.set(k, [...(bins.get(k) || []), bpm]);
  }
  const means = [...bins.values()].filter((v) => v.length >= 5).map(mean);
  return means.length ? r1(Math.min(...means)) : null;
}

function epochFeatures(
  bed: number,
  n: number,
  hr: ReadonlyArray<[number, number]>,
  movement: ReadonlyArray<[number, number]> | null,
) {
  const hrBins = Array.from({ length: n }, () => [] as number[]);
  for (const [t, bpm] of hr) {
    const i = Math.floor((t - bed) / EPOCH);
    if (t >= bed && i < n && bpm >= 25 && bpm < 255) hrBins[i].push(bpm);
  }
  const act = new Array<number>(n).fill(0);
  for (const [t, level] of movement || []) {
    const i = Math.floor((t - bed) / EPOCH);
    if (t >= bed && i < n) act[i] = Math.max(act[i], level);
  }
  const pad = [0, ...act, 0];
  const smooth = act.map((_, i) => KERNEL.reduce((s, k, j) => s + k * pad[i + j], 0));
  return { hrBins, smooth, hrMean: hrBins.map((b) => (b.length ? mean(b) : null)) };
}

function arousalRank(asleep: number[], hrBins: number[][], hrMean: Array<number | null>, hrv: Array<number | null>) {
  const spread = hrBins.map((_, i) => {
    const w = hrBins.slice(Math.max(0, i - 1), i + 2).flat();
    return w.length >= 5 ? pstdev(w) : null;
  });
  const subset = <T>(xs: T[]): T[] => asleep.map((i) => xs[i]);
  const [rHr, rSp, rHrv] = [ranks(subset(hrMean)), ranks(subset(spread)), ranks(subset(hrv))];
  const raw = new Map(asleep.map((i, k) => [i, (rHr[k] + rSp[k] + (1 - rHrv[k])) / 3]));
  const arousal = new Map(
    asleep.map((i) => [
      i,
      [-1, 0, 1].reduce((s, d, j) => s + KERNEL[j] * (raw.get(i + d) ?? raw.get(i) ?? 0.5), 0),
    ]),
  );
  const order = ranks(asleep.map((i) => arousal.get(i) ?? null));
  return { arousal, rank: new Map(asleep.map((i, k) => [i, order[k]])) };
}

export function stageNight(
  bed: number,
  wake: number,
  hr: ReadonlyArray<[number, number]>,
  movement: ReadonlyArray<[number, number]> | null,
  rri: ReadonlyArray<[number, number]> = [],
) {
  const tibS = (wake - bed) / S;
  const n = Math.ceil(tibS / EPOCH_S);
  if (n < 12) return null;
  const { hrBins, smooth, hrMean } = epochFeatures(bed, n, hr, movement);
  if (hrBins.filter((b) => b.length).length < 0.5 * n) return null;
  const base = median(hrMean.filter((v): v is number => v !== null));
  const awake = smooth.map((s, i) => s >= 1.5 || (hrMean[i] !== null && (hrMean[i] as number) > base + 12));
  let onset = -1;
  for (let i = 0; i + 3 <= n && onset < 0; i++) if (!awake.slice(i, i + 3).some(Boolean)) onset = i;
  if (onset < 0) return null;
  for (let i = 0; i < onset; i++) awake[i] = true;

  const hrv = epochBeats(rri, bed, n, EPOCH).map((b) => (b.length >= 30 ? rmssd(cleanRr(b)) : null));
  const asleep = [...Array(n).keys()].filter((i) => !awake[i]);
  const { arousal, rank } = arousalRank(asleep, hrBins, hrMean, hrv);
  const stage: Array<'awake' | 'light' | 'deep' | 'rem'> = awake.map((a) => (a ? STAGE_AWAKE : STAGE_LIGHT));

  const deepPool = asleep
    .filter((i) => smooth[i] === 0 && (rank.get(i) ?? 1) <= 0.35 && i < onset + (2 / 3) * (n - onset))
    .sort((a, b) => (arousal.get(a) ?? 0) - (arousal.get(b) ?? 0));
  for (const i of deepPool.slice(0, Math.floor(0.22 * asleep.length))) stage[i] = STAGE_DEEP;

  const remPool = asleep
    .filter((i) => stage[i] === STAGE_LIGHT && (rank.get(i) ?? 0) >= 0.7 && i >= onset + 12)
    .sort((a, b) => (arousal.get(b) ?? 0) - (arousal.get(a) ?? 0));
  for (const i of remPool.slice(0, Math.floor(0.27 * asleep.length))) stage[i] = STAGE_REM;

  for (let i = 1; i < n - 1; i++) {
    if (stage[i - 1] === stage[i + 1] && stage[i + 1] !== stage[i] && stage[i] !== STAGE_AWAKE) {
      stage[i] = stage[i - 1];
    }
  }
  return { stage, onset, tibS };
}

export function summarizeNight(bed: number, night: { stage: Array<'awake' | 'light' | 'deep' | 'rem'>; onset: number; tibS: number }) {
  const { stage, onset, tibS } = night;
  const secs: Record<string, number> = { [STAGE_AWAKE]: 0, [STAGE_LIGHT]: 0, [STAGE_DEEP]: 0, [STAGE_REM]: 0 };
  const changes: Array<{ start: number; stage: string }> = [];
  stage.forEach((s, i) => {
    secs[s] += Math.min(EPOCH_S, tibS - i * EPOCH_S);
    if (s !== stage[i - 1]) changes.push({ start: bed + i * EPOCH, stage: s });
  });
  const mins = Object.fromEntries(Object.entries(secs).map(([k, v]) => [k, pyRound(v / 60)]));
  const tib = pyRound(tibS / 60);
  const tst = tib - mins[STAGE_AWAKE];
  const last = stage.findLastIndex((s) => s !== STAGE_AWAKE);
  return {
    bedtime: bed,
    wake: bed + tibS * S,
    fell_asleep: bed + onset * EPOCH,
    woke_up: bed + (last + 1) * EPOCH,
    total_min: tst,
    deep_min: mins[STAGE_DEEP],
    light_min: mins[STAGE_LIGHT],
    rem_min: mins[STAGE_REM],
    awake_min: mins[STAGE_AWAKE],
    latency_min: pyRound((onset * EPOCH_S) / 60),
    efficiency: pyRound((100 * tst) / tib),
    in_bed_min: tib,
    stages: changes,
  };
}

export function hrMax(age: number | null, hrValues: ReadonlyArray<number>): number {
  let predicted = age ? 208 - 0.7 * age : 190;
  if (hrValues.length >= 1000) {
    const s = [...hrValues].sort((a, b) => a - b);
    predicted = Math.max(predicted, s[Math.floor(0.995 * (s.length - 1))]);
  }
  return r1(predicted);
}

const ZONES = [0.5, 0.6, 0.7, 0.8, 0.9];
export const zoneOf = (bpm: number, hrmax: number): number => ZONES.filter((f) => bpm >= f * hrmax).length;

export function strain(hrValues: ReadonlyArray<number>, hrmax: number, cadenceS = 30) {
  const minutes = [0, 0, 0, 0, 0];
  for (const bpm of hrValues) {
    const z = zoneOf(bpm, hrmax);
    if (z) minutes[z - 1] += cadenceS / 60;
  }
  const trimp = minutes.reduce((s, m, i) => s + (i + 1) * m, 0);
  return { score: r1(100 * (1 - Math.exp(-trimp / 150))), minutes: minutes.map(r1), trimp: r1(trimp) };
}

export const sleepNeedMin = (age: number | null): number => (age != null && age < 18 ? 540 : 480);
export const sleepDebtMin = (slept: ReadonlyArray<number>, need: number): number =>
  Math.trunc(slept.reduce((s, m) => s + Math.max(0, need - m), 0));

const WEIGHTS = { hrv: 0.5, rhr: 0.25, sleep: 0.25 } as const;
function zScore(value: number | null, history: number[], invert: boolean, floor: number): number | null {
  if (value == null || history.length < MIN_BASELINE) return null;
  const v = (value - mean(history)) / Math.max(pstdev(history), floor);
  return invert ? -v : v;
}

function erf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-x * x);
  return x >= 0 ? y : -y;
}

export function recovery(
  hrv: number | null,
  rhr: number | null,
  sleepScore: number | null,
  history: ReadonlyArray<{ hrv?: number | null; rhr?: number | null }>,
): number | null {
  const past = history.slice(-BASELINE_NIGHTS);
  const zs = {
    hrv: zScore(
      hrv,
      past.map((h) => h.hrv).filter((x): x is number => typeof x === 'number' && x > 0),
      false,
      5,
    ),
    rhr: zScore(
      rhr,
      past.map((h) => h.rhr).filter((x): x is number => typeof x === 'number' && x > 0),
      true,
      2,
    ),
    sleep: sleepScore != null ? (sleepScore - 75) / 12 : null,
  };
  if (zs.hrv === null && zs.rhr === null) return null;
  const used = Object.entries(zs).filter((entry): entry is [keyof typeof WEIGHTS, number] => entry[1] !== null);
  const zbar =
    used.reduce((s, [k, v]) => s + WEIGHTS[k] * v, 0) / used.reduce((s, [k]) => s + WEIGHTS[k], 0);
  return r1(100 * 0.5 * (1 + erf((zbar + 0.25) / Math.SQRT2)));
}

export const isoDay = (t: number): string => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export interface StoredHistory {
  records: Record<string, { metric: number; date: string; interval_s?: number | null; samples?: number[]; sleep?: any; resting_hr?: number }>;
  beats?: Record<string, number>;
}

const midnight = (iso: string): number => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};

function seriesPairs(records: StoredHistory['records'], metric: number, lo: number, hi: number): Array<[number, number]> {
  return Object.values(records)
    .filter((r) => r.metric === metric && r.samples && r.interval_s)
    .flatMap((r) => (r.samples || []).map((v, i) => [midnight(r.date) + i * (r.interval_s || 0) * S, v] as [number, number]))
    .filter(([t, v]) => v > 0 && v < 255 && t >= lo && t <= hi)
    .sort((a, b) => a[0] - b[0]);
}

export function mainSleepBlock(
  lo: number,
  hi: number,
  hr: ReadonlyArray<[number, number]>,
  movement: ReadonlyArray<[number, number]> | null,
  beats: ReadonlyArray<[number, number]>,
): [number, number] | null {
  const first = stageNight(lo, hi, hr, movement, beats);
  if (!first) return null;
  const blocks: Array<{ start: number; end: number; n: number }> = [];
  let cur: { start: number; end: number; n: number } | null = null;
  let wakeRun = 0;
  first.stage.forEach((s, i) => {
    if (s === STAGE_AWAKE) {
      if (++wakeRun === 6 && cur) {
        blocks.push(cur);
        cur = null;
      }
      return;
    }
    wakeRun = 0;
    if (cur) {
      cur.end = i;
      cur.n++;
    } else cur = { start: i, end: i, n: 1 };
  });
  if (cur) blocks.push(cur);
  const best = blocks.sort((a, b) => b.n - a.n)[0];
  return best ? [lo + best.start * EPOCH, Math.min(hi, lo + (best.end + 1) * EPOCH)] : null;
}

export function nightVitals(history: StoredHistory, dayIso: string) {
  const lo = midnight(dayIso) - 6 * HOUR_MS;
  const hi = midnight(dayIso) + 14 * HOUR_MS;
  const recs = history.records || {};
  const hr = seriesPairs(recs, 2, lo, hi);
  const hasMove = Object.values(recs).some((r) => r.metric === 14 && midnight(r.date) >= lo - 18 * HOUR_MS && midnight(r.date) <= hi);
  const movement = hasMove ? seriesPairs(recs, 14, lo, hi) : null;
  const beats = Object.entries(history.beats || {})
    .map(([s, v]) => [Number(s) * S, v] as [number, number])
    .filter(([t, v]) => t >= lo && t <= hi && v >= 250 && v <= 3000)
    .sort((a, b) => a[0] - b[0]);

  const bandSleep = recs[`15|${dayIso.slice(0, 10)}T00:00:00`]?.sleep;
  let sleep: any = null;
  let win: [number, number] | null = null;
  if (bandSleep) {
    sleep = { ...bandSleep, source: 'band' };
    win = [Date.parse(bandSleep.bedtime), Date.parse(bandSleep.wake)];
  } else if (hr.length) {
    win = mainSleepBlock(hr[0][0], hr.at(-1)![0], hr, movement, beats);
    const night = win && stageNight(win[0], win[1], hr, movement, beats);
    if (night && win) {
      sleep = {
        ...summarizeNight(win[0], night),
        source: movement?.length ? 'estimate (HR + movement)' : 'estimate (HR only, no movement recorded)',
      };
    }
  }

  const w0 = sleep ? (sleep.fell_asleep ?? win![0]) : null;
  const w1 = sleep ? (sleep.woke_up ?? win![1]) : null;
  const vendorHrv = w0 && w1 ? seriesPairs(recs, 27, w0, w1).map(([, v]) => v) : [];
  const beatHrv = w0 && w1 ? nightlyHrv(beats, w0, w1) : null;
  const hrv = vendorHrv.length
    ? { value: r1(mean(vendorHrv)), source: 'band sleep HRV' }
    : beatHrv !== null
      ? { value: beatHrv, unit: 'ms RMSSD', source: 'estimate from beats' }
      : null;

  const bandRhr = recs[`2|${dayIso.slice(0, 10)}T00:00:00`]?.resting_hr;
  const estRhr = w0 && w1 ? nightlyRhr(hr, w0, w1) : null;
  const rhr = bandRhr
    ? { value: bandRhr, source: 'band' }
    : estRhr !== null
      ? { value: estRhr, source: 'estimate: lowest 5-min avg asleep' }
      : null;
  return { sleep, hrv, rhr, beats: beats.length };
}

export function dayScores(history: StoredHistory, dayIso: string, age: number | null = null, nightOf = (d: string) => nightVitals(history, d)) {
  const hrOf = (iso: string): number[] => {
    const r = history.records?.[`2|${iso}T00:00:00`];
    return r?.samples ? r.samples.filter((v) => v > 0 && v < 255) : [];
  };
  const night = nightOf(dayIso);
  const out: {
    day: string;
    night: ReturnType<typeof nightVitals>;
    sleepNeed: number;
    strain: ReturnType<typeof strain> | null;
    hrmax: number | null;
    recovery: number | null;
    baselineNights: number;
    sleepDebt: number | null;
    sleepPerformance?: number | null;
  } = {
    day: dayIso,
    night,
    sleepNeed: sleepNeedMin(age),
    strain: null,
    hrmax: null,
    recovery: null,
    baselineNights: 0,
    sleepDebt: null,
  };

  const hrDay = hrOf(dayIso);
  if (hrDay.length) {
    const hist: number[] = [];
    for (let b = 30; b >= 0; b--) hist.push(...hrOf(isoDay(midnight(dayIso) - b * DAY_MS)));
    out.hrmax = hrMax(age, hist);
    out.strain = strain(hrDay, out.hrmax);
  }

  const past: Array<{ hrv: number | null; rhr: number | null }> = [];
  const slept: number[] = [];
  for (let b = BASELINE_NIGHTS; b >= 1; b--) {
    const v = nightOf(isoDay(midnight(dayIso) - b * DAY_MS));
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
