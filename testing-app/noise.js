// Noise REP & Luna Band BLE protocol (shared Model R1 / fw 1.4.4 hardware).
// Xiaomi-wear-style chunked protobuf over vendor service 16186f00. No auth, no bonding.
// Reads, plus buzz and the band log request: Band.sendNow refuses every id outside ALLOWED, so nothing here can
// erase records (115 / 121 / 123), change the clock (48), unbind or restart the band.

export const BAND_NAME_PREFIXES = ['Noise', 'Luna', 'LUNA'];
export const SERVICE = '16186f00-0000-1000-8000-00807f9b34fb';
export const READ = '16186f01-0000-1000-8000-00807f9b34fb';
export const WRITE = '16186f02-0000-1000-8000-00807f9b34fb';
export const ACT = '16186f03-0000-1000-8000-00807f9b34fb';

export const CMD_NAMES = {
  32: 'GET_DEVICE_INFO',
  33: 'GET_BATTERY_STATUS',
  72: 'GET_ALLDAY_SLEEP_CFG',
  110: 'GET_AUTO_SPORT_LIST',
  112: 'GET_DATA_INDEX',
  113: 'REQUEST_SERIES',
  117: 'GET_SPORT_ID_LIST',
  122: 'GET_NO_SLEEP_LIST',
  123: 'DATA_RECEPTION_STATUS',
  126: 'GET_IS_AUTO_SPORTING',
  164: 'LIVE_REPORT_CTRL',
  165: 'REPORT_BASIC_DATA',
  208: 'GET_WRIST_SCREEN',
  214: 'GET_HR_MONITOR',
  220: 'GET_CLOCK_LIST',
  232: 'GET_VIBRATION',
  247: 'GET_SCREEN_SETTING',
  250: 'GET_SETTING_SUMMARY',
  320: 'GET_AUTO_WORKOUT_CFG',
  355: 'SET_RING_SPORT_STATUS',
  356: 'GET_RING_SPORT_STATUS',
  363: 'RING_WEAR_SPORT_DATA',
  420: 'GET_RING_WEAR_STATUS',
  477: 'GET_TEMP_SETTINGS',
  489: 'GET_SLEEP_MODE',
  492: 'GET_PRESSURE_MODE',
  727: 'GET_VIBRATION_TIME',
  752: 'GET_SPO2_MONITOR',
  755: 'GET_HRV_MONITOR',
  766: 'GET_LOWPOWER_REMINDER',
  768: 'GET_MEASURE_FREQ',
  774: 'GET_AUTO_DETECT_CFG',
  779: 'GET_SLEEP_STATE',
  780: 'GET_SLEEP_CFG',
  4097: 'FILE_INFO_UPDATE',
  4109: 'PHONE_REQUEST_FILE_INFO_UPDATE',
};

// ---------- protobuf wire ----------
function readVarint(buf, pos) {
  let result = 0, mul = 1;
  for (;;) {
    if (pos >= buf.length) throw new Error('truncated varint');
    const b = buf[pos++];
    result += (b & 0x7f) * mul; // multiply, not shift: epochs exceed 32 bits
    if (!(b & 0x80)) return [result, pos];
    mul *= 128;
  }
}

export function parse(buf) {
  const out = [];
  let pos = 0;
  while (pos < buf.length) {
    let tag, v;
    [tag, pos] = readVarint(buf, pos);
    const f = Math.floor(tag / 8), wt = tag & 7;
    if (wt === 0) [v, pos] = readVarint(buf, pos);
    else if (wt === 2) {
      let len;
      [len, pos] = readVarint(buf, pos);
      if (pos + len > buf.length) throw new Error('truncated field');
      v = buf.subarray(pos, pos + len);
      pos += len;
    } else if (wt === 5) { v = new DataView(buf.buffer, buf.byteOffset + pos, 4).getUint32(0, true); pos += 4; }
    else if (wt === 1) { v = Number(new DataView(buf.buffer, buf.byteOffset + pos, 8).getBigUint64(0, true)); pos += 8; }
    else throw new Error(`unsupported wire type ${wt}`);
    out.push({ f, wt, v });
  }
  return out;
}

const isBytes = (v) => v instanceof Uint8Array;
export const field = (buf, f, dflt) => parse(buf).find((x) => x.f === f)?.v ?? dflt;
const fieldAll = (buf, f) => parse(buf).filter((x) => x.f === f).map((x) => x.v);
function sub(buf, ...path) {
  let cur = buf;
  for (const f of path) {
    if (!isBytes(cur)) return null;
    cur = field(cur, f);
    if (cur === undefined) return null;
  }
  return isBytes(cur) ? cur : null;
}

function varint(n) {
  const out = [];
  do { let b = n % 128; n = Math.floor(n / 128); out.push(n ? b | 0x80 : b); } while (n);
  return out;
}
export function encode(fields) {
  const out = [];
  for (const [f, v] of fields) {
    if (typeof v === 'number') out.push(...varint(f * 8), ...varint(v));
    else out.push(...varint(f * 8 + 2), ...varint(v.length), ...v);
  }
  return Uint8Array.from(out);
}

