// Persistent link against a simulated band that speaks the real chunked
// transport (start frame / chunks / acks) over fake Web Bluetooth objects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encode, field, hex, PROBES, SERVICE, READ, WRITE, ACT } from '../testing-app/noise.js';
import { createLink } from '../testing-app/link.js';

const BASIC = encode([[1, 165], [12, encode([[4, encode([[1, 307], [2, 800], [3, 233], [4, 70], [5, 97],
  [7, encode([[1, 59], [2, 2]])], [9, 0], [13, 53], [14, 821], [15, 92]])]])]]);

const logChunk = (text, flag) => encode([[1, 4097], [16, encode([[1, encode([[1, new TextEncoder().encode('Luna_2026-12-3_V144.txt')],
  [2, new TextEncoder().encode(text)], [3, flag]])]])]]);

function fakeBand() {
  const sent = [];
  let parts = [], expect = 0;
  const mkChar = (uuid) => {
    const c = new EventTarget();
    c.uuid = uuid;
    c.properties = { notify: true, writeWithoutResponse: true };
    c.startNotifications = async () => {};
    c.writeValueWithoutResponse = async (b) => { if (uuid === WRITE) onWrite(b); };
    return c;
  };
  const chars = { [READ]: mkChar(READ), [WRITE]: mkChar(WRITE), [ACT]: mkChar(ACT) };
  const notify = (bytes) => {
    const c = chars[READ];
    c.value = new DataView(Uint8Array.from(bytes).buffer);
    c.dispatchEvent(new Event('characteristicvaluechanged'));
  };
  const reply = (payload) => setTimeout(() => { notify([0, 0, 0, 0, 1, 0]); notify([1, 0, ...payload]); }, 1);
  function onWrite(b) {
    if (b[0] === 0 && b[1] === 0 && b[2] === 0) { expect = b[4] | (b[5] << 8); parts = []; setTimeout(() => notify([0, 0, 1, 1]), 1); return; }
    parts.push(b.slice(2));
    if (parts.length < expect) return;
    const p = Uint8Array.from(parts.flatMap((x) => [...x]));
    sent.push(field(p, 1));
    setTimeout(() => notify([0, 0, 1, 0]), 1);
    const t = field(p, 1);
    if (t === 164 && field(field(p, 12), 3) === 0) reply(BASIC);
    else if (t === 4109) for (const [text, flag] of [['first ', 0], ['last', 2]]) reply(logChunk(text, flag));
    else reply(encode([[1, t], [100, 0]])); // plain status for everything else
  }
  const device = new EventTarget();
  device.name = 'Noise_REP_TEST';
  device.gatt = {
    connected: false,
    async connect() { this.connected = true; return { getPrimaryService: async (u) => { assert.equal(u, SERVICE); return { getCharacteristic: async (id) => chars[id] }; } }; },
    disconnect() { this.connected = false; device.dispatchEvent(new Event('gattserverdisconnected')); },
  };
  return { device, sent, drop: () => device.gatt.disconnect.call(device.gatt) };
}

const until = async (cond, ms = 4000) => {
  const end = Date.now() + ms;
  while (!cond()) { if (Date.now() > end) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 10)); }
};

test('stays connected, streams live, probes read-only, reconnects after a drop', async () => {
  const fb = fakeBand();
  Object.defineProperty(globalThis, 'navigator', { value: { bluetooth: { requestDevice: async () => fb.device } }, configurable: true });
  const statuses = [], lives = [];
  const link = createLink({ log: () => {}, onStatus: (s) => statuses.push(s), onLive: (v) => lives.push(v), onMessage: () => {} });

  await link.connect();
  assert.ok(link.connected);

  await link.setLive(true);
  await until(() => lives.length);
  assert.equal(lives[0].heart_rate, 70);
  assert.equal(lives[0].steps, 307);

  const results = await link.probe(() => {});
  assert.equal(results.length, PROBES.length);
  assert.ok(results.every((r) => r.replies.length >= 1));
  assert.deepEqual(fb.sent.filter((t) => PROBES.some(([id]) => id === t)).sort(), PROBES.map(([id]) => id).sort());

  assert.equal(await link.pullLog(() => {}), 'first last'); // over the real chunked transport

  fb.drop(); // band goes away: link must come back by itself, live mode resumed
  assert.equal(link.connected, false);
  const before = lives.length;
  await until(() => link.connected && lives.length > before);

  assert.ok(link.capture.some((f) => f.dir === 'tx' && f.type === 164));
  assert.ok(link.capture.some((f) => f.dir === 'rx' && f.type === 165));

  await link.disconnect();
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(link.connected, false); // user disconnect: no auto-reconnect
  assert.ok(statuses.includes('reconnecting…'));
});

test('probe list never contains state-changing commands', () => {
  const forbidden = [0, 21, 23, 24, 26, 28, 48, 68, 69, 71, 73, 97, 115, 120, 121, 144, 355, 4098, 4105, 4107, 4109];
  for (const [id] of PROBES) assert.ok(!forbidden.includes(id), `probe ${id} is not read-only`);
  assert.equal(hex(encode([[1, 420]])), '08 a4 03');
});
