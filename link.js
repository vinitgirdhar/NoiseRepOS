// Persistent band link: stays connected, reconnects on drop, keeps a
// timestamped capture of every message both ways, runs live mode, history
// sync and read-only probes over the one connection (the band allows one).
import { requestBand, openBand, sync, encode, field, hex, tree, parseBasic,
  LIVE_START, LIVE_STOP, WEAR_QUERY, PROBES } from './noise.js';

const CAPTURE_MAX = 20000; // ponytail: in-memory ring; export before it rolls over
const POLL_MS = 10000; // live re-poll / keep-alive cadence (as the Python live link)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const typeOf = (b) => { try { return field(b, 1) ?? null; } catch { return null; } };

export function createLink({ log, onStatus, onLive, onMessage }) {
  let device = null, band = null, want = false, busy = false, liveOn = false, timer = null, retry = 0;
  const capture = [];

  const record = (dir, bytes) => {
    if (capture.length >= CAPTURE_MAX) capture.shift();
    capture.push({ t: Date.now(), dir, type: typeOf(bytes), hex: hex(bytes) });
  };
  // Unsolicited messages while idle: live reports, workout pushes, anything new.
  const idle = (msg) => {
    const live = parseBasic(msg);
    if (live) onLive(live);
    else onMessage({ t: Date.now(), type: typeOf(msg), tree: tree(msg), hex: hex(msg) });
  };

  function startTimer() {
    clearInterval(timer);
    timer = setInterval(() => {
      if (busy || !band) return;
      band.send(liveOn ? LIVE_START : WEAR_QUERY).catch((e) => log(`poll: ${e.message}`));
    }, POLL_MS);
  }

  async function open() {
    band = await openBand(device, log);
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
    onStatus(want ? 'disconnected, reconnecting…' : 'disconnected');
    if (!want) return;
    const delay = Math.min(30000, 1000 * 2 ** retry++);
    setTimeout(async () => {
      if (!want || band) return;
      try { onStatus('reconnecting…'); await open(); } catch (e) { log(`reconnect: ${e.message}`); dropped(); }
    }, delay);
  }

  async function connect() {
    if (!device) {
      device = await requestBand(log);
      device.addEventListener('gattserverdisconnected', () => { log('band disconnected'); dropped(); });
    }
    want = true;
    if (!band) await open();
  }

  async function disconnect() {
    want = false;
    clearInterval(timer);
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

  async function setLive(on) {
    liveOn = on;
    if (band && !busy) await band.send(on ? LIVE_START : LIVE_STOP);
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
        while (Date.now() < end) {
          const r = await b.recv(end - Date.now()).catch(() => null);
          if (r) replies.push({ type: typeOf(r), tree: tree(r), hex: hex(r) });
        }
      } catch (e) { replies.push({ error: e.message }); }
      results.push({ id, name, replies });
    }
    return results;
  });

  return {
    connect, disconnect, setLive, probe,
    sync: (progress) => exclusive((b) => sync(b, progress)),
    capture,
    get connected() { return !!band; },
    get live() { return liveOn; },
  };
}
