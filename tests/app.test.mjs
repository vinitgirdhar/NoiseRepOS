// Tests for the Developer BLE Testing App (store, Visual Format, Short Technical Format,
// BLE protocol pipeline steps, and Noise_REP_ + Luna Band discovery).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BAND_NAME_PREFIXES, decodePayload, decodeProbeEntry, decodeRri, encode, hex, requestBand, READ, WRITE, ACT, SERVICE } from '../testing-app/noise.js';
import { createLink, summarizeFrame } from '../testing-app/link.js';
import { merge, daysOf, dayRecords, sampleStats, activeMinutes } from '../testing-app/store.js';
import { buildFirmwareAudit } from '../testing-app/audit.js';
import { renderPipeline, renderDeviceStrip, renderLive, renderSettings, renderVisualData, renderFirmwareAuditVisual } from '../testing-app/ui.js';
import { renderProtocolSummary, renderShortTech, renderFirmwareAuditTech } from '../testing-app/raw.js';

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

test('merge never lets an emptied band wipe saved history', () => {
  const date = '2026-12-29T00:00:00';
  const rec = (metric, extra) => ({ kind: 'fitness', metric, name: 'x', date, ...extra });
  const res = (...recs) => ({ records: recs, files: [], other: [], unknown: [] });
  const night = { total_min: 420, score: 81 };
  const full = merge({ records: {}, files: {}, beats: {} }, res(
    rec(0, { channels: { steps: [100, 200, 0] }, totals: { steps: 300 } }),
    rec(2, { interval_s: 30, samples: [60, 61, 0], resting_hr: 52 }),
    rec(15, { sleep: night }),
    rec(16, { naps: [{ start: 'a', total_min: 20 }] }),
    rec(17, { health_score: 75 }),
  ));
  // Same day after a wipe: band only knows the last slot.
  const after = dayRecords(merge(full, res(
    rec(0, { channels: { steps: [0, 0, 50] }, totals: { steps: 50 } }),
    rec(2, { interval_s: 30, samples: [0, 0, 70] }),
    rec(15, { sleep: null }),
    rec(16, { naps: [{ start: 'b', total_min: 15 }] }),
    rec(17, { health_score: 0 }),
  )), '2026-12-29');
  assert.deepEqual(after[0].channels.steps, [100, 200, 50]);
  assert.equal(after[0].totals.steps, 350);
  assert.deepEqual(after[2].samples, [60, 61, 70]);
  assert.equal(after[2].resting_hr, 52);
  assert.deepEqual(after[15].sleep, night);
  assert.deepEqual(after[16].naps.map((n) => n.start), ['a', 'b']);
  assert.equal(after[17].health_score, 75);
  const ids = [{ timestamp: 1 }];
  assert.deepEqual(merge({ ...full, sportIds: ids }, { ...res(), sportIds: [] }).sportIds, ids);
  // Fully empty replies change nothing; fresher readings still win.
  const again = dayRecords(merge(full, res(rec(2, { interval_s: null, samples: [] }))), '2026-12-29');
  assert.deepEqual(again[2].samples, [60, 61, 0]);
  assert.equal(again[2].interval_s, 30);
  const newer = dayRecords(merge(full, res(rec(2, { interval_s: 30, samples: [60, 66, 72] }))), '2026-12-29');
  assert.deepEqual(newer[2].samples, [60, 66, 72]);
});

test('merge keeps a complete file and skips mis-timed beats from a partial one', () => {
  const file = (complete, beats) => ({ records: [], other: [], unknown: [], files: [{ name: 'n_RRI', size: complete ? 9 : 3, chunks: 1, complete, rri: { start: 0, end: 9, beats } }] });
  const h = merge(merge({ records: {}, files: {}, beats: {} }, file(true, [[1000, 800]])), file(false, [[5000, 900]]));
  assert.equal(h.files.n_RRI.complete, true);
  assert.deepEqual(h.beats, { 1: 800 });
});

test('visual format renders protocol pipeline, hardware strip, and band data charts', () => {
  const pipeActive = renderPipeline('service', false, 'Luna_Band_12AB');
  assert.match(pipeActive, /Find the band/);
  assert.match(pipeActive, /pipe-step active/);
  assert.match(pipeActive, /Luna_Band_12AB/);

  const pipeDone = renderPipeline('ready', true, 'Noise_REP_12AB');
  assert.equal((pipeDone.match(/pipe-step done/g) || []).length, 5);

  const dev = renderDeviceStrip(history, { battery: 88 }, true, true);
  assert.match(dev, /<dd>R1<\/dd>/);
  assert.match(dev, /<dd>1\.4\.4<\/dd>/);
  assert.match(dev, /88%/);
  assert.match(dev, /On wrist/);

  const live = renderLive({ at: Date.now(), heart_rate: 60, spo2: 98, stress: 31, steps: 5036, calories: 1840, battery: 88 });
  assert.match(live, /--beat:1\.00s/);
  assert.match(live, /5,036/);
  assert.equal(renderLive(null), '');

  const html = renderVisualData(history, DAY);
  assert.match(html, /5,036/);
  assert.match(html, /49–152/);
  assert.match(html, /Body battery/);
  assert.match(html, /17,643 beats/);
  assert.doesNotMatch(html, /NaN|undefined|null/);
});

