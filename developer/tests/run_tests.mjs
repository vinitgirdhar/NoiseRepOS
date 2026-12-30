// End-to-end verification suite for the Noise REP Developer Kit SDK.
// Runs directly on Node 22+ against real hardware capture fixtures in ./fixtures/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CMD,
  SAFE_COMMANDS,
  UnsafeCommandError,
  cmd,
  companionCmd,
  decodePayload,
  decodeRri,
  decodeSportDetail6f03,
  assembleFiles,
  parseNameTime,
  parseAdvertisingServiceData,
  parseRingSportStatus,
  parseSportIds,
  parseWorkoutStream,
  summarizeHeartRate,
  encode,
  field,
  hex,
  hrMax,
  strain,
  sleepNeedMin,
  sleepDebtMin,
  recovery,
  stageNight,
  summarizeNight,
  nightlyRhr,
  nightlyHrv,
  hrvWindows,
  NoiseRepTransport,
  NoiseRepClient,
  SPORT_TYPES,
  WRITE_CHAR_UUID,
  READ_CHAR_UUID,
  ACT_CHAR_UUID,
  READ_ONLY_PROBES,
} from '../sdk/typescript/src/index.ts';
import * as sdk from '../sdk/typescript/src/index.ts';

const fx = (name) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const sum = (a) => a.reduce((x, y) => x + y, 0);

const wrapFitnessReply = (metric, slot, bodyFields) => {
  const date = encode([[1, 2026], [2, 10], [3, 28]]);
  const body = encode([[1, encode([[1, date], [2, metric]])], ...bodyFields]);
  return encode([[1, 113], [9, encode([[slot, body]])]]);
};

test('command builders match hardware capture byte-for-byte', () => {
  assert.equal(hex(cmd.deviceInfo()), '08 20');
  assert.equal(hex(cmd.dataIndex()), '08 70 4a 03 e8 01 03');
  assert.equal(
    hex(cmd.series(113, { y: 2026, mo: 10, d: 27, h: 0, mi: 0, s: 0 }, 2)).replaceAll(' ', ''),
    '08714a130a110a0d08ea0f100a181b2000280030001002',
  );
  assert.equal(hex(cmd.ctl117()), '08 75');
  assert.equal(hex(cmd.liveStart()), '08 a4 01 62 02 18 00');
  assert.equal(hex(cmd.liveStop()), '08 a4 01 62 02 18 01');
  assert.equal(hex(cmd.wearQuery()), '08 a4 03');
  // SET_SYSTEM_TIME (48): id=48, f5={f1={f1=epoch, f2=zigzag(+19800), f3=0}}
  assert.equal(field(companionCmd.setSystemTime(1_793_000_000, 19800, false), 1), 48);
});

test('advertising 0xFE78 service data parser decodes version and DFU state', () => {
  const normal = parseAdvertisingServiceData(Uint8Array.from([0, 0, 0, 0, 0, 0, 0x10, 0x27, 1, 4, 4]));
  assert.deepEqual(normal, { deviceType: 10000, isDfu: false, firmwareVersion: '1.4.4' });

  // 50000 = 0xC350 -> LE [0x50, 0xC3], length 8 -> DFU
  const dfu = parseAdvertisingServiceData(Uint8Array.from([0, 0, 0, 0, 0, 0, 0x50, 0xc3]));
  assert.deepEqual(dfu, { deviceType: 50000, isDfu: true, firmwareVersion: null });
});

