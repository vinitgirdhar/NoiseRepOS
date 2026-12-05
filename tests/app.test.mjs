// Tests for the Developer BLE Testing App (store, Visual Format, Short Technical Format,
// BLE protocol pipeline steps, and Noise_REP_ + Luna Band discovery).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BAND_NAME_PREFIXES, decodePayload, decodeRri, encode, requestBand, READ, WRITE, ACT, SERVICE } from '../sample-app/noise.js';
import { createLink, summarizeFrame } from '../sample-app/link.js';
import { merge, daysOf, dayRecords, sampleStats, activeMinutes } from '../sample-app/store.js';
import { renderPipeline, renderDeviceStrip, renderVisualData } from '../sample-app/ui.js';
import { renderProtocolSummary, renderShortTech } from '../sample-app/raw.js';

const fx = (n) => new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));

const records = {};
for (const f of ['002_series-113-2.bin', '008_series-113-14.bin', '016_series-113-0.bin', '018_series-113-21.bin']) {
  const r = decodePayload(fx(f));
  records[`${r.metric}|${r.date}`] = r;
}
const rri = decodeRri('2026-10-28-2116_RRI_Data.bin.txt', fx('rri_assembled.bin'));
const history = merge(
  { records: {}, files: {}, beats: {}, device: { model: 'R1', firmware: '1.4.4', mac: 'AA:BB:CC:11:22:33', serial: 'S1' }, lastSync: null },
  {
    device: { model: 'R1', firmware: '1.4.4', mac: 'AA:BB:CC:11:22:33', serial: 'S1' },
    records: Object.values(records),
    files: [{ name: '2026-10-28-2116_RRI_Data.bin.txt', size: 174804, chunks: 25, complete: true, rri }],
    other: [],
    unknown: [],
  },
);
const DAY = '2026-10-28';

test('store helpers compute sentinel-safe stats and active minutes from real fixtures', () => {
  assert.deepEqual(daysOf(history), [DAY]);
  const dayRecs = dayRecords(history, DAY);
  assert.equal(dayRecs[0].totals.steps, 5036);
  const hrStats = sampleStats([...dayRecs[2].samples, 255, 0], 255);
  assert.equal(hrStats.min, 49);
  assert.equal(hrStats.max, 152);
  assert.equal(hrStats.count, 2517);
  assert.equal(activeMinutes(dayRecs[14]), 55);
});

test('visual format renders protocol pipeline, hardware strip, and band data charts', () => {
  const pipeActive = renderPipeline('service', false, 'Luna_Band_12AB');
  assert.match(pipeActive, /1\. Discover/);
  assert.match(pipeActive, /pipe-step active/);
  assert.match(pipeActive, /Luna_Band_12AB/);

  const pipeDone = renderPipeline('ready', true, 'Noise_REP_12AB');
  assert.equal((pipeDone.match(/pipe-step done/g) || []).length, 5);

  const dev = renderDeviceStrip(history, { battery: 88 }, true, true);
  assert.match(dev, /R1 · fw 1\.4\.4/);
  assert.match(dev, /88%/);
  assert.match(dev, /On wrist/);

  const html = renderVisualData(history, DAY, { at: Date.now(), heart_rate: 72, spo2: 98, stress: 31, steps: 5036, calories: 1840, battery: 88 });
  assert.match(html, /Live Stream \(165\)/);
  assert.match(html, /Daily Activity/);
  assert.match(html, /5,036/);
  assert.match(html, /Heart Rate \(24h\)/);
  assert.match(html, /class="hrchart"/);
  assert.match(html, /class="barchart"/);
  assert.match(html, /1 Hz RRI/);
  assert.match(html, /17,643 beats/);
});

test('visual format renders empty state cleanly and escapes untrusted text', () => {
  const emptyHtml = renderVisualData({ records: {}, files: {}, beats: {} }, null, null);
  assert.match(emptyHtml, /No band data loaded yet/);

  const xssPipe = renderPipeline('scan', false, '<img src=x>');
  assert.doesNotMatch(xssPipe, /<img src=x>/);
});

