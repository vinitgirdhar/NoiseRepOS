// Persistent band link: connects to Noise REP or Luna Band, reconnects on drop,
// keeps a timestamped capture of every message both ways, runs live mode,
// read-only history sync, and read-only setting probes over one connection.
import {
  requestBand, openBand, sync, encode, field, hex, tree, parseBasic, parseWear, parseWorkout,
  BAND_NAME_PREFIXES, CMD_NAMES, cmd, LIVE_START, LIVE_STOP, WEAR_QUERY, PROBES,
} from './noise.js';
import { pullLog } from './bandlog.js';

const CAPTURE_MAX = 20000; // in-memory ring; export before it rolls over
const POLL_MS = 10000; // live re-poll / keep-alive cadence
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const typeOf = (b) => { try { return field(b, 1) ?? null; } catch { return null; } };

export function summarizeFrame(dir, bytes) {
  const type = typeOf(bytes);
  const name = (type != null && CMD_NAMES[type]) || (type != null ? `CMD_${type}` : 'RAW');
  let note = `${bytes.length} B`;
  try {
    if (type === 165) {
      const b = parseBasic(bytes);
      if (b) note = `HR ${b.heart_rate ?? '–'} · SpO2 ${b.spo2 ?? '–'}% · steps ${b.steps ?? '–'} · batt ${b.battery ?? '–'}%`;
    } else if (type === 420 && dir === 'rx') {
      const w = parseWear(bytes);
      if (w !== null) note = w ? 'worn on wrist' : 'off wrist / charging';
    } else if ((type === 363 || type === 99) && dir === 'rx') {
      const wo = parseWorkout(bytes);
      if (wo) note = `workout HR ${wo.heart_rate} · ${wo.calories} kcal · ${wo.steps ?? 0} steps`;
    } else if (type === 4097 && dir === 'rx') {
      note = `file chunk (${bytes.length} B)`;
    } else if (type === 113 && dir === 'rx') {
      note = `series payload (${bytes.length} B)`;
    }
  } catch { /* fallback to size only */ }
  return { t: Date.now(), dir, type, name, len: bytes.length, note, hex: hex(bytes) };
}