test('decodes real data index, daily activity, HR & body battery captures', () => {
  const idx = decodePayload(fx('001_index.bin'));
  assert.equal(idx.kind, 'index');
  assert.equal(idx.records.length, 16);
  assert.equal(idx.records[0].metric, 2);
  assert.equal(idx.records[0].date.iso, '2026-10-28T00:00:00');

  const daily = decodePayload(fx('016_series-113-0.bin'));
  assert.equal(daily.totals.steps, 5036);
  assert.deepEqual(daily.channels.steps, [43, 27, 70, 6, 0, 0, 0, 0, 0, 0, 51, 308, 76, 108, 130, 52, 1218, 2319, 316, 53, 207, 52, 0, 0]);

  const hr = decodePayload(fx('002_series-113-2.bin'));
  assert.equal(hr.samples.length, 2880);
  assert.equal(sum(hr.samples), 184209);
  assert.equal(hr.interval_s, 30);

  // Confirm summarizeHeartRate excludes 0 and 255 sentinels
  const summaryWithSentinel = summarizeHeartRate([...hr.samples, 255, 0]);
  assert.equal(summaryWithSentinel.max, 152);
  assert.equal(summaryWithSentinel.min, 49);
  assert.equal(summaryWithSentinel.count, 2517);

  const bb = decodePayload(fx('018_series-113-21.bin'));
  assert.equal(bb.samples.length, 96);
  assert.equal(sum(bb.samples), 7509);
});

test('decodes sleep, naps, auto-workouts and health score', () => {
  const t0 = 1_793_000_000;
  const sleep = decodePayload(
    wrapFitnessReply(15, 20, [
      [2, 1],
      [3, t0],
      [4, t0 + 25200],
      [5, 25200],
      [9, 81],
      [12, 4800],
      [14, encode([[1, encode([[1, t0], [3, 2]])]])],
    ]),
  );
  assert.equal(sleep.sleep.total_min, 420);
  assert.equal(sleep.sleep.deep_min, 80);
  assert.equal(sleep.sleep.score, 81);
  assert.deepEqual(sleep.sleep.stages, [{ start: new Date(t0 * 1000).toISOString(), stage: 'deep' }]);
  assert.equal(decodePayload(wrapFitnessReply(15, 20, [[2, 0]])).sleep, null);

  const naps = decodePayload(wrapFitnessReply(16, 21, [[2, encode([[1, encode([[1, 1], [2, t0], [3, t0 + 1800], [4, 1800]])]])]]));
  assert.equal(naps.naps[0].total_min, 30);

  const wo = decodePayload(wrapFitnessReply(20, 22, [[2, encode([[1, encode([[1, 2], [2, 1], [3, t0], [4, 1500], [5, 3000], [6, 210]])]])]]));
  assert.deepEqual({ ...wo.workouts[0], start: undefined }, {
    start: undefined,
    kind: 'run',
    level: 'medium',
    duration_s: 1500,
    steps: 3000,
    kcal: 210,
  });

  const hs = decodePayload(wrapFitnessReply(17, 23, [[2, 75], [3, 3600]]));
  assert.equal(hs.health_score, 75);
  assert.equal(hs.sedentary_min, 60);
});

test('assembles pushed 4097 files and decodes real 25-chunk RRI capture', () => {
  const c = (flag, b) => ({ name: 'x', flag, bytes: Uint8Array.of(b) });
  const [f] = assembleFiles([c(1, 2), c(2, 9), c(0, 1), c(1, 3)]);
  assert.equal(hex(f.bytes), '01 02 03 09');
  assert.ok(f.complete);

  const chunk = decodePayload(fx('036_file.bin'));
  assert.equal(chunk.kind, 'file');
  assert.equal(chunk.name, '2026-10-28-2116_RRI_Data.bin.txt');
  assert.equal(chunk.bytes.length, 7200);

  const r = decodeRri(chunk.name, fx('rri_assembled.bin'));
  assert.equal(r.slots, 87402);
  assert.equal(r.end, parseNameTime(chunk.name));
  assert.equal(r.start, r.end - 87402 * 1000);
  assert.equal(r.beats.length, 16580 + 1063);
  assert.equal(r.beats.filter(([, v]) => v >= 250 && v <= 3000).length, 16580);
  assert.equal(r.beats.find(([, v]) => v >= 250 && v <= 3000)[0], r.start + 8817 * 1000);
});