// ---------- commands (byte-exact vs. the vendor capture) ----------
export const cmd = {
  deviceInfo: () => encode([[1, 32]]),
  dataIndex: () => encode([[1, 112], [9, encode([[29, 3]])]]),
  series: (type, d, metric) => {
    const date = encode([[1, d.y], [2, d.mo], [3, d.d], [4, d.h], [5, d.mi], [6, d.s]]);
    return encode([[1, type], [9, encode([[1, encode([[1, date], [2, metric]])]])]]);
  },
  ctl117: () => encode([[1, 117]]),
  bandLog: () => encode([[1, 4109]]),
  /** The one write this app makes: the band buzzes once and keeps that strength. */
  buzz: (level) => {
    if (!Object.hasOwn(BUZZ, level)) throw new RangeError(`unknown buzz level: ${level}`);
    return encode([[1, 233], [15, encode([[9, BUZZ[level]]])]]);
  },
};
const BUZZ = { light: 0, medium: 1, hard: 2 };

// ---------- metrics ----------
export const METRICS = {
  0: 'Daily activity', 2: 'Heart rate (bpm)', 4: 'SpO2 (%)', 8: 'Skin temp (°C)',
  11: 'Standing hours', 12: 'Activity minutes', 14: 'Movement level', 15: 'Sleep',
  16: 'Naps', 17: 'Health score', 18: 'Activity indicator', 19: 'Respiratory rate (brpm)',
  20: 'Auto workouts', 21: 'Body battery', 22: 'Stress', 23: 'Band battery (%)',
  25: 'Post-workout HR', 26: 'Sleep RRI', 27: 'Sleep HRV (ms)',
};
// id -> [body field, bytes per sample, scale]; big-endian; all-ones = no reading
const ARRAY_LAYOUT = {
  2: [3, 1, 1], 4: [3, 1, 1], 8: [3, 2, 0.01], 11: [3, 1, 1], 12: [3, 1, 1],
  14: [2, 1, 1], 18: [2, 1, 1], 19: [2, 1, 1], 21: [3, 1, 1], 22: [3, 1, 1],
  23: [3, 1, 1], 27: [2, 1, 1],
};
const STAGE = { 0: 'awake', 1: 'light', 2: 'deep', 3: 'rem' };
const WORKOUT_KIND = { 0: 'activity', 1: 'walk', 2: 'run' };
const WORKOUT_LEVEL = { 0: 'low', 1: 'medium', 2: 'high' };

// ---------- decode ----------
const ascii = (v) => (isBytes(v) ? new TextDecoder().decode(v) : '');
const pad = (n) => String(n).padStart(2, '0');
function decodeDate(buf) {
  const d = { y: field(buf, 1), mo: field(buf, 2), d: field(buf, 3), h: field(buf, 4, 0), mi: field(buf, 5, 0), s: field(buf, 6, 0) };
  d.iso = `${d.y}-${pad(d.mo)}-${pad(d.d)}T${pad(d.h)}:${pad(d.mi)}:${pad(d.s)}`;
  return d;
}
const epoch = (ts) => new Date(ts * 1000).toISOString();
const mins = (v) => (typeof v === 'number' ? Math.floor(v / 60) : null);

function u16be(v, max = Infinity) {
  if (!isBytes(v) || v.length < 2) return null;
  const n = Math.min(v.length >> 1, max), out = [];
  for (let i = 0; i < n; i++) out.push((v[i * 2] << 8) | v[i * 2 + 1]);
  return out;
}
function array(v, width, scale) {
  if (!isBytes(v)) return [];
  const blank = width === 1 ? 0xff : 0xffff, out = [];
  for (let i = 0; i + width <= v.length; i += width) {
    const x = width === 1 ? v[i] : (v[i] << 8) | v[i + 1];
    out.push(x === blank ? 0 : scale === 1 ? x : Math.round(x * scale * 100) / 100);
  }
  return out;
}
const listItems = (body, f) => { const h = sub(body, f); return h ? fieldAll(h, 1) : []; };

function findBody(payload) {
  const container = field(payload, 9);
  if (!isBytes(container)) throw new Error('no series container');
  for (const { wt, v: body } of parse(container)) {
    if (wt !== 2) continue;
    let entry;
    try { entry = field(body, 1); } catch { continue; }
    if (!isBytes(entry)) continue;
    const dateBuf = field(entry, 1), metric = field(entry, 2);
    if (isBytes(dateBuf) && metric !== undefined) return { metric, date: decodeDate(dateBuf), body };
  }
  throw new Error('no series body');
}

function decodeDaily(body) {
  const ch = { steps: 3, distance_m: 5, calories: 7, active_calories: 15 };
  const totalF = { steps: 9, calories: 10, active_calories: 13 };
  const channels = {}, totals = {};
  for (const [name, f] of Object.entries(ch)) {
    const vals = u16be(field(body, f), 24);
    if (!vals) continue;
    channels[name] = vals;
    const scalar = totalF[name] && field(body, totalF[name]);
    totals[name] = typeof scalar === 'number' ? scalar : vals.reduce((a, b) => a + b, 0);
  }
  return { channels, totals };
}

