// Decoder checks against real Noise REP frames captured on 2026-10-28.
// Expected values come from the Python reference decoder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cmd, decodePayload, encode, field, hex, sync, assembleFiles, decodeRri, nameTime, bandClock, Band, READ_ONLY, WRITE } from '../testing-app/noise.js';

const fx = (n) => new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));
const sum = (a) => a.reduce((x, y) => x + y, 0);

test('command frames are byte-exact with the vendor capture', () => {
  assert.equal(hex(cmd.deviceInfo()), '08 20');
  assert.equal(hex(cmd.dataIndex()), '08 70 4a 03 e8 01 03');
  const d = { y: 2026, mo: 10, d: 27, h: 0, mi: 0, s: 0 };
  assert.equal(hex(cmd.series(113, d, 2)).replaceAll(' ', ''), '08714a130a110a0d08ea0f100a181b2000280030001002');
  assert.equal(hex(cmd.ctl117()), '08 75');
});

test('transport refuses every command that can erase or change the band', async () => {
  const writes = [];
  const band = new Band({ [WRITE]: { writeValue: async (b) => writes.push(hex(b)) } });
  // unbind, restart, shutdown, clock, profile, confirms, delete-synced-data, OTA, workout control, factory
  for (const id of [17, 18, 23, 24, 26, 28, 48, 49, 68, 69, 115, 116, 120, 121, 123, 144, 355, 4098, 4108, 4353]) {
    await assert.rejects(band.send(encode([[1, id]])), /blocked/, `command ${id} must be blocked`);
  }
  await assert.rejects(band.send(Uint8Array.of()), /blocked/);
  assert.deepEqual(writes, []); // not one byte reached the band
});

test('band clock: a reset band is spotted, today and yesterday are fine', () => {
  const now = new Date(2026, 11, 29, 13).getTime();
  const idx = (...days) => days.map((d) => ({ metric: 2, date: { iso: `${d}T00:00:00` } }));
  assert.deepEqual(bandClock(idx('2002-03-01'), now), { day: '2002-03-01', ok: false });
  assert.equal(bandClock(idx('2027-06-01'), now).ok, false);
  assert.equal(bandClock(idx('2026-12-27', '2026-12-29'), now).ok, true);
  assert.equal(bandClock(idx('2026-12-28'), now).ok, true);
  assert.equal(bandClock([], now), null);
});

test('data index', () => {
  const r = decodePayload(fx('001_index.bin'));
  assert.equal(r.records.length, 16);
  assert.equal(r.records[0].metric, 2);
  assert.equal(r.records[0].date.iso, '2026-10-28T00:00:00');
});

test('daily activity: steps per hour', () => {
  const r = decodePayload(fx('016_series-113-0.bin'));
  assert.deepEqual(r.channels.steps, [43, 27, 70, 6, 0, 0, 0, 0, 0, 0, 51, 308, 76, 108, 130, 52, 1218, 2319, 316, 53, 207, 52, 0, 0]);
  assert.equal(r.totals.steps, 5036);
});

test('heart rate + body battery series', () => {
  const hr = decodePayload(fx('002_series-113-2.bin'));
  assert.equal(hr.samples.length, 2880);
  assert.equal(sum(hr.samples), 184209);
  assert.equal(hr.interval_s, 30);
  const bb = decodePayload(fx('018_series-113-21.bin'));
  assert.equal(bb.samples.length, 96);
  assert.equal(sum(bb.samples), 7509);
});

test('pushed file', () => {
  const f = decodePayload(fx('036_file.bin'));
  assert.equal(f.name, '2026-10-28-2116_RRI_Data.bin.txt');
  assert.equal(f.bytes.length, 7200);
});

test('file chunks join as first, middles in arrival order, last', () => {
  const c = (flag, b) => ({ name: 'x', flag, bytes: Uint8Array.of(b) });
  const [f] = assembleFiles([c(1, 2), c(2, 9), c(0, 1), c(1, 3)]);
  assert.equal(hex(f.bytes), '01 02 03 09');
  assert.equal(f.chunks, 4);
  assert.ok(f.complete);
  assert.equal(assembleFiles([c(1, 2)])[0].complete, false);
});

test('real 25-chunk RRI file decodes like the Python client', () => {
  const name = '2026-10-28-2116_RRI_Data.bin.txt';
  const r = decodeRri(name, fx('rri_assembled.bin'));
  assert.equal(r.slots, 87402);
  assert.equal(r.end, nameTime(name));
  assert.equal(r.start, r.end - 87402 * 1000);
  assert.equal(r.beats.length, 16580 + 1063); // in-range + out-of-range, nothing dropped
  assert.equal(r.beats.filter(([, v]) => v >= 250 && v <= 3000).length, 16580);
  assert.equal(r.beats.find(([, v]) => v >= 250 && v <= 3000)[0], r.start + 8817 * 1000);
});

// Wraps a record body the way the band does: Command{f1 type, f9{ f<slot> body }}
const reply = (metric, slot, bodyFields) => {
  const date = encode([[1, 2026], [2, 10], [3, 28]]);
  const body = encode([[1, encode([[1, date], [2, metric]])], ...bodyFields]);
  return encode([[1, 113], [9, encode([[slot, body]])]]);
};

