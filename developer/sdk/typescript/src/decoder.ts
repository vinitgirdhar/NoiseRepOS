import {
  ARRAY_LAYOUT,
  CMD,
  METRICS,
  SLEEP_STAGE_MAP,
  SPORT_END_REASON_MAP,
  SPORT_START_ERROR_MAP,
  WORKOUT_KIND_MAP,
  WORKOUT_LEVEL_MAP,
  WORKOUT_STREAM_LEVEL_MAP,
} from './constants.ts';
import { field, fieldAll, hex, isBytes, parse, sub } from './protobuf.ts';

export interface BandDate {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
  iso: string;
}

export interface DeviceInfo {
  kind: 'device';
  firmware: string;
  serial: string;
  mac: string;
  model: string;
  battery?: number | null;
}

export interface IndexEntry {
  date: BandDate;
  metric: number;
}

export interface DataIndexReply {
  kind: 'index';
  records: IndexEntry[];
}

export interface StatusReply {
  kind: 'status';
  type: number;
  status: number;
}

export interface SleepStageEvent {
  start: string;
  stage: 'awake' | 'light' | 'deep' | 'rem' | 'unknown';
}

export interface SleepRecord {
  bedtime: string;
  wake: string;
  total_min: number | null;
  deep_min: number | null;
  light_min: number | null;
  rem_min: number | null;
  awake_min: number | null;
  score: number | null;
  latency_min: number | null;
  efficiency: number | null;
  in_bed_min: number | null;
  stages: SleepStageEvent[];
}

export interface NapRecord {
  start: string;
  end: string;
  total_min: number | null;
}

export interface AutoWorkoutRecord {
  start: string;
  kind: 'activity' | 'walk' | 'run';
  duration_s: number | null;
  level: 'low' | 'medium' | 'high' | null;
  steps: number | null;
  kcal: number | null;
}

export interface FitnessRecord {
  kind: 'fitness';
  metric: number;
  name: string;
  date: string;
  channels?: Record<string, number[]>;
  totals?: Record<string, number>;
  sleep?: SleepRecord | null;
  naps?: NapRecord[];
  workouts?: AutoWorkoutRecord[];
  health_score?: number | null;
  sedentary_min?: number | null;
  interval_s?: number | null;
  samples?: number[];
  resting_hr?: number;
  raw_hex?: string;
}

export interface FileChunkReply {
  kind: 'file';
  name: string;
  bytes: Uint8Array;
  flag: number;
}

export interface UnknownReply {
  kind: 'unknown';
  type: number;
}

export interface RingSportStatusData {
  kind: 'sport_status';
  type: number;
  is_sport_no_sync: boolean;
  is_sport_ing: boolean;
  end_status: number;
  end_reason: string;
  sport_status: number;
  start_status: number;
  start_error: string;
  sport_type: number;
  start_timestamp: number;
  duration_s: number;
}

export interface LiveWorkoutSample {
  kind: 'workout_live';
  type: number;
  at: number;
  heart_rate: number;
  calories: number;
  steps: number | null;
  distance_m: number | null;
  sport_timestamp: number | null;
  sport_level: 'inactive' | 'low' | 'medium' | 'high';
  sport_level_code: number;
  hr_zones: [number, number, number, number, number];
}

export interface SportIdEntry {
  timestamp: number;
  timezone_quarter_hours: number;
  version: number;
  flags: number;
  record_kind: 'points' | 'report' | 'unknown';
  hex: string;
}

export interface SportIdsReply {
  kind: 'sport_ids';
  type: number;
  raw: Uint8Array;
  entries: SportIdEntry[];
}

export interface WorkoutPointSegment {
  start_timestamp: number;
  count: number;
  hr_samples: number[];
  raw_tuples: Array<[number, number, number]>;
}

export interface SportDetailPoints6f03 {
  kind: 'points';
  id_hex: string;
  timestamp: number;
  timezone_quarter_hours: number;
  version: number;
  flags: number;
  crc_valid: boolean | null;
  segments: WorkoutPointSegment[];
}

export interface SportDetailReport6f03 {
  kind: 'report';
  id_hex: string;
  timestamp: number;
  timezone_quarter_hours: number;
  version: number;
  flags: number;
  crc_valid: boolean | null;
  start_timestamp: number;
  end_timestamp: number;
  duration_s: number;
  distance_m: number;
  calories: number;
  steps: number;
  avg_hr: number;
  max_hr: number;
  min_hr: number;
  avg_cadence: number;
  max_cadence: number;
  fat_burn_s: number;
  warm_up_s: number;
  slowest_pace: number;
  avg_pace: number;
}