test('transport chunking, ACKs, out-of-order reassembly, NACK and resend handling', async () => {
  const writes = [];
  let notifyCb = null;
  const mockAdapter = {
    async connect(onNotify) { notifyCb = onNotify; },
    async disconnect() {},
    isConnected: () => true,
    async writeCharacteristic(uuid, bytes) { writes.push([uuid, hex(bytes)]); },
  };
  const t = new NoiseRepTransport(mockAdapter);
  await mockAdapter.connect((u, b) => t.onNotify(u, b), () => {});

  // Multi-chunk send with resend request (00 00 01 05 01 00)
  const sendPromise = t.send(cmd.deviceInfo(), 1, 500);
  await new Promise((r) => setTimeout(r, 5));
  notifyCb(WRITE_CHAR_UUID, Uint8Array.of(0, 0, 1, 1)); // Start ACK
  await sendPromise;
  assert.deepEqual(writes, [
    [WRITE_CHAR_UUID, '00 00 00 00 02 00'],
    [WRITE_CHAR_UUID, '01 00 08'],
    [WRITE_CHAR_UUID, '02 00 20'],
  ]);

  // Out-of-order incoming transfer from band (chunk 2 before chunk 1)
  notifyCb(READ_CHAR_UUID, Uint8Array.of(0, 0, 0, 0, 2, 0));
  notifyCb(READ_CHAR_UUID, Uint8Array.of(2, 0, 0x20));
  notifyCb(READ_CHAR_UUID, Uint8Array.of(1, 0, 0x08));
  assert.equal(hex(await t.recv(200)), '08 20');
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(writes.slice(3), [
    [READ_CHAR_UUID, '00 00 01 01'],
    [READ_CHAR_UUID, '00 00 01 00'],
  ]);

  // A lost packet is asked for again (00 00 01 05 + its number), then the message completes
  t.resendAfterMs = 10;
  notifyCb(READ_CHAR_UUID, Uint8Array.of(0, 0, 0, 0, 2, 0));
  notifyCb(READ_CHAR_UUID, Uint8Array.of(1, 0, 0x08));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(writes.at(-1), [READ_CHAR_UUID, '00 00 01 05 02 00']);
  notifyCb(READ_CHAR_UUID, Uint8Array.of(2, 0, 0x20));
  assert.equal(hex(await t.recv(200)), '08 20');
  const asked = writes.filter(([, w]) => w.startsWith('00 00 01 05')).length;
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(writes.filter(([, w]) => w.startsWith('00 00 01 05')).length, asked); // quiet once whole
  t.resendAfterMs = 1500;

  // Band NACK rejection
  const nackSend = t.send(cmd.deviceInfo(), 242, 500);
  await new Promise((r) => setTimeout(r, 5));
  notifyCb(WRITE_CHAR_UUID, Uint8Array.of(0, 0, 1, 2));
  await assert.rejects(nackSend, /NACK/);
});

test('a stalled file ends after the quiet time even while live readings keep coming', async () => {
  const LIVE = encode([[1, 165], [12, encode([[4, encode([[4, 70]])]])]]);
  let onNotify = null, parts = [], live = null;
  const frame = (p) => { onNotify(READ_CHAR_UUID, Uint8Array.of(0, 0, 0, 0, 1, 0)); onNotify(READ_CHAR_UUID, Uint8Array.of(1, 0, ...p)); };
  const adapter = {
    async connect(cb) { onNotify = cb; },
    async disconnect() {},
    isConnected: () => true,
    async writeCharacteristic(uuid, b) {
      if (uuid !== WRITE_CHAR_UUID) return;
      if (!b[0] && !b[1]) { parts = []; setTimeout(() => onNotify(WRITE_CHAR_UUID, Uint8Array.of(0, 0, 1, 1)), 1); return; }
      parts.push(...b.slice(2));
      const type = field(Uint8Array.from(parts), 1);
      setTimeout(() => {
        frame(encode([[1, type], [100, 0]]));
        if (type === 117) { frame(fx('036_file.bin')); live = setInterval(() => frame(LIVE), 10); }
      }, 1);
    },
  };
  const client = new NoiseRepClient(adapter);
  await client.connect();
  const t0 = Date.now();
  const res = await client.sync({ fileWaitMs: 100, filesCapMs: 20000 });
  clearInterval(live);
  await client.disconnect();
  assert.equal(res.files[0].complete, false);
  assert.ok(Date.now() - t0 < 8000, `took ${Date.now() - t0} ms`);
});