function decodeSleep(body) {
  const entry = field(body, 3), wake = field(body, 4);
  if (!field(body, 2) || !entry || !wake) return null;
  return {
    bedtime: epoch(entry), wake: epoch(wake), total_min: mins(field(body, 5)),
    deep_min: mins(field(body, 12)), light_min: mins(field(body, 11)), rem_min: mins(field(body, 13)),
    awake_min: mins(field(body, 10)), score: field(body, 9) ?? null, latency_min: mins(field(body, 7)),
    efficiency: field(body, 8) ?? null, in_bed_min: mins(field(body, 6)),
    stages: listItems(body, 14).filter((i) => field(i, 1)).map((i) => ({ start: epoch(field(i, 1)), stage: STAGE[field(i, 3, 0)] ?? 'unknown' })),
  };
}

export function decodeFitness(payload) {
  const { metric, date, body } = findBody(payload);
  const rec = { metric, name: METRICS[metric] ?? `Channel ${metric}`, date: date.iso };
  if (metric === 15) return { ...rec, sleep: decodeSleep(body) };
  if (metric === 16) return { ...rec, naps: listItems(body, 2).filter((i) => field(i, 1) && field(i, 2) && field(i, 3)).map((i) => ({ start: epoch(field(i, 2)), end: epoch(field(i, 3)), total_min: mins(field(i, 4)) })) };
  if (metric === 20) return { ...rec, workouts: listItems(body, 2).filter((i) => field(i, 3)).map((i) => ({ start: epoch(field(i, 3)), kind: WORKOUT_KIND[field(i, 1, 0)] ?? 'activity', duration_s: field(i, 4) ?? null, level: WORKOUT_LEVEL[field(i, 2, 0)] ?? null, steps: field(i, 5) ?? null, kcal: field(i, 6) ?? null })) };
  if (metric === 0) return { ...rec, ...decodeDaily(body) };
  if (metric === 17) return { ...rec, health_score: field(body, 2) ?? null, sedentary_min: mins(field(body, 3)) };
  const layout = ARRAY_LAYOUT[metric];
  const samples = layout ? array(field(body, layout[0]), layout[1], layout[2]) : (isBytes(field(body, 3)) ? [...field(body, 3)] : []);
  const out = { ...rec, interval_s: samples.length && 86400 % samples.length === 0 ? 86400 / samples.length : null, samples };
  if (metric === 2 && field(body, 6)) out.resting_hr = field(body, 6);
  if (!layout && !samples.length && isBytes(field(body, 2))) out.raw_hex = hex(field(body, 2));
  return out;
}

export function decodePayload(p) {
  const type = field(p, 1), status = field(p, 100);
  if (status !== undefined) return { kind: 'status', type, status };
  if (type === 32) {
    const di = sub(p, 4, 1);
    if (!di) throw new Error('no device info');
    const bat = sub(di, 5);
    return {
      kind: 'device',
      firmware: ascii(field(di, 1)),
      serial: ascii(field(di, 2)),
      mac: ascii(field(di, 3)),
      model: ascii(field(di, 4)),
      battery: bat ? (field(bat, 1) ?? null) : null,
      sports_icon_protocol: field(di, 7) ?? null,
      last_disconnect_reason: field(di, 8) ?? null,
      last_disconnect_timestamp: field(di, 9) ?? null,
    };
  }
  if (type === 117) {
    const f9 = sub(p, 9);
    const raw = f9 ? field(f9, 3) : null;
    return { kind: 'sport_ids', type, entries: isBytes(raw) ? parseSportIds(raw) : [] };
  }
  if (type === 112) {
    const c = sub(p, 9, 2);
    if (!c) throw new Error('no index');
    return { kind: 'index', records: fieldAll(c, 1).map((e) => ({ date: decodeDate(field(e, 1)), metric: field(e, 2) })) };
  }
  if (type === 113 || type === 115) return { kind: 'fitness', ...decodeFitness(p) };
  if (type === 4097) {
    const f = sub(p, 16, 1);
    if (!f) throw new Error('no file');
    return { kind: 'file', name: ascii(field(f, 1)), bytes: field(f, 2, new Uint8Array()), flag: field(f, 3, 0) };
  }
  return { kind: 'unknown', type };
}

export const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join(' ');

// ---------- pushed files (type 4097) ----------
// The band splits one file into ~7200-byte chunks sharing a name:
// flag 0 first, 1 middle (arrival order), 2 last. Join them before decoding.
const FLAG_RANK = { 0: 0, 1: 1, 2: 2 };
export function assembleFiles(chunks) {
  const groups = new Map();
  chunks.forEach((c, i) => { if (!groups.has(c.name)) groups.set(c.name, []); groups.get(c.name).push({ ...c, i }); });
  return [...groups].map(([name, parts]) => {
    parts.sort((a, b) => (FLAG_RANK[a.flag] ?? 1) - (FLAG_RANK[b.flag] ?? 1) || a.i - b.i);
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.bytes.length, 0));
    let o = 0;
    for (const p of parts) { bytes.set(p.bytes, o); o += p.bytes.length; }
    return { name, bytes, chunks: parts.length, complete: parts[0].flag === 0 && parts.at(-1).flag === 2 };
  });
}

/** File names stamp the END of the window in band (= phone) local time: YYYY-M-D-HHMM_... */
export function nameTime(name) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})[-_](\d{2})(\d{2})/.exec(name || '');
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).getTime() : null;
}

/** RRI: u16-LE R-R interval (ms) per one-second slot; 0x0000 / 0xFFFF = no beat.
 *  Every other value is kept unfiltered: [slot time ms, value]. */