export type SportDetail6f03 = SportDetailPoints6f03 | SportDetailReport6f03;

export type DecodedPayload =
  | StatusReply
  | DeviceInfo
  | DataIndexReply
  | FitnessRecord
  | FileChunkReply
  | RingSportStatusData
  | LiveWorkoutSample
  | SportIdsReply
  | UnknownReply;

export interface AssembledFile {
  name: string;
  bytes: Uint8Array;
  chunks: number;
  complete: boolean;
}

export interface RriDecoded {
  start: number;
  end: number;
  slots: number;
  beats: Array<[timestampMs: number, rrMs: number]>;
}

export interface LiveSample {
  at: number;
  steps: number | null;
  calories: number | null;
  active_calories: number | null;
  distance_m: number | null;
  heart_rate: number | null;
  spo2: number | null;
  stress: number | null;
  sleep_duration: number | null;
  activity_duration: number | null;
  standing_hours: number | null;
  battery: number | null;
  battery_status: number | null;
}

const ascii = (v: unknown): string => (isBytes(v) ? new TextDecoder().decode(v) : '');
const pad2 = (n: number): string => String(n).padStart(2, '0');
const epochIso = (sec: number): string => new Date(sec * 1000).toISOString();
const secsToMin = (v: unknown): number | null => (typeof v === 'number' ? Math.floor(v / 60) : null);
const numOrUndefined = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

export function decodeDate(buf: Uint8Array): BandDate {
  const y = Number(field(buf, 1, 0));
  const mo = Number(field(buf, 2, 0));
  const d = Number(field(buf, 3, 0));
  const h = Number(field(buf, 4, 0));
  const mi = Number(field(buf, 5, 0));
  const s = Number(field(buf, 6, 0));
  return {
    y,
    mo,
    d,
    h,
    mi,
    s,
    iso: `${y}-${pad2(mo)}-${pad2(d)}T${pad2(h)}:${pad2(mi)}:${pad2(s)}`,
  };
}

function u16be(v: unknown, max = Infinity): number[] | null {
  if (!isBytes(v) || v.length < 2) return null;
  const n = Math.min(v.length >> 1, max);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((v[i * 2] << 8) | v[i * 2 + 1]);
  return out;
}

function decodeSampleArray(v: unknown, width: number, scale: number): number[] {
  if (!isBytes(v)) return [];
  const blank = width === 1 ? 0xff : 0xffff;
  const out: number[] = [];
  for (let i = 0; i + width <= v.length; i += width) {
    const raw = width === 1 ? v[i] : (v[i] << 8) | v[i + 1];
    out.push(raw === blank ? 0 : scale === 1 ? raw : Math.round(raw * scale * 100) / 100);
  }
  return out;
}

function listItems(body: Uint8Array, fno: number): Uint8Array[] {
  const holder = sub(body, fno);
  if (!holder) return [];
  return fieldAll(holder, 1).filter(isBytes);
}

function findSeriesBody(payload: Uint8Array): { metric: number; date: BandDate; body: Uint8Array } {
  const container = field(payload, 9);
  if (!isBytes(container)) throw new Error('no series container (field 9)');
  for (const { wt, v } of parse(container)) {
    if (wt !== 2 || !isBytes(v)) continue;
    let entry: number | Uint8Array | undefined;
    try {
      entry = field(v, 1);
    } catch {
      continue;
    }
    if (!isBytes(entry)) continue;
    const dateBuf = field(entry, 1);
    const metric = field(entry, 2);
    if (isBytes(dateBuf) && typeof metric === 'number') {
      return { metric, date: decodeDate(dateBuf), body: v };
    }
  }
  throw new Error('no series body inside field 9');
}

export function decodeDaily(body: Uint8Array): { channels: Record<string, number[]>; totals: Record<string, number> } {
  const channelFields: Record<string, number> = {
    steps: 3,
    distance_m: 5,
    calories: 7,
    active_calories: 15,
  };
  const totalFields: Record<string, number> = {
    steps: 9,
    calories: 10,
    active_calories: 13,
  };
  const channels: Record<string, number[]> = {};
  const totals: Record<string, number> = {};

  for (const [name, fno] of Object.entries(channelFields)) {
    const vals = u16be(field(body, fno), 24);
    if (!vals) continue;
    channels[name] = vals;
    const scalar = totalFields[name] ? field(body, totalFields[name]) : undefined;
    totals[name] = typeof scalar === 'number' ? scalar : vals.reduce((a, b) => a + b, 0);
  }
  return { channels, totals };
}