export function createLink({ log, onStatus, onLive, onMessage, onWear, onStep, onFrame }) {
  let device = null, band = null, want = false, busy = false, liveOn = false, timer = null, retry = 0;
  const capture = [];

  const record = (dir, bytes) => {
    const entry = summarizeFrame(dir, bytes);
    if (capture.length >= CAPTURE_MAX) capture.shift();
    capture.push({ t: entry.t, dir, type: entry.type, hex: entry.hex });
    onFrame?.(entry);
  };

  // Unsolicited messages while idle: wear status, live reports, workout pushes, anything new.
  const idle = (msg) => {
    const worn = parseWear(msg);
    if (worn !== null) { onWear?.(worn); return; }
    const live = parseBasic(msg);
    if (live) { onLive(live); return; }
    const wo = parseWorkout(msg);
    if (wo) { onMessage({ t: Date.now(), type: typeOf(msg), workout: wo, tree: tree(msg), hex: hex(msg) }); return; }
    onMessage({ t: Date.now(), type: typeOf(msg), tree: tree(msg), hex: hex(msg) });
  };

  function startTimer() {
    clearInterval(timer);
    timer = setInterval(() => {
      if (busy || !band) return;
      band.send(liveOn ? LIVE_START : WEAR_QUERY).catch((e) => log(`poll: ${e.message}`));
    }, POLL_MS);
  }

  async function open() {
    band = await openBand(device, log, onStep);
    band.onFrame = record;
    band.listen = idle;
    retry = 0;
    onStatus('connected');
    startTimer();
    if (liveOn) await band.send(LIVE_START);
  }

  function dropped() {
    band = null;
    clearInterval(timer);
    onStep?.('disconnected');
    onStatus(want ? 'disconnected, reconnecting…' : 'disconnected');
    if (!want) return;
    const delay = Math.min(30000, 1000 * 2 ** retry++);
    setTimeout(async () => {
      if (!want || band) return;
      try { onStatus('reconnecting…'); await open(); } catch (e) { log(`reconnect: ${e.message}`); dropped(); }
    }, delay);
  }

  function bindDisconnect(dev) {
    dev.addEventListener('gattserverdisconnected', () => { log('band disconnected'); dropped(); });
  }

  async function connect() {
    if (!device) {
      onStep?.('scan');
      device = await requestBand(log);
      bindDisconnect(device);
    }
    want = true;
    if (!band) await open();
  }

  /** Try reconnecting silently to an already-permitted Noise REP / Luna Band on app open. */
  async function connectSaved() {
    if (device || !globalThis.navigator?.bluetooth?.getDevices) return false;
    const saved = await globalThis.navigator.bluetooth.getDevices().catch(() => []);
    const match = saved.find((d) => BAND_NAME_PREFIXES.some((p) => (d.name || '').startsWith(p)));
    if (!match) return false;
    device = match;
    bindDisconnect(device);
    try {
      await open();
      want = true;
      return true;
    } catch (e) {
      log(`auto-connect: ${e.message}`);
      device = null;
      want = false;
      onStep?.('idle');
      return false;
    }
  }

  async function disconnect() {
    want = false;
    clearInterval(timer);
    onStep?.('disconnected');
    try { if (liveOn && band) await band.send(LIVE_STOP); } catch { /* link already gone */ }
    device?.gatt.disconnect();
  }

  /** Run `fn(band)` with the idle listener and poll paused, live stream stopped and drained. */
  async function exclusive(fn) {
    if (!band) throw new Error('not connected');
    if (busy) throw new Error('busy');
    busy = true;
    band.listen = null;
    try {
      if (liveOn) await band.send(LIVE_STOP);
      await sleep(1500);
      band.msgs.length = 0;
      return await fn(band);
    } finally {
      if (band) {
        band.listen = idle;
        while (band.msgs.length) idle(band.msgs.shift());
        if (liveOn) band.send(LIVE_START).catch((e) => log(`live: ${e.message}`));
      }
      busy = false;
    }
  }

  /** Send each read-only GET and keep every reply (raw + tree) for 2 s. */
  const probe = (progress) => exclusive(async (b) => {
    const results = [];
    for (const [id, name] of PROBES) {
      progress(`probe ${id} ${name}`);
      const replies = [];
      try {
        await b.send(encode([[1, id]]));
        const end = Date.now() + 2000;
        let matchedAt = 0;
        while (Date.now() < end) {
          const wait = matchedAt ? Math.max(10, Math.min(120 - (Date.now() - matchedAt), end - Date.now())) : (end - Date.now());
          if (matchedAt && Date.now() - matchedAt >= 120) break;
          const r = await b.recv(wait).catch(() => null);
          if (r) {
            const t = typeOf(r);
            replies.push({ type: t, tree: tree(r), hex: hex(r) });
            if (t === id && !matchedAt) matchedAt = Date.now();
          } else if (matchedAt) break;
        }
      } catch (e) { replies.push({ error: e.message }); }
      results.push({ id, name, replies });
    }
    return results;
  });

  async function setLive(on) {
    liveOn = on;
    if (band && !busy) await band.send(on ? LIVE_START : LIVE_STOP);
  }

  async function buzz(level) {
    if (!band) throw new Error('not connected');
    if (busy) throw new Error('the band is syncing, try again when it finishes');
    await band.send(cmd.buzz(level));
  }

  return {
    connect, connectSaved, disconnect, setLive, probe, buzz,
    sync: (progress, onRecords) => exclusive((b) => sync(b, progress, undefined, undefined, onRecords)),
    pullLog: (onBytes) => exclusive((b) => pullLog(b, onBytes)),
    capture,
    get connected() { return !!band; },
    get live() { return liveOn; },
    get deviceName() { return device?.name ?? null; },
  };
}
