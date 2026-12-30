// Local persistence and pure record helpers for synced Noise REP & Luna Band data.
export const KEY = 'noiserep-history-v1';
export const EMPTY = { records: {}, files: {}, beats: {}, index: [], sportIds: [], device: null, lastSync: null, probes: null, bandLog: '' };

// IndexedDB, because localStorage caps near 5 MB and one day of heartbeats is ~300 KB.
async function kv(mode, run) {
  const db = await new Promise((res, rej) => {
    const open = indexedDB.open('noiserep', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onsuccess = () => res(open.result);
    open.onerror = () => rej(open.error);
  });
  try {
    return await new Promise((res, rej) => {
      const tx = db.transaction('kv', mode);
      const req = run(tx.objectStore('kv'));
      tx.oncomplete = () => res(req.result);
      tx.onabort = () => rej(tx.error ?? new Error('IndexedDB failed')); // onerror fires before tx.error is set
    });
  } finally { db.close(); }
}

/** Saved history; falls back to the localStorage copy written by older versions of this app. */
export async function load() {
  const saved = await kv('readonly', (s) => s.get(KEY));
  return { ...EMPTY, ...(saved ?? JSON.parse(localStorage.getItem(KEY) || '{}')) };
}
export const save = (h) => kv('readwrite', (s) => s.put(h, KEY));
export async function clearHistory() {
  await kv('readwrite', (s) => s.delete(KEY));
  localStorage.removeItem(KEY);
}

// ---------- wipe-safe merge ----------
// A reset band answers with empty or restarted records for days we already hold.
// Newer readings win, but a blank or a restarted counter never replaces a stored reading.
const zip = (a, b, pick) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => pick(a[i] ?? 0, b[i] ?? 0));
const filled = (a) => (a ?? []).filter(Boolean).length;
const byStart = (a = [], b = []) => [...new Map([...a, ...b].map((x) => [x.start, x])).values()]
  .sort((x, y) => (x.start < y.start ? -1 : 1));

function mergeSamples(old, next) {
  const [a, b] = [old.samples ?? [], next.samples ?? []];
  if (a.length === b.length) return { samples: zip(a, b, (o, n) => n || o), interval_s: next.interval_s ?? old.interval_s };
  // Different cadence: slots do not line up, so keep whichever side holds more readings.
  const best = filled(b) >= filled(a) ? next : old;
  return { samples: best.samples, interval_s: best.interval_s };
}

// ponytail: hourly max loses what was counted twice inside the hour of a wipe; no way to split it.
function mergeDaily(old, next) {
  const [oldCh, newCh] = [old.channels ?? {}, next.channels ?? {}];
  const channels = { ...oldCh }, totals = { ...old.totals, ...next.totals };
  for (const [name, now] of Object.entries(newCh)) {
    channels[name] = zip(oldCh[name] ?? [], now, Math.max);
    const rescued = channels[name].some((v, i) => v !== (now[i] ?? 0));
    if (rescued) totals[name] = Math.max(old.totals?.[name] ?? 0, totals[name] ?? 0, channels[name].reduce((a, b) => a + b, 0));
  }
  return { channels, totals };
}

function mergeRecord(old, next) {
  if (!old) return next;
  const out = { ...old, ...next };
  if ('samples' in next) Object.assign(out, mergeSamples(old, next));
  if ('channels' in next) Object.assign(out, mergeDaily(old, next));
  if ('sleep' in next) out.sleep = next.sleep ?? old.sleep;
  if ('naps' in next) out.naps = byStart(old.naps, next.naps);
  if ('workouts' in next) out.workouts = byStart(old.workouts, next.workouts);
  if ('health_score' in next) out.health_score = next.health_score || old.health_score;
  if ('sedentary_min' in next) out.sedentary_min = next.sedentary_min || old.sedentary_min;
  return out;
}

/** Fold one sync result into local history without ever losing a stored reading. */
export function merge(history, res, logText = '') {
  const records = { ...history.records };
  for (const r of res.records) {
    const key = `${r.metric}|${r.date}`;
    records[key] = mergeRecord(records[key], r);
  }
  const beats = { ...history.beats };
  const files = { ...history.files };
  for (const f of res.files) {
    if (files[f.name]?.complete && !f.complete) continue;
    if (f.rri && f.complete) for (const [t, v] of f.rri.beats) beats[t / 1000] = v; // times count back from the end of a whole file
    files[f.name] = {
      name: f.name, size: f.size, chunks: f.chunks, complete: f.complete,
      beats: f.rri ? f.rri.beats.length : null, start: f.rri?.start, end: f.rri?.end, hex: f.hex,
    };
  }
  return {
    ...history,
    records,
    files,
    beats,
    index: res.index?.length ? res.index : (history.index || []),
    sportIds: res.sportIds?.length ? res.sportIds : (history.sportIds ?? []),
    device: res.device ?? history.device,
    lastSync: new Date().toISOString(),
    lastSyncDebug: { other: res.other, unknown: res.unknown, log: logText.slice(0, 30000) },
  };
}

/** Sorted calendar days (newest first) present in synced records. */
export function daysOf(history) {
  return [...new Set(Object.values(history.records || {}).map((r) => r.date.slice(0, 10)))].sort().reverse();
}

/** Return the synced record map keyed by metric ID for a specific YYYY-MM-DD day. */
export function dayRecords(history, day) {
  const out = {};
  for (const r of Object.values(history.records || {})) {
    if (r.date.slice(0, 10) === day) out[r.metric] = r;
  }
  return out;
}

/** Compute min/avg/max/latest excluding 0 and 255/65535 sentinels. */
export function sampleStats(samples, invalid = 255) {
  const arr = samples || [];
  const valid = arr.filter((v) => v > 0 && v !== invalid);
  if (!valid.length) return null;
  const sum = valid.reduce((a, b) => a + b, 0);
  return {
    min: Math.min(...valid),
    avg: Math.round((sum / valid.length) * 10) / 10,
    max: Math.max(...valid),
    latest: valid.at(-1),
    count: valid.length,
    total: arr.length,
  };
}

/** Active minutes from GoMore Movement Level (Metric 14): 5 min per active 5m slot (1..3). */
export function activeMinutes(rec14) {
  if (!rec14?.samples?.length) return null;
  return 5 * rec14.samples.filter((v) => v >= 1 && v <= 3).length;
}