function decodeSleep(body: Uint8Array): SleepRecord | null {
  const exists = field(body, 2);
  const entry = numOrUndefined(field(body, 3));
  const wake = numOrUndefined(field(body, 4));
  if (!exists || !entry || !wake) return null;

  return {
    bedtime: epochIso(entry),
    wake: epochIso(wake),
    total_min: secsToMin(field(body, 5)),
    deep_min: secsToMin(field(body, 12)),
    light_min: secsToMin(field(body, 11)),
    rem_min: secsToMin(field(body, 13)),
    awake_min: secsToMin(field(body, 10)),
    score: numOrUndefined(field(body, 9)) ?? null,
    latency_min: secsToMin(field(body, 7)),
    efficiency: numOrUndefined(field(body, 8)) ?? null,
    in_bed_min: secsToMin(field(body, 6)),
    stages: listItems(body, 14)
      .filter((item) => typeof field(item, 1) === 'number')
      .map((item) => {
        const ts = Number(field(item, 1));
        const st = Number(field(item, 3, 0));
        return { start: epochIso(ts), stage: SLEEP_STAGE_MAP[st] ?? 'unknown' };
      }),
  };
}

export function decodeFitness(payload: Uint8Array): FitnessRecord {
  const { metric, date, body } = findSeriesBody(payload);
  const base: FitnessRecord = {
    kind: 'fitness',
    metric,
    name: METRICS[metric] ?? `Channel ${metric}`,
    date: date.iso,
  };

  if (metric === 15) return { ...base, sleep: decodeSleep(body) };
  if (metric === 16) {
    return {
      ...base,
      naps: listItems(body, 2)
        .filter((i) => field(i, 1) && typeof field(i, 2) === 'number' && typeof field(i, 3) === 'number')
        .map((i) => ({
          start: epochIso(Number(field(i, 2))),
          end: epochIso(Number(field(i, 3))),
          total_min: secsToMin(field(i, 4)),
        })),
    };
  }
  if (metric === 20) {
    return {
      ...base,
      workouts: listItems(body, 2)
        .filter((i) => typeof field(i, 3) === 'number')
        .map((i) => ({
          start: epochIso(Number(field(i, 3))),
          kind: WORKOUT_KIND_MAP[Number(field(i, 1, 0))] ?? 'activity',
          duration_s: numOrUndefined(field(i, 4)) ?? null,
          level: WORKOUT_LEVEL_MAP[Number(field(i, 2, 0))] ?? null,
          steps: numOrUndefined(field(i, 5)) ?? null,
          kcal: numOrUndefined(field(i, 6)) ?? null,
        })),
    };
  }
  if (metric === 0) return { ...base, ...decodeDaily(body) };
  if (metric === 17) {
    return {
      ...base,
      health_score: numOrUndefined(field(body, 2)) ?? null,
      sedentary_min: secsToMin(field(body, 3)),
    };
  }

  const layout = ARRAY_LAYOUT[metric];
  const f3 = field(body, 3);
  const samples = layout
    ? decodeSampleArray(field(body, layout[0]), layout[1], layout[2])
    : isBytes(f3)
      ? [...f3]
      : [];
  const out: FitnessRecord = {
    ...base,
    interval_s: samples.length && 86_400 % samples.length === 0 ? 86_400 / samples.length : null,
    samples,
  };
  const rhr = field(body, 6);
  if (metric === 2 && typeof rhr === 'number' && rhr > 0) out.resting_hr = rhr;
  const f2 = field(body, 2);
  if (!layout && !samples.length && isBytes(f2)) out.raw_hex = hex(f2);
  return out;
}

