// Local persistence and pure record helpers for synced Noise REP & Luna Band data.
export const KEY = 'noiserep-history-v1';
const EMPTY = { records: {}, files: {}, beats: {}, index: [], sportIds: [], device: null, lastSync: null, probes: null };

export const load = () => ({ ...EMPTY, ...JSON.parse(localStorage.getItem(KEY) || '{}') });
export const save = (h) => localStorage.setItem(KEY, JSON.stringify(h));
export const clearHistory = () => localStorage.removeItem(KEY);

/** Fold one sync result into local history. Newer records win; RRI beats dedupe per second. */
export function merge(history, res, logText = '') {
  const records = { ...history.records };
  for (const r of res.records) records[`${r.metric}|${r.date}`] = r;
  const beats = { ...history.beats };
  const files = { ...history.files };
  for (const f of res.files) {
    if (f.rri) for (const [t, v] of f.rri.beats) beats[t / 1000] = v;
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
    sportIds: res.sportIds ?? history.sportIds ?? [],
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