export function decodeRri(name, bytes) {
  const end = nameTime(name), slots = bytes.length >> 1;
  if (end === null) return null;
  const start = end - slots * 1000, beats = [];
  for (let i = 0; i < slots; i++) {
    const v = bytes[2 * i] | (bytes[2 * i + 1] << 8);
    if (v !== 0 && v !== 0xffff) beats.push([start + i * 1000, v]);
  }
  return { start, end, slots, beats };
}

// ---------- chunked transport over Web Bluetooth ----------
const ACK_START = Uint8Array.of(0, 0, 1, 1);
const ACK_END = Uint8Array.of(0, 0, 1, 0);
const RESEND_TRIES = 5;
const timeout = (ms, what) => new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout: ${what}`)), ms));

export class Band {
  constructor(chars, log = () => {}) {
    this.chars = chars; // uuid -> BluetoothRemoteGATTCharacteristic
    this.log = log;
    this.q = Promise.resolve(); // Web Bluetooth allows one GATT op at a time
    this.streams = {};
    this.msgs = [];
    this.waiters = [];
    this.ack = null;
    this.writeMs = 6000;
    this.resendMs = 1500; // silence inside a message before a lost packet is asked for again
    this.lastPart = 0; // when a packet of a long message last came in
    this.sendQ = Promise.resolve(); // one command at a time (timer + buttons share the link)
    this.listen = null; // idle handler for unsolicited messages (live reports, workout pushes)
    this.onFrame = null; // capture hook: (dir, bytes)
  }

  write(uuid, bytes) {
    const c = this.chars[uuid];
    // Safari polyfills (BEACIO) may lack properties or the newer write methods.
    const w = c.properties?.writeWithoutResponse && c.writeValueWithoutResponse ? 'writeValueWithoutResponse'
      : c.writeValueWithResponse ? 'writeValueWithResponse' : 'writeValue';
    // A write that never settles (seen with polyfills) must not block the queue forever.
    const op = this.q.then(() => Promise.race([c[w](bytes), timeout(this.writeMs, 'BLE write')]));
    this.q = op.catch(() => {});
    return op;
  }

  onNotify(uuid, data) {
    this.log(`<- ${hex(data)}`);
    if (data.length < 3) return;
    const idx = data[0] | (data[1] << 8);
    if (idx === 0) {
      if (data[2] === 0) { // band starts a transfer
        clearTimeout(this.streams[uuid]?.timer);
        this.streams[uuid] = { n: data.length >= 6 ? data[4] | (data[5] << 8) : 0, parts: {} };
        this.watchLoss(uuid, this.streams[uuid]);
        this.write(uuid, ACK_START).catch((e) => this.log(`ack error ${e}`));
      } else if (data[2] === 1 && data.length >= 4 && this.ack) this.ack(data[3]); // 1 start, 0 end, 2 NACK
      return;
    }
    const s = this.streams[uuid];
    if (!s) return;
    s.parts[idx] = data.slice(2);
    if (s.n > 1) this.lastPart = Date.now();
    this.watchLoss(uuid, s);
    if (s.n && Object.keys(s.parts).length >= s.n) {
      clearTimeout(s.timer);
      delete this.streams[uuid];
      const keys = Object.keys(s.parts).map(Number).sort((a, b) => a - b);
      const full = new Uint8Array(keys.reduce((n, k) => n + s.parts[k].length, 0));
      let o = 0;
      for (const k of keys) { full.set(s.parts[k], o); o += s.parts[k].length; }
      this.write(uuid, ACK_END).catch((e) => this.log(`ack error ${e}`));
      this.onFrame?.('rx', full);
      const w = this.waiters.shift();
      if (w) w(full);
      else if (this.listen) this.listen(full);
      else this.msgs.push(full);
    }
  }

  /** The band waits for ever when one packet of a message is lost, so ask for it again (00 00 01 05 + packet number). */
  watchLoss(uuid, s, tries = 0) {
    clearTimeout(s.timer);
    if (!s.n || tries >= RESEND_TRIES) return;
    s.timer = setTimeout(() => {
      let seq = 1;
      while (s.parts[seq]) seq++;
      this.log(`packet ${seq} of ${s.n} missing, asking again`);
      this.write(uuid, Uint8Array.of(0, 0, 1, 5, seq & 0xff, seq >> 8)).catch((e) => this.log(`resend error ${e}`));
      this.watchLoss(uuid, s, tries + 1);
    }, this.resendMs);
  }

  send(payload, size = 242, ms = 6000) {
    const run = this.sendQ.then(() => this.sendNow(payload, size, ms));
    this.sendQ = run.catch(() => {});
    return run;
  }

  async sendNow(payload, size, ms) {
    const ids = fieldAll(payload, 1);
    if (ids.length !== 1 || !ALLOWED.has(ids[0])) {
      throw new Error(`blocked: command ${ids.join('+') || '?'} could erase or change the band`);
    }
    const n = Math.max(1, Math.ceil(payload.length / size));
    const started = new Promise((res, rej) => { this.ack = (st) => (st === 1 ? res() : st === 2 ? rej(new Error('band NACK')) : null); });
    this.log(`-> ${hex(payload)}`);
    this.onFrame?.('tx', payload);
    await this.write(WRITE, Uint8Array.of(0, 0, 0, 0, n & 0xff, n >> 8));
    try { await Promise.race([started, timeout(ms, 'start ack')]); } finally { this.ack = null; }
    for (let i = 0; i < n; i++) {
      const chunk = payload.subarray(i * size, (i + 1) * size);
      const frame = new Uint8Array(2 + chunk.length);
      frame[0] = (i + 1) & 0xff; frame[1] = (i + 1) >> 8; frame.set(chunk, 2);
      await this.write(WRITE, frame);
    }
  }

  recv(ms = 10000) {
    if (this.msgs.length) return Promise.resolve(this.msgs.shift());
    return new Promise((res, rej) => {
      const t = setTimeout(() => { this.waiters = this.waiters.filter((w) => w !== done); rej(new Error('timeout: reply')); }, ms);
      const done = (m) => { clearTimeout(t); res(m); };
      this.waiters.push(done);
    });
  }
}

/** Read pushed messages until file data goes quiet. `take(message)` returns the file chunk it held, if any.
 *  Only file data keeps this waiting: live readings, or NoiseFit on the same link, must not. Returns true at the hard cap. */
export async function collectFiles(band, take, quietMs, capMs) {
  const cap = Date.now() + capMs;
  let last = Date.now(), quiet = quietMs;
  for (;;) {
    const end = Math.min(cap, Math.max(last, band.lastPart ?? 0) + quiet);
    if (Date.now() >= end) return Date.now() >= cap;
    const msg = await band.recv(end - Date.now()).catch(() => null);
    if (!msg) {
      if ((band.lastPart ?? 0) + quiet > Date.now()) continue; // a slow chunk is still coming in
      return Date.now() >= cap;
    }
    const chunk = take(msg);
    if (!chunk) continue;
    last = Date.now();
    quiet = chunk.flag === 2 ? Math.min(FILE_GAP_MS, quietMs) : quietMs; // 2 = last chunk: only wait to see if another file follows
  }
}
const FILE_GAP_MS = 5000;

// ---------- sync choreography (read-only) ----------
/** progress(text, info): info = { stage: 'device'|'index'|'records'|'controls'|'files'|'done',
 *  done, total (records phase), metric, chunks, bytes, startedAt, filesCapMs } for a progress view.
 *  onRecords(out): everything except the files, which are slow, so the caller can save the health data first. */
export async function sync(band, onProgress = () => {}, fileWaitMs = 12000, filesCapMs = 180000, onRecords = null) {
  const startedAt = Date.now();
  let step = { done: 0, total: 0 };
  const progress = (text, info = {}) => onProgress(text, { startedAt, filesCapMs, ...step, ...info });
  // other: raw replies with no decoder yet (workout list 117, controls, unknown types)
  const out = { device: null, clock: null, index: [], records: [], files: [], sportIds: [], other: [], unknown: [] };
  let chunks = [];
  const take = (d, reply, label) => {
    if (d.kind === 'device') out.device = d;
    else if (d.kind === 'index') out.index = d.records;
    else if (d.kind === 'fitness') out.records.push(d);
    else if (d.kind === 'sport_ids') out.sportIds = d.entries;
    else if (d.kind === 'file') {
      if (d.flag === 0) chunks = chunks.filter((c) => c.name !== d.name); // the band started this file over
      chunks.push({ name: d.name, flag: d.flag, bytes: d.bytes });
      const bytes = chunks.reduce((n, c) => n + c.bytes.length, 0);
      progress(`files: ${chunks.length} chunks (${(bytes / 1024).toFixed(0)} KB)`, { stage: 'files', chunks: chunks.length, bytes, file: d.name });
    }
    else out.other.push({ label, type: d.type, status: d.status ?? null, hex: hex(reply) });
  };
  async function ask(payload, label) {
    const expected = field(payload, 1);
    try {
      await band.send(payload);
      const end = Date.now() + 6000;
      while (Date.now() < end) {
        const reply = await band.recv(end - Date.now());
        let d;
        try { d = decodePayload(reply); } catch (e) { out.unknown.push({ label, error: String(e), hex: hex(reply) }); continue; }
        take(d, reply, label);
        if (field(reply, 1) === expected) return d;
      }
    } catch (e) { band.log(`${label}: ${e.message}`); }
    return null;
  }

  progress('device info', { stage: 'device' });
  await ask(cmd.deviceInfo(), 'device');
  progress('data index', { stage: 'index' });
  await ask(cmd.dataIndex(), 'index');
  const listed = out.index.length ? out.index
    : [2, 4, 8, 14, 18, 19, 17, 0, 21, 22, 23, 26, 27, 25, 11, 12].map((metric) => ({ metric, date: todayMidnight() }));
  // Sleep / naps / auto workouts are often missing from the index; ask anyway (read-only).
  const days = [...new Map(listed.map((r) => [r.date.iso, r.date])).values()];
  const extra = days.flatMap((date) => [15, 16, 20]
    .filter((m) => !listed.some((r) => r.metric === m && r.date.iso === date.iso))
    .map((metric) => ({ metric, date })));
  const recs = [...listed, ...extra];
  for (const [i, r] of recs.entries()) {
    step = { done: i, total: recs.length };
    progress(`${METRICS[r.metric] ?? r.metric} ${r.date.iso.slice(0, 10)} (${i + 1}/${recs.length})`,
      { stage: 'records', metric: METRICS[r.metric] ?? `Channel ${r.metric}`, day: r.date.iso.slice(0, 10), records: out.records.length });
    await ask(cmd.series(113, r.date, r.metric), `series-${r.metric}`);
  }
  step = { done: recs.length, total: recs.length };
  await onRecords?.(out);
  progress('workout list / files', { stage: 'controls' });
  // 117 alone triggers the file push. Never add 123 here: the vendor app sends it to make the
  // band delete its synced data.
  await ask(cmd.ctl117(), 'ctl117');
  // Band pushes 4097 file chunks after 117. The hard cap ends it even if the band re-sends for ever.
  const capped = await collectFiles(band, (p) => {
    let d = null;
    try { d = decodePayload(p); take(d, p, 'push'); } catch (e) { out.unknown.push({ label: 'push', error: String(e), hex: hex(p) }); }
    return d?.kind === 'file' ? d : null;
  }, fileWaitMs, filesCapMs);
  if (capped) band.log(`files: stopped at ${filesCapMs / 1000}s cap with ${chunks.length} chunks; band may be re-sending`);
  if (!out.device) await ask(cmd.deviceInfo(), 'device-retry');
  out.clock = bandClock(out.index);
  out.files = assembleFiles(chunks).map((f) => {
    const rri = /rri/i.test(f.name) ? decodeRri(f.name, f.bytes) : null;
    // Unknown file kinds keep their full bytes for later decoding.
    return { name: f.name, size: f.bytes.length, chunks: f.chunks, complete: f.complete, rri, hex: rri ? undefined : hex(f.bytes) };
  });
  progress('done', { stage: 'done', records: out.records.length, chunks: chunks.length,
    bytes: chunks.reduce((n, c) => n + c.bytes.length, 0), beats: out.files.reduce((n, f) => n + (f.rri?.beats.length ?? 0), 0) });
  return out;
}

/** Newest day the band lists vs. this device: a reset band restarts at 2002-03-01. null = nothing listed.
 *  Only reports; the clock is never written from here. */
export function bandClock(index, now = Date.now()) {
  const day = index.map((r) => r.date.iso.slice(0, 10)).sort().at(-1);
  if (!day) return null;
  const [y, m, d] = day.split('-');
  // 3 days of slack: a band left unworn lists older days, a phone may sit in another time zone.
  return { day, ok: Math.abs(now - new Date(+y, m - 1, +d).getTime()) < 3 * 86400e3 };
}

function todayMidnight() {
  const t = new Date();
  return decodeDate(encode([[1, t.getFullYear()], [2, t.getMonth() + 1], [3, t.getDate()]]));
}

const bytesOf = (v) => (v instanceof ArrayBuffer ? new Uint8Array(v.slice(0)) : new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)));

export async function requestBand(log) {
  try {
    return await navigator.bluetooth.requestDevice({
      filters: BAND_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
      optionalServices: [SERVICE],
    });
  } catch (e) {
    if (e.name !== 'TypeError' && e.name !== 'NotSupportedError') throw e; // user cancel etc.
    log(`name filter unsupported (${e.message}); showing all devices`);
    return navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: [SERVICE] });
  }
}

/** Open GATT on an already chosen device (also used to reconnect without the picker). */
export async function openBand(device, log, onStep = () => {}) {
  log(`connecting ${device.name || 'band'}`);
  onStep('gatt');
  const server = await device.gatt.connect();
  onStep('service');
  const svc = await server.getPrimaryService(SERVICE);
  const chars = {};
  const band = new Band(chars, log);
  for (const uuid of [READ, WRITE, ACT]) {
    const c = await svc.getCharacteristic(uuid);
    chars[uuid] = c;
    if (c.properties?.notify !== false) {
      c.addEventListener('characteristicvaluechanged', (e) => band.onNotify(uuid, bytesOf(e.target?.value ?? c.value)));
      try {
        await c.startNotifications();
        onStep(`notify-${uuid.slice(4, 8)}`);
      } catch (e) { log(`notify ${uuid.slice(4, 8)}: ${e.message}`); }
    }
  }
  onStep('ready');
  return band;
}

// ---------- live link + probes (ids/fields from the vendor schema, proto/Wear.proto) ----------
export const LIVE_START = encode([[1, 164], [12, encode([[3, 0]])]]); // PHONE_SEND_BASIC_DATA_REPORT START
export const LIVE_STOP = encode([[1, 164], [12, encode([[3, 1]])]]);
export const WEAR_QUERY = encode([[1, 420]]); // GET_RING_WEAR_STATUS (keep-alive)

/** Read-only GET commands. Never add SET / restart / shutdown / unbind / OTA / factory ids here. */
export const PROBES = [
  [33, 'battery status'], [34, 'last disconnect reason'], [70, 'user profile'],
  [72, 'GoMore all-day sleep config'], [320, 'GoMore auto workout config'], [780, 'sleep config'],
  [779, 'sleep state'], [422, 'sleep status'], [420, 'wear status'], [96, 'sport status'],
  [356, 'ring sport status'], [110, 'auto sport data list'], [126, 'auto sport active state'],
  [122, 'fitness no-sleep type list'], [214, 'heart rate monitor'], [730, 'real-time HR settings'],
  [752, 'SpO2 monitor'], [755, 'HRV monitor'], [477, 'continuous body temperature'],
  [498, 'continuous SpO2 settings'], [768, 'data measure frequency'], [774, 'auto detection config'],
  [250, 'settings summary'], [232, 'vibration intensity'], [727, 'vibration duration'],
  [220, 'alarm clock list'], [247, 'screen & double-tap setting'], [208, 'wrist screen sensitivity'],
  [489, 'sleep mode'], [492, 'stress/pressure mode'], [766, 'low-power reminder'],
];

/** Commands that only read. Sync uses nothing else. */
export const READ_ONLY = new Set([32, 112, 113, 117, 164, 420, ...PROBES.map(([id]) => id)]);
/** The only command ids that may ever reach the band; Band.sendNow refuses the rest. The reads, plus buzz (233), plus the
 *  band log request (4109): NoiseFit sends that one every 16 minutes or so, and it moves log lines only, never health data. */
export const ALLOWED = new Set([...READ_ONLY, 233, 4109]);

/** Parse concatenated 7-byte sport IDs returned in 117 (`f9->f3`). */
export function parseSportIds(raw) {
  if (!isBytes(raw) || raw.length < 7) return [];
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const out = [];
  for (let off = 0; off + 7 <= raw.length; off += 7) {
    const low = raw[off + 6] & 0x0f;
    out.push({
      timestamp: dv.getUint32(off, true),
      tz_quarters: dv.getInt8(off + 4),
      version: raw[off + 5],
      flags: raw[off + 6],
      kind: low === 0x08 ? 'points' : low === 0x09 ? 'report' : 'unknown',
      hex: hex(raw.subarray(off, off + 7)).replaceAll(' ', ''),
    });
  }
  return out;
}

/** Decode 355/356 (`SERingSportStatusData`, `f8->f10`). */
export function parseSportStatus(p) {
  const t = field(p, 1);
  if (t !== 355 && t !== 356) return null;
  const d = sub(p, 8, 10);
  if (!d) return null;
  return {
    is_sport_no_sync: !!field(d, 1, 0),
    is_sport_ing: !!field(d, 2, 0),
    end_status: field(d, 3, 0),
    sport_status: field(d, 4, 0),
    start_status: field(d, 5, 0),
    sport_type: field(d, 6, 0),
    start_timestamp: field(d, 7, 0),
    duration_s: field(d, 8, 0),
  };
}

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']; // alarm repeat bits, bit 0 first
/** Decode one read-only probe entry into { supported, summary } from raw reply tree/bytes. */
export function decodeProbeEntry(probe) {
  const r = probe?.replies?.[0];
  if (!r) return { supported: false, reason: 'timeout / no reply', summary: 'no reply' };
  if (r.error) return { supported: false, reason: r.error, summary: r.error };
  const flat = JSON.stringify(r.tree || '');
  if (flat.includes('[100,1]')) return { supported: false, reason: 'NOT_SUPPORT', summary: 'NOT_SUPPORT (err 1)' };
  if (flat.includes('[100,')) return { supported: false, reason: 'error_code', summary: `status ${flat}` };

  const rawBytes = typeof r.hex === 'string' && r.hex.trim()
    ? Uint8Array.from(r.hex.trim().split(/\s+/).map((x) => parseInt(x, 16)))
    : null;
  const id = probe.id;
  if (rawBytes) {
    if (id === 33) {
      const b = sub(rawBytes, 4, 2);
      if (b) return { supported: true, summary: `${field(b, 1, '–')}% (charge=${field(b, 2, 0)})` };
    }
    if (id === 34) {
      const d = sub(rawBytes, 4);
      if (d) return { supported: true, summary: `reason=${field(d, 8, flat)}`, raw: flat };
    }
    if (id === 232) {
      const m = sub(rawBytes, 15);
      const lvl = m ? field(m, 9) : null;
      if (lvl != null) return { supported: true, summary: lvl === 3 ? 'Off' : `Level ${lvl + 1} (enum ${lvl})` };
    }
    if (id === 727) {
      const m = sub(rawBytes, 15);
      const dur = m ? field(m, 37) : null;
      if (dur != null) return { supported: true, summary: `duration=${dur} ms/units` };
    }
    if (id === 247) {
      const s = sub(rawBytes, 15, 14);
      if (s) {
        return {
          supported: true,
          summary: `double-tap=${field(s, 4, 0) ? 'ON' : 'OFF'} · brightness=${field(s, 1, '–')} · screen=${field(s, 3, '–')}s · aod=${field(s, 2, 0) ? 'ON' : 'OFF'}`,
          doubleTap: !!field(s, 4, 0),
        };
      }
    }
    if (id === 220) {
      const list = sub(rawBytes, 15, 5);
      const items = list ? fieldAll(list, 1) : [];
      const maxC = list ? field(list, 2) : null;
      const desc = items.map((it) => {
        const d = sub(it, 2);
        const tm = d ? sub(d, 1) : null;
        return tm ? `${String(field(tm, 1, 0)).padStart(2, '0')}:${String(field(tm, 2, 0)).padStart(2, '0')} (${field(d, 3, 0) ? 'ON' : 'OFF'})${WEEK.filter((_, i) => (field(d, 2, 0) >> i) & 1).map((day) => ` ${day}`).join('')}` : 'alarm';
      }).join(', ');
      return { supported: true, count: items.length, max: maxC ?? null, summary: `${items.length} alarm(s)${maxC != null ? ` / max ${maxC}` : ''}${desc ? `: ${desc}` : ''}` };
    }
    if (id === 208) {
      const w = sub(rawBytes, 15, 1);
      if (w) return { supported: true, summary: `mode=${field(w, 1, 0)} · sensitivity=${field(w, 4, '–')}` };
    }
    if (id === 356) {
      const st = parseSportStatus(rawBytes);
      if (st) return { supported: true, summary: `active=${st.is_sport_ing ? 'yes' : 'no'} · unsynced=${st.is_sport_no_sync ? 'yes' : 'no'} · dur=${st.duration_s}s` };
    }
    if (id === 752) {
      const sp = sub(rawBytes, 15, 50);
      if (sp) return { supported: true, summary: `mode=${field(sp, 1, 0) === 0 ? 'AUTO' : 'OFF'} · warn=${field(sp, 3, 0) ? 'ON' : 'OFF'} · thresh=${field(sp, 4, '–')}%` };
    }
    if (id === 72) {
      const sl = sub(rawBytes, 6, 7);
      if (sl) return { supported: true, summary: `all-day=${field(sl, 1, 0) ? 'ON' : 'OFF'}` };
    }
    if (id === 320) {
      const aw = sub(rawBytes, 6, 8);
      if (aw) return { supported: true, summary: `auto-sport=${field(aw, 1, 0) ? 'ON' : 'OFF'} · after=${field(aw, 2, '–')}s` };
    }
    if (id === 774) {
      const ad = sub(rawBytes, 15, 60);
      if (ad) return { supported: true, summary: `auto-detect=${field(ad, 1, 0) ? 'ON' : 'OFF'} · ratio=${field(ad, 4, '–')} · start=${field(ad, 2, '–')}m` };
    }
    if (id === 780) {
      const sc = sub(rawBytes, 15, 64);
      if (sc) return { supported: true, summary: `auto=${field(sc, 1, 0) ? 'ON' : 'OFF'} · minNap=${field(sc, 4, '–')}m · maxGap=${field(sc, 5, '–')}m` };
    }
    if (id === 779) {
      const ss = sub(rawBytes, 15, 63);
      if (ss) return { supported: true, summary: `sleeping=${field(ss, 1, 0) ? 'yes' : 'no'}` };
    }
    if (id === 420) {
      const worn = parseWear(rawBytes);
      if (worn !== null) return { supported: true, summary: worn ? 'worn' : 'off wrist / charging' };
    }
  }
  return { supported: true, summary: flat ? flat.slice(0, 72) : 'ok' };
}

const int = (b, f) => { const v = field(b, f); return typeof v === 'number' ? v : null; };
/** 420 GET_RING_WEAR_STATUS -> boolean (true = worn, false = off wrist / charging). */
export function parseWear(p) {
  if (field(p, 1) !== 420) return null;
  const mf = sub(p, 12);
  if (!mf) return null;
  const v = field(mf, 12);
  return typeof v === 'number' ? v !== 0 : null;
}

/** 363 RING_WEAR_SPORT_DATA -> live workout metrics. */
export function parseWorkout(p) {
  const t = field(p, 1);
  if (t !== 363 && t !== 99) return null;
  const d = sub(p, 8, 5);
  if (!d) return null;
  return {
    at: Date.now(), heart_rate: field(d, 1) ?? 0, calories: field(d, 2) ?? 0,
    steps: int(d, 3), distance_m: int(d, 4), sport_timestamp: int(d, 5),
  };
}

/** 165 REPORT_BASIC_DATA -> SEBasicData (MicroFunction.proto). */
export function parseBasic(p) {
  if (field(p, 1) !== 165) return null;
  const d = sub(p, 12, 4);
  if (!d) return null;
  const bat = sub(d, 7);
  return {
    at: Date.now(), steps: int(d, 1), calories: int(d, 14) ?? int(d, 2), active_calories: int(d, 15),
    distance_m: int(d, 3), heart_rate: int(d, 4) || null, spo2: int(d, 5) || null, stress: int(d, 13) || null,
    sleep_duration: int(d, 9), activity_duration: int(d, 12), standing_hours: int(d, 8),
    battery: bat ? int(bat, 1) : null, battery_status: bat ? int(bat, 2) : null,
  };
}

/** Best-effort protobuf tree for unknown messages: nested where bytes parse cleanly, else hex/text. */
export function tree(buf, depth = 0) {
  let fields;
  try { fields = parse(buf); } catch { return null; }
  if (!fields.length || fields.some((x) => x.f < 1 || x.f > 5000)) return null;
  return fields.map(({ f, wt, v }) => {
    if (wt !== 2) return [f, v];
    const inner = depth < 6 && v.length ? tree(v, depth + 1) : null;
    if (inner) return [f, inner];
    const text = /^[\x20-\x7e]+$/.test(new TextDecoder().decode(v)) ? new TextDecoder().decode(v) : null;
    return [f, text ?? hex(v)];
  });
}