export function decodePayload(payload: Uint8Array): DecodedPayload {
  const type = Number(field(payload, 1, 0));
  const status = field(payload, 100);
  if (typeof status === 'number') return { kind: 'status', type, status };

  if (type === CMD.GET_DEVICE_INFO) {
    const di = sub(payload, 4, 1);
    if (!di) throw new Error('no device info container (f4->f1)');
    const bat = sub(di, 5);
    return {
      kind: 'device',
      firmware: ascii(field(di, 1)),
      serial: ascii(field(di, 2)),
      mac: ascii(field(di, 3)),
      model: ascii(field(di, 4)),
      battery: bat ? (numOrUndefined(field(bat, 1)) ?? null) : null,
    };
  }

  if (type === CMD.GET_FITNESS_TYPE_ID_LIST) {
    const container = sub(payload, 9, 2);
    if (!container) throw new Error('no index container (f9->f2)');
    const records: IndexEntry[] = [];
    for (const entry of fieldAll(container, 1)) {
      if (!isBytes(entry)) continue;
      const dateBuf = field(entry, 1);
      const metric = field(entry, 2);
      if (isBytes(dateBuf) && typeof metric === 'number') {
        records.push({ date: decodeDate(dateBuf), metric });
      }
    }
    return { kind: 'index', records };
  }

  if (type === CMD.REQUEST_FITNESS_TYPE_ID || type === CMD.CONFIRM_FITNESS_TYPE_ID) {
    return decodeFitness(payload);
  }

  if (type === CMD.FILE_INFO_UPDATE) {
    const f = sub(payload, 16, 1);
    if (!f) throw new Error('no file container (f16->f1)');
    const rawBytes = field(f, 2);
    return {
      kind: 'file',
      name: ascii(field(f, 1)).replace(/\0+$/, '').trim(),
      bytes: isBytes(rawBytes) ? rawBytes : new Uint8Array(),
      flag: Number(field(f, 3, 0)),
    };
  }

  if (type === CMD.SET_RING_SPORT_STATUS || type === CMD.GET_RING_SPORT_STATUS) {
    const st = parseRingSportStatus(payload);
    if (st) return st;
  }

  if (type === CMD.RING_WEAR_SPORT_DATA || type === CMD.WEAR_SPORT_DATA) {
    const ws = parseWorkoutStream(payload);
    if (ws) return ws;
  }

  if (
    type === CMD.GET_FITNESS_SPORT_ID_LIST ||
    type === CMD.REQUEST_FITNESS_SPORT_ID_LIST ||
    type === CMD.CONFIRM_FITNESS_SPORT_ID_LIST
  ) {
    const f9 = sub(payload, 9);
    const rawIds = f9 ? field(f9, 3) : undefined;
    const raw = isBytes(rawIds) ? rawIds : new Uint8Array();
    return { kind: 'sport_ids', type, raw, entries: parseSportIds(raw) };
  }

  return { kind: 'unknown', type };
}

const FLAG_RANK: Record<number, number> = { 0: 0, 1: 1, 2: 2 };

export function assembleFiles(
  chunks: ReadonlyArray<{ name: string; flag: number; bytes: Uint8Array }>,
): AssembledFile[] {
  const groups = new Map<string, Array<{ name: string; flag: number; bytes: Uint8Array; order: number }>>();
  chunks.forEach((c, order) => {
    const cleanName = (c.name || '').replace(/\0+$/, '').trim();
    const list = groups.get(cleanName) ?? [];
    list.push({ ...c, name: cleanName, order });
    groups.set(cleanName, list);
  });

  return [...groups.entries()].map(([name, parts]) => {
    parts.sort((a, b) => (FLAG_RANK[a.flag] ?? 1) - (FLAG_RANK[b.flag] ?? 1) || a.order - b.order);
    const total = parts.reduce((sum, p) => sum + p.bytes.length, 0);
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const p of parts) {
      bytes.set(p.bytes, offset);
      offset += p.bytes.length;
    }
    return {
      name,
      bytes,
      chunks: parts.length,
      complete: parts[0]?.flag === 0 && parts.at(-1)?.flag === 2,
    };
  });
}

/** Band file names stamp the END of the RRI recording window in local time (`YYYY-M-D-HHMM_...`). */
export function parseNameTime(name: string): number | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})[-_](\d{2})(\d{2})/.exec(name || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : null;
}

/** Decode u16-LE 1 Hz RRI slots (`0x0000` & `0xFFFF` = no beat; preserves all non-sentinel slots). */
export function decodeRri(name: string, bytes: Uint8Array): RriDecoded | null {
  const end = parseNameTime(name);
  if (end === null) return null;
  const slots = bytes.length >> 1;
  const start = end - slots * 1000;
  const beats: Array<[number, number]> = [];
  for (let i = 0; i < slots; i++) {
    const rrMs = bytes[2 * i] | (bytes[2 * i + 1] << 8);
    if (rrMs !== 0 && rrMs !== 0xffff) {
      beats.push([start + i * 1000, rrMs]);
    }
  }
  return { start, end, slots, beats };
}