test('visual format renders empty state cleanly and escapes untrusted text', () => {
  assert.equal(renderVisualData({ records: {}, files: {}, beats: {} }, null), '');
  assert.match(renderDeviceStrip({ device: null }, null, null, false), /No band synced yet/);

  const xssPipe = renderPipeline('scan', false, '<img src=x>');
  assert.doesNotMatch(xssPipe, /<img src=x>/);
});

test('short technical format renders protocol summary, compact metric ledger, and live frame trace', () => {
  const spec = renderProtocolSummary({ connected: true, deviceName: 'Luna_1234', live: true, frameCount: 4 });
  assert.match(spec, /Noise_REP_\* \/ Luna\*/);
  assert.match(spec, /16186f00-0000-1000-8000-00807f9b34fb/);
  assert.match(spec, /115, 121, 123 blocked/);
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
  const vis = renderVisualData(h2, DAY);
  assert.match(vis, /score 81/);
  assert.match(vis, /class="hyp"/);
  assert.match(vis, /Workout: run/);
  assert.match(renderSettings(h2.probes), /Band settings/);
  assert.equal(renderSettings(null), '');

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

test('firmware 1.4.5 audit decodes alarms, double-tap, and cross-checks all 7 release notes vs 1.4.4', () => {
  const screenPayload = encode([[1, 247], [15, encode([[14, encode([[1, 3], [2, 0], [3, 5], [4, 1]])]])]]);
  const screenDec = decodeProbeEntry({ id: 247, name: 'screen & double-tap setting', replies: [{ type: 247, hex: hex(screenPayload) }] });
  assert.equal(screenDec.supported, true);
  assert.equal(screenDec.doubleTap, true);
  assert.match(screenDec.summary, /double-tap=ON/);

  const alarmPayload = encode([[1, 220], [15, encode([[5, encode([
    [1, encode([[1, 0], [2, encode([[1, encode([[1, 7], [2, 30]])], [3, 1]])]])],
    [2, 5],
  ])]])]]);
  const alarmDec = decodeProbeEntry({ id: 220, name: 'alarm clock list', replies: [{ type: 220, hex: hex(alarmPayload) }] });
  assert.equal(alarmDec.count, 1);
  assert.equal(alarmDec.max, 5);
  assert.match(alarmDec.summary, /07:30 \(ON\)/);

  const notSup = decodeProbeEntry({ id: 34, name: 'last disconnect reason', replies: [{ type: 34, tree: [[1, 34], [100, 1]], hex: '08 22 a0 06 01' }] });
  assert.equal(notSup.supported, false);

  const fw145History = {
    ...history,
    device: { model: 'R1', firmware: '1.4.5', mac: 'AA:BB:CC:11:22:33', serial: 'S1', last_disconnect_reason: 0 },
    index: [{ date: { iso: '2026-10-28T00:00:00' }, metric: 15 }],
    sportIds: [{ kind: 'points' }, { kind: 'report' }],
    probes: {
      at: new Date().toISOString(),
      results: [
        { id: 247, name: 'screen & double-tap setting', replies: [{ type: 247, hex: hex(screenPayload) }] },
        { id: 220, name: 'alarm clock list', replies: [{ type: 220, hex: hex(alarmPayload) }] },
        { id: 498, name: 'continuous SpO2 settings', replies: [{ type: 498, tree: [[1, 498], [15, [[30, [[1, 0]]]]]], hex: '08 f2 03 7a 04 f2 01 02 08 00' }] },
      ],
    },
  };

  const audit = buildFirmwareAudit(fw145History, { live: { calories: 900, active_calories: 210, spo2: 98 }, day: DAY, session: { frames: 25, errors: 0 } });
  assert.equal(audit.baselineFw, '1.4.4');
  assert.equal(audit.liveFw, '1.4.5');
  assert.equal(audit.updatedTo145, true);
  assert.equal(audit.items.length, 7);
  assert.deepEqual(audit.appNotes.newlySupported, [498]);

  const visAudit = renderFirmwareAuditVisual(audit);
  assert.match(visAudit, /Firmware 1\.4\.5 check/);
  assert.match(visAudit, /badge-green">Your band: 1\.4\.5/);
  assert.match(visAudit, /double-tap=ON/);
  assert.match(visAudit, /07:30 \(ON\)/);

  const techAudit = renderFirmwareAuditTech(audit);
  assert.match(techAudit, /Firmware difference \(1\.4\.4 → 1\.4\.5\)/);
  assert.match(techAudit, /NEW CMDS: 498/);
});