test('NoiseRepClient streams live, syncs read-only without 115, and allows opt-in 115 confirm', async () => {
  const BASIC = encode([
    [1, 165],
    [12, encode([[4, encode([[1, 307], [2, 800], [3, 233], [4, 70], [5, 97], [7, encode([[1, 59], [2, 2]])], [13, 53], [14, 821]])]])],
  ]);
  const indexBin = fx('001_index.bin');
  const fileBin = fx('036_file.bin');

  const sentCommands = [];
  let onNotify = null;
  let onDrop = null;
  let isConn = false;
  let expected = 0;
  let parts = [];

  const replyFramed = (payload) =>
    setTimeout(() => {
      onNotify?.(READ_CHAR_UUID, Uint8Array.of(0, 0, 0, 0, 1, 0));
      onNotify?.(READ_CHAR_UUID, Uint8Array.of(1, 0, ...payload));
    }, 1);

  const adapter = {
    async connect(nCb, dCb) {
      onNotify = nCb;
      onDrop = dCb;
      isConn = true;
    },
    async disconnect() {
      isConn = false;
    },
    isConnected: () => isConn,
    getMaxWriteBytes: () => 244,
    async writeCharacteristic(uuid, bytes) {
      if (uuid !== WRITE_CHAR_UUID) return;
      if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0) {
        expected = bytes[4] | (bytes[5] << 8);
        parts = [];
        setTimeout(() => onNotify?.(WRITE_CHAR_UUID, Uint8Array.of(0, 0, 1, 1)), 1);
        return;
      }
      parts.push(bytes.slice(2));
      if (parts.length < expected) return;
      const full = Uint8Array.from(parts.flatMap((p) => [...p]));
      setTimeout(() => onNotify?.(WRITE_CHAR_UUID, Uint8Array.of(0, 0, 1, 0)), 1);
      const t = field(full, 1);
      sentCommands.push(t);

      if (t === 164 && field(field(full, 12), 3) === 0) replyFramed(BASIC);
      else if (t === 112) replyFramed(indexBin);
      else if (t === 113) replyFramed(wrapFitnessReply(2, 4, [[3, Uint8Array.of(60, 0xff, 70)]]));
      else if (t === 117) replyFramed(fileBin);
      else replyFramed(encode([[1, t], [100, 0]]));
    },
  };

  const lives = [];
  const client = new NoiseRepClient(adapter, { onLive: (s) => lives.push(s) });
  await client.connect();
  assert.ok(client.connected);

  await client.setLive(true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(lives[0].heart_rate, 70);
  assert.equal(lives[0].steps, 307);

  // Read-only sync must NEVER send 115
  sentCommands.length = 0;
  const ro = await client.sync({ fileWaitMs: 30, filesCapMs: 80 });
  assert.equal(ro.records.length, 19);
  assert.equal(ro.files[0].rri.slots, 3600);
  assert.ok(!sentCommands.includes(115));
  assert.ok(!sentCommands.includes(123)); // "delete synced data": must never be part of a sync

  // Asking for a destructive confirm without opting in fails before any byte is written
  sentCommands.length = 0;
  await assert.rejects(client.sync({ persistRecordAndAllowConfirm: () => true }), UnsafeCommandError);
  await assert.rejects(client.fetchWorkoutDetails({ confirm: true }), UnsafeCommandError);
  await assert.rejects(client.stopWorkout(2, 0, { fetchDetails: true, confirm: true }), UnsafeCommandError);
  assert.deepEqual(sentCommands, []);

  // Verify READ_ONLY_PROBES safety invariant
  const dangerousIds = [0, 21, 23, 24, 26, 28, 48, 68, 69, 71, 73, 97, 115, 120, 121, 144, 355, 4098, 4105, 4107, 4109];
  for (const [id] of READ_ONLY_PROBES) {
    assert.ok(!dangerousIds.includes(id), `unsafe command id ${id} in READ_ONLY_PROBES`);
  }

  // Simulate unexpected drop -> reconnect
  isConn = false;
  onDrop();
  await new Promise((r) => setTimeout(r, 1200));
  assert.ok(client.connected);

  await client.disconnect();
  assert.equal(client.connected, false);

  // Explicit opt-in still works, for that one command only
  const warnings = [];
  const replacement = new NoiseRepClient(adapter, {
    allowCommands: [CMD.CONFIRM_FITNESS_TYPE_ID],
    confirmErase: async (warning, id) => { warnings.push([warning, id]); return true; },
  });
  await replacement.connect();
  sentCommands.length = 0;
  await replacement.sync({ fileWaitMs: 30, filesCapMs: 80, persistRecordAndAllowConfirm: () => true });
  assert.ok(sentCommands.includes(115));
  assert.ok(!sentCommands.includes(121) && !sentCommands.includes(123));
  assert.deepEqual(warnings, [[sdk.ERASE_WARNING, 115]]); // one warning per sync, not one per record
  await replacement.disconnect();
});