/** Decode `165` (`REPORT_BASIC_DATA` -> `SEBasicData`). */
export function parseBasicData(payload: Uint8Array): LiveSample | null {
  if (field(payload, 1) !== CMD.REPORT_BASIC_DATA) return null;
  const d = sub(payload, 12, 4);
  if (!d) return null;
  const bat = sub(d, 7);
  const int = (buf: Uint8Array, fno: number): number | null => {
    const v = field(buf, fno);
    return typeof v === 'number' ? v : null;
  };
  return {
    at: Date.now(),
    steps: int(d, 1),
    calories: int(d, 14) ?? int(d, 2),
    active_calories: int(d, 15),
    distance_m: int(d, 3),
    heart_rate: int(d, 4) || null,
    spo2: int(d, 5) || null,
    stress: int(d, 13) || null,
    sleep_duration: int(d, 9),
    activity_duration: int(d, 12),
    standing_hours: int(d, 8),
    battery: bat ? int(bat, 1) : null,
    battery_status: bat ? int(bat, 2) : null,
  };
}

/** Decode `420` (`GET_RING_WEAR_STATUS`) -> boolean (`true` = worn, `false` = off wrist / charging). */
export function parseWearStatus(payload: Uint8Array): boolean | null {
  if (field(payload, 1) !== CMD.GET_RING_WEAR_STATUS) return null;
  const mf = sub(payload, 12);
  if (!mf) return null;
  const raw = field(mf, 12);
  return typeof raw === 'number' ? raw !== 0 : null;
}

/** Decode `355` (`SET_RING_SPORT_STATUS`) or `356` (`GET_RING_SPORT_STATUS`) reply (`f8->f10`). */
export function parseRingSportStatus(payload: Uint8Array): RingSportStatusData | null {
  const type = Number(field(payload, 1, 0));
  if (type !== CMD.SET_RING_SPORT_STATUS && type !== CMD.GET_RING_SPORT_STATUS) return null;
  const d = sub(payload, 8, 10);
  if (!d) return null;
  const endStatus = Number(field(d, 3, 0));
  const startStatus = Number(field(d, 5, 0));
  return {
    kind: 'sport_status',
    type,
    is_sport_no_sync: Number(field(d, 1, 0)) !== 0,
    is_sport_ing: Number(field(d, 2, 0)) !== 0,
    end_status: endStatus,
    end_reason: SPORT_END_REASON_MAP[endStatus] ?? `unknown_${endStatus}`,
    sport_status: Number(field(d, 4, 0)),
    start_status: startStatus,
    start_error: SPORT_START_ERROR_MAP[startStatus] ?? `unknown_${startStatus}`,
    sport_type: Number(field(d, 6, 0)),
    start_timestamp: Number(field(d, 7, 0)),
    duration_s: Number(field(d, 8, 0)),
  };
}

/** Decode live workout push `363` (`RING_WEAR_SPORT_DATA`) or `99` (`WEAR_SPORT_DATA`, `f8->f5`). */
export function parseWorkoutStream(payload: Uint8Array): LiveWorkoutSample | null {
  const type = Number(field(payload, 1, 0));
  if (type !== CMD.RING_WEAR_SPORT_DATA && type !== CMD.WEAR_SPORT_DATA) return null;
  const d = sub(payload, 8, 5);
  if (!d) return null;
  const levelCode = Number(field(d, 6, 0));
  const opt = (fno: number): number | null => {
    const v = field(d, fno);
    return typeof v === 'number' ? v : null;
  };
  return {
    kind: 'workout_live',
    type,
    at: Date.now(),
    heart_rate: Number(field(d, 1, 0)),
    calories: Number(field(d, 2, 0)),
    steps: opt(3),
    distance_m: opt(4),
    sport_timestamp: opt(5),
    sport_level: WORKOUT_STREAM_LEVEL_MAP[levelCode] ?? 'inactive',
    sport_level_code: levelCode,
    hr_zones: [
      Number(field(d, 7, 0)),
      Number(field(d, 8, 0)),
      Number(field(d, 9, 0)),
      Number(field(d, 10, 0)),
      Number(field(d, 11, 0)),
    ],
  };
}