test('short technical format renders protocol summary, compact metric ledger, and live frame trace', () => {
  const spec = renderProtocolSummary({ connected: true, deviceName: 'Luna_1234', live: true, frameCount: 4 });
  assert.match(spec, /Noise_REP_\* \/ Luna\*/);
  assert.match(spec, /16186f00-0000-1000-8000-00807f9b34fb/);
  assert.match(spec, /115 & 121 confirm never sent/);
  assert.match(spec, /Luna_1234/);

  const basic = encode([[1, 165], [12, encode([[4, encode([[1, 321], [4, 71], [5, 98], [7, encode([[1, 82], [2, 2]])]])]])]]);
  const frame = summarizeFrame('rx', basic);
  assert.equal(frame.type, 165);
  assert.match(frame.note, /HR 71/);

  const tech = renderShortTech(history, DAY, [frame], { steps: 321, heart_rate: 71, spo2: 98, stress: 25, calories: 140, battery: 82 });
  assert.match(tech, /113 m=0/);
  assert.match(tech, /113 m=2/);
  assert.match(tech, /4097/);
  assert.match(tech, /REPORT_BASIC_DATA \(165\)/);
});

test('visual and short technical views render sleep hypnogram, workouts, naps, and probes', () => {
  const t0 = 1_793_000_000;
  const sleep = decodePayload(encode([[1, 113], [9, encode([[20, encode([
    [1, encode([[1, encode([[1, 2026], [2, 10], [3, 28]])], [2, 15]])],
    [2, 1], [3, t0], [4, t0 + 25200], [5, 25200], [8, 92], [9, 81], [10, 600], [11, 15000], [12, 4800], [13, 4800],
    [14, encode([[1, encode([[1, t0], [3, 2]])], [1, encode([[1, t0 + 3600], [3, 3]])]])],
  ])]])]]));
  const wo = decodePayload(encode([[1, 113], [9, encode([[22, encode([
    [1, encode([[1, encode([[1, 2026], [2, 10], [3, 28]])], [2, 20]])],
    [2, encode([[1, encode([[1, 2], [2, 1], [3, t0], [4, 1500], [5, 3000], [6, 210]])]])],
  ])]])]]));
  const h2 = {
    ...history,
    records: { ...history.records, [`15|${sleep.date}`]: sleep, [`20|${wo.date}`]: wo },
    probes: { at: new Date().toISOString(), results: [{ id: 33, name: 'battery status', replies: [{ type: 33, tree: [[1, 33]] }] }] },
  };
  const vis = renderVisualData(h2, DAY, null);
  assert.match(vis, /Sleep Stages \(GoMore\)/);
  assert.match(vis, /class="hyp"/);
  assert.match(vis, /Workout · run/);
  assert.match(vis, /Band Configuration Snapshot/);

  const st = renderShortTech(h2, DAY, [], null);
  assert.match(st, /113 m=15/);
  assert.match(st, /score=81/);
  assert.match(st, /113 m=20/);
});

test('BLE discovery supports both Noise REP and Luna Band prefixes and auto-connects saved bands', async () => {
  assert.deepEqual(BAND_NAME_PREFIXES, ['Noise', 'Luna', 'LUNA']);

  let seenOpts = null;
  const fakeChar = (uuid) => {
    const c = new EventTarget();
    c.uuid = uuid;
    c.properties = { notify: true, writeWithoutResponse: true };
    c.startNotifications = async () => {};
    c.writeValueWithoutResponse = async () => {};
    return c;
  };
  const chars = { [READ]: fakeChar(READ), [WRITE]: fakeChar(WRITE), [ACT]: fakeChar(ACT) };
  const lunaDevice = new EventTarget();
  lunaDevice.name = 'Luna_Band_ABCD';
  lunaDevice.gatt = {
    connected: false,
    async connect() {
      this.connected = true;
      return { getPrimaryService: async (u) => { assert.equal(u, SERVICE); return { getCharacteristic: async (id) => chars[id] }; } };
    },
    disconnect() { this.connected = false; lunaDevice.dispatchEvent(new Event('gattserverdisconnected')); },
  };

  Object.defineProperty(globalThis, 'navigator', {
    value: {
      bluetooth: {
        requestDevice: async (opts) => { seenOpts = opts; return lunaDevice; },
        getDevices: async () => [lunaDevice],
      },
    },
    configurable: true,
  });

  await requestBand(() => {});
  assert.deepEqual(seenOpts.filters, [{ namePrefix: 'Noise' }, { namePrefix: 'Luna' }, { namePrefix: 'LUNA' }]);

  const steps = [];
  const link = createLink({ log: () => {}, onStatus: () => {}, onLive: () => {}, onMessage: () => {}, onStep: (s) => steps.push(s) });
  const ok = await link.connectSaved();
  assert.equal(ok, true);
  assert.equal(link.connected, true);
  assert.equal(link.deviceName, 'Luna_Band_ABCD');
  assert.deepEqual(steps, ['gatt', 'service', 'notify-6f01', 'notify-6f02', 'notify-6f03', 'ready']);
  await link.disconnect();
});