test('transport blocks erase, clock, unbind and OTA commands before any byte is written', async () => {
  const written = [];
  const adapter = { isConnected: () => true, writeCharacteristic: async (_, b) => written.push(b) };
  const t = new NoiseRepTransport(adapter);
  for (const id of [17, 18, 23, 24, 26, 28, 48, 68, 115, 121, 123, 144, 4098, 4109]) {
    assert.ok(!SAFE_COMMANDS.has(id));
    await assert.rejects(t.send(encode([[1, id]])), UnsafeCommandError, `command ${id} must be blocked`);
  }
  await assert.rejects(t.send(encode([[1, 32], [1, 24]])), UnsafeCommandError); // smuggled second id
  await assert.rejects(t.send(new Uint8Array()), UnsafeCommandError);
  assert.deepEqual(written, []);
});

test('an unlocked erase command still needs the user to accept the warning, every time', async () => {
  assert.match(sdk.ERASE_WARNING, /permanently deleted.*cannot be undone/);
  const written = [], asked = [];
  let answer = false;
  const adapter = { isConnected: () => true, writeCharacteristic: async (_, b) => { written.push(b); throw new Error('reached the radio'); } };
  const wipe = encode([[1, 123]]);
  const withoutPrompt = new NoiseRepTransport(adapter, undefined, [123]);
  await assert.rejects(withoutPrompt.send(wipe), sdk.EraseNotConfirmedError);
  const t = new NoiseRepTransport(adapter, undefined, [23, 28, 115, 121, 123], (_, id) => { asked.push(id); return answer; });
  for (const no of [false, undefined, 'yes', 1]) { // only an explicit `true` counts
    answer = no;
    for (const id of sdk.ERASE_COMMANDS) await assert.rejects(t.send(encode([[1, id]])), sdk.EraseNotConfirmedError);
  }
  assert.deepEqual(written, []);
  answer = true;
  asked.length = 0;
  await assert.rejects(t.send(wipe), /reached the radio/);
  await assert.rejects(t.send(wipe), /reached the radio/);
  assert.deepEqual(asked, [123, 123]); // a wipe asks again each time
});