/** Parse concatenated 7-byte sport IDs returned in `117` (`SEFitness.sport_ids`, `f9->f3`). */
export function parseSportIds(raw: Uint8Array): SportIdEntry[] {
  const entries: SportIdEntry[] = [];
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  for (let off = 0; off + 7 <= raw.length; off += 7) {
    const timestamp = dv.getUint32(off, true);
    const tz = dv.getInt8(off + 4);
    const version = raw[off + 5];
    const flags = raw[off + 6];
    const low = flags & 0x0f;
    const record_kind = low === 0x08 ? 'points' : low === 0x09 ? 'report' : 'unknown';
    entries.push({
      timestamp,
      timezone_quarter_hours: tz,
      version,
      flags,
      record_kind,
      hex: hex(raw.subarray(off, off + 7)).replaceAll(' ', ''),
    });
  }
  return entries;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Decode non-protobuf binary workout payload received on `16186f03` after `119`.
 * Accepts either raw transport-reassembled bytes (prefixed with `[totalBlocks u16, blockIdx u16]`)
 * or direct record bytes starting with the 7-byte sport ID.
 */
export function decodeSportDetail6f03(payload: Uint8Array): SportDetail6f03 | null {
  if (payload.length < 18) return null;
  let rec = payload;
  if (payload.length >= 22) {
    const dv0 = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const totalBlocks = dv0.getUint16(0, true);
    const blockIdx = dv0.getUint16(2, true);
    const maybeLow = payload[10] & 0x0f;
    if (totalBlocks >= 1 && blockIdx >= 1 && blockIdx <= totalBlocks && (maybeLow === 0x08 || maybeLow === 0x09)) {
      rec = payload.subarray(4);
    }
  }
  if (rec.length < 18) return null;
  const dv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
  const timestamp = dv.getUint32(0, true);
  const timezone_quarter_hours = dv.getInt8(4);
  const version = rec[5];
  const flags = rec[6];
  const id_hex = hex(rec.subarray(0, 7)).replaceAll(' ', '');
  const expectedCrc = dv.getUint32(rec.length - 4, true);
  const crc_valid = crc32(rec.subarray(0, rec.length - 4)) === expectedCrc;
  const low = flags & 0x0f;

  if (low === 0x09 && rec.length >= 121) {
    return {
      kind: 'report',
      id_hex,
      timestamp,
      timezone_quarter_hours,
      version,
      flags,
      crc_valid,
      start_timestamp: dv.getUint32(13, true),
      end_timestamp: dv.getUint32(17, true),
      duration_s: dv.getUint32(21, true),
      distance_m: dv.getUint32(25, true),
      calories: dv.getUint32(29, true),
      slowest_pace: dv.getUint32(35, true),
      steps: dv.getUint32(43, true),
      max_cadence: dv.getUint16(47, true),
      avg_hr: rec[49],
      max_hr: rec[50],
      min_hr: rec[51],
      fat_burn_s: dv.getUint32(92, true),
      warm_up_s: dv.getUint32(96, true),
      avg_pace: dv.getUint32(100, true),
      avg_cadence: dv.getUint32(108, true),
    };
  }

  if (low === 0x08 && rec.length >= 22) {
    const bodyEnd = rec.length - 4;
    let pos = 10; // [7B id][3B flags]
    const segments: WorkoutPointSegment[] = [];
    while (pos + 8 <= bodyEnd) {
      const count = dv.getUint32(pos, true);
      const segTs = dv.getUint32(pos + 4, true);
      pos += 8;
      if (count === 0 || pos + count * 3 > bodyEnd) break;
      const hr_samples: number[] = [];
      const raw_tuples: Array<[number, number, number]> = [];
      for (let i = 0; i < count; i++) {
        const b0 = rec[pos];
        const b1 = rec[pos + 1];
        const b2 = rec[pos + 2];
        pos += 3;
        hr_samples.push(b2);
        raw_tuples.push([b0, b1, b2]);
      }
      segments.push({ start_timestamp: segTs, count, hr_samples, raw_tuples });
    }
    return {
      kind: 'points',
      id_hex,
      timestamp,
      timezone_quarter_hours,
      version,
      flags,
      crc_valid,
      segments,
    };
  }

  return null;
}

/** Clean HR summary excluding `0` and `255` sentinel values before calculating max/min/avg. */
export function summarizeHeartRate(samples: ReadonlyArray<number>): {
  min: number | null;
  avg: number | null;
  max: number | null;
  count: number;
} {
  const valid = samples.filter((bpm) => bpm > 0 && bpm < 255);
  if (!valid.length) return { min: null, avg: null, max: null, count: 0 };
  const sum = valid.reduce((a, b) => a + b, 0);
  return {
    min: Math.min(...valid),
    avg: Math.round((sum / valid.length) * 10) / 10,
    max: Math.max(...valid),
    count: valid.length,
  };
}