test('sleep, naps and auto workouts', () => {
  const t0 = 1_793_000_000;
  const sleep = decodePayload(reply(15, 20, [[2, 1], [3, t0], [4, t0 + 25200], [5, 25200], [9, 81], [12, 4800],
    [14, encode([[1, encode([[1, t0], [3, 2]])]])]]));
  assert.equal(sleep.sleep.total_min, 420);
  assert.equal(sleep.sleep.deep_min, 80);
  assert.equal(sleep.sleep.score, 81);
  assert.deepEqual(sleep.sleep.stages, [{ start: new Date(t0 * 1000).toISOString(), stage: 'deep' }]);
  assert.equal(decodePayload(reply(15, 20, [[2, 0]])).sleep, null); // band says no sleep

  const naps = decodePayload(reply(16, 21, [[2, encode([[1, encode([[1, 1], [2, t0], [3, t0 + 1800], [4, 1800]])]])]]));
  assert.equal(naps.naps[0].total_min, 30);

  const wo = decodePayload(reply(20, 22, [[2, encode([[1, encode([[1, 2], [2, 1], [3, t0], [4, 1500], [5, 3000], [6, 210]])]])]]));
  assert.deepEqual({ ...wo.workouts[0], start: undefined }, { start: undefined, kind: 'run', level: 'medium', duration_s: 1500, steps: 3000, kcal: 210 });

  const hs = decodePayload(reply(17, 23, [[2, 75], [3, 3600]]));
  assert.equal(hs.health_score, 75);
  assert.equal(hs.sedentary_min, 60);
  assert.equal(decodePayload(encode([[1, 113], [100, 0]])).kind, 'status');
});

test('sync sends read-only commands only: no confirm (115), no delete (123)', async () => {
  const index = new Uint8Array(readFileSync(new URL('./fixtures/001_index.bin', import.meta.url)));
  const sent = [];
  const replies = [];
  const band = {
    log: () => {},
    async send(p) {
      sent.push(field(p, 1));
      const t = field(p, 1);
      if (t === 112) replies.push(index);
      else if (t === 113) replies.push(reply(2, 4, [[3, Uint8Array.of(60, 0xff, 70)]]));
      else if (t === 117) replies.push(fx('036_file.bin'));
      else replies.push(encode([[1, t], [100, 0]]));
    },
    async recv() { if (replies.length) return replies.shift(); throw new Error('timeout'); },
  };
  const stages = [];
  const out = await sync(band, (_, info) => stages.push(info), 1);
  assert.deepEqual([...new Set(stages.map((i) => i.stage))], ['device', 'index', 'records', 'controls', 'files', 'done']);
  assert.equal(stages.find((i) => i.stage === 'records').total, 19);
  assert.equal(stages.at(-1).chunks, 1);
  assert.equal(sent.filter((t) => t === 113).length, 16 + 3); // index records + sleep/naps/workouts
  assert.ok(sent.every((t) => READ_ONLY.has(t)), `sent ${sent}`);
  assert.ok(!sent.includes(115) && !sent.includes(123));
  assert.equal(sent.filter((t) => t === 32).length, 2); // device info retried when missed
  assert.deepEqual(out.records[0].samples, [60, 0, 70]); // 0xff = no reading
  assert.equal(out.files[0].size, 7200);
  assert.equal(out.files[0].complete, false); // only the first chunk arrived
  assert.equal(out.files[0].rri.slots, 3600);
});

test('files phase ends at the cap even if the band never stops sending', async () => {
  const chunk = fx('036_file.bin');
  const band = {
    log: () => {},
    async send(p) { this.last = field(p, 1); },
    async recv() {
      if (this.last === 117) { await new Promise((r) => setTimeout(r, 5)); return chunk; } // endless pushes
      throw new Error('timeout');
    },
  };
  const t0 = Date.now();
  const out = await sync(band, () => {}, 50, 300);
  assert.ok(Date.now() - t0 < 8000); // 6 s waiting on the 117 reply + 0.3 s cap, not forever
  assert.equal(out.files[0].chunks, 1); // the same first chunk over and over is one file starting again, not many chunks
});

test('a write that never settles times out instead of blocking the queue', async () => {
  const band = new Band({ [WRITE]: { writeValue: () => new Promise(() => {}) } });
  band.writeMs = 20;
  await assert.rejects(band.write(WRITE, Uint8Array.of(1)), /timeout: BLE write/);
  band.chars[WRITE] = { writeValue: async () => 'ok' };
  assert.equal(await band.write(WRITE, Uint8Array.of(2)), 'ok'); // queue still moves
});

test('transport falls back to writeValue on minimal polyfills (BEACIO)', async () => {
  const writes = [];
  const band = new Band({ [WRITE]: { writeValue: async (b) => writes.push(hex(b)) } });
  await band.write(WRITE, Uint8Array.of(1, 2));
  assert.deepEqual(writes, ['01 02']);
});

test('transport: start frame, chunk, reassembly + acks', async () => {
  const writes = [];
  const fake = (uuid) => ({ properties: { writeWithoutResponse: true }, writeValueWithoutResponse: async (b) => writes.push([uuid, hex(b)]) });
  const band = new Band({ [WRITE]: fake(WRITE), r: fake('r') });
  const sending = band.send(cmd.deviceInfo(), 242, 500);
  await new Promise((r) => setTimeout(r, 0));
  band.onNotify('r', Uint8Array.of(0, 0, 1, 1)); // band acks start
  await sending;
  assert.deepEqual(writes, [[WRITE, '00 00 00 00 01 00'], [WRITE, '01 00 08 20']]);
  // band-initiated 2-chunk transfer
  band.onNotify('r', Uint8Array.of(0, 0, 0, 0, 2, 0));
  band.onNotify('r', Uint8Array.of(2, 0, 0x20));
  band.onNotify('r', Uint8Array.of(1, 0, 0x08));
  assert.equal(hex(await band.recv(100)), '08 20');
  await band.q;
  assert.deepEqual(writes.slice(2).map((w) => w[1]), ['00 00 01 01', '00 00 01 00']);
});