test('vibration: light / medium / hard / off, buzz and find band', async () => {
  assert.equal(hex(cmd.getVibration()), '08 e8 01'); // byte-exact with the NoiseFit log
  assert.equal(hex(companionCmd.setVibration('light')), '08 e9 01 7a 02 48 00');
  assert.equal(hex(companionCmd.setVibration('medium')), '08 e9 01 7a 02 48 01');
  assert.equal(hex(companionCmd.setVibration('hard')), '08 e9 01 7a 02 48 02');
  assert.equal(hex(companionCmd.setVibration('off')), '08 e9 01 7a 02 48 03');
  assert.throws(() => companionCmd.setVibration('loud'), /vibration level/);

  let level = 2, status = 0, notify, left = 0, parts = [];
  const sent = [];
  const reply = (p) => setTimeout(() => {
    notify(READ_CHAR_UUID, Uint8Array.of(0, 0, 0, 0, 1, 0));
    notify(READ_CHAR_UUID, Uint8Array.of(1, 0, ...p));
  }, 1);
  const adapter = {
    connect: async (n) => { notify = n; },
    disconnect: async () => {},
    isConnected: () => true,
    async writeCharacteristic(uuid, b) {
      if (uuid !== WRITE_CHAR_UUID) return;
      if (!b[0] && !b[1]) { left = b[4]; parts = []; setTimeout(() => notify(WRITE_CHAR_UUID, Uint8Array.of(0, 0, 1, 1)), 1); return; }
      parts.push(...b.slice(2));
      if (--left) return;
      const p = Uint8Array.from(parts), id = field(p, 1);
      sent.push(hex(p));
      if (id === 232) reply(encode([[1, 232], [15, encode([[9, level]])]]));
      else {
        if (id === 233 && !status) level = field(field(p, 15), 9);
        reply(encode([[1, id], [100, status]]));
      }
    },
  };
  const client = new NoiseRepClient(adapter);
  await client.connect();
  sent.length = 0;
  assert.equal(await client.getVibration(), 'hard');
  assert.equal(await client.buzz('light'), 'light');
  assert.equal(await client.getVibration(), 'light');
  sent.length = 0;
  assert.equal(await client.buzz(), 'light'); // no level: read the saved one, send it again
  assert.deepEqual(sent, ['08 e8 01', '08 e9 01 7a 02 48 00']);
  await client.setVibration('off');
  await assert.rejects(client.buzz(), /vibration is off/);
  await client.findBand();
  assert.equal(sent.at(-1), '08 a1 01');
  await assert.rejects(client.setVibrationTime(100), UnsafeCommandError); // never seen on this band: opt-in
  status = 1;
  await assert.rejects(client.setVibration('hard'), /status 1/);
  await client.disconnect();
});

test('derived vitals & daily readiness scores match Python reference', () => {
  const day = new Date(2026, 9, 28).getTime();
  const series = (file, stepS) =>
    decodePayload(fx(file))
      .samples.map((v, i) => [day + i * stepS * 1000, v])
      .filter(([, v]) => v > 0);

  const hr = series('002_series-113-2.bin', 30);
  const movement = series('008_series-113-14.bin', 300);
  const rri = decodeRri('2026-10-28-2116_RRI_Data.bin.txt', fx('rri_assembled.bin'));
  const beats = rri.beats.filter(([, v]) => v >= 250 && v <= 3000);

  const H = 3600 * 1000;
  const night = stageNight(day, day + 9 * H, hr, movement, beats);
  const summary = summarizeNight(day, night);
  assert.deepEqual(
    [summary.total_min, summary.deep_min, summary.light_min, summary.rem_min, summary.awake_min, summary.latency_min, summary.efficiency],
    [370, 75, 235, 60, 170, 165, 69],
  );
  assert.equal(nightlyRhr(hr, day, day + 9 * H), 50.2);
  assert.equal(hrvWindows(beats, rri.start, rri.end).length, 73);
  assert.equal(nightlyHrv(beats, rri.start, rri.end), 137.5);

  const bpm = decodePayload(fx('002_series-113-2.bin')).samples.filter((v) => v > 0);
  assert.equal(hrMax(null, bpm), 190);
  assert.equal(strain(bpm, 190).score, 73.4);
  assert.equal(sleepNeedMin(null), 480);
  assert.equal(sleepDebtMin([420, 300, 480], 480), 240);

  const hist = [
    { hrv: 80, rhr: 55 },
    { hrv: 90, rhr: 53 },
    { hrv: 85, rhr: 54 },
    { hrv: 95, rhr: 52 },
    { hrv: 70, rhr: 57 },
  ];
  assert.equal(recovery(100, 51, null, hist), 97.8);
  assert.equal(recovery(90, 53, null, hist.slice(0, 3)), null);
});

test('multi-workout 355 commands, 363 live stream, 117/119 IDs, and 6f03 fixtures match byte-for-byte', async () => {
  const wf = (name) => fx(`workout/${name}`);
  const hexNoSpace = (b) => hex(b).replaceAll(' ', '');

  // Exact SetRingSportStatus (355) Wire Encoding matches NoiseFit V2.4.9 captures
  assert.equal(hexNoSpace(companionCmd.startWorkout(SPORT_TYPES.OUTSIDE_MOVE, 1796311788)), hexNoSpace(wf('355_cmd_start.bin')));
  assert.equal(hexNoSpace(companionCmd.pauseWorkout(SPORT_TYPES.OUTSIDE_MOVE, 1796312109)), hexNoSpace(wf('355_cmd_pause.bin')));
  assert.equal(hexNoSpace(companionCmd.resumeWorkout(SPORT_TYPES.OUTSIDE_MOVE, 1796312331)), hexNoSpace(wf('355_cmd_resume.bin')));
  assert.equal(hexNoSpace(companionCmd.stopWorkout(SPORT_TYPES.OUTSIDE_MOVE, 1796312430)), hexNoSpace(wf('355_cmd_stop.bin')));
  assert.equal(hexNoSpace(cmd.ringSportStatus()), '08e402');

  // Multiple workout types encode cleanly into field 6 (startsport_type)
  assert.notEqual(
    hexNoSpace(companionCmd.startWorkout(SPORT_TYPES.INDOOR_RUN, 1796311788)),
    hexNoSpace(companionCmd.startWorkout(SPORT_TYPES.STRENGTH_TRAINING, 1796311788)),
  );

  // Decode 355 band replies (start, pause, resume, stop)
  const repStart = parseRingSportStatus(wf('355_reply_start.bin'));
  assert.equal(repStart.is_sport_ing, true);
  assert.equal(repStart.is_sport_no_sync, false);
  assert.equal(repStart.duration_s, 0);

  const repPause = parseRingSportStatus(wf('355_reply_pause.bin'));
  assert.equal(repPause.is_sport_ing, true);
  assert.equal(repPause.duration_s, 321);

  const repStop = parseRingSportStatus(wf('355_reply_stop.bin'));
  assert.equal(repStop.is_sport_no_sync, true);
  assert.equal(repStop.is_sport_ing, false);
  assert.equal(repStop.duration_s, 416);

  // Decode RingWearSportData (363) live samples
  const wEnd = parseWorkoutStream(wf('363_sample_end.bin'));
  assert.equal(wEnd.heart_rate, 128);
  assert.equal(wEnd.calories, 35);
  assert.equal(wEnd.steps, 715);
  assert.equal(wEnd.distance_m, 271);
  assert.deepEqual(wEnd.hr_zones, [0, 0, 0, 94, 318]);

  // Decode 117 sport IDs & verify 119 request builder matches byte-for-byte
  const idsReply = decodePayload(wf('117_sport_ids_reply.bin'));
  assert.equal(idsReply.kind, 'sport_ids');
  assert.equal(idsReply.entries.length, 2);
  assert.equal(idsReply.entries[0].record_kind, 'points');
  assert.equal(idsReply.entries[1].record_kind, 'report');
  assert.equal(hexNoSpace(cmd.requestSportIds(idsReply.raw)), hexNoSpace(wf('119_request_sport_ids.bin')));
  assert.deepEqual(parseSportIds(idsReply.raw).map((e) => e.hex), ['ed8a116b160488', 'ed8a116b160489']);

  // Decode 6f03 binary workout point trace (0x88) and summary report (0x89) + CRC32
  const pts6f03 = decodeSportDetail6f03(wf('6f03_walk_points_0x88.bin'));
  assert.equal(pts6f03.kind, 'points');
  assert.equal(pts6f03.crc_valid, true);
  assert.equal(pts6f03.segments.length, 2);
  assert.equal(pts6f03.segments[0].count, 321);
  assert.equal(pts6f03.segments[1].count, 95);

  const rep6f03 = decodeSportDetail6f03(wf('6f03_walk_report_0x89.bin'));
  assert.equal(rep6f03.kind, 'report');
  assert.equal(rep6f03.crc_valid, true);
  assert.equal(rep6f03.duration_s, 416);
  assert.equal(rep6f03.distance_m, 271);
  assert.equal(rep6f03.calories, 36);
  assert.equal(rep6f03.steps, 719);
  assert.equal(rep6f03.avg_hr, 112);
  assert.equal(rep6f03.max_hr, 128);
  assert.equal(rep6f03.min_hr, 101);
  assert.equal(rep6f03.warm_up_s, 318);
  assert.equal(rep6f03.fat_burn_s, 95);

  // Full NoiseRepClient multi-workout flow: 355 START -> 363 live -> 355 PAUSE/RESUME/STOP -> 117/119/6f03 (no 121!)
  const sentIds = [];
  let onNotify = null;
  let expected = 0;
  let parts = [];
  const pushFramed = (charUuid, payload) =>
    setTimeout(() => {
      onNotify?.(charUuid, Uint8Array.of(0, 0, 0, 0, 1, 0));
      onNotify?.(charUuid, Uint8Array.of(1, 0, ...payload));
    }, 1);

  const mockAdapter = {
    async connect(nCb) { onNotify = nCb; },
    async disconnect() {},
    isConnected: () => true,
    getMaxWriteBytes: () => 244,
    async writeCharacteristic(uuid, bytes) {
      if (uuid !== WRITE_CHAR_UUID) return;
      if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0) {
        expected = bytes[4] | (bytes[5] << 8);
        parts = [];
        setTimeout(() => onNotify?.(WRITE_CHAR_UUID, Uint8Array.of(0, 0, 1, 1)), 1);
        return;
      }
      parts.push(bytes.slice(2));
      if (parts.length < expected) return;
      const full = Uint8Array.from(parts.flatMap((p) => [...p]));
      setTimeout(() => onNotify?.(WRITE_CHAR_UUID, Uint8Array.of(0, 0, 1, 0)), 1);
      const t = field(full, 1);
      sentIds.push(t);

      if (t === 355) {
        const st = parseRingSportStatus(full)?.sport_status;
        if (st === 1) {
          pushFramed(READ_CHAR_UUID, wf('355_reply_start.bin'));
          setTimeout(() => pushFramed(READ_CHAR_UUID, wf('363_sample_end.bin')), 8);
        } else if (st === 2) pushFramed(READ_CHAR_UUID, wf('355_reply_pause.bin'));
        else if (st === 3) pushFramed(READ_CHAR_UUID, wf('355_reply_resume.bin'));
        else pushFramed(READ_CHAR_UUID, wf('355_reply_stop.bin'));
      } else if (t === 117) {
        pushFramed(READ_CHAR_UUID, wf('117_sport_ids_reply.bin'));
      } else if (t === 119) {
        pushFramed(ACT_CHAR_UUID, wf('6f03_walk_points_0x88.bin'));
        setTimeout(() => pushFramed(ACT_CHAR_UUID, wf('6f03_walk_report_0x89.bin')), 6);
      }
    },
  };

  const liveWorkouts = [];
  const wClient = new NoiseRepClient(mockAdapter, {
    onWorkout: (s) => liveWorkouts.push(s),
    pollIntervalMs: 60_000,
  });
  await wClient.connect();
  const s1 = await wClient.startWorkout(SPORT_TYPES.OUTSIDE_MOVE, 1796311788);
  assert.equal(s1.is_sport_ing, true);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(liveWorkouts.length, 1);
  assert.equal(liveWorkouts[0].heart_rate, 128);
  await wClient.pauseWorkout(SPORT_TYPES.OUTSIDE_MOVE, 1796312109);
  await wClient.resumeWorkout(SPORT_TYPES.OUTSIDE_MOVE, 1796312331);
  const stopRes = await wClient.stopWorkout(SPORT_TYPES.OUTSIDE_MOVE, 1796312430, { fetchDetails: true });
  assert.equal(stopRes.status.is_sport_no_sync, true);
  assert.equal(stopRes.details.details.length, 2);
  assert.equal(stopRes.details.details[1].calories, 36);
  assert.ok(!sentIds.includes(121), 'read-only workout fetch must NEVER send 121 confirm');
  await wClient.disconnect();
});

test('published browser bundle matches the source (run "npm run site" after SDK changes)', async () => {
  const bundle = await import('../../testing-app/sdk/ble-sdk.js');
  assert.deepEqual(Object.keys(bundle).sort(), Object.keys(sdk).sort());
  assert.deepEqual([...bundle.SAFE_COMMANDS].sort(), [...sdk.SAFE_COMMANDS].sort());
  for (const id of [48, 115, 121, 123]) assert.equal(bundle.SAFE_COMMANDS.has(id), false);
});
